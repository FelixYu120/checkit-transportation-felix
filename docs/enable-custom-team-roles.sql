-- Coordinated custom-role rollout only: deploy the matching website, invite
-- backend, AI service and Occupancy provisioning service with this database.
-- Existing account roles and scopes are not changed by this installer.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
select pg_advisory_xact_lock(hashtextextended('checkit:custom-role-release',0));
do $preflight$ begin
 if to_regclass('checkit_private.team_access') is null
   or to_regprocedure('public.team_workspace()') is null
   or to_regprocedure('public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid)') is null
   or not exists(select 1 from supabase_migrations.schema_migrations where version='20261130100000') then
  raise exception 'Install and record the matching platform team-management prerequisites first.'; end if;
 if to_regclass('checkit_private.team_roles') is not null
   or exists(select 1 from supabase_migrations.schema_migrations where version='20261201010000') then
  raise exception 'Custom roles are already installed or partially present. Review before applying this bundle.'; end if;
end $preflight$;
-- Reusable institution roles below the two protected administrative levels.
-- Requires the matching platform's team-management migration; no live account
-- role or scope is changed by installing this migration.
set local lock_timeout='5s';
set local statement_timeout='30s';
create table checkit_private.team_roles (
 id uuid primary key default gen_random_uuid(), institute_id text not null,
 name text not null check(length(name) between 2 and 60 and name=btrim(name)),
 permissions text[] not null, version integer not null default 1,
 archived_at timestamptz, created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(), unique(id,institute_id),
 check (permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use']::text[]
   and 'analytics.read'=any(permissions) and cardinality(permissions)<=5 and array_ndims(permissions)=1)
);
create unique index team_role_names on checkit_private.team_roles(institute_id,lower(name)) where archived_at is null;
create table checkit_private.team_role_memberships (
 profile_id uuid primary key references public.profile(id) on delete cascade,
 institute_id text not null, role_id uuid not null,
 foreign key(role_id,institute_id) references checkit_private.team_roles(id,institute_id),
 updated_at timestamptz not null default clock_timestamp()
);
create index on checkit_private.team_role_memberships(role_id);
create table checkit_private.team_role_audit (
 id bigint generated always as identity primary key, actor_id uuid not null,
 action text not null, role_id uuid, target_id uuid, before_state jsonb, after_state jsonb,
 created_at timestamptz not null default clock_timestamp()
);
alter table checkit_private.team_roles enable row level security;
alter table checkit_private.team_role_memberships enable row level security;
alter table checkit_private.team_role_audit enable row level security;
revoke all on checkit_private.team_roles,checkit_private.team_role_memberships,checkit_private.team_role_audit from public,anon,authenticated;
alter table checkit_private.team_invitation_requests add column custom_role_id uuid references checkit_private.team_roles(id), add column invited_role text;

create function checkit_private.team_permissions(subject uuid)
returns text[] language sql stable security definer set search_path='' as $$
 select coalesce((select case when m.profile_id is not null then
    case when r.archived_at is null and r.institute_id=p.assigned_institute::text and p.role in ('viewer','field_operator') then r.permissions else '{}'::text[] end
   when p.role in ('admin','checkit_admin','field_operator','checkit_field_operator') then
    array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use']::text[]
   when p.role in ('viewer','user') and p.assigned_institute is not null then array['analytics.read','reports.manage']::text[]
   else '{}'::text[] end
  from public.profile p left join checkit_private.team_role_memberships m on m.profile_id=p.id
  left join checkit_private.team_roles r on r.id=m.role_id where p.id=subject),'{}'::text[]);
$$;
create function public.team_has_permission(permission text)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(public.portal_account_ready(),false) and permission=any(checkit_private.team_permissions(auth.uid()));
$$;
create function public.team_permission_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.require_mfa();
 if not coalesce(public.portal_account_ready(),false) then raise exception 'Complete sign-in first.' using errcode='42501'; end if;
 return jsonb_build_object('custom_role_id',(select role_id from checkit_private.team_role_memberships where profile_id=auth.uid()),
   'permissions',to_jsonb(checkit_private.team_permissions(auth.uid())));
end $$;

create function checkit_private.assert_role_institute(destination text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or actor.role::text is distinct from 'checkit_admin'
   or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'Only System Admins can manage custom roles.' using errcode='42501'; end if;
end $$;
create function checkit_private.assert_role_manageable(target_role uuid)
returns void language plpgsql security definer set search_path='' as $$
declare record checkit_private.team_roles; member record; request record;
begin
 select * into record from checkit_private.team_roles where id=target_role and archived_at is null;
 if record.id is null then raise exception 'Role is unavailable.' using errcode='42501'; end if;
 perform checkit_private.assert_role_institute(record.institute_id);
 if checkit_private.team_unrestricted(auth.uid()) then return; end if;
 for member in select profile_id from checkit_private.team_role_memberships where role_id=target_role loop
  perform checkit_private.assert_team_member_scope(member.profile_id,true);
 end loop;
 for request in select * from checkit_private.team_invitation_requests where custom_role_id=target_role and created_at>clock_timestamp()-interval '15 minutes' loop
  perform checkit_private.validate_team_access(request.institute_id,request.access_mode,request.locations,request.groups);
 end loop;
end $$;
-- Regular Admins have invite-only Teams authority. System Admins own member,
-- custom-role and scope changes; never broaden the shared management guard.
do $$ declare definition text; original text; begin
 original:=pg_get_functiondef('checkit_private.assert_team_member_scope(uuid,boolean)'::regprocedure);
 definition:=regexp_replace(original,'^[ \t]*BEGIN\M',E'BEGIN\n  perform public.require_mfa();\n  if not exists(select 1 from public.profile p where p.id=auth.uid() and p.role=''checkit_admin'') then raise exception ''Only System Admins can manage members and scope.'' using errcode=''42501''; end if;','in');
 if definition=original then raise exception 'Review the member-management guard before release.'; end if;
 execute definition;
end $$;
create function checkit_private.admin_invitation_scope_allowed(actor_id uuid,destination text,mode text,places jsonb)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile p where p.id=actor_id and p.role='admin'
   and p.assigned_institute::text=destination and checkit_private.team_permissions(p.id) @> array['analytics.read']::text[]
   and (case when mode='all' then checkit_private.team_unrestricted(p.id)
    when mode='selected' and jsonb_typeof(places)='array' and jsonb_array_length(places)>0 then
      not exists(select 1 from jsonb_array_elements(places) place where
        not checkit_private.team_location_valid(destination,place) or not checkit_private.team_can_delegate(p.id,place))
    else false end));
$$;
create function checkit_private.admin_invite_target_allowed(actor_id uuid,target_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile p left join checkit_private.team_access a on a.profile_id=p.id
   where p.id=target_id and p.id<>actor_id and p.role='admin'
   and (a.profile_id is null or a.institute_id=p.assigned_institute::text)
   and checkit_private.admin_invitation_scope_allowed(actor_id,p.assigned_institute::text,coalesce(a.access_mode,'all'),coalesce(a.locations,'[]'::jsonb)));
