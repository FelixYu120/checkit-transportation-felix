-- Install once after 20261201020000; deploy the matching website afterward.
-- The installer records the exact source and leaves existing memberships intact.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
select pg_advisory_xact_lock(hashtextextended('checkit:delegated-team-role-release',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261201020000') then
  raise exception 'Install and record administrator custom roles first.'; end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261201030000')
  or to_regprocedure('checkit_private.assert_team_role_permission(text,text)') is not null then
  raise exception 'Delegated roles are already installed or partially present. Review before applying.'; end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Locate the original generated CHECK name without depending on its numbering.
do $$ declare item record; begin
 for item in select conname from pg_constraint where conrelid='checkit_private.team_roles'::regclass
  and contype='c' and pg_get_constraintdef(oid) like '%permissions%' loop
  execute format('alter table checkit_private.team_roles drop constraint %I',item.conname);
 end loop;
end $$;
alter table checkit_private.team_roles add constraint team_role_permissions_supported check (
 permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage']::text[]
 and 'analytics.read'=any(permissions) and cardinality(permissions)<=7 and array_ndims(permissions)=1
 and array_position(permissions,null) is null);

create or replace function checkit_private.team_permissions(subject uuid)
returns text[] language sql stable security definer set search_path='' as $$
 select coalesce((select case when m.profile_id is not null then
    case when r.archived_at is null and r.institute_id=p.assigned_institute::text and p.role in ('viewer','field_operator') then r.permissions else '{}'::text[] end
   when p.role in ('admin','checkit_admin') then
    array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage']::text[]
   when p.role in ('field_operator','checkit_field_operator') then
    array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use']::text[]
   when p.role in ('viewer','user') and p.assigned_institute is not null then array['analytics.read','reports.manage']::text[]
   else '{}'::text[] end
  from public.profile p left join checkit_private.team_role_memberships m on m.profile_id=p.id
  left join checkit_private.team_roles r on r.id=m.role_id where p.id=subject),'{}'::text[]);
$$;

create function checkit_private.assert_team_role_permission(destination text, capability text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if capability not in ('team.roles.assign','team.roles.manage') or actor.id is null
  or not coalesce(public.portal_account_ready(),false)
  or not capability=any(checkit_private.team_permissions(actor.id))
  or (actor.role<>'checkit_admin' and actor.assigned_institute::text is distinct from destination)
  or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'You do not have permission to manage these roles.' using errcode='42501'; end if;
end $$;
create or replace function checkit_private.assert_role_institute(destination text)
returns void language plpgsql stable security definer set search_path='' as $$ begin
 perform checkit_private.assert_team_role_permission(destination,'team.roles.manage');
end $$;

create or replace function checkit_private.assert_custom_role_member(target_profile_id uuid)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; target public.profile; member_grant checkit_private.team_access; place jsonb;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 select * into target from public.profile where id=target_profile_id;
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or target.id is null or actor.id=target.id
  or not (checkit_private.team_permissions(actor.id) && array['team.roles.assign','team.roles.manage']::text[]) or target.assigned_institute is null
  or exists(select 1 from checkit_accounts_private.removals r where r.target_id=target.id) then
  raise exception 'You cannot manage this member’s custom role.' using errcode='42501'; end if;
 if actor.role='checkit_admin' then return; end if;
 if not checkit_private.team_permissions(target.id) <@ checkit_private.team_permissions(actor.id) then
  raise exception 'This member has permissions beyond your authority.' using errcode='42501'; end if;
 if coalesce(target.role::text,'') not in ('viewer','user','field_operator')
  or target.assigned_institute is distinct from actor.assigned_institute
  or not public.checkit_review_institute_visible(target.assigned_institute::text) then
  raise exception 'Admin levels and other institutions require a System Admin.' using errcode='42501'; end if;
 select * into member_grant from checkit_private.team_access where profile_id=target.id;
 if member_grant.profile_id is not null and member_grant.institute_id is distinct from target.assigned_institute::text then
  raise exception 'This member’s location access needs review.' using errcode='42501'; end if;
 if coalesce(member_grant.access_mode,'all')='all' then
  if not checkit_private.team_unrestricted(actor.id) then
   raise exception 'This member has access beyond your assigned locations.' using errcode='42501'; end if;
 elsif member_grant.access_mode='selected' and jsonb_array_length(member_grant.locations)>0 then
  for place in select value from jsonb_array_elements(member_grant.locations) loop
   if not checkit_private.team_location_valid(target.assigned_institute::text,place)
    or not checkit_private.team_can_delegate(actor.id,place) then
    raise exception 'This member has access beyond your assigned locations.' using errcode='42501'; end if;
  end loop;
 else raise exception 'This member’s location access needs review.' using errcode='42501';
 end if;
end $$;

create function checkit_private.assert_delegated_role_plan(destination text, mode text, places jsonb)
returns void language plpgsql stable security definer set search_path='' as $$
declare place jsonb;
begin
 perform checkit_private.assert_team_role_permission(destination,'team.roles.manage');
 if mode='all' and checkit_private.team_unrestricted(auth.uid()) and places='[]'::jsonb then return; end if;
 if mode is distinct from 'selected' or places is null or jsonb_typeof(places)<>'array' or jsonb_array_length(places)=0 then
  raise exception 'This invitation has access beyond your locations.' using errcode='42501'; end if;
 for place in select value from jsonb_array_elements(places) loop
  if not checkit_private.team_location_valid(destination,place) or not checkit_private.team_can_delegate(auth.uid(),place) then
   raise exception 'This invitation has access beyond your locations.' using errcode='42501'; end if;
 end loop;
end $$;

create or replace function checkit_private.assert_role_manageable(target_role uuid)
returns void language plpgsql security definer set search_path='' as $$
declare role_record checkit_private.team_roles; member record; request record;
begin
 select * into role_record from checkit_private.team_roles where id=target_role and archived_at is null;
 if role_record.id is null then raise exception 'Role is unavailable.' using errcode='42501'; end if;
 perform checkit_private.assert_role_institute(role_record.institute_id);
 if exists(select 1 from public.profile where id=auth.uid() and role='checkit_admin') then return; end if;
 if not role_record.permissions <@ checkit_private.team_permissions(auth.uid()) then
  raise exception 'This role has permissions beyond your authority.' using errcode='42501'; end if;
 for member in select profile_id from checkit_private.team_role_memberships where role_id=target_role loop
  perform checkit_private.assert_custom_role_member(member.profile_id);
 end loop;
 for request in select * from checkit_private.team_invitation_requests where custom_role_id=target_role and created_at>clock_timestamp()-interval '15 minutes' loop
  perform checkit_private.assert_delegated_role_plan(request.institute_id,request.access_mode,request.locations);
 end loop;
end $$;

create or replace function public.save_team_role(target_role_id uuid,target_institute text,role_name text,role_permissions text[],expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_roles; saved checkit_private.team_roles; permission text;
begin
 perform checkit_private.assert_role_institute(target_institute);
 if role_name is null or length(btrim(role_name)) not between 2 and 60
   or regexp_replace(lower(btrim(role_name)),'[[:space:]_-]+','','g') in ('admin','systemadmin','checkitadmin','institutionadmin','regularadmin')
   or role_permissions is null or not role_permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage']::text[]
   or array_position(role_permissions,null) is not null or not 'analytics.read'=any(role_permissions) or cardinality(role_permissions)>7 or array_ndims(role_permissions) is distinct from 1 then
  raise exception 'Choose a role name and supported permissions.' using errcode='22023'; end if;
 foreach permission in array role_permissions loop
  if permission is null or not public.team_has_permission(permission) then raise exception 'You cannot grant this permission.' using errcode='42501'; end if;
 end loop;
 -- Serialize role management with assignments and invitation reservations.
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 if target_role_id is not null then
  select * into previous from checkit_private.team_roles where id=target_role_id for update;
  perform checkit_private.assert_role_manageable(target_role_id);
  if previous.institute_id is distinct from target_institute then raise exception 'Roles cannot move between institutions.' using errcode='42501'; end if;
  if expected_version is distinct from previous.version then raise exception 'This role changed. Reload it before saving.' using errcode='40001'; end if;
  update checkit_private.team_roles set name=btrim(role_name),permissions=role_permissions,version=version+1,updated_at=clock_timestamp()
    where id=target_role_id returning * into saved;
 else
  insert into checkit_private.team_roles(institute_id,name,permissions) values(target_institute,btrim(role_name),role_permissions) returning * into saved;
 end if;
 insert into checkit_private.team_role_audit(actor_id,action,role_id,before_state,after_state)
 values(auth.uid(),case when target_role_id is null then 'create_role' else 'update_role' end,saved.id,to_jsonb(previous),to_jsonb(saved));
 return to_jsonb(saved);
exception when unique_violation then raise exception 'A role with this name already exists in this institution.' using errcode='23505';
end $$;

create or replace function public.assign_team_custom_role(target_profile_id uuid,target_role_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target public.profile; role_record checkit_private.team_roles; previous checkit_private.team_role_memberships;
begin
 perform public.require_mfa();
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 select * into target from public.profile where id=target_profile_id for update;
 perform checkit_private.assert_team_role_permission(target.assigned_institute::text,'team.roles.assign');
 perform checkit_private.assert_custom_role_member(target_profile_id);
 select * into role_record from checkit_private.team_roles where id=target_role_id and archived_at is null for share;
 if role_record.id is null or target.assigned_institute::text is distinct from role_record.institute_id
  or not role_record.permissions <@ checkit_private.team_permissions(auth.uid()) then
  raise exception 'Choose an institution role within your authority.' using errcode='42501'; end if;
 select * into previous from checkit_private.team_role_memberships where profile_id=target_profile_id;
 -- The public protected-level setter remains System Admin-only. This entry point
 -- can only set the compatibility member level after checking the live grants.
 update public.profile set role='field_operator' where id=target_profile_id returning * into target;
 insert into checkit_private.team_role_memberships(profile_id,institute_id,role_id) values(target_profile_id,role_record.institute_id,role_record.id)
  on conflict(profile_id) do update set institute_id=excluded.institute_id,role_id=excluded.role_id,updated_at=clock_timestamp();
 insert into checkit_private.team_role_audit(actor_id,action,role_id,target_id,before_state,after_state)
  values(auth.uid(),'assign_role',role_record.id,target_profile_id,to_jsonb(previous),jsonb_build_object('role_id',role_record.id));
 return to_jsonb(target)||jsonb_build_object('custom_role_id',role_record.id,'custom_role_name',role_record.name);
end $$;

create function checkit_private.delegated_team_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false) or not (checkit_private.team_permissions(actor.id) && array['team.roles.assign','team.roles.manage']::text[]) then
    raise exception 'Admin access required.' using errcode='42501'; end if;
  return jsonb_build_object('institutes',coalesce((select jsonb_agg(jsonb_build_object('id',i.institute_id,'name',i.full_name)
    order by i.full_name,i.institute_id) from public.institutes i where (actor.role='checkit_admin' or i.institute_id=actor.assigned_institute)
    and public.checkit_review_institute_visible(i.institute_id::text)),'[]'::jsonb),
    'locations',checkit_private.team_location_options(actor.id),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'access_mode',coalesce(a.access_mode,'all'),
      'locations',coalesce(a.locations,'[]'::jsonb),'groups',coalesce(a.groups,'{}'::text[])))
      from public.profile p left join checkit_private.team_access a on a.profile_id=p.id
      where (actor.role='checkit_admin' or p.assigned_institute=actor.assigned_institute or (p.assigned_institute is null and a.institute_id=actor.assigned_institute::text))
        and (p.assigned_institute is not null or p.id in(select id from public.pending_team_account_removals()))
        and public.checkit_review_institute_visible(coalesce(p.assigned_institute::text,a.institute_id))),'[]'::jsonb),
    'can_grant_all',checkit_private.team_unrestricted(actor.id));
