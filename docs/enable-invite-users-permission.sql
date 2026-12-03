-- Install only the reviewed explicit invitation permission change.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:invite-users-permission',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261202060000') then raise exception 'Install the provider-order invitation repair first.';end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261202070000') then raise exception 'Invite users permission is already installed.';end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='30s';
alter table checkit_private.team_roles drop constraint team_role_permissions_supported;
alter table checkit_private.team_roles add constraint team_role_permissions_supported check (
 permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage','team.groups.manage','team.users.invite']::text[]
 and 'analytics.read'=any(permissions) and cardinality(permissions)<=9 and array_ndims(permissions)=1
 and array_position(permissions,null) is null);
do $permissions$ declare signature text;original text;definition text;begin
 foreach signature in array array['checkit_private.team_permissions(uuid)',
  'checkit_private.save_team_role_before_definition_limits(uuid,text,text,text[],integer)'] loop
  original:=pg_get_functiondef(signature::regprocedure);
  definition:=replace(original,$old$'team.groups.manage']$old$,$new$'team.groups.manage','team.users.invite']$new$);
  definition:=replace(definition,'cardinality(role_permissions)>8','cardinality(role_permissions)>9');
  if definition=original then raise exception 'Review invitation permission catalog for %.',signature;end if;
  execute definition;
 end loop;
 -- Invite-only delegates receive the scoped read workspace, never role/group write authority.
 foreach signature in array array['checkit_private.delegated_team_workspace()',
  'checkit_private.team_roles_workspace_without_groups()'] loop
  original:=pg_get_functiondef(signature::regprocedure);
  definition:=replace(original,$old$array['team.roles.assign','team.roles.manage','team.groups.manage']$old$,
   $new$array['team.roles.assign','team.roles.manage','team.groups.manage','team.users.invite']$new$);
  if definition=original then raise exception 'Review invitation workspace for %.',signature;end if;
  execute definition;
 end loop;
 original:=pg_get_functiondef('public.team_roles_workspace()'::regprocedure);
 definition:=replace(original,$old$'group_permissions_version',1$old$,$new$'invite_users_version',1,'group_permissions_version',1$new$);
 if definition=original then raise exception 'Review invitation workspace version.';end if;
 execute definition;
 original:=pg_get_functiondef('public.team_permission_status()'::regprocedure);
 definition:=replace(original,$old$'access_version',2$old$,$new$'invite_users_version',1,'access_version',2$new$);
 if definition=original then raise exception 'Review invitation status version.';end if;
 execute definition;
end $permissions$;

create function checkit_private.invitation_role_allowed(actor_id uuid,destination text,level text,role_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile actor where actor.id=actor_id
  and 'team.users.invite'=any(checkit_private.team_permissions(actor.id))
  and (public.checkit_review_institute_visible(destination) or actor.assigned_institute::text=destination)
  and (actor.role='checkit_admin' or (actor.assigned_institute::text=destination and
   (case when actor.role='admin' then level='admin' and role_id is null
    else level in ('viewer','field_operator') and exists(select 1 from checkit_private.team_roles r
     where r.id=role_id and r.archived_at is null and r.institute_id=destination
      and r.permissions <@ checkit_private.team_permissions(actor.id)) end))));
$$;
create function checkit_private.invitation_scope_allowed(actor_id uuid,destination text,mode text,places jsonb)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile actor where actor.id=actor_id
  and 'team.users.invite'=any(checkit_private.team_permissions(actor.id))
  and (actor.role='checkit_admin' or (actor.assigned_institute::text=destination and
   case when mode='all' then checkit_private.team_unrestricted(actor.id) and places='[]'::jsonb
    when mode='selected' and jsonb_typeof(places)='array' and jsonb_array_length(places)>0 then
     not exists(select 1 from jsonb_array_elements(places) place where
      not checkit_private.team_location_valid(destination,place) or not checkit_private.team_can_delegate(actor.id,place))
    else false end)));
$$;
create function checkit_private.invitation_target_allowed(actor_id uuid,target_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile target left join checkit_private.team_access a on a.profile_id=target.id
  left join checkit_private.team_role_memberships m on m.profile_id=target.id
  where target.id=target_id and target.id<>actor_id
   and (a.profile_id is null or a.institute_id=target.assigned_institute::text)
   and checkit_private.invitation_role_allowed(actor_id,target.assigned_institute::text,target.role::text,m.role_id)
   and checkit_private.team_permissions(target.id) <@ checkit_private.team_permissions(actor_id)
   and checkit_private.invitation_scope_allowed(actor_id,target.assigned_institute::text,coalesce(a.access_mode,'all'),coalesce(a.locations,'[]'::jsonb)));
