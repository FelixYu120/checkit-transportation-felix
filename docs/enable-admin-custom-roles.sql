-- Matching Teams UI may be deployed before or after this compatible update.
-- Requires the installed custom-role release. No existing membership changes.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
select pg_advisory_xact_lock(hashtextextended('checkit:admin-custom-role-release',0));
do $preflight$ begin
 if to_regprocedure('public.team_roles_workspace()') is null
  or not exists(select 1 from supabase_migrations.schema_migrations where version='20261201010000') then
  raise exception 'Install and record the custom-role prerequisites first.'; end if;
 if to_regprocedure('checkit_private.custom_role_update_member(uuid,text)') is not null
  or exists(select 1 from supabase_migrations.schema_migrations where version='20261201020000') then
  raise exception 'Admin custom roles are already installed or partially present. Review before applying.'; end if;
end $preflight$;
-- Institution Admins manage custom roles within their existing data access.
-- Protected admin levels, member removal, scope edits and invitation levels stay
-- under the existing guards. No member role or scope is changed on installation.
set local lock_timeout='5s';
set local statement_timeout='30s';

create or replace function checkit_private.assert_role_institute(destination text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if not coalesce(public.portal_account_ready(),false) or actor.id is null
  or coalesce(actor.role::text,'') not in ('admin','checkit_admin')
  or not 'analytics.read'=any(checkit_private.team_permissions(actor.id))
  or (actor.role='admin' and actor.assigned_institute::text is distinct from destination)
  or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'You can manage custom roles only in your institution.' using errcode='42501';
 end if;
end $$;

create function checkit_private.assert_custom_role_member(target_profile_id uuid)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; target public.profile; member_grant checkit_private.team_access; place jsonb;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 select * into target from public.profile where id=target_profile_id;
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or target.id is null or actor.id=target.id
  or coalesce(actor.role::text,'') not in ('admin','checkit_admin') or target.assigned_institute is null
  or exists(select 1 from public.pending_team_account_removals() r where r.id=target.id) then
  raise exception 'You cannot manage this member’s custom role.' using errcode='42501'; end if;
 if actor.role='checkit_admin' then return; end if;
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

create or replace function checkit_private.assert_role_manageable(target_role uuid)
returns void language plpgsql security definer set search_path='' as $$
declare role_record checkit_private.team_roles; member record; request record;
begin
 select * into role_record from checkit_private.team_roles where id=target_role and archived_at is null;
 if role_record.id is null then raise exception 'Role is unavailable.' using errcode='42501'; end if;
 perform checkit_private.assert_role_institute(role_record.institute_id);
 if exists(select 1 from public.profile where id=auth.uid() and role='checkit_admin') then return; end if;
 for member in select profile_id from checkit_private.team_role_memberships where role_id=target_role loop
  perform checkit_private.assert_custom_role_member(member.profile_id);
 end loop;
 for request in select * from checkit_private.team_invitation_requests where custom_role_id=target_role and created_at>clock_timestamp()-interval '15 minutes' loop
  perform checkit_private.validate_team_access(request.institute_id,request.access_mode,request.locations,request.groups);
 end loop;
end $$;

-- Clone the existing setter so all its original self/role checks and return type
-- survive. Only the custom assignment entry point receives the narrower guard.
-- The shared member/removal/scope guard remains System Admin-only.
do $$ declare original text; definition text; begin
 original:=pg_get_functiondef('checkit_private.base_update_team_member_role(uuid,text)'::regprocedure);
 definition:=replace(original,'FUNCTION checkit_private.base_update_team_member_role(', 'FUNCTION checkit_private.custom_role_update_member(');
 if definition=original then raise exception 'Review the legacy role setter signature before release.'; end if;
 original:=definition;
 definition:=replace(definition,'perform checkit_private.assert_team_member_scope(target_profile_id);','perform checkit_private.assert_custom_role_member(target_profile_id);');
 if definition=original then raise exception 'Review the custom-role member guard before release.'; end if;
 execute definition;
end $$;

-- Production's legacy setter returns a profile composite; fixtures and other
-- installations may return jsonb. Explicit conversion supports both safely.
do $$ declare original text; definition text; begin
 original:=pg_get_functiondef('public.assign_team_custom_role(uuid,uuid)'::regprocedure);
 definition:=replace(original,'perform checkit_private.assert_team_member_scope(target_profile_id);','perform checkit_private.assert_custom_role_member(target_profile_id);');
 if definition=original then raise exception 'Review the assignment scope guard before release.'; end if;
 original:=definition;
 definition:=replace(definition,'result:=checkit_private.base_update_team_member_role(target_profile_id,''field_operator'');','result:=to_jsonb(checkit_private.custom_role_update_member(target_profile_id,''field_operator''));');
 if definition=original then raise exception 'Review the assignment role setter before release.'; end if;
 original:=definition;
 definition:=replace(definition,'perform checkit_private.assert_role_institute(role_record.institute_id);',
  'perform checkit_private.assert_role_institute(role_record.institute_id); if not role_record.permissions <@ checkit_private.team_permissions(auth.uid()) then raise exception ''You cannot grant this role’s permissions.'' using errcode=''42501''; end if;');
 if definition=original then raise exception 'Review the assignment permission boundary before release.'; end if;
 execute definition;
 original:=pg_get_functiondef('public.update_team_member_role(uuid,text)'::regprocedure);
 definition:=replace(original,'result:=checkit_private.base_update_team_member_role(target_profile_id,new_role);','result:=to_jsonb(checkit_private.base_update_team_member_role(target_profile_id,new_role));');
 if definition=original then raise exception 'Review the protected role setter before release.'; end if;
 execute definition;
end $$;

create function checkit_private.team_role_editable(target_role uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 perform checkit_private.assert_role_manageable(target_role);
 return true;
exception when insufficient_privilege then return false;
end $$;

create or replace function public.team_roles_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb; directory jsonb;
begin
 base:=public.team_workspace();
 directory:=public.team_role_directory();
 return base||jsonb_build_object('custom_roles',directory->'roles','role_assignments',directory->'assignments',
  'grantable_permissions',to_jsonb(checkit_private.team_permissions(auth.uid())),
  'editable_role_ids',coalesce((select jsonb_agg(r.id) from checkit_private.team_roles r
    where r.archived_at is null and checkit_private.team_role_editable(r.id)),'[]'::jsonb));
end $$;

revoke all on function checkit_private.assert_custom_role_member(uuid),checkit_private.custom_role_update_member(uuid,text),
 checkit_private.team_role_editable(uuid),checkit_private.assert_role_institute(text),checkit_private.assert_role_manageable(uuid) from public,anon,authenticated;
revoke all on function public.team_roles_workspace() from public,anon;
grant execute on function public.team_roles_workspace() to authenticated;
notify pgrst,'reload schema';

insert into supabase_migrations.schema_migrations(version,name,statements) values('20261201020000','admin_custom_role_management',array[$admin_role_source$-- Institution Admins manage custom roles within their existing data access.
-- Protected admin levels, member removal, scope edits and invitation levels stay
-- under the existing guards. No member role or scope is changed on installation.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

create or replace function checkit_private.assert_role_institute(destination text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if not coalesce(public.portal_account_ready(),false) or actor.id is null
  or coalesce(actor.role::text,'') not in ('admin','checkit_admin')
  or not 'analytics.read'=any(checkit_private.team_permissions(actor.id))
  or (actor.role='admin' and actor.assigned_institute::text is distinct from destination)
  or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'You can manage custom roles only in your institution.' using errcode='42501';
 end if;
end $$;

create function checkit_private.assert_custom_role_member(target_profile_id uuid)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; target public.profile; member_grant checkit_private.team_access; place jsonb;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 select * into target from public.profile where id=target_profile_id;
 if not coalesce(public.portal_account_ready(),false) or actor.id is null or target.id is null or actor.id=target.id
  or coalesce(actor.role::text,'') not in ('admin','checkit_admin') or target.assigned_institute is null
  or exists(select 1 from public.pending_team_account_removals() r where r.id=target.id) then
  raise exception 'You cannot manage this member’s custom role.' using errcode='42501'; end if;
 if actor.role='checkit_admin' then return; end if;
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

create or replace function checkit_private.assert_role_manageable(target_role uuid)
returns void language plpgsql security definer set search_path='' as $$
declare role_record checkit_private.team_roles; member record; request record;
begin
 select * into role_record from checkit_private.team_roles where id=target_role and archived_at is null;
 if role_record.id is null then raise exception 'Role is unavailable.' using errcode='42501'; end if;
 perform checkit_private.assert_role_institute(role_record.institute_id);
 if exists(select 1 from public.profile where id=auth.uid() and role='checkit_admin') then return; end if;
 for member in select profile_id from checkit_private.team_role_memberships where role_id=target_role loop
  perform checkit_private.assert_custom_role_member(member.profile_id);
 end loop;
 for request in select * from checkit_private.team_invitation_requests where custom_role_id=target_role and created_at>clock_timestamp()-interval '15 minutes' loop
  perform checkit_private.validate_team_access(request.institute_id,request.access_mode,request.locations,request.groups);
 end loop;
end $$;

-- Clone the existing setter so all its original self/role checks and return type
-- survive. Only the custom assignment entry point receives the narrower guard.
-- The shared member/removal/scope guard remains System Admin-only.
do $$ declare original text; definition text; begin
 original:=pg_get_functiondef('checkit_private.base_update_team_member_role(uuid,text)'::regprocedure);
 definition:=replace(original,'FUNCTION checkit_private.base_update_team_member_role(', 'FUNCTION checkit_private.custom_role_update_member(');
 if definition=original then raise exception 'Review the legacy role setter signature before release.'; end if;
 original:=definition;
 definition:=replace(definition,'perform checkit_private.assert_team_member_scope(target_profile_id);','perform checkit_private.assert_custom_role_member(target_profile_id);');
 if definition=original then raise exception 'Review the custom-role member guard before release.'; end if;
 execute definition;
end $$;

-- Production's legacy setter returns a profile composite; fixtures and other
-- installations may return jsonb. Explicit conversion supports both safely.
do $$ declare original text; definition text; begin
 original:=pg_get_functiondef('public.assign_team_custom_role(uuid,uuid)'::regprocedure);
 definition:=replace(original,'perform checkit_private.assert_team_member_scope(target_profile_id);','perform checkit_private.assert_custom_role_member(target_profile_id);');
 if definition=original then raise exception 'Review the assignment scope guard before release.'; end if;
 original:=definition;
 definition:=replace(definition,'result:=checkit_private.base_update_team_member_role(target_profile_id,''field_operator'');','result:=to_jsonb(checkit_private.custom_role_update_member(target_profile_id,''field_operator''));');
 if definition=original then raise exception 'Review the assignment role setter before release.'; end if;
 original:=definition;
 definition:=replace(definition,'perform checkit_private.assert_role_institute(role_record.institute_id);',
  'perform checkit_private.assert_role_institute(role_record.institute_id); if not role_record.permissions <@ checkit_private.team_permissions(auth.uid()) then raise exception ''You cannot grant this role’s permissions.'' using errcode=''42501''; end if;');
 if definition=original then raise exception 'Review the assignment permission boundary before release.'; end if;
 execute definition;
 original:=pg_get_functiondef('public.update_team_member_role(uuid,text)'::regprocedure);
 definition:=replace(original,'result:=checkit_private.base_update_team_member_role(target_profile_id,new_role);','result:=to_jsonb(checkit_private.base_update_team_member_role(target_profile_id,new_role));');
 if definition=original then raise exception 'Review the protected role setter before release.'; end if;
 execute definition;
end $$;

create function checkit_private.team_role_editable(target_role uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
 perform checkit_private.assert_role_manageable(target_role);
 return true;
exception when insufficient_privilege then return false;
end $$;

create or replace function public.team_roles_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb; directory jsonb;
begin
 base:=public.team_workspace();
 directory:=public.team_role_directory();
 return base||jsonb_build_object('custom_roles',directory->'roles','role_assignments',directory->'assignments',
  'grantable_permissions',to_jsonb(checkit_private.team_permissions(auth.uid())),
  'editable_role_ids',coalesce((select jsonb_agg(r.id) from checkit_private.team_roles r
    where r.archived_at is null and checkit_private.team_role_editable(r.id)),'[]'::jsonb));
end $$;

revoke all on function checkit_private.assert_custom_role_member(uuid),checkit_private.custom_role_update_member(uuid,text),
 checkit_private.team_role_editable(uuid),checkit_private.assert_role_institute(text),checkit_private.assert_role_manageable(uuid) from public,anon,authenticated;
revoke all on function public.team_roles_workspace() from public,anon;
grant execute on function public.team_roles_workspace() to authenticated;
notify pgrst,'reload schema';
commit;
$admin_role_source$]);
commit;