$$;
-- Preserve the existing completed-account/removal/password checks in the
-- service-only delivery guard, replacing only its regular-Admin target rule.
do $$ declare definition text; original text; begin
 original:=pg_get_functiondef('public.authorize_invitation_delivery(uuid,uuid)'::regprocedure);
 definition:=regexp_replace(original,$match$if actor.role='admin' and \(actor.assigned_institute is distinct from target.assigned_institute\s+or target.role not in \('viewer','user','field_operator'\)\) then$match$,
  'if actor.role=''admin'' and not checkit_private.admin_invite_target_allowed(actor.id,target.id) then','i');
 if definition=original then raise exception 'Review the regular-Admin invitation delivery guard before release.'; end if;
 execute definition;
end $$;

create function public.save_team_role(target_role_id uuid,target_institute text,role_name text,role_permissions text[],expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_roles; saved checkit_private.team_roles; permission text;
begin
 perform checkit_private.assert_role_institute(target_institute);
 if role_name is null or length(btrim(role_name)) not between 2 and 60
   or regexp_replace(lower(btrim(role_name)),'[[:space:]_-]+','','g') in ('admin','systemadmin','checkitadmin','institutionadmin','regularadmin')
   or role_permissions is null or not role_permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use']::text[]
   or not 'analytics.read'=any(role_permissions) or cardinality(role_permissions)>5 or array_ndims(role_permissions) is distinct from 1 then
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
create function public.archive_team_role(target_role_id uuid,expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_roles;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 select * into previous from checkit_private.team_roles where id=target_role_id for update;
 perform checkit_private.assert_role_manageable(target_role_id);
 if expected_version is distinct from previous.version then raise exception 'This role changed. Reload it before deleting.' using errcode='40001'; end if;
 if exists(select 1 from checkit_private.team_role_memberships where role_id=target_role_id)
   or exists(select 1 from checkit_private.team_invitation_requests where custom_role_id=target_role_id and created_at>clock_timestamp()-interval '15 minutes') then
  raise exception 'Reassign members and finish pending invitations before deleting this role.' using errcode='23503'; end if;
 update checkit_private.team_roles set archived_at=clock_timestamp(),version=version+1 where id=target_role_id;
 insert into checkit_private.team_role_audit(actor_id,action,role_id,before_state) values(auth.uid(),'archive_role',target_role_id,to_jsonb(previous));
 return jsonb_build_object('id',target_role_id,'archived',true);
end $$;

-- Preserve the existing self/role/removal safeguards. Retire raw legacy role
-- choices from the public setter; only the checked custom-role assignment can
-- use the private legacy setter for its internal member role.
alter function public.update_team_member_role(uuid,text) set schema checkit_private;
alter function checkit_private.update_team_member_role(uuid,text) rename to base_update_team_member_role;
revoke all on function checkit_private.base_update_team_member_role(uuid,text) from public,anon,authenticated;
create function public.update_team_member_role(target_profile_id uuid,new_role text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if new_role is null or new_role not in ('admin','checkit_admin') then raise exception 'Choose a reusable custom role for this member.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 result:=checkit_private.base_update_team_member_role(target_profile_id,new_role);
 delete from checkit_private.team_role_memberships where profile_id=target_profile_id;
 insert into checkit_private.team_role_audit(actor_id,action,target_id,after_state) values(auth.uid(),'set_admin_level',target_profile_id,result);
 return result;
end $$;
create function public.assign_team_custom_role(target_profile_id uuid,target_role_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target public.profile; role_record checkit_private.team_roles; previous checkit_private.team_role_memberships; result jsonb;
begin
 perform public.require_mfa();
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform checkit_private.assert_team_member_scope(target_profile_id);
 select * into target from public.profile where id=target_profile_id for update;
 select * into role_record from checkit_private.team_roles where id=target_role_id and archived_at is null for share;
 perform checkit_private.assert_role_institute(role_record.institute_id);
 if role_record.id is null or target.assigned_institute::text is distinct from role_record.institute_id then
  raise exception 'Choose a role in this member’s institution.' using errcode='42501'; end if;
 select * into previous from checkit_private.team_role_memberships where profile_id=target_profile_id;
 result:=checkit_private.base_update_team_member_role(target_profile_id,'field_operator');
 insert into checkit_private.team_role_memberships(profile_id,institute_id,role_id) values(target_profile_id,role_record.institute_id,role_record.id)
  on conflict(profile_id) do update set institute_id=excluded.institute_id,role_id=excluded.role_id,updated_at=clock_timestamp();
 insert into checkit_private.team_role_audit(actor_id,action,role_id,target_id,before_state,after_state)
  values(auth.uid(),'assign_role',role_record.id,target_profile_id,to_jsonb(previous),jsonb_build_object('role_id',role_record.id));
 return result||jsonb_build_object('custom_role_id',role_record.id,'custom_role_name',role_record.name);
end $$;

create function public.team_role_directory()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or not 'analytics.read'=any(checkit_private.team_permissions(actor.id)) then
  raise exception 'Active membership is required.' using errcode='42501'; end if;
 return jsonb_build_object('roles',coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('member_count',(select count(*) from checkit_private.team_role_memberships m where m.role_id=r.id)) order by r.name)
   from checkit_private.team_roles r where r.archived_at is null and (actor.role='checkit_admin' or r.institute_id=actor.assigned_institute::text)
   and public.checkit_review_institute_visible(r.institute_id)),'[]'::jsonb),
  'assignments',coalesce((select jsonb_agg(jsonb_build_object('id',m.profile_id,'custom_role_id',m.role_id,'custom_role_name',r.name))
   from checkit_private.team_role_memberships m join checkit_private.team_roles r on r.id=m.role_id join public.profile p on p.id=m.profile_id
   where (actor.role='checkit_admin' or m.institute_id=actor.assigned_institute::text) and p.assigned_institute::text=m.institute_id
   and public.checkit_review_institute_visible(m.institute_id)),'[]'::jsonb));
end $$;
create function public.team_roles_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb; directory jsonb;
begin
 base:=public.team_workspace();
 directory:=public.team_role_directory();
 return base||jsonb_build_object('custom_roles',directory->'roles','role_assignments',directory->'assignments');
end $$;

-- New plans retain an immutable role ID alongside their per-person location
-- scope. The caller cannot substitute role metadata or alter scope on resend.
alter function public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) set schema checkit_private;
alter function checkit_private.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) rename to base_reserve_team_invitation;
revoke all on function checkit_private.base_reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) from public,anon,authenticated;
create function public.reserve_team_invitation(invite_email text,invite_role text,target_institute text,
 access_mode text default 'all',locations jsonb default '[]',groups text[] default '{}',resend_profile_id uuid default null,custom_role_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.profile; target public.profile; chosen checkit_private.team_roles;
 existing checkit_private.team_access; own_grant checkit_private.team_access; request_id uuid; hashed text;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin') then
  raise exception 'Admin access required.' using errcode='42501'; end if;
 if invite_email is null or length(invite_email)>254 or invite_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
   or lower(btrim(invite_email))=lower(actor.email::text) then
  raise exception 'Enter another member’s valid email address.' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 if actor.role='admin' then
  if invite_role is distinct from 'admin' or custom_role_id is not null or target_institute is distinct from actor.assigned_institute::text then
   raise exception 'Regular Admins can only invite Admins in their own institution.' using errcode='42501'; end if;
 end if;
 if resend_profile_id is not null then
  select * into target from public.profile where id=resend_profile_id for update;
  if target.id is null or lower(target.email::text) is distinct from lower(btrim(invite_email)) or target.id=actor.id then
   raise exception 'Invite not allowed.' using errcode='42501'; end if;
  if actor.role='admin' then
   if not checkit_private.admin_invite_target_allowed(actor.id,target.id) then raise exception 'Invite not allowed for this member or scope.' using errcode='42501'; end if;
  else perform checkit_private.assert_team_member_scope(target.id); end if;
  target_institute:=target.assigned_institute::text; invite_role:=target.role::text;
  select * into existing from checkit_private.team_access where profile_id=target.id;
  if existing.profile_id is not null and existing.institute_id is distinct from target_institute then raise exception 'This member’s location access needs review.' using errcode='42501'; end if;
  access_mode:=coalesce(existing.access_mode,'all'); locations:=coalesce(existing.locations,'[]'::jsonb); groups:=coalesce(existing.groups,'{}'::text[]);
  select role_id into custom_role_id from checkit_private.team_role_memberships where profile_id=target.id;
 else
  if actor.role='admin' then
   -- Scope comes from the database, never from invitation form fields.
   select * into own_grant from checkit_private.team_access where profile_id=actor.id;
   if own_grant.profile_id is not null and own_grant.institute_id is distinct from actor.assigned_institute::text then
    raise exception 'Your location access needs review.' using errcode='42501'; end if;
   access_mode:=coalesce(own_grant.access_mode,'all'); locations:=coalesce(own_grant.locations,'[]'::jsonb); groups:=coalesce(own_grant.groups,'{}'::text[]);
  elsif custom_role_id is not null then
   select * into chosen from checkit_private.team_roles where id=custom_role_id and archived_at is null for share;
   if chosen.id is null or chosen.institute_id is distinct from target_institute or invite_role is distinct from 'field_operator' then
    raise exception 'Choose an available custom role in this institution.' using errcode='42501'; end if;
  elsif coalesce(invite_role,'') not in ('admin','checkit_admin') then
   raise exception 'Choose Admin or System Admin.' using errcode='42501';
  end if;
  if invite_role='checkit_admin' and access_mode<>'all' then raise exception 'System Admins retain global access.' using errcode='22023'; end if;
  perform checkit_private.validate_team_access(target_institute,access_mode,locations,groups);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-invitations',0));
 hashed:=encode(sha256(convert_to(lower(btrim(invite_email)),'UTF8')),'hex');
 delete from checkit_private.team_invitation_requests where created_at<clock_timestamp()-interval '14 days';
 if exists(select 1 from checkit_private.team_invitation_requests r where r.email_hash=hashed and r.created_at>clock_timestamp()-interval '60 seconds')
   or (select count(*) from checkit_private.team_invitation_requests r where r.actor_id=actor.id and r.created_at>clock_timestamp()-interval '1 hour')>=30
   or (select count(*) from checkit_private.team_invitation_requests r where r.actor_id=actor.id and r.created_at>clock_timestamp()-interval '1 day')>=100
   or (select count(*) from checkit_private.team_invitation_requests r where r.institute_id=target_institute and r.created_at>clock_timestamp()-interval '1 day')>=500 then
  raise exception 'Invite limit reached. Wait before trying again.' using errcode='P0429'; end if;
 insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups,custom_role_id,invited_role)
  values(actor.id,hashed,target_institute,access_mode,locations,groups,custom_role_id,invite_role) returning id into request_id;
 return jsonb_build_object('id',request_id,'role',invite_role,'custom_role_id',custom_role_id);
