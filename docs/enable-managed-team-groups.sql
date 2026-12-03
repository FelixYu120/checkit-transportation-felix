-- Apply once after the delegated-role prerequisite. Existing access is preserved.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:managed-team-groups-release',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261201030000') then raise exception 'Install delegated roles first.'; end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261201050000') then raise exception 'Managed groups are already installed. Do not reapply.'; end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='30s';
create table checkit_private.team_groups (
 id uuid primary key default gen_random_uuid(),
 institute_id text not null,
 name text not null check(length(btrim(name)) between 1 and 40 and name=btrim(name) and position(',' in name)=0),
 access_mode text not null check(access_mode in ('all','selected')),
 locations jsonb not null default '[]' check(jsonb_typeof(locations)='array'),
 scope_configured boolean not null default true,
 version integer not null default 1,
 archived_at timestamptz,
 updated_at timestamptz not null default clock_timestamp()
);
create unique index team_groups_active_name on checkit_private.team_groups(institute_id,lower(name)) where archived_at is null;
alter table checkit_private.team_groups enable row level security;
revoke all on checkit_private.team_groups from public,anon,authenticated;
create table checkit_private.team_group_audit (
 id bigint generated always as identity primary key, actor_id uuid, action text not null,
 group_id uuid, target_id uuid, before_state jsonb, after_state jsonb,
 created_at timestamptz not null default clock_timestamp()
);
alter table checkit_private.team_group_audit enable row level security;
revoke all on checkit_private.team_group_audit from public,anon,authenticated;
-- Case variants share one definition. Membership labels remain untouched until
-- an administrator explicitly configures the definition.
insert into checkit_private.team_groups(institute_id,name,access_mode,scope_configured)
 select institute_id,min(label),'selected',false from checkit_private.team_access a
 cross join lateral unnest(a.groups) label
 where label is not null and length(btrim(label)) between 1 and 40 and position(',' in label)=0
 group by institute_id,lower(label);
create index team_access_institute_groups on checkit_private.team_access using gin(groups);

create function checkit_private.assert_team_group_manager(destination text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin')
  or (actor.role is distinct from 'checkit_admin' and actor.assigned_institute::text is distinct from destination)
  or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'You cannot manage groups in this institution.' using errcode='42501'; end if;
end $$;

create function checkit_private.resolve_team_groups(destination text,labels text[],require_configured boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare chosen checkit_private.team_groups; label text; mode text:='selected'; places jsonb:='[]'; found_count integer:=0;
begin
 if labels is null or cardinality(labels)>10 or array_position(labels,null) is not null
  or cardinality(labels)<>(select count(distinct lower(x)) from unnest(labels) x) then
  raise exception 'Choose up to ten distinct groups.' using errcode='22023'; end if;
 foreach label in array labels loop
  select * into chosen from checkit_private.team_groups g where g.institute_id=destination and lower(g.name)=lower(label) and g.archived_at is null;
  if chosen.id is null or (require_configured and not chosen.scope_configured) then
   raise exception 'Configure every selected group in Manage groups first.' using errcode='22023'; end if;
  if not chosen.scope_configured then continue; end if;
  found_count:=found_count+1;
  if chosen.access_mode='all' then mode:='all'; end if;
  places:=places||chosen.locations;
 end loop;
 select coalesce(jsonb_agg(value order by value->>'kind',value->>'id'),'[]') into places from (select distinct value from jsonb_array_elements(places)) p;
 if mode='all' then places:='[]'; end if;
 return jsonb_build_object('access_mode',mode,'locations',places,'configured_count',found_count);
end $$;

create function checkit_private.assert_team_group_editable(target_group uuid)
returns void language plpgsql stable security definer set search_path='' as $$
declare item checkit_private.team_groups; member record;
begin
 select * into item from checkit_private.team_groups where id=target_group and archived_at is null;
 if item.id is null then raise exception 'Group is unavailable.' using errcode='42501'; end if;
 perform checkit_private.assert_team_group_manager(item.institute_id);
 if item.scope_configured then perform checkit_private.validate_team_access(item.institute_id,item.access_mode,item.locations,'{}'); end if;
 for member in select p.id from public.profile p join checkit_private.team_access a on a.profile_id=p.id
  where a.institute_id=item.institute_id and exists(select 1 from unnest(a.groups) x where lower(x)=lower(item.name)) loop
  perform checkit_private.assert_custom_role_member(member.id);
 end loop;
end $$;
create function checkit_private.team_group_editable(target_group uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$ begin
 perform checkit_private.assert_team_group_editable(target_group); return true;
exception when insufficient_privilege then return false; end $$;

alter function public.team_roles_workspace() rename to team_roles_workspace_without_groups;
alter function public.team_roles_workspace_without_groups() set schema checkit_private;
revoke all on function checkit_private.team_roles_workspace_without_groups() from public,anon,authenticated;
create function public.team_roles_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb; actor public.profile;
begin
 base:=checkit_private.team_roles_workspace_without_groups();
 select * into actor from public.profile where id=auth.uid();
 return base||jsonb_build_object('groups_version',1,'can_manage_groups',actor.role in ('admin','checkit_admin'),
  'group_catalog',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'institute_id',g.institute_id,'name',g.name,
   'access_mode',g.access_mode,'locations',g.locations,'scope_configured',g.scope_configured,'version',g.version,
   'assignable',g.scope_configured and (case when g.access_mode='all' then checkit_private.team_unrestricted(actor.id) else not exists(select 1 from jsonb_array_elements(g.locations) place where not checkit_private.team_can_delegate(actor.id,place)) end),
   'editable',checkit_private.team_group_editable(g.id)) order by g.name)
   from checkit_private.team_groups g where g.archived_at is null and actor.role in ('admin','checkit_admin')
    and (actor.role='checkit_admin' or g.institute_id=actor.assigned_institute::text)
    and public.checkit_review_institute_visible(g.institute_id)),'[]'::jsonb));