end $$;


create or replace function public.team_roles_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; permissions text[]; base jsonb; directory jsonb;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 permissions:=checkit_private.team_permissions(actor.id);
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or not 'analytics.read'=any(permissions) then
  raise exception 'Complete sign-in first.' using errcode='42501'; end if;
 if permissions && array['team.roles.assign','team.roles.manage']::text[] then
  base:=checkit_private.delegated_team_workspace();
 else
  base:=jsonb_build_object('institutes','[]'::jsonb,'locations','[]'::jsonb,'members',public.team_group_directory(),'can_grant_all',false);
 end if;
 directory:=public.team_role_directory();
 return base||jsonb_build_object('delegation_version',1,'actor_permissions',to_jsonb(permissions),
  'custom_roles',directory->'roles','role_assignments',directory->'assignments',
  'grantable_permissions',to_jsonb(permissions),
  'editable_role_ids',case when 'team.roles.manage'=any(permissions) then coalesce((select jsonb_agg(r.id) from checkit_private.team_roles r
    where r.archived_at is null and (actor.role='checkit_admin' or r.institute_id=actor.assigned_institute::text)
      and checkit_private.team_role_editable(r.id)),'[]'::jsonb) else '[]'::jsonb end);
end $$;

revoke all on function checkit_private.assert_delegated_role_plan(text,text,jsonb),checkit_private.assert_team_role_permission(text,text),checkit_private.delegated_team_workspace() from public,anon,authenticated;
revoke all on function public.team_roles_workspace(),public.assign_team_custom_role(uuid,uuid),public.save_team_role(uuid,text,text,text[],integer) from public,anon;
grant execute on function public.team_roles_workspace(),public.assign_team_custom_role(uuid,uuid),public.save_team_role(uuid,text,text,text[],integer) to authenticated;
notify pgrst,'reload schema';