end $$;

-- Recheck the inviter's current scope before a service consumes the plan.
do $$ declare definition text; original text; begin
 original:=pg_get_functiondef('public.authorize_invitation_delivery(uuid,uuid,uuid)'::regprocedure);
 definition:=original;
 definition:=replace(definition,'allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);',
 $guard$if exists(select 1 from public.profile p where p.id=actor_profile_id and p.role='admin') and
    (plan.invited_role is distinct from 'admin' or plan.custom_role_id is not null or
     not checkit_private.admin_invitation_scope_allowed(actor_profile_id,plan.institute_id,plan.access_mode,plan.locations)) then
   raise exception 'Invitation exceeds current Admin authority.' using errcode='42501'; end if;
  allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);$guard$);
 if definition=original then raise exception 'Review the invitation plan scope guard before release.'; end if;
 execute definition;
end $$;

alter function checkit_private.apply_team_invitation_plan() rename to base_apply_team_invitation_plan;
drop trigger team_invitation_access on public.profile;
create function checkit_private.apply_custom_team_invitation_plan()
returns trigger language plpgsql security definer set search_path='' as $$
declare plan checkit_private.team_invitation_requests; person auth.users; chosen checkit_private.team_roles;
begin
 select * into person from auth.users where id=new.id;
 if person.raw_user_meta_data->>'team_invitation_plan' is null then return new; end if;
 select * into plan from checkit_private.team_invitation_requests where id::text=person.raw_user_meta_data->>'team_invitation_plan';
 -- Reproduce the original atomic grant installation with an extra role check.
 if plan.id is null or plan.authorized_at is null or plan.created_at<clock_timestamp()-interval '15 minutes'
   or plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(person.email)),'UTF8')),'hex')
   or plan.actor_id::text is distinct from person.raw_user_meta_data->>'invited_by'
   or plan.institute_id is distinct from new.assigned_institute::text then
  raise exception 'Invitation access could not be verified.' using errcode='42501'; end if;
 if plan.invited_role is not null and new.role::text is distinct from plan.invited_role then raise exception 'Invitation admin level could not be verified.' using errcode='42501'; end if;
 if exists(select 1 from public.profile p where p.id=plan.actor_id and p.role='admin') and
   (new.role::text is distinct from 'admin' or plan.custom_role_id is not null or not checkit_private.admin_invitation_scope_allowed(plan.actor_id,plan.institute_id,plan.access_mode,plan.locations)) then
  raise exception 'Invitation exceeds current Admin authority.' using errcode='42501'; end if;
 if plan.custom_role_id is not null then
  select * into chosen from checkit_private.team_roles where id=plan.custom_role_id and archived_at is null;
  if chosen.id is null or chosen.institute_id is distinct from plan.institute_id or new.role is distinct from 'field_operator' then
   raise exception 'Invitation role could not be verified.' using errcode='42501'; end if;
  insert into checkit_private.team_role_memberships(profile_id,institute_id,role_id) values(new.id,chosen.institute_id,chosen.id);
 end if;
 insert into checkit_private.team_access(profile_id,institute_id,access_mode,locations,groups)
  values(new.id,plan.institute_id,plan.access_mode,plan.locations,plan.groups) on conflict(profile_id) do nothing;
 return new;
end $$;
create trigger team_invitation_access after insert on public.profile for each row execute function checkit_private.apply_custom_team_invitation_plan();