$$;
create function checkit_private.assert_invitation_plan(plan checkit_private.team_invitation_requests)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not checkit_private.invitation_role_allowed(plan.actor_id,plan.institute_id,plan.invited_role,plan.custom_role_id)
  or not checkit_private.invitation_scope_allowed(plan.actor_id,plan.institute_id,plan.access_mode,plan.locations) then
  raise exception 'Invitation exceeds your current permissions or locations.' using errcode='42501';end if;
end $$;

-- Keep the original email binding, role lock and shared quota implementation.
do $reserve$ declare original text;definition text;old_fragment text;new_fragment text;begin
 original:=pg_get_functiondef('checkit_private.reserve_team_invitation_without_groups(text,text,text,text,jsonb,text[],uuid,uuid)'::regprocedure);
 definition:=replace(original,$old$coalesce(actor.role::text,'') not in ('admin','checkit_admin')$old$,
  $new$not 'team.users.invite'=any(checkit_private.team_permissions(actor.id))$new$);
 if definition=original then raise exception 'Review invitation reservation permission gate.';end if;
 original:=definition;
 definition:=replace(definition,'else perform checkit_private.assert_team_member_scope(target.id); end if;',
  $new$elsif actor.role='checkit_admin' then perform checkit_private.assert_team_member_scope(target.id);
  elsif not checkit_private.invitation_target_allowed(actor.id,target.id) then raise exception 'Invite not allowed for this member or scope.' using errcode='42501';end if;$new$);
 if definition=original then raise exception 'Review delegated resend guard.';end if;
 old_fragment:=$old$else
  if actor.role='admin' then
   -- Scope comes from the database, never from invitation form fields.$old$;
 new_fragment:=$new$else
  if actor.role not in ('admin','checkit_admin') and (invite_role is distinct from 'field_operator'
   or not checkit_private.invitation_role_allowed(actor.id,target_institute,invite_role,custom_role_id)) then
   raise exception 'Choose an institution role within your invitation authority.' using errcode='42501';end if;
  if actor.role<>'checkit_admin' then
   -- Scope comes from the database, never from invitation form fields.$new$;
 original:=definition;definition:=replace(definition,old_fragment,new_fragment);
 if definition=original then raise exception 'Review inherited delegated invitation scope.';end if;
 original:=definition;
 definition:=replace(definition,'perform checkit_private.validate_team_access(target_institute,access_mode,locations,groups);',
  $new$if actor.role='checkit_admin' then perform checkit_private.validate_team_access(target_institute,access_mode,locations,groups);
  elsif not checkit_private.invitation_scope_allowed(actor.id,target_institute,access_mode,locations) then
   raise exception 'Invitation exceeds your current locations.' using errcode='42501';end if;$new$);
 if definition=original then raise exception 'Review invitation-only scope validation.';end if;
 execute definition;
end $reserve$;

-- Recheck live permission at service delivery, profile creation and delivery recording.
-- The two-argument routine stays private; it cannot be called as a client bypass.
do $delivery$ declare original text;definition text;begin
 original:=pg_get_functiondef('public.authorize_invitation_delivery(uuid,uuid)'::regprocedure);
 definition:=replace(original,$old$actor.role not in ('admin','checkit_admin')$old$,
  $new$not 'team.users.invite'=any(checkit_private.team_permissions(actor.id))$new$);
 if definition=original then raise exception 'Review delivery permission gate.';end if;
 original:=definition;
 definition:=replace(definition,'if actor.role=''admin'' and not checkit_private.admin_invite_target_allowed(actor.id,target.id) then',
  'if actor.role<>''checkit_admin'' and not checkit_private.invitation_target_allowed(actor.id,target.id) then');
 if definition=original then raise exception 'Review delivery target authority.';end if;
 execute definition;
 original:=pg_get_functiondef('public.authorize_invitation_delivery(uuid,uuid,uuid)'::regprocedure);
 definition:=replace(original,'allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);',
  'perform checkit_private.assert_invitation_plan(plan); allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);');
 if definition=original then raise exception 'Review reserved-plan delivery check.';end if;
 execute definition;
 original:=pg_get_functiondef('checkit_private.apply_custom_team_invitation_plan()'::regprocedure);
 definition:=replace(original,'-- Reproduce the original atomic grant installation with an extra role check.',
  'perform checkit_private.assert_invitation_plan(plan); -- Reproduce the original atomic grant installation with an extra role check.');
 if definition=original then raise exception 'Review profile creation invitation guard.';end if;
 execute definition;
end $delivery$;