insert into supabase_migrations.schema_migrations(version,name,statements)
values('20261201030000','delegated_team_roles',array[$migration_source$-- Delegate custom-role assignment and definition editing separately.
-- Existing profiles, role definitions, memberships and scopes are unchanged.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

-- Locate the original generated CHECK name without depending on its numbering.
do $$ declare item record; begin
 for item in select conname from pg_constraint where conrelid='checkit_private.team_roles'::regclass
  and contype='c' and pg_get_constraintdef(oid) like '%permissions%' loop
  execute format('alter table checkit_private.team_roles drop constraint %I',item.conname);
 end loop;
end $$;
alter table checkit_private.team_roles add constraint team_role_permissions_supported check (
 permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage']::text[]
 and 'analytics.read'=any(permissions) and cardinality(permissions)<=7 and array_ndims(permissions)=1
 and array_position(permissions,null) is null);

create or replace function checkit_private.team_permissions(subject uuid)
returns text[] language sql stable security definer set search_path='' as $$
 select coalesce((select case when m.profile_id is not null then
    case when r.archived_at is null and r.institute_id=p.assigned_institute::text and p.role in ('viewer','field_operator') then r.permissions else '{}'::text[] end
   when p.role in ('admin','checkit_admin') then
    array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage']::text[]
   when p.role in ('field_operator','checkit_field_operator') then
    array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use']::text[]
   when p.role in ('viewer','user') and p.assigned_institute is not null then array['analytics.read','reports.manage']::text[]
   else '{}'::text[] end
  from public.profile p left join checkit_private.team_role_memberships m on m.profile_id=p.id
  left join checkit_private.team_roles r on r.id=m.role_id where p.id=subject),'{}'::text[]);
$$;

create function checkit_private.assert_team_role_permission(destination text, capability text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if capability not in ('team.roles.assign','team.roles.manage') or actor.id is null
  or not coalesce(public.portal_account_ready(),false)
  or not capability=any(checkit_private.team_permissions(actor.id))
  or (actor.role<>'checkit_admin' and actor.assigned_institute::text is distinct from destination)
  or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'You do not have permission to manage these roles.' using errcode='42501'; end if;
end $$;
create or replace function checkit_private.assert_role_institute(destination text)
returns void language plpgsql stable security definer set search_path='' as $$ begin
 perform checkit_private.assert_team_role_permission(destination,'team.roles.manage');
end $$;

create or replace function checkit_private.assert_custom_role_member(target_profile_id uuid)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; target public.profile; member_grant checkit_private.team_access; place jsonb;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 select * into target from public.profile where id=target_profile_id;
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or target.id is null or actor.id=target.id
  or not (checkit_private.team_permissions(actor.id) && array['team.roles.assign','team.roles.manage']::text[]) or target.assigned_institute is null
  or exists(select 1 from checkit_accounts_private.removals r where r.target_id=target.id) then
  raise exception 'You cannot manage this member’s custom role.' using errcode='42501'; end if;
 if actor.role='checkit_admin' then return; end if;
 if not checkit_private.team_permissions(target.id) <@ checkit_private.team_permissions(actor.id) then
  raise exception 'This member has permissions beyond your authority.' using errcode='42501'; end if;
 if coalesce(target.role::text,'') not in ('viewer','user','field_operator')
  or target.assigned_institute is distinct from actor.assigned_institute
  or not public.checkit_review_institute_visible(target.assigned_institute::text) then
  raise exception 'Admin levels and other institutions require a System Admin.' using errcode='42501'; end if;
 select * into member_grant from checkit_private.team_access where profile_id=target.id;
 if member_grant.profile_id is not null and member_grant.institute_id is distinct from target.assigned_institute::text then
  raise exception 'This member’s location access needs review.' using errcode='42501'; end if;
 if coalesce(member_grant.access_mode,'all')='all' then
  if not checkit_private.team_unrestricted(actor.id) then
   raise exception 'This member has access beyond your assigned locations.' using errcode='42501'; end if;
 elsif member_grant.access_mode='selected' and jsonb_array_length(member_grant.locations)>0 then
  for place in select value from jsonb_array_elements(member_grant.locations) loop
   if not checkit_private.team_location_valid(target.assigned_institute::text,place)
    or not checkit_private.team_can_delegate(actor.id,place) then
    raise exception 'This member has access beyond your assigned locations.' using errcode='42501'; end if;
  end loop;
 else raise exception 'This member’s location access needs review.' using errcode='42501';
 end if;
end $$;

create function checkit_private.assert_delegated_role_plan(destination text, mode text, places jsonb)
returns void language plpgsql stable security definer set search_path='' as $$
declare place jsonb;
begin
 perform checkit_private.assert_team_role_permission(destination,'team.roles.manage');
 if mode='all' and checkit_private.team_unrestricted(auth.uid()) and places='[]'::jsonb then return; end if;
 if mode is distinct from 'selected' or places is null or jsonb_typeof(places)<>'array' or jsonb_array_length(places)=0 then
  raise exception 'This invitation has access beyond your locations.' using errcode='42501'; end if;
 for place in select value from jsonb_array_elements(places) loop
  if not checkit_private.team_location_valid(destination,place) or not checkit_private.team_can_delegate(auth.uid(),place) then
   raise exception 'This invitation has access beyond your locations.' using errcode='42501'; end if;
 end loop;
end $$;

create or replace function checkit_private.assert_role_manageable(target_role uuid)
returns void language plpgsql security definer set search_path='' as $$
declare role_record checkit_private.team_roles; member record; request record;
begin
 select * into role_record from checkit_private.team_roles where id=target_role and archived_at is null;
 if role_record.id is null then raise exception 'Role is unavailable.' using errcode='42501'; end if;
 perform checkit_private.assert_role_institute(role_record.institute_id);
 if exists(select 1 from public.profile where id=auth.uid() and role='checkit_admin') then return; end if;
 if not role_record.permissions <@ checkit_private.team_permissions(auth.uid()) then
  raise exception 'This role has permissions beyond your authority.' using errcode='42501'; end if;
 for member in select profile_id from checkit_private.team_role_memberships where role_id=target_role loop
  perform checkit_private.assert_custom_role_member(member.profile_id);
 end loop;
 for request in select * from checkit_private.team_invitation_requests where custom_role_id=target_role and created_at>clock_timestamp()-interval '15 minutes' loop
  perform checkit_private.assert_delegated_role_plan(request.institute_id,request.access_mode,request.locations);
 end loop;
end $$;

create or replace function public.save_team_role(target_role_id uuid,target_institute text,role_name text,role_permissions text[],expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_roles; saved checkit_private.team_roles; permission text;
begin
 perform checkit_private.assert_role_institute(target_institute);
 if role_name is null or length(btrim(role_name)) not between 2 and 60
   or regexp_replace(lower(btrim(role_name)),'[[:space:]_-]+','','g') in ('admin','systemadmin','checkitadmin','institutionadmin','regularadmin')
   or role_permissions is null or not role_permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage']::text[]
   or array_position(role_permissions,null) is not null or not 'analytics.read'=any(role_permissions) or cardinality(role_permissions)>7 or array_ndims(role_permissions) is distinct from 1 then
  raise exception 'Choose a role name and supported permissions.' using errcode='22023'; end if;
 foreach permission in array role_permissions loop
  if permission is null or not public.team_has_permission(permission) then raise exception 'You cannot grant this permission.' using errcode='42501'; end if;
 end loop;
 -- Serialize role management with assignments and invitation reservations.
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 if target_role_id is not null then
  select * into previous from checkit_private.team_roles where id=target_role_id for update;
  perform checkit_private.assert_role_manageable(target_role_id);
  if previous.institute_id is distinct from target_institute then raise exception 'Roles cannot move between institutions.' using errcode='42501'; end if;
  if expected_version is distinct from previous.version then raise exception 'This role changed. Reload it before saving.' using errcode='40001'; end if;
  update checkit_private.team_roles set name=btrim(role_name),permissions=role_permissions,version=version+1,updated_at=clock_timestamp()
    where id=target_role_id returning * into saved;
 else
  insert into checkit_private.team_roles(institute_id,name,permissions) values(target_institute,btrim(role_name),role_permissions) returning * into saved;
 end if;
 insert into checkit_private.team_role_audit(actor_id,action,role_id,before_state,after_state)
 values(auth.uid(),case when target_role_id is null then 'create_role' else 'update_role' end,saved.id,to_jsonb(previous),to_jsonb(saved));
 return to_jsonb(saved);
exception when unique_violation then raise exception 'A role with this name already exists in this institution.' using errcode='23505';
end $$;

create or replace function public.assign_team_custom_role(target_profile_id uuid,target_role_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target public.profile; role_record checkit_private.team_roles; previous checkit_private.team_role_memberships;
begin
 perform public.require_mfa();
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 select * into target from public.profile where id=target_profile_id for update;
 perform checkit_private.assert_team_role_permission(target.assigned_institute::text,'team.roles.assign');
 perform checkit_private.assert_custom_role_member(target_profile_id);
 select * into role_record from checkit_private.team_roles where id=target_role_id and archived_at is null for share;
 if role_record.id is null or target.assigned_institute::text is distinct from role_record.institute_id
  or not role_record.permissions <@ checkit_private.team_permissions(auth.uid()) then
  raise exception 'Choose an institution role within your authority.' using errcode='42501'; end if;
 select * into previous from checkit_private.team_role_memberships where profile_id=target_profile_id;
 -- The public protected-level setter remains System Admin-only. This entry point
 -- can only set the compatibility member level after checking the live grants.
 update public.profile set role='field_operator' where id=target_profile_id returning * into target;
 insert into checkit_private.team_role_memberships(profile_id,institute_id,role_id) values(target_profile_id,role_record.institute_id,role_record.id)
  on conflict(profile_id) do update set institute_id=excluded.institute_id,role_id=excluded.role_id,updated_at=clock_timestamp();
 insert into checkit_private.team_role_audit(actor_id,action,role_id,target_id,before_state,after_state)
  values(auth.uid(),'assign_role',role_record.id,target_profile_id,to_jsonb(previous),jsonb_build_object('role_id',role_record.id));
 return to_jsonb(target)||jsonb_build_object('custom_role_id',role_record.id,'custom_role_name',role_record.name);
end $$;

create function checkit_private.delegated_team_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false) or not (checkit_private.team_permissions(actor.id) && array['team.roles.assign','team.roles.manage']::text[]) then
    raise exception 'Admin access required.' using errcode='42501'; end if;
  return jsonb_build_object('institutes',coalesce((select jsonb_agg(jsonb_build_object('id',i.institute_id,'name',i.full_name)
    order by i.full_name,i.institute_id) from public.institutes i where (actor.role='checkit_admin' or i.institute_id=actor.assigned_institute)
    and public.checkit_review_institute_visible(i.institute_id::text)),'[]'::jsonb),
    'locations',checkit_private.team_location_options(actor.id),
    'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'access_mode',coalesce(a.access_mode,'all'),
      'locations',coalesce(a.locations,'[]'::jsonb),'groups',coalesce(a.groups,'{}'::text[])))
      from public.profile p left join checkit_private.team_access a on a.profile_id=p.id
      where (actor.role='checkit_admin' or p.assigned_institute=actor.assigned_institute or (p.assigned_institute is null and a.institute_id=actor.assigned_institute::text))
        and (p.assigned_institute is not null or p.id in(select id from public.pending_team_account_removals()))
        and public.checkit_review_institute_visible(coalesce(p.assigned_institute::text,a.institute_id))),'[]'::jsonb),
    'can_grant_all',checkit_private.team_unrestricted(actor.id));