-- Role changes take effect on the next request; old clients cannot bypass
-- template permissions through an existing permissive policy or definer write.
create function checkit_private.team_capability_write_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare permission text;
begin
 if auth.uid() is null then return coalesce(new,old); end if;
 permission:=case when tg_table_name in ('areas','buildings','rooms','sensors') then 'locations.manage'
  when tg_table_name in ('devices','device_firmware_state') then 'devices.operate' else 'reports.manage' end;
 if permission='reports.manage' and not checkit_private.team_unrestricted(auth.uid()) then raise exception 'Full location access is required for saved reports.' using errcode='42501'; end if;
 if not public.team_has_permission(permission) then raise exception 'Your role does not allow this action.' using errcode='42501'; end if;
 return coalesce(new,old);
end $$;
do $$ declare name text; permission text; definition text; item record; begin
 foreach name in array array['areas','buildings','rooms','sensors','devices','device_firmware_state','saved_reports','insight_report_versions','insight_report_workflows','insight_report_comments','insight_report_actions','insight_report_events'] loop
  if to_regclass('public.'||name) is null then continue; end if;
  permission:=case when name in ('areas','buildings','rooms','sensors') then 'locations.manage' when name in ('devices','device_firmware_state') then 'devices.operate' else 'reports.manage' end;
  execute format('create policy custom_role_read on public.%I as restrictive for select to authenticated using(public.team_has_permission(%L))',name,case when name='devices' then 'devices.operate' else 'analytics.read' end);
  execute format('create policy custom_role_insert on public.%I as restrictive for insert to authenticated with check(public.team_has_permission(%L))',name,permission);
  execute format('create policy custom_role_update on public.%I as restrictive for update to authenticated using(public.team_has_permission(%L)) with check(public.team_has_permission(%L))',name,permission,permission);
  execute format('create policy custom_role_delete on public.%I as restrictive for delete to authenticated using(public.team_has_permission(%L))',name,permission);
  execute format('create trigger team_capability_write_guard before insert or update or delete on public.%I for each row execute function checkit_private.team_capability_write_guard()',name);
 end loop;
 for item in select p.oid,p.proname,p.oid::regprocedure signature,l.lanname from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
  where (n.nspname='checkit_reports_private' and p.proname='command') or (n.nspname='public' and p.proname in ('update_saved_report_access','delete_space_room','queue_ota_update','clear_ota_update','save_firmware_release')) loop
  if item.lanname<>'plpgsql' then raise exception 'Review role guard for %',item.signature; end if;
  permission:=case when item.proname='delete_space_room' then 'locations.manage' when item.proname in ('queue_ota_update','clear_ota_update','save_firmware_release') then 'devices.operate' else 'reports.manage' end;
  definition:=pg_get_functiondef(item.oid);
  if definition !~* E'(^|\\n)[ \t]*BEGIN\\M' then raise exception 'Review role guard body for %',item.signature; end if;
  execute regexp_replace(definition,'^[ \t]*BEGIN\M',format(E'BEGIN\n  if auth.uid() is not null and not public.team_has_permission(%L) then raise exception ''Your role does not allow this action.'' using errcode=''42501''; end if;',permission),'in');
 end loop;
end $$;

do $$ declare name text; begin
 foreach name in array array['room_history','occupancy_daily_summary','device_health','ten_minute_summaries','traffic_passages','sensor_health','traffic_daily','raw_readings'] loop
  if to_regclass('public.'||name) is not null then
   execute format('create policy custom_role_read on public.%I as restrictive for select to authenticated using(public.team_has_permission(''analytics.read''))',name);
  end if;
 end loop;
end $$;

create function public.authorize_team_device(target_sensor text)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 perform public.require_mfa();
 return public.team_has_permission('devices.operate') and checkit_private.team_sensor_visible(target_sensor);
end $$;
revoke all on function public.authorize_team_device(text) from public,anon;
grant execute on function public.authorize_team_device(text) to authenticated;

-- Analytics RPCs run with caller authority so row policies also apply to direct
-- requests, including older Traffic installations that still have a definer RPC.
do $$ declare item record; begin
 for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('get_room_occupancy_now','get_occupancy_observations','get_speed_events_near_corridor') loop
  execute format('alter function %s security invoker',item.signature);
  execute format('revoke all on function %s from public,anon',item.signature);
  execute format('grant execute on function %s to authenticated,service_role',item.signature);
 end loop;
end $$;

-- Provisioning permission never authorizes rewriting measured telemetry.
create function public.team_legacy_telemetry_write_allowed()
returns boolean language sql stable security definer set search_path='' as $$
 select public.team_has_permission('devices.operate') and not exists(select 1 from checkit_private.team_role_memberships where profile_id=auth.uid());
$$;
revoke all on function public.team_legacy_telemetry_write_allowed() from public,anon;
grant execute on function public.team_legacy_telemetry_write_allowed() to authenticated;
create function checkit_private.team_telemetry_write_guard()
returns trigger language plpgsql security definer set search_path='' as $$ begin
 if auth.uid() is not null and not public.team_legacy_telemetry_write_allowed() then
  raise exception 'Custom roles cannot change measured telemetry.' using errcode='42501'; end if;
 return coalesce(new,old);
end $$;
revoke all on function checkit_private.team_telemetry_write_guard() from public,anon,authenticated;
do $$ declare name text; begin
 foreach name in array array['room_history','occupancy_daily_summary','device_health','ten_minute_summaries','traffic_passages','sensor_health','traffic_daily','raw_readings'] loop
  if to_regclass('public.'||name) is not null then
   execute format('create policy custom_role_telemetry_insert on public.%I as restrictive for insert to authenticated with check(public.team_legacy_telemetry_write_allowed())',name);
   execute format('create policy custom_role_telemetry_update on public.%I as restrictive for update to authenticated using(public.team_legacy_telemetry_write_allowed()) with check(public.team_legacy_telemetry_write_allowed())',name);
   execute format('create policy custom_role_telemetry_delete on public.%I as restrictive for delete to authenticated using(public.team_legacy_telemetry_write_allowed())',name);
   execute format('create trigger team_telemetry_write_guard before insert or update or delete on public.%I for each row execute function checkit_private.team_telemetry_write_guard()',name);
  end if;
 end loop;
end $$;

-- A default read-only reusable role is available for each institution, including
-- institutions added later. Existing people retain their current access until
-- an administrator explicitly assigns a custom role.
insert into checkit_private.team_roles(institute_id,name,permissions)
 select institute_id::text,'Viewer',array['analytics.read'] from public.institutes;
create function checkit_private.seed_institute_team_role()
returns trigger language plpgsql security definer set search_path='' as $$ begin
 insert into checkit_private.team_roles(institute_id,name,permissions) values(new.institute_id::text,'Viewer',array['analytics.read']); return new;
end $$;
create trigger seed_institute_team_role after insert on public.institutes for each row execute function checkit_private.seed_institute_team_role();

-- Private helper execution is denied even though authenticated users can use
-- the schema for its RLS predicates. Only the checked public entry points remain.
do $$ declare item record; begin
 for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='checkit_private' and p.proname in ('admin_invitation_scope_allowed','admin_invite_target_allowed','team_permissions','assert_role_institute','assert_role_manageable','team_capability_write_guard','apply_custom_team_invitation_plan','seed_institute_team_role') loop
  execute format('revoke all on function %s from public,anon,authenticated',item.signature);
 end loop;
 for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in ('team_has_permission','team_permission_status','save_team_role','archive_team_role','update_team_member_role','assign_team_custom_role','team_role_directory','team_roles_workspace','reserve_team_invitation') loop
  execute format('revoke all on function %s from public,anon',item.signature);
  execute format('grant execute on function %s to authenticated',item.signature);
 end loop;