revoke all on function checkit_private.invitation_role_allowed(uuid,text,text,uuid),
 checkit_private.invitation_scope_allowed(uuid,text,text,jsonb),checkit_private.invitation_target_allowed(uuid,uuid),
 checkit_private.assert_invitation_plan(checkit_private.team_invitation_requests) from public,anon,authenticated;
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261202070000','invite_users_permission',array[$source$-- Explicit invitation capability. Existing custom roles and grants are unchanged.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
alter table checkit_private.team_roles drop constraint team_role_permissions_supported;
alter table checkit_private.team_roles add constraint team_role_permissions_supported check (
 permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage','team.groups.manage','team.users.invite']::text[]
 and 'analytics.read'=any(permissions) and cardinality(permissions)<=9 and array_ndims(permissions)=1
 and array_position(permissions,null) is null);
do $permissions$ declare signature text;original text;definition text;begin
 foreach signature in array array['checkit_private.team_permissions(uuid)',
  'checkit_private.save_team_role_before_definition_limits(uuid,text,text,text[],integer)'] loop
  original:=pg_get_functiondef(signature::regprocedure);
  definition:=replace(original,$old$'team.groups.manage']$old$,$new$'team.groups.manage','team.users.invite']$new$);
  definition:=replace(definition,'cardinality(role_permissions)>8','cardinality(role_permissions)>9');
  if definition=original then raise exception 'Review invitation permission catalog for %.',signature;end if;
  execute definition;
 end loop;
 -- Invite-only delegates receive the scoped read workspace, never role/group write authority.
 foreach signature in array array['checkit_private.delegated_team_workspace()',
  'checkit_private.team_roles_workspace_without_groups()'] loop
  original:=pg_get_functiondef(signature::regprocedure);
  definition:=replace(original,$old$array['team.roles.assign','team.roles.manage','team.groups.manage']$old$,
   $new$array['team.roles.assign','team.roles.manage','team.groups.manage','team.users.invite']$new$);
  if definition=original then raise exception 'Review invitation workspace for %.',signature;end if;
  execute definition;
 end loop;
 original:=pg_get_functiondef('public.team_roles_workspace()'::regprocedure);
 definition:=replace(original,$old$'group_permissions_version',1$old$,$new$'invite_users_version',1,'group_permissions_version',1$new$);
 if definition=original then raise exception 'Review invitation workspace version.';end if;
 execute definition;
 original:=pg_get_functiondef('public.team_permission_status()'::regprocedure);
 definition:=replace(original,$old$'access_version',2$old$,$new$'invite_users_version',1,'access_version',2$new$);
 if definition=original then raise exception 'Review invitation status version.';end if;
 execute definition;
end $permissions$;

create function checkit_private.invitation_role_allowed(actor_id uuid,destination text,level text,role_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile actor where actor.id=actor_id
  and 'team.users.invite'=any(checkit_private.team_permissions(actor.id))
  and (public.checkit_review_institute_visible(destination) or actor.assigned_institute::text=destination)
  and (actor.role='checkit_admin' or (actor.assigned_institute::text=destination and
   (case when actor.role='admin' then level='admin' and role_id is null
    else level in ('viewer','field_operator') and exists(select 1 from checkit_private.team_roles r
     where r.id=role_id and r.archived_at is null and r.institute_id=destination
      and r.permissions <@ checkit_private.team_permissions(actor.id)) end))));
$$;
create function checkit_private.invitation_scope_allowed(actor_id uuid,destination text,mode text,places jsonb)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile actor where actor.id=actor_id
  and 'team.users.invite'=any(checkit_private.team_permissions(actor.id))
  and (actor.role='checkit_admin' or (actor.assigned_institute::text=destination and
   case when mode='all' then checkit_private.team_unrestricted(actor.id) and places='[]'::jsonb
    when mode='selected' and jsonb_typeof(places)='array' and jsonb_array_length(places)>0 then
     not exists(select 1 from jsonb_array_elements(places) place where
      not checkit_private.team_location_valid(destination,place) or not checkit_private.team_can_delegate(actor.id,place))
    else false end)));
$$;
create function checkit_private.invitation_target_allowed(actor_id uuid,target_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile target left join checkit_private.team_access a on a.profile_id=target.id
  left join checkit_private.team_role_memberships m on m.profile_id=target.id
  where target.id=target_id and target.id<>actor_id
   and (a.profile_id is null or a.institute_id=target.assigned_institute::text)
   and checkit_private.invitation_role_allowed(actor_id,target.assigned_institute::text,target.role::text,m.role_id)
   and checkit_private.team_permissions(target.id) <@ checkit_private.team_permissions(actor_id)
   and checkit_private.invitation_scope_allowed(actor_id,target.assigned_institute::text,coalesce(a.access_mode,'all'),coalesce(a.locations,'[]'::jsonb)));