end $$;

create function public.save_team_group(target_group_id uuid,target_institute text,group_name text,access_mode text,locations jsonb,expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_groups; saved checkit_private.team_groups; member record; effective jsonb; labels text[];
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 perform checkit_private.assert_team_group_manager(target_institute);
 if group_name is null or length(btrim(group_name)) not between 1 and 40 or position(',' in group_name)>0 then
  raise exception 'Use a group name of 1–40 characters without commas.' using errcode='22023'; end if;
 perform checkit_private.validate_team_access(target_institute,access_mode,locations,'{}');
 if target_group_id is not null then
  select * into previous from checkit_private.team_groups where id=target_group_id for update;
  perform checkit_private.assert_team_group_editable(target_group_id);
  if previous.institute_id is distinct from target_institute then raise exception 'Groups cannot move between institutions.' using errcode='42501'; end if;
  if expected_version is distinct from previous.version then raise exception 'This group changed. Reload it before saving.' using errcode='40001'; end if;
  if exists(select 1 from checkit_private.team_invitation_requests r where r.institute_id=target_institute
   and exists(select 1 from unnest(r.groups) x where lower(x)=lower(previous.name)) and r.created_at>clock_timestamp()-interval '15 minutes') then
   raise exception 'Finish pending invitations before changing this group.' using errcode='23503'; end if;
  update checkit_private.team_groups g set name=btrim(group_name),access_mode=save_team_group.access_mode,locations=save_team_group.locations,
   scope_configured=true,version=g.version+1,updated_at=clock_timestamp() where g.id=target_group_id returning * into saved;
  for member in select * from checkit_private.team_access a where a.institute_id=target_institute
   and exists(select 1 from unnest(a.groups) x where lower(x)=lower(previous.name)) for update loop
   select array_agg(case when lower(x)=lower(previous.name) then saved.name else x end order by ord) into labels from unnest(member.groups) with ordinality t(x,ord);
   effective:=checkit_private.resolve_team_groups(target_institute,labels,false);
   -- Validate the combined scope too, never just the edited group's scope.
   perform checkit_private.validate_team_access(target_institute,effective->>'access_mode',effective->'locations','{}');
   update checkit_private.team_access a set groups=labels,access_mode=effective->>'access_mode',locations=effective->'locations',updated_at=clock_timestamp() where a.profile_id=member.profile_id;
  end loop;
 else
  insert into checkit_private.team_groups(institute_id,name,access_mode,locations) values(target_institute,btrim(group_name),access_mode,locations) returning * into saved;
 end if;
 insert into checkit_private.team_group_audit(actor_id,action,group_id,before_state,after_state)
 values(auth.uid(),case when target_group_id is null then 'create_group' else 'update_group' end,saved.id,to_jsonb(previous),to_jsonb(saved));
 return to_jsonb(saved)||jsonb_build_object('editable',true);
exception when unique_violation then raise exception 'A group with this name already exists in this institution.' using errcode='23505';
end $$;

create function public.archive_team_group(target_group_id uuid,expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_groups;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 select * into previous from checkit_private.team_groups where id=target_group_id for update;
 perform checkit_private.assert_team_group_editable(target_group_id);
 if expected_version is distinct from previous.version then raise exception 'This group changed. Reload it before deleting.' using errcode='40001'; end if;
 if exists(select 1 from checkit_private.team_access a where a.institute_id=previous.institute_id and exists(select 1 from unnest(a.groups) x where lower(x)=lower(previous.name)))
  or exists(select 1 from checkit_private.team_invitation_requests r where r.institute_id=previous.institute_id and exists(select 1 from unnest(r.groups) x where lower(x)=lower(previous.name)) and r.created_at>clock_timestamp()-interval '15 minutes') then
  raise exception 'Reassign members and finish pending invitations before deleting this group.' using errcode='23503'; end if;
 update checkit_private.team_groups set archived_at=clock_timestamp(),version=version+1 where id=target_group_id;
 insert into checkit_private.team_group_audit(actor_id,action,group_id,before_state) values(auth.uid(),'archive_group',target_group_id,to_jsonb(previous));
 return jsonb_build_object('id',target_group_id,'archived',true);
end $$;

create function public.update_team_member_groups(target_profile_id uuid,groups text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare target public.profile; effective jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 select * into target from public.profile where id=target_profile_id for update;
 perform checkit_private.assert_team_group_manager(target.assigned_institute::text);
 perform checkit_private.assert_custom_role_member(target.id);
 if target.role='checkit_admin' then raise exception 'System Admin access cannot be assigned through groups.' using errcode='42501'; end if;
 effective:=checkit_private.resolve_team_groups(target.assigned_institute::text,groups);
 if cardinality(groups)>0 then perform checkit_private.validate_team_access(target.assigned_institute::text,effective->>'access_mode',effective->'locations',groups); end if;
 insert into checkit_private.team_access(profile_id,institute_id,access_mode,locations,groups)
 values(target.id,target.assigned_institute::text,effective->>'access_mode',effective->'locations',groups)
 on conflict(profile_id) do update set institute_id=excluded.institute_id,access_mode=excluded.access_mode,locations=excluded.locations,groups=excluded.groups,updated_at=clock_timestamp();
 insert into checkit_private.team_group_audit(actor_id,action,target_id,after_state) values(auth.uid(),'assign_groups',target.id,jsonb_build_object('groups',groups,'scope',effective));
 return jsonb_build_object('id',target.id,'access_mode',effective->>'access_mode','locations',effective->'locations','groups',groups);
end $$;

alter function public.update_team_member_access(uuid,text,jsonb,text[]) rename to update_team_member_access_without_groups;
alter function public.update_team_member_access_without_groups(uuid,text,jsonb,text[]) set schema checkit_private;
revoke all on function checkit_private.update_team_member_access_without_groups(uuid,text,jsonb,text[]) from public,anon,authenticated;
create function public.update_team_member_access(target_profile_id uuid,access_mode text,locations jsonb,groups text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare effective jsonb;
begin
 if cardinality(groups)>0 then
  if not exists(select 1 from public.profile where id=auth.uid() and role='checkit_admin') then raise exception 'Use the group membership control.' using errcode='42501'; end if;
  return public.update_team_member_groups(target_profile_id,groups);
 end if;
 -- Removing a member's last group revokes its scope; direct access can then be
 -- granted explicitly through the existing protected location control.
 if access_mode='selected' and locations='[]'::jsonb then return public.update_team_member_groups(target_profile_id,groups); end if;
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 return checkit_private.update_team_member_access_without_groups(target_profile_id,access_mode,locations,groups);
end $$;

alter function public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid,uuid) rename to reserve_team_invitation_without_groups;
alter function public.reserve_team_invitation_without_groups(text,text,text,text,jsonb,text[],uuid,uuid) set schema checkit_private;
revoke all on function checkit_private.reserve_team_invitation_without_groups(text,text,text,text,jsonb,text[],uuid,uuid) from public,anon,authenticated;
create function public.reserve_team_invitation(invite_email text,invite_role text,target_institute text,access_mode text default 'all',locations jsonb default '[]',groups text[] default '{}',resend_profile_id uuid default null,custom_role_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare effective jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 if resend_profile_id is null and cardinality(groups)>0 and exists(select 1 from public.profile where id=auth.uid() and role='checkit_admin') then
  if invite_role='checkit_admin' then raise exception 'System Admins cannot receive group location access.' using errcode='22023'; end if;
  effective:=checkit_private.resolve_team_groups(target_institute,groups);
  access_mode:=effective->>'access_mode'; locations:=effective->'locations';
 end if;
 return checkit_private.reserve_team_invitation_without_groups(invite_email,invite_role,target_institute,access_mode,locations,groups,resend_profile_id,custom_role_id);
end $$;

-- Deleting an assigned role requires an explicit replacement and assignment
-- authority. Protected levels never appear in the reusable-role table.
create function public.delete_team_role(target_role_id uuid,expected_version integer,replacement_role_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_roles; member record; total integer:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 select * into previous from checkit_private.team_roles where id=target_role_id for update;
 perform checkit_private.assert_role_manageable(target_role_id);
 if expected_version is distinct from previous.version then raise exception 'This role changed. Reload it before deleting.' using errcode='40001'; end if;
 if replacement_role_id=target_role_id then raise exception 'Choose a different replacement role.' using errcode='22023'; end if;
 if exists(select 1 from checkit_private.team_invitation_requests where custom_role_id=target_role_id and created_at>clock_timestamp()-interval '15 minutes') then
  raise exception 'Finish pending invitations before deleting this role.' using errcode='23503'; end if;
 for member in select profile_id from checkit_private.team_role_memberships where role_id=target_role_id loop
  if replacement_role_id is null then raise exception 'Choose a replacement role for assigned members.' using errcode='23503'; end if;
  perform public.assign_team_custom_role(member.profile_id,replacement_role_id);
  total:=total+1;
 end loop;
 perform public.archive_team_role(target_role_id,expected_version);
 return jsonb_build_object('id',target_role_id,'archived',true,'replacement_role_id',replacement_role_id,'reassigned_count',total);
end $$;

do $$ declare item record; begin
 for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='checkit_private' and p.proname in
 ('assert_team_group_manager','resolve_team_groups','assert_team_group_editable','team_group_editable') loop
 execute format('revoke all on function %s from public,anon,authenticated',item.signature);
 end loop;
end $$;
revoke all on function public.team_roles_workspace(),public.save_team_group(uuid,text,text,text,jsonb,integer),public.archive_team_group(uuid,integer),public.update_team_member_groups(uuid,text[]),public.update_team_member_access(uuid,text,jsonb,text[]),public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid,uuid),public.delete_team_role(uuid,integer,uuid) from public,anon;
grant execute on function public.team_roles_workspace(),public.save_team_group(uuid,text,text,text,jsonb,integer),public.archive_team_group(uuid,integer),public.update_team_member_groups(uuid,text[]),public.update_team_member_access(uuid,text,jsonb,text[]),public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid,uuid),public.delete_team_role(uuid,integer,uuid) to authenticated;
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261201050000','managed_team_groups',array[$source$-- Institution group definitions materialize their location scope in team_access.
-- Existing labels become unconfigured groups; rollout changes no existing grants.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create table checkit_private.team_groups (
 id uuid primary key default gen_random_uuid(),
 institute_id text not null,
 name text not null check(length(btrim(name)) between 1 and 40 and name=btrim(name) and position(',' in name)=0),
 access_mode text not null check(access_mode in ('all','selected')),
 locations jsonb not null default '[]' check(jsonb_typeof(locations)='array'),
 scope_configured boolean not null default true,
 version integer not null default 1,
 archived_at timestamptz,
 updated_at timestamptz not null default clock_timestamp()
);
create unique index team_groups_active_name on checkit_private.team_groups(institute_id,lower(name)) where archived_at is null;
alter table checkit_private.team_groups enable row level security;
revoke all on checkit_private.team_groups from public,anon,authenticated;
create table checkit_private.team_group_audit (
 id bigint generated always as identity primary key, actor_id uuid, action text not null,
 group_id uuid, target_id uuid, before_state jsonb, after_state jsonb,
 created_at timestamptz not null default clock_timestamp()
);
alter table checkit_private.team_group_audit enable row level security;
revoke all on checkit_private.team_group_audit from public,anon,authenticated;
-- Case variants share one definition. Membership labels remain untouched until
-- an administrator explicitly configures the definition.
insert into checkit_private.team_groups(institute_id,name,access_mode,scope_configured)
 select institute_id,min(label),'selected',false from checkit_private.team_access a
 cross join lateral unnest(a.groups) label
 where label is not null and length(btrim(label)) between 1 and 40 and position(',' in label)=0
 group by institute_id,lower(label);
create index team_access_institute_groups on checkit_private.team_access using gin(groups);

create function checkit_private.assert_team_group_manager(destination text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin')
  or (actor.role is distinct from 'checkit_admin' and actor.assigned_institute::text is distinct from destination)
  or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'You cannot manage groups in this institution.' using errcode='42501'; end if;
end $$;

create function checkit_private.resolve_team_groups(destination text,labels text[],require_configured boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare chosen checkit_private.team_groups; label text; mode text:='selected'; places jsonb:='[]'; found_count integer:=0;
begin
 if labels is null or cardinality(labels)>10 or array_position(labels,null) is not null
  or cardinality(labels)<>(select count(distinct lower(x)) from unnest(labels) x) then
  raise exception 'Choose up to ten distinct groups.' using errcode='22023'; end if;
 foreach label in array labels loop
  select * into chosen from checkit_private.team_groups g where g.institute_id=destination and lower(g.name)=lower(label) and g.archived_at is null;
  if chosen.id is null or (require_configured and not chosen.scope_configured) then
   raise exception 'Configure every selected group in Manage groups first.' using errcode='22023'; end if;
  if not chosen.scope_configured then continue; end if;
  found_count:=found_count+1;
  if chosen.access_mode='all' then mode:='all'; end if;
  places:=places||chosen.locations;
 end loop;
 select coalesce(jsonb_agg(value order by value->>'kind',value->>'id'),'[]') into places from (select distinct value from jsonb_array_elements(places)) p;
 if mode='all' then places:='[]'; end if;
 return jsonb_build_object('access_mode',mode,'locations',places,'configured_count',found_count);
end $$;

create function checkit_private.assert_team_group_editable(target_group uuid)
returns void language plpgsql stable security definer set search_path='' as $$
declare item checkit_private.team_groups; member record;
begin
 select * into item from checkit_private.team_groups where id=target_group and archived_at is null;
 if item.id is null then raise exception 'Group is unavailable.' using errcode='42501'; end if;
 perform checkit_private.assert_team_group_manager(item.institute_id);
 if item.scope_configured then perform checkit_private.validate_team_access(item.institute_id,item.access_mode,item.locations,'{}'); end if;
 for member in select p.id from public.profile p join checkit_private.team_access a on a.profile_id=p.id
  where a.institute_id=item.institute_id and exists(select 1 from unnest(a.groups) x where lower(x)=lower(item.name)) loop
  perform checkit_private.assert_custom_role_member(member.id);
 end loop;
end $$;
create function checkit_private.team_group_editable(target_group uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$ begin
 perform checkit_private.assert_team_group_editable(target_group); return true;
exception when insufficient_privilege then return false; end $$;

alter function public.team_roles_workspace() rename to team_roles_workspace_without_groups;
alter function public.team_roles_workspace_without_groups() set schema checkit_private;
revoke all on function checkit_private.team_roles_workspace_without_groups() from public,anon,authenticated;
create function public.team_roles_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb; actor public.profile;
begin
 base:=checkit_private.team_roles_workspace_without_groups();
 select * into actor from public.profile where id=auth.uid();
 return base||jsonb_build_object('groups_version',1,'can_manage_groups',actor.role in ('admin','checkit_admin'),
  'group_catalog',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'institute_id',g.institute_id,'name',g.name,
   'access_mode',g.access_mode,'locations',g.locations,'scope_configured',g.scope_configured,'version',g.version,
   'assignable',g.scope_configured and (case when g.access_mode='all' then checkit_private.team_unrestricted(actor.id) else not exists(select 1 from jsonb_array_elements(g.locations) place where not checkit_private.team_can_delegate(actor.id,place)) end),
   'editable',checkit_private.team_group_editable(g.id)) order by g.name)
   from checkit_private.team_groups g where g.archived_at is null and actor.role in ('admin','checkit_admin')
    and (actor.role='checkit_admin' or g.institute_id=actor.assigned_institute::text)
    and public.checkit_review_institute_visible(g.institute_id)),'[]'::jsonb));
end $$;

create function public.save_team_group(target_group_id uuid,target_institute text,group_name text,access_mode text,locations jsonb,expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_groups; saved checkit_private.team_groups; member record; effective jsonb; labels text[];
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 perform checkit_private.assert_team_group_manager(target_institute);
 if group_name is null or length(btrim(group_name)) not between 1 and 40 or position(',' in group_name)>0 then
  raise exception 'Use a group name of 1–40 characters without commas.' using errcode='22023'; end if;
 perform checkit_private.validate_team_access(target_institute,access_mode,locations,'{}');
 if target_group_id is not null then
  select * into previous from checkit_private.team_groups where id=target_group_id for update;
  perform checkit_private.assert_team_group_editable(target_group_id);
  if previous.institute_id is distinct from target_institute then raise exception 'Groups cannot move between institutions.' using errcode='42501'; end if;
  if expected_version is distinct from previous.version then raise exception 'This group changed. Reload it before saving.' using errcode='40001'; end if;
  if exists(select 1 from checkit_private.team_invitation_requests r where r.institute_id=target_institute
   and exists(select 1 from unnest(r.groups) x where lower(x)=lower(previous.name)) and r.created_at>clock_timestamp()-interval '15 minutes') then
   raise exception 'Finish pending invitations before changing this group.' using errcode='23503'; end if;
  update checkit_private.team_groups g set name=btrim(group_name),access_mode=save_team_group.access_mode,locations=save_team_group.locations,
   scope_configured=true,version=g.version+1,updated_at=clock_timestamp() where g.id=target_group_id returning * into saved;
  for member in select * from checkit_private.team_access a where a.institute_id=target_institute
   and exists(select 1 from unnest(a.groups) x where lower(x)=lower(previous.name)) for update loop
   select array_agg(case when lower(x)=lower(previous.name) then saved.name else x end order by ord) into labels from unnest(member.groups) with ordinality t(x,ord);
   effective:=checkit_private.resolve_team_groups(target_institute,labels,false);
   -- Validate the combined scope too, never just the edited group's scope.
   perform checkit_private.validate_team_access(target_institute,effective->>'access_mode',effective->'locations','{}');
   update checkit_private.team_access a set groups=labels,access_mode=effective->>'access_mode',locations=effective->'locations',updated_at=clock_timestamp() where a.profile_id=member.profile_id;
  end loop;
 else
  insert into checkit_private.team_groups(institute_id,name,access_mode,locations) values(target_institute,btrim(group_name),access_mode,locations) returning * into saved;
 end if;
 insert into checkit_private.team_group_audit(actor_id,action,group_id,before_state,after_state)
 values(auth.uid(),case when target_group_id is null then 'create_group' else 'update_group' end,saved.id,to_jsonb(previous),to_jsonb(saved));
 return to_jsonb(saved)||jsonb_build_object('editable',true);
exception when unique_violation then raise exception 'A group with this name already exists in this institution.' using errcode='23505';
end $$;

create function public.archive_team_group(target_group_id uuid,expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_groups;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 select * into previous from checkit_private.team_groups where id=target_group_id for update;
 perform checkit_private.assert_team_group_editable(target_group_id);
 if expected_version is distinct from previous.version then raise exception 'This group changed. Reload it before deleting.' using errcode='40001'; end if;
 if exists(select 1 from checkit_private.team_access a where a.institute_id=previous.institute_id and exists(select 1 from unnest(a.groups) x where lower(x)=lower(previous.name)))
  or exists(select 1 from checkit_private.team_invitation_requests r where r.institute_id=previous.institute_id and exists(select 1 from unnest(r.groups) x where lower(x)=lower(previous.name)) and r.created_at>clock_timestamp()-interval '15 minutes') then
  raise exception 'Reassign members and finish pending invitations before deleting this group.' using errcode='23503'; end if;
 update checkit_private.team_groups set archived_at=clock_timestamp(),version=version+1 where id=target_group_id;
 insert into checkit_private.team_group_audit(actor_id,action,group_id,before_state) values(auth.uid(),'archive_group',target_group_id,to_jsonb(previous));
 return jsonb_build_object('id',target_group_id,'archived',true);
end $$;

create function public.update_team_member_groups(target_profile_id uuid,groups text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare target public.profile; effective jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 select * into target from public.profile where id=target_profile_id for update;
 perform checkit_private.assert_team_group_manager(target.assigned_institute::text);
 perform checkit_private.assert_custom_role_member(target.id);
 if target.role='checkit_admin' then raise exception 'System Admin access cannot be assigned through groups.' using errcode='42501'; end if;
 effective:=checkit_private.resolve_team_groups(target.assigned_institute::text,groups);
 if cardinality(groups)>0 then perform checkit_private.validate_team_access(target.assigned_institute::text,effective->>'access_mode',effective->'locations',groups); end if;
 insert into checkit_private.team_access(profile_id,institute_id,access_mode,locations,groups)
 values(target.id,target.assigned_institute::text,effective->>'access_mode',effective->'locations',groups)
 on conflict(profile_id) do update set institute_id=excluded.institute_id,access_mode=excluded.access_mode,locations=excluded.locations,groups=excluded.groups,updated_at=clock_timestamp();
 insert into checkit_private.team_group_audit(actor_id,action,target_id,after_state) values(auth.uid(),'assign_groups',target.id,jsonb_build_object('groups',groups,'scope',effective));
 return jsonb_build_object('id',target.id,'access_mode',effective->>'access_mode','locations',effective->'locations','groups',groups);
end $$;

alter function public.update_team_member_access(uuid,text,jsonb,text[]) rename to update_team_member_access_without_groups;
alter function public.update_team_member_access_without_groups(uuid,text,jsonb,text[]) set schema checkit_private;
revoke all on function checkit_private.update_team_member_access_without_groups(uuid,text,jsonb,text[]) from public,anon,authenticated;
create function public.update_team_member_access(target_profile_id uuid,access_mode text,locations jsonb,groups text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare effective jsonb;
begin
 if cardinality(groups)>0 then
  if not exists(select 1 from public.profile where id=auth.uid() and role='checkit_admin') then raise exception 'Use the group membership control.' using errcode='42501'; end if;
  return public.update_team_member_groups(target_profile_id,groups);
 end if;
 -- Removing a member's last group revokes its scope; direct access can then be
 -- granted explicitly through the existing protected location control.
 if access_mode='selected' and locations='[]'::jsonb then return public.update_team_member_groups(target_profile_id,groups); end if;
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 return checkit_private.update_team_member_access_without_groups(target_profile_id,access_mode,locations,groups);
end $$;

alter function public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid,uuid) rename to reserve_team_invitation_without_groups;
alter function public.reserve_team_invitation_without_groups(text,text,text,text,jsonb,text[],uuid,uuid) set schema checkit_private;
revoke all on function checkit_private.reserve_team_invitation_without_groups(text,text,text,text,jsonb,text[],uuid,uuid) from public,anon,authenticated;
create function public.reserve_team_invitation(invite_email text,invite_role text,target_institute text,access_mode text default 'all',locations jsonb default '[]',groups text[] default '{}',resend_profile_id uuid default null,custom_role_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare effective jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-groups',0));
 if resend_profile_id is null and cardinality(groups)>0 and exists(select 1 from public.profile where id=auth.uid() and role='checkit_admin') then
  if invite_role='checkit_admin' then raise exception 'System Admins cannot receive group location access.' using errcode='22023'; end if;
  effective:=checkit_private.resolve_team_groups(target_institute,groups);
  access_mode:=effective->>'access_mode'; locations:=effective->'locations';
 end if;
 return checkit_private.reserve_team_invitation_without_groups(invite_email,invite_role,target_institute,access_mode,locations,groups,resend_profile_id,custom_role_id);
end $$;

-- Deleting an assigned role requires an explicit replacement and assignment
-- authority. Protected levels never appear in the reusable-role table.
create function public.delete_team_role(target_role_id uuid,expected_version integer,replacement_role_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_roles; member record; total integer:=0;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 select * into previous from checkit_private.team_roles where id=target_role_id for update;
 perform checkit_private.assert_role_manageable(target_role_id);
 if expected_version is distinct from previous.version then raise exception 'This role changed. Reload it before deleting.' using errcode='40001'; end if;
 if replacement_role_id=target_role_id then raise exception 'Choose a different replacement role.' using errcode='22023'; end if;
 if exists(select 1 from checkit_private.team_invitation_requests where custom_role_id=target_role_id and created_at>clock_timestamp()-interval '15 minutes') then
  raise exception 'Finish pending invitations before deleting this role.' using errcode='23503'; end if;
 for member in select profile_id from checkit_private.team_role_memberships where role_id=target_role_id loop
  if replacement_role_id is null then raise exception 'Choose a replacement role for assigned members.' using errcode='23503'; end if;
  perform public.assign_team_custom_role(member.profile_id,replacement_role_id);
  total:=total+1;
 end loop;
 perform public.archive_team_role(target_role_id,expected_version);
 return jsonb_build_object('id',target_role_id,'archived',true,'replacement_role_id',replacement_role_id,'reassigned_count',total);
end $$;

do $$ declare item record; begin
 for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='checkit_private' and p.proname in
 ('assert_team_group_manager','resolve_team_groups','assert_team_group_editable','team_group_editable') loop
 execute format('revoke all on function %s from public,anon,authenticated',item.signature);
 end loop;
end $$;
revoke all on function public.team_roles_workspace(),public.save_team_group(uuid,text,text,text,jsonb,integer),public.archive_team_group(uuid,integer),public.update_team_member_groups(uuid,text[]),public.update_team_member_access(uuid,text,jsonb,text[]),public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid,uuid),public.delete_team_role(uuid,integer,uuid) from public,anon;
grant execute on function public.team_roles_workspace(),public.save_team_group(uuid,text,text,text,jsonb,integer),public.archive_team_group(uuid,integer),public.update_team_member_groups(uuid,text[]),public.update_team_member_access(uuid,text,jsonb,text[]),public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid,uuid),public.delete_team_role(uuid,integer,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
$source$]);
commit;