end $$;
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261201010000','custom_team_roles',array[$custom_role_source$-- Reusable institution roles below the two protected administrative levels.
-- Requires the matching platform's team-management migration; no live account
-- role or scope is changed by installing this migration.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create table checkit_private.team_roles (
 id uuid primary key default gen_random_uuid(), institute_id text not null,
 name text not null check(length(name) between 2 and 60 and name=btrim(name)),
 permissions text[] not null, version integer not null default 1,
 archived_at timestamptz, created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp(), unique(id,institute_id),
 check (permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use']::text[]
   and 'analytics.read'=any(permissions) and cardinality(permissions)<=5 and array_ndims(permissions)=1)
);
create unique index team_role_names on checkit_private.team_roles(institute_id,lower(name)) where archived_at is null;
create table checkit_private.team_role_memberships (
 profile_id uuid primary key references public.profile(id) on delete cascade,
 institute_id text not null, role_id uuid not null,
 foreign key(role_id,institute_id) references checkit_private.team_roles(id,institute_id),
 updated_at timestamptz not null default clock_timestamp()
);
create index on checkit_private.team_role_memberships(role_id);
create table checkit_private.team_role_audit (
 id bigint generated always as identity primary key, actor_id uuid not null,
 action text not null, role_id uuid, target_id uuid, before_state jsonb, after_state jsonb,
 created_at timestamptz not null default clock_timestamp()
);
alter table checkit_private.team_roles enable row level security;
alter table checkit_private.team_role_memberships enable row level security;
alter table checkit_private.team_role_audit enable row level security;
revoke all on checkit_private.team_roles,checkit_private.team_role_memberships,checkit_private.team_role_audit from public,anon,authenticated;
alter table checkit_private.team_invitation_requests add column custom_role_id uuid references checkit_private.team_roles(id), add column invited_role text;

create function checkit_private.team_permissions(subject uuid)
returns text[] language sql stable security definer set search_path='' as $$
 select coalesce((select case when m.profile_id is not null then
    case when r.archived_at is null and r.institute_id=p.assigned_institute::text and p.role in ('viewer','field_operator') then r.permissions else '{}'::text[] end
   when p.role in ('admin','checkit_admin','field_operator','checkit_field_operator') then
    array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use']::text[]
   when p.role in ('viewer','user') and p.assigned_institute is not null then array['analytics.read','reports.manage']::text[]
   else '{}'::text[] end
  from public.profile p left join checkit_private.team_role_memberships m on m.profile_id=p.id
  left join checkit_private.team_roles r on r.id=m.role_id where p.id=subject),'{}'::text[]);
$$;
create function public.team_has_permission(permission text)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce(public.portal_account_ready(),false) and permission=any(checkit_private.team_permissions(auth.uid()));
$$;
create function public.team_permission_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform public.require_mfa();
 if not coalesce(public.portal_account_ready(),false) then raise exception 'Complete sign-in first.' using errcode='42501'; end if;
 return jsonb_build_object('custom_role_id',(select role_id from checkit_private.team_role_memberships where profile_id=auth.uid()),
   'permissions',to_jsonb(checkit_private.team_permissions(auth.uid())));
end $$;

create function checkit_private.assert_role_institute(destination text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or actor.role::text is distinct from 'checkit_admin'
   or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'Only System Admins can manage custom roles.' using errcode='42501'; end if;
end $$;
create function checkit_private.assert_role_manageable(target_role uuid)
returns void language plpgsql security definer set search_path='' as $$
declare record checkit_private.team_roles; member record; request record;
begin
 select * into record from checkit_private.team_roles where id=target_role and archived_at is null;
 if record.id is null then raise exception 'Role is unavailable.' using errcode='42501'; end if;
 perform checkit_private.assert_role_institute(record.institute_id);
 if checkit_private.team_unrestricted(auth.uid()) then return; end if;
 for member in select profile_id from checkit_private.team_role_memberships where role_id=target_role loop
  perform checkit_private.assert_team_member_scope(member.profile_id,true);
 end loop;
 for request in select * from checkit_private.team_invitation_requests where custom_role_id=target_role and created_at>clock_timestamp()-interval '15 minutes' loop
  perform checkit_private.validate_team_access(request.institute_id,request.access_mode,request.locations,request.groups);
 end loop;
end $$;
-- Regular Admins have invite-only Teams authority. System Admins own member,
-- custom-role and scope changes; never broaden the shared management guard.
do $$ declare definition text; original text; begin
 original:=pg_get_functiondef('checkit_private.assert_team_member_scope(uuid,boolean)'::regprocedure);
 definition:=regexp_replace(original,'^[ \t]*BEGIN\M',E'BEGIN\n  perform public.require_mfa();\n  if not exists(select 1 from public.profile p where p.id=auth.uid() and p.role=''checkit_admin'') then raise exception ''Only System Admins can manage members and scope.'' using errcode=''42501''; end if;','in');
 if definition=original then raise exception 'Review the member-management guard before release.'; end if;
 execute definition;
end $$;
create function checkit_private.admin_invitation_scope_allowed(actor_id uuid,destination text,mode text,places jsonb)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile p where p.id=actor_id and p.role='admin'
   and p.assigned_institute::text=destination and checkit_private.team_permissions(p.id) @> array['analytics.read']::text[]
   and (case when mode='all' then checkit_private.team_unrestricted(p.id)
    when mode='selected' and jsonb_typeof(places)='array' and jsonb_array_length(places)>0 then
      not exists(select 1 from jsonb_array_elements(places) place where
        not checkit_private.team_location_valid(destination,place) or not checkit_private.team_can_delegate(p.id,place))
    else false end));
$$;
create function checkit_private.admin_invite_target_allowed(actor_id uuid,target_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile p left join checkit_private.team_access a on a.profile_id=p.id
   where p.id=target_id and p.id<>actor_id and p.role='admin'
   and (a.profile_id is null or a.institute_id=p.assigned_institute::text)
   and checkit_private.admin_invitation_scope_allowed(actor_id,p.assigned_institute::text,coalesce(a.access_mode,'all'),coalesce(a.locations,'[]'::jsonb)));
$$;
-- Preserve the existing completed-account/removal/password checks in the
-- service-only delivery guard, replacing only its regular-Admin target rule.
do $$ declare definition text; original text; begin
 original:=pg_get_functiondef('public.authorize_invitation_delivery(uuid,uuid)'::regprocedure);
 definition:=regexp_replace(original,$match$if actor.role='admin' and \(actor.assigned_institute is distinct from target.assigned_institute\s+or target.role not in \('viewer','user','field_operator'\)\) then$match$,
  'if actor.role=''admin'' and not checkit_private.admin_invite_target_allowed(actor.id,target.id) then','i');
 if definition=original then raise exception 'Review the regular-Admin invitation delivery guard before release.'; end if;
 execute definition;
end $$;