$$;
create function checkit_private.assert_invitation_plan(plan checkit_private.team_invitation_requests)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not checkit_private.invitation_role_allowed(plan.actor_id,plan.institute_id,plan.invited_role,plan.custom_role_id)
  or not checkit_private.invitation_scope_allowed(plan.actor_id,plan.institute_id,plan.access_mode,plan.locations) then
  raise exception 'Invitation exceeds your current permissions or locations.' using errcode='42501';end if;
end $$;

-- Keep the original email binding, role lock and shared quota implementation.
do $reserve$ declare original text;definition text;old_fragment text;new_fragment text;begin
 original:=pg_get_functiondef('checkit_private.reserve_team_invitation_without_groups(text,text,text,text,jsonb,text[],uuid,uuid)'::regprocedure);
 definition:=replace(original,$old$coalesce(actor.role::text,'') not in ('admin','checkit_admin')$old$,
  $new$not 'team.users.invite'=any(checkit_private.team_permissions(actor.id))$new$);
 if definition=original then raise exception 'Review invitation reservation permission gate.';end if;
 original:=definition;
 definition:=replace(definition,'else perform checkit_private.assert_team_member_scope(target.id); end if;',
  $new$elsif actor.role='checkit_admin' then perform checkit_private.assert_team_member_scope(target.id);
  elsif not checkit_private.invitation_target_allowed(actor.id,target.id) then raise exception 'Invite not allowed for this member or scope.' using errcode='42501';end if;$new$);
 if definition=original then raise exception 'Review delegated resend guard.';end if;
 old_fragment:=$old$else
  if actor.role='admin' then
   -- Scope comes from the database, never from invitation form fields.$old$;
 new_fragment:=$new$else
  if actor.role not in ('admin','checkit_admin') and (invite_role is distinct from 'field_operator'
   or not checkit_private.invitation_role_allowed(actor.id,target_institute,invite_role,custom_role_id)) then
   raise exception 'Choose an institution role within your invitation authority.' using errcode='42501';end if;
  if actor.role<>'checkit_admin' then
   -- Scope comes from the database, never from invitation form fields.$new$;
 original:=definition;definition:=replace(definition,old_fragment,new_fragment);
 if definition=original then raise exception 'Review inherited delegated invitation scope.';end if;
 original:=definition;
 definition:=replace(definition,'perform checkit_private.validate_team_access(target_institute,access_mode,locations,groups);',
  $new$if actor.role='checkit_admin' then perform checkit_private.validate_team_access(target_institute,access_mode,locations,groups);
  elsif not checkit_private.invitation_scope_allowed(actor.id,target_institute,access_mode,locations) then
   raise exception 'Invitation exceeds your current locations.' using errcode='42501';end if;$new$);
 if definition=original then raise exception 'Review invitation-only scope validation.';end if;
 execute definition;
end $reserve$;

-- Recheck live permission at service delivery, profile creation and delivery recording.
-- The two-argument routine stays private; it cannot be called as a client bypass.
do $delivery$ declare original text;definition text;begin
 original:=pg_get_functiondef('public.authorize_invitation_delivery(uuid,uuid)'::regprocedure);
 definition:=replace(original,$old$actor.role not in ('admin','checkit_admin')$old$,
  $new$not 'team.users.invite'=any(checkit_private.team_permissions(actor.id))$new$);
 if definition=original then raise exception 'Review delivery permission gate.';end if;
 original:=definition;
 definition:=replace(definition,'if actor.role=''admin'' and not checkit_private.admin_invite_target_allowed(actor.id,target.id) then',
  'if actor.role<>''checkit_admin'' and not checkit_private.invitation_target_allowed(actor.id,target.id) then');
 if definition=original then raise exception 'Review delivery target authority.';end if;
 execute definition;
 original:=pg_get_functiondef('public.authorize_invitation_delivery(uuid,uuid,uuid)'::regprocedure);
 definition:=replace(original,'allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);',
  'perform checkit_private.assert_invitation_plan(plan); allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);');
 if definition=original then raise exception 'Review reserved-plan delivery check.';end if;
 execute definition;
 original:=pg_get_functiondef('checkit_private.apply_custom_team_invitation_plan()'::regprocedure);
 definition:=replace(original,'-- Reproduce the original atomic grant installation with an extra role check.',
  'perform checkit_private.assert_invitation_plan(plan); -- Reproduce the original atomic grant installation with an extra role check.');
 if definition=original then raise exception 'Review profile creation invitation guard.';end if;
 execute definition;
end $delivery$;

revoke all on function checkit_private.invitation_role_allowed(uuid,text,text,uuid),
 checkit_private.invitation_scope_allowed(uuid,text,text,jsonb),checkit_private.invitation_target_allowed(uuid,uuid),
 checkit_private.assert_invitation_plan(checkit_private.team_invitation_requests) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
$source$]);
commit;