end $$;


create or replace function public.team_roles_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; permissions text[]; base jsonb; directory jsonb;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 permissions:=checkit_private.team_permissions(actor.id);
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or not 'analytics.read'=any(permissions) then
  raise exception 'Complete sign-in first.' using errcode='42501'; end if;
 if permissions && array['team.roles.assign','team.roles.manage']::text[] then
  base:=checkit_private.delegated_team_workspace();
 else
  base:=jsonb_build_object('institutes','[]'::jsonb,'locations','[]'::jsonb,'members',public.team_group_directory(),'can_grant_all',false);
 end if;
 directory:=public.team_role_directory();
 return base||jsonb_build_object('delegation_version',1,'actor_permissions',to_jsonb(permissions),
  'custom_roles',directory->'roles','role_assignments',directory->'assignments',
  'grantable_permissions',to_jsonb(permissions),
  'editable_role_ids',case when 'team.roles.manage'=any(permissions) then coalesce((select jsonb_agg(r.id) from checkit_private.team_roles r
    where r.archived_at is null and (actor.role='checkit_admin' or r.institute_id=actor.assigned_institute::text)
      and checkit_private.team_role_editable(r.id)),'[]'::jsonb) else '[]'::jsonb end);
end $$;

revoke all on function checkit_private.assert_delegated_role_plan(text,text,jsonb),checkit_private.assert_team_role_permission(text,text),checkit_private.delegated_team_workspace() from public,anon,authenticated;
revoke all on function public.team_roles_workspace(),public.assign_team_custom_role(uuid,uuid),public.save_team_role(uuid,text,text,text[],integer) from public,anon;
grant execute on function public.team_roles_workspace(),public.assign_team_custom_role(uuid,uuid),public.save_team_role(uuid,text,text,text[],integer) to authenticated;
notify pgrst,'reload schema';
commit;
$migration_source$]);
commit;