create function public.save_team_role(target_role_id uuid,target_institute text,role_name text,role_permissions text[],expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_roles; saved checkit_private.team_roles; permission text;
begin
 perform checkit_private.assert_role_institute(target_institute);
 if role_name is null or length(btrim(role_name)) not between 2 and 60
   or regexp_replace(lower(btrim(role_name)),'[[:space:]_-]+','','g') in ('admin','systemadmin','checkitadmin','institutionadmin','regularadmin')
   or role_permissions is null or not role_permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use']::text[]
   or not 'analytics.read'=any(role_permissions) or cardinality(role_permissions)>5 or array_ndims(role_permissions) is distinct from 1 then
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
create function public.archive_team_role(target_role_id uuid,expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare previous checkit_private.team_roles;
begin
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 select * into previous from checkit_private.team_roles where id=target_role_id for update;
 perform checkit_private.assert_role_manageable(target_role_id);
 if expected_version is distinct from previous.version then raise exception 'This role changed. Reload it before deleting.' using errcode='40001'; end if;
 if exists(select 1 from checkit_private.team_role_memberships where role_id=target_role_id)
   or exists(select 1 from checkit_private.team_invitation_requests where custom_role_id=target_role_id and created_at>clock_timestamp()-interval '15 minutes') then
  raise exception 'Reassign members and finish pending invitations before deleting this role.' using errcode='23503'; end if;
 update checkit_private.team_roles set archived_at=clock_timestamp(),version=version+1 where id=target_role_id;
 insert into checkit_private.team_role_audit(actor_id,action,role_id,before_state) values(auth.uid(),'archive_role',target_role_id,to_jsonb(previous));
 return jsonb_build_object('id',target_role_id,'archived',true);
end $$;

-- Preserve the existing self/role/removal safeguards. Retire raw legacy role
-- choices from the public setter; only the checked custom-role assignment can
-- use the private legacy setter for its internal member role.
alter function public.update_team_member_role(uuid,text) set schema checkit_private;
alter function checkit_private.update_team_member_role(uuid,text) rename to base_update_team_member_role;
revoke all on function checkit_private.base_update_team_member_role(uuid,text) from public,anon,authenticated;
create function public.update_team_member_role(target_profile_id uuid,new_role text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if new_role is null or new_role not in ('admin','checkit_admin') then raise exception 'Choose a reusable custom role for this member.' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 result:=checkit_private.base_update_team_member_role(target_profile_id,new_role);
 delete from checkit_private.team_role_memberships where profile_id=target_profile_id;
 insert into checkit_private.team_role_audit(actor_id,action,target_id,after_state) values(auth.uid(),'set_admin_level',target_profile_id,result);
 return result;
end $$;
create function public.assign_team_custom_role(target_profile_id uuid,target_role_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare target public.profile; role_record checkit_private.team_roles; previous checkit_private.team_role_memberships; result jsonb;
begin
 perform public.require_mfa();
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 perform checkit_private.assert_team_member_scope(target_profile_id);
 select * into target from public.profile where id=target_profile_id for update;
 select * into role_record from checkit_private.team_roles where id=target_role_id and archived_at is null for share;
 perform checkit_private.assert_role_institute(role_record.institute_id);
 if role_record.id is null or target.assigned_institute::text is distinct from role_record.institute_id then
  raise exception 'Choose a role in this member’s institution.' using errcode='42501'; end if;
 select * into previous from checkit_private.team_role_memberships where profile_id=target_profile_id;
 result:=checkit_private.base_update_team_member_role(target_profile_id,'field_operator');
 insert into checkit_private.team_role_memberships(profile_id,institute_id,role_id) values(target_profile_id,role_record.institute_id,role_record.id)
  on conflict(profile_id) do update set institute_id=excluded.institute_id,role_id=excluded.role_id,updated_at=clock_timestamp();
 insert into checkit_private.team_role_audit(actor_id,action,role_id,target_id,before_state,after_state)
  values(auth.uid(),'assign_role',role_record.id,target_profile_id,to_jsonb(previous),jsonb_build_object('role_id',role_record.id));
 return result||jsonb_build_object('custom_role_id',role_record.id,'custom_role_name',role_record.name);
end $$;

create function public.team_role_directory()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or not 'analytics.read'=any(checkit_private.team_permissions(actor.id)) then
  raise exception 'Active membership is required.' using errcode='42501'; end if;
 return jsonb_build_object('roles',coalesce((select jsonb_agg(to_jsonb(r)||jsonb_build_object('member_count',(select count(*) from checkit_private.team_role_memberships m where m.role_id=r.id)) order by r.name)
   from checkit_private.team_roles r where r.archived_at is null and (actor.role='checkit_admin' or r.institute_id=actor.assigned_institute::text)
   and public.checkit_review_institute_visible(r.institute_id)),'[]'::jsonb),
  'assignments',coalesce((select jsonb_agg(jsonb_build_object('id',m.profile_id,'custom_role_id',m.role_id,'custom_role_name',r.name))
   from checkit_private.team_role_memberships m join checkit_private.team_roles r on r.id=m.role_id join public.profile p on p.id=m.profile_id
   where (actor.role='checkit_admin' or m.institute_id=actor.assigned_institute::text) and p.assigned_institute::text=m.institute_id
   and public.checkit_review_institute_visible(m.institute_id)),'[]'::jsonb));
end $$;
create function public.team_roles_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb; directory jsonb;
begin
 base:=public.team_workspace();
 directory:=public.team_role_directory();
 return base||jsonb_build_object('custom_roles',directory->'roles','role_assignments',directory->'assignments');
end $$;

-- New plans retain an immutable role ID alongside their per-person location
-- scope. The caller cannot substitute role metadata or alter scope on resend.
alter function public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) set schema checkit_private;
alter function checkit_private.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) rename to base_reserve_team_invitation;
revoke all on function checkit_private.base_reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) from public,anon,authenticated;
create function public.reserve_team_invitation(invite_email text,invite_role text,target_institute text,
 access_mode text default 'all',locations jsonb default '[]',groups text[] default '{}',resend_profile_id uuid default null,custom_role_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.profile; target public.profile; chosen checkit_private.team_roles;
 existing checkit_private.team_access; own_grant checkit_private.team_access; request_id uuid; hashed text;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin') then
  raise exception 'Admin access required.' using errcode='42501'; end if;
 if invite_email is null or length(invite_email)>254 or invite_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
   or lower(btrim(invite_email))=lower(actor.email::text) then
  raise exception 'Enter another member’s valid email address.' using errcode='22023'; end if;
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 if actor.role='admin' then
  if invite_role is distinct from 'admin' or custom_role_id is not null or target_institute is distinct from actor.assigned_institute::text then
   raise exception 'Regular Admins can only invite Admins in their own institution.' using errcode='42501'; end if;
 end if;
 if resend_profile_id is not null then
  select * into target from public.profile where id=resend_profile_id for update;
  if target.id is null or lower(target.email::text) is distinct from lower(btrim(invite_email)) or target.id=actor.id then
   raise exception 'Invite not allowed.' using errcode='42501'; end if;
  if actor.role='admin' then
   if not checkit_private.admin_invite_target_allowed(actor.id,target.id) then raise exception 'Invite not allowed for this member or scope.' using errcode='42501'; end if;
  else perform checkit_private.assert_team_member_scope(target.id); end if;
  target_institute:=target.assigned_institute::text; invite_role:=target.role::text;
  select * into existing from checkit_private.team_access where profile_id=target.id;
  if existing.profile_id is not null and existing.institute_id is distinct from target_institute then raise exception 'This member’s location access needs review.' using errcode='42501'; end if;
  access_mode:=coalesce(existing.access_mode,'all'); locations:=coalesce(existing.locations,'[]'::jsonb); groups:=coalesce(existing.groups,'{}'::text[]);
  select role_id into custom_role_id from checkit_private.team_role_memberships where profile_id=target.id;
 else
  if actor.role='admin' then
   -- Scope comes from the database, never from invitation form fields.
   select * into own_grant from checkit_private.team_access where profile_id=actor.id;
   if own_grant.profile_id is not null and own_grant.institute_id is distinct from actor.assigned_institute::text then
    raise exception 'Your location access needs review.' using errcode='42501'; end if;
   access_mode:=coalesce(own_grant.access_mode,'all'); locations:=coalesce(own_grant.locations,'[]'::jsonb); groups:=coalesce(own_grant.groups,'{}'::text[]);
  elsif custom_role_id is not null then
   select * into chosen from checkit_private.team_roles where id=custom_role_id and archived_at is null for share;
   if chosen.id is null or chosen.institute_id is distinct from target_institute or invite_role is distinct from 'field_operator' then
    raise exception 'Choose an available custom role in this institution.' using errcode='42501'; end if;
  elsif coalesce(invite_role,'') not in ('admin','checkit_admin') then
   raise exception 'Choose Admin or System Admin.' using errcode='42501';
  end if;
  if invite_role='checkit_admin' and access_mode<>'all' then raise exception 'System Admins retain global access.' using errcode='22023'; end if;
  perform checkit_private.validate_team_access(target_institute,access_mode,locations,groups);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('checkit:team-invitations',0));
 hashed:=encode(sha256(convert_to(lower(btrim(invite_email)),'UTF8')),'hex');
 delete from checkit_private.team_invitation_requests where created_at<clock_timestamp()-interval '14 days';
 if exists(select 1 from checkit_private.team_invitation_requests r where r.email_hash=hashed and r.created_at>clock_timestamp()-interval '60 seconds')
   or (select count(*) from checkit_private.team_invitation_requests r where r.actor_id=actor.id and r.created_at>clock_timestamp()-interval '1 hour')>=30
   or (select count(*) from checkit_private.team_invitation_requests r where r.actor_id=actor.id and r.created_at>clock_timestamp()-interval '1 day')>=100
   or (select count(*) from checkit_private.team_invitation_requests r where r.institute_id=target_institute and r.created_at>clock_timestamp()-interval '1 day')>=500 then
  raise exception 'Invite limit reached. Wait before trying again.' using errcode='P0429'; end if;
 insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups,custom_role_id,invited_role)
  values(actor.id,hashed,target_institute,access_mode,locations,groups,custom_role_id,invite_role) returning id into request_id;
 return jsonb_build_object('id',request_id,'role',invite_role,'custom_role_id',custom_role_id);
end $$;

-- Recheck the inviter's current scope before a service consumes the plan.
do $$ declare definition text; original text; begin
 original:=pg_get_functiondef('public.authorize_invitation_delivery(uuid,uuid,uuid)'::regprocedure);
 definition:=original;
 definition:=replace(definition,'allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);',
 $guard$if exists(select 1 from public.profile p where p.id=actor_profile_id and p.role='admin') and
    (plan.invited_role is distinct from 'admin' or plan.custom_role_id is not null or
     not checkit_private.admin_invitation_scope_allowed(actor_profile_id,plan.institute_id,plan.access_mode,plan.locations)) then
   raise exception 'Invitation exceeds current Admin authority.' using errcode='42501'; end if;
  allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);$guard$);
 if definition=original then raise exception 'Review the invitation plan scope guard before release.'; end if;
 execute definition;
end $$;

alter function checkit_private.apply_team_invitation_plan() rename to base_apply_team_invitation_plan;
drop trigger team_invitation_access on public.profile;
create function checkit_private.apply_custom_team_invitation_plan()
returns trigger language plpgsql security definer set search_path='' as $$
declare plan checkit_private.team_invitation_requests; person auth.users; chosen checkit_private.team_roles;
begin
 select * into person from auth.users where id=new.id;
 if person.raw_user_meta_data->>'team_invitation_plan' is null then return new; end if;
 select * into plan from checkit_private.team_invitation_requests where id::text=person.raw_user_meta_data->>'team_invitation_plan';
 -- Reproduce the original atomic grant installation with an extra role check.
 if plan.id is null or plan.authorized_at is null or plan.created_at<clock_timestamp()-interval '15 minutes'
   or plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(person.email)),'UTF8')),'hex')
   or plan.actor_id::text is distinct from person.raw_user_meta_data->>'invited_by'
   or plan.institute_id is distinct from new.assigned_institute::text then
  raise exception 'Invitation access could not be verified.' using errcode='42501'; end if;
 if plan.invited_role is not null and new.role::text is distinct from plan.invited_role then raise exception 'Invitation admin level could not be verified.' using errcode='42501'; end if;
 if exists(select 1 from public.profile p where p.id=plan.actor_id and p.role='admin') and
   (new.role::text is distinct from 'admin' or plan.custom_role_id is not null or not checkit_private.admin_invitation_scope_allowed(plan.actor_id,plan.institute_id,plan.access_mode,plan.locations)) then
  raise exception 'Invitation exceeds current Admin authority.' using errcode='42501'; end if;
 if plan.custom_role_id is not null then
  select * into chosen from checkit_private.team_roles where id=plan.custom_role_id and archived_at is null;
  if chosen.id is null or chosen.institute_id is distinct from plan.institute_id or new.role is distinct from 'field_operator' then
   raise exception 'Invitation role could not be verified.' using errcode='42501'; end if;
  insert into checkit_private.team_role_memberships(profile_id,institute_id,role_id) values(new.id,chosen.institute_id,chosen.id);
 end if;
 insert into checkit_private.team_access(profile_id,institute_id,access_mode,locations,groups)
  values(new.id,plan.institute_id,plan.access_mode,plan.locations,plan.groups) on conflict(profile_id) do nothing;
 return new;
end $$;
create trigger team_invitation_access after insert on public.profile for each row execute function checkit_private.apply_custom_team_invitation_plan();

-- Role changes take effect on the next request; old clients cannot bypass
-- template permissions through an existing permissive policy or definer write.
create function checkit_private.team_capability_write_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare permission text;
begin
 if auth.uid() is null then return coalesce(new,old); end if;
 permission:=case when tg_table_name in ('areas','buildings','rooms','sensors') then 'locations.manage'
  when tg_table_name in ('devices','device_firmware_state') then 'devices.operate' else 'reports.manage' end;
 if permission='reports.manage' and not checkit_private.team_unrestricted(auth.uid()) then raise exception 'Full location access is required for saved reports.' using errcode='42501'; end if;
 if not public.team_has_permission(permission) then raise exception 'Your role does not allow this action.' using errcode='42501'; end if;
 return coalesce(new,old);
end $$;
do $$ declare name text; permission text; definition text; item record; begin
 foreach name in array array['areas','buildings','rooms','sensors','devices','device_firmware_state','saved_reports','insight_report_versions','insight_report_workflows','insight_report_comments','insight_report_actions','insight_report_events'] loop
  if to_regclass('public.'||name) is null then continue; end if;
  permission:=case when name in ('areas','buildings','rooms','sensors') then 'locations.manage' when name in ('devices','device_firmware_state') then 'devices.operate' else 'reports.manage' end;
  execute format('create policy custom_role_read on public.%I as restrictive for select to authenticated using(public.team_has_permission(%L))',name,case when name='devices' then 'devices.operate' else 'analytics.read' end);
  execute format('create policy custom_role_insert on public.%I as restrictive for insert to authenticated with check(public.team_has_permission(%L))',name,permission);
  execute format('create policy custom_role_update on public.%I as restrictive for update to authenticated using(public.team_has_permission(%L)) with check(public.team_has_permission(%L))',name,permission,permission);
  execute format('create policy custom_role_delete on public.%I as restrictive for delete to authenticated using(public.team_has_permission(%L))',name,permission);
  execute format('create trigger team_capability_write_guard before insert or update or delete on public.%I for each row execute function checkit_private.team_capability_write_guard()',name);
 end loop;
 for item in select p.oid,p.proname,p.oid::regprocedure signature,l.lanname from pg_proc p join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
  where (n.nspname='checkit_reports_private' and p.proname='command') or (n.nspname='public' and p.proname in ('update_saved_report_access','delete_space_room','queue_ota_update','clear_ota_update','save_firmware_release')) loop
  if item.lanname<>'plpgsql' then raise exception 'Review role guard for %',item.signature; end if;
  permission:=case when item.proname='delete_space_room' then 'locations.manage' when item.proname in ('queue_ota_update','clear_ota_update','save_firmware_release') then 'devices.operate' else 'reports.manage' end;
  definition:=pg_get_functiondef(item.oid);
  if definition !~* E'(^|\\n)[ \t]*BEGIN\\M' then raise exception 'Review role guard body for %',item.signature; end if;
  execute regexp_replace(definition,'^[ \t]*BEGIN\M',format(E'BEGIN\n  if auth.uid() is not null and not public.team_has_permission(%L) then raise exception ''Your role does not allow this action.'' using errcode=''42501''; end if;',permission),'in');
 end loop;
end $$;

do $$ declare name text; begin
 foreach name in array array['room_history','occupancy_daily_summary','device_health','ten_minute_summaries','traffic_passages','sensor_health','traffic_daily','raw_readings'] loop
  if to_regclass('public.'||name) is not null then
   execute format('create policy custom_role_read on public.%I as restrictive for select to authenticated using(public.team_has_permission(''analytics.read''))',name);
  end if;
 end loop;
end $$;

create function public.authorize_team_device(target_sensor text)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 perform public.require_mfa();
 return public.team_has_permission('devices.operate') and checkit_private.team_sensor_visible(target_sensor);
end $$;
revoke all on function public.authorize_team_device(text) from public,anon;
grant execute on function public.authorize_team_device(text) to authenticated;

-- Analytics RPCs run with caller authority so row policies also apply to direct
-- requests, including older Traffic installations that still have a definer RPC.
do $$ declare item record; begin
 for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('get_room_occupancy_now','get_occupancy_observations','get_speed_events_near_corridor') loop
  execute format('alter function %s security invoker',item.signature);
  execute format('revoke all on function %s from public,anon',item.signature);
  execute format('grant execute on function %s to authenticated,service_role',item.signature);
 end loop;
end $$;

-- Provisioning permission never authorizes rewriting measured telemetry.
create function public.team_legacy_telemetry_write_allowed()
returns boolean language sql stable security definer set search_path='' as $$
 select public.team_has_permission('devices.operate') and not exists(select 1 from checkit_private.team_role_memberships where profile_id=auth.uid());
$$;
revoke all on function public.team_legacy_telemetry_write_allowed() from public,anon;
grant execute on function public.team_legacy_telemetry_write_allowed() to authenticated;
create function checkit_private.team_telemetry_write_guard()
returns trigger language plpgsql security definer set search_path='' as $$ begin
 if auth.uid() is not null and not public.team_legacy_telemetry_write_allowed() then
  raise exception 'Custom roles cannot change measured telemetry.' using errcode='42501'; end if;
 return coalesce(new,old);
end $$;
revoke all on function checkit_private.team_telemetry_write_guard() from public,anon,authenticated;
do $$ declare name text; begin
 foreach name in array array['room_history','occupancy_daily_summary','device_health','ten_minute_summaries','traffic_passages','sensor_health','traffic_daily','raw_readings'] loop
  if to_regclass('public.'||name) is not null then
   execute format('create policy custom_role_telemetry_insert on public.%I as restrictive for insert to authenticated with check(public.team_legacy_telemetry_write_allowed())',name);
   execute format('create policy custom_role_telemetry_update on public.%I as restrictive for update to authenticated using(public.team_legacy_telemetry_write_allowed()) with check(public.team_legacy_telemetry_write_allowed())',name);
   execute format('create policy custom_role_telemetry_delete on public.%I as restrictive for delete to authenticated using(public.team_legacy_telemetry_write_allowed())',name);
   execute format('create trigger team_telemetry_write_guard before insert or update or delete on public.%I for each row execute function checkit_private.team_telemetry_write_guard()',name);
  end if;
 end loop;
end $$;

-- A default read-only reusable role is available for each institution, including
-- institutions added later. Existing people retain their current access until
-- an administrator explicitly assigns a custom role.
insert into checkit_private.team_roles(institute_id,name,permissions)
 select institute_id::text,'Viewer',array['analytics.read'] from public.institutes;
create function checkit_private.seed_institute_team_role()
returns trigger language plpgsql security definer set search_path='' as $$ begin
 insert into checkit_private.team_roles(institute_id,name,permissions) values(new.institute_id::text,'Viewer',array['analytics.read']); return new;
end $$;
create trigger seed_institute_team_role after insert on public.institutes for each row execute function checkit_private.seed_institute_team_role();

-- Private helper execution is denied even though authenticated users can use
-- the schema for its RLS predicates. Only the checked public entry points remain.
do $$ declare item record; begin
 for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='checkit_private' and p.proname in ('admin_invitation_scope_allowed','admin_invite_target_allowed','team_permissions','assert_role_institute','assert_role_manageable','team_capability_write_guard','apply_custom_team_invitation_plan','seed_institute_team_role') loop
  execute format('revoke all on function %s from public,anon,authenticated',item.signature);
 end loop;
 for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.proname in ('team_has_permission','team_permission_status','save_team_role','archive_team_role','update_team_member_role','assign_team_custom_role','team_role_directory','team_roles_workspace','reserve_team_invitation') loop
  execute format('revoke all on function %s from public,anon',item.signature);
  execute format('grant execute on function %s to authenticated',item.signature);
 end loop;
end $$;
notify pgrst,'reload schema';
commit;
$custom_role_source$]);
commit;
