-- Apply once after managed groups and definition limits.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:group-permissions-release',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261201070000') then raise exception 'Install definition limits first.';end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261202010000') then raise exception 'Group permissions are already installed.';end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='30s';
alter table checkit_private.team_roles drop constraint team_role_permissions_supported;
alter table checkit_private.team_roles add constraint team_role_permissions_supported check (
 permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage','team.groups.manage']::text[]
 and 'analytics.read'=any(permissions) and cardinality(permissions)<=8 and array_ndims(permissions)=1
 and array_position(permissions,null) is null);
-- Built-in Admins retain their existing group authority; no custom role is upgraded.
do $capabilities$
declare original text; definition text; signature text;
begin
 original:=pg_get_functiondef('checkit_private.team_permissions(uuid)'::regprocedure);
 definition:=replace(original,$old$'team.roles.assign','team.roles.manage']$old$,$new$'team.roles.assign','team.roles.manage','team.groups.manage']$new$);
 if definition=original then raise exception 'Review built-in permissions before group delegation.';end if;
 execute definition;
 original:=pg_get_functiondef('checkit_private.save_team_role_before_definition_limits(uuid,text,text,text[],integer)'::regprocedure);
 definition:=replace(original,$old$'team.roles.assign','team.roles.manage']$old$,$new$'team.roles.assign','team.roles.manage','team.groups.manage']$new$);
 definition:=replace(definition,'cardinality(role_permissions)>7','cardinality(role_permissions)>8');
 if definition=original then raise exception 'Review role permission validation.';end if;
 execute definition;
 -- These shared member/scope checks still reject self, stronger members,
 -- protected levels, foreign institutes and wider locations. Entry points for
 -- assigning/editing roles keep their separate explicit role-permission guard.
 foreach signature in array array['checkit_private.assert_custom_role_member(uuid)',
  'checkit_private.delegated_team_workspace()','checkit_private.team_roles_workspace_without_groups()'] loop
 original:=pg_get_functiondef(signature::regprocedure);
 definition:=replace(original,$old$array['team.roles.assign','team.roles.manage']$old$,$new$array['team.roles.assign','team.roles.manage','team.groups.manage']$new$);
 if definition=original then raise exception 'Review group delegation guard for %.',signature;end if;
 execute definition;
 end loop;
end $capabilities$;
create or replace function checkit_private.assert_team_group_manager(destination text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if actor.id is null or not coalesce(public.portal_account_ready(),false)
  or not 'team.groups.manage'=any(checkit_private.team_permissions(actor.id))
  or (actor.role is distinct from 'checkit_admin' and actor.assigned_institute::text is distinct from destination)
  or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'You cannot manage groups in this institution.' using errcode='42501';end if;
end $$;
do $scopes$ declare original text;definition text;begin
 original:=pg_get_functiondef('checkit_private.validate_team_access(text,text,jsonb,text[])'::regprocedure);
 definition:=replace(original,$old$coalesce(actor.role::text,'') not in ('admin','checkit_admin')$old$,$new$(coalesce(actor.role::text,'') not in ('admin','checkit_admin') and not 'team.groups.manage'=any(checkit_private.team_permissions(actor.id)))$new$);
 definition:=replace(definition,$old$actor.role='admin' and actor.assigned_institute::text is distinct from destination$old$,$new$actor.role is distinct from 'checkit_admin' and actor.assigned_institute::text is distinct from destination$new$);
 if definition=original then raise exception 'Review delegated group location validation.';end if;
 execute definition;
 original:=pg_get_functiondef('public.team_roles_workspace()'::regprocedure);
 definition:=replace(original,$old$actor.role in ('admin','checkit_admin')$old$,$new$'team.groups.manage'=any(checkit_private.team_permissions(actor.id))$new$);
 definition:=replace(definition,$old$'groups_version',1$old$,$new$'group_permissions_version',1,'groups_version',1$new$);
 if definition=original then raise exception 'Review group management workspace.';end if;
 execute definition;
end $scopes$;
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261202010000','delegated_group_management',array[$source$-- Delegable group management preserves existing scope, member and quota guards.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
alter table checkit_private.team_roles drop constraint team_role_permissions_supported;
alter table checkit_private.team_roles add constraint team_role_permissions_supported check (
 permissions <@ array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage','team.groups.manage']::text[]
 and 'analytics.read'=any(permissions) and cardinality(permissions)<=8 and array_ndims(permissions)=1
 and array_position(permissions,null) is null);
-- Built-in Admins retain their existing group authority; no custom role is upgraded.
do $capabilities$
declare original text; definition text; signature text;
begin
 original:=pg_get_functiondef('checkit_private.team_permissions(uuid)'::regprocedure);
 definition:=replace(original,$old$'team.roles.assign','team.roles.manage']$old$,$new$'team.roles.assign','team.roles.manage','team.groups.manage']$new$);
 if definition=original then raise exception 'Review built-in permissions before group delegation.';end if;
 execute definition;
 original:=pg_get_functiondef('checkit_private.save_team_role_before_definition_limits(uuid,text,text,text[],integer)'::regprocedure);
 definition:=replace(original,$old$'team.roles.assign','team.roles.manage']$old$,$new$'team.roles.assign','team.roles.manage','team.groups.manage']$new$);
 definition:=replace(definition,'cardinality(role_permissions)>7','cardinality(role_permissions)>8');
 if definition=original then raise exception 'Review role permission validation.';end if;
 execute definition;
 -- These shared member/scope checks still reject self, stronger members,
 -- protected levels, foreign institutes and wider locations. Entry points for
 -- assigning/editing roles keep their separate explicit role-permission guard.
 foreach signature in array array['checkit_private.assert_custom_role_member(uuid)',
  'checkit_private.delegated_team_workspace()','checkit_private.team_roles_workspace_without_groups()'] loop
 original:=pg_get_functiondef(signature::regprocedure);
 definition:=replace(original,$old$array['team.roles.assign','team.roles.manage']$old$,$new$array['team.roles.assign','team.roles.manage','team.groups.manage']$new$);
 if definition=original then raise exception 'Review group delegation guard for %.',signature;end if;
 execute definition;
 end loop;
end $capabilities$;
create or replace function checkit_private.assert_team_group_manager(destination text)
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
 perform public.require_mfa();
 select * into actor from public.profile where id=auth.uid();
 if actor.id is null or not coalesce(public.portal_account_ready(),false)
  or not 'team.groups.manage'=any(checkit_private.team_permissions(actor.id))
  or (actor.role is distinct from 'checkit_admin' and actor.assigned_institute::text is distinct from destination)
  or not exists(select 1 from public.institutes i where i.institute_id::text=destination and public.checkit_review_institute_visible(destination)) then
  raise exception 'You cannot manage groups in this institution.' using errcode='42501';end if;
end $$;
do $scopes$ declare original text;definition text;begin
 original:=pg_get_functiondef('checkit_private.validate_team_access(text,text,jsonb,text[])'::regprocedure);
 definition:=replace(original,$old$coalesce(actor.role::text,'') not in ('admin','checkit_admin')$old$,$new$(coalesce(actor.role::text,'') not in ('admin','checkit_admin') and not 'team.groups.manage'=any(checkit_private.team_permissions(actor.id)))$new$);
 definition:=replace(definition,$old$actor.role='admin' and actor.assigned_institute::text is distinct from destination$old$,$new$actor.role is distinct from 'checkit_admin' and actor.assigned_institute::text is distinct from destination$new$);
 if definition=original then raise exception 'Review delegated group location validation.';end if;
 execute definition;
 original:=pg_get_functiondef('public.team_roles_workspace()'::regprocedure);
 definition:=replace(original,$old$actor.role in ('admin','checkit_admin')$old$,$new$'team.groups.manage'=any(checkit_private.team_permissions(actor.id))$new$);
 definition:=replace(definition,$old$'groups_version',1$old$,$new$'group_permissions_version',1,'groups_version',1$new$);
 if definition=original then raise exception 'Review group management workspace.';end if;
 execute definition;
end $scopes$;
notify pgrst,'reload schema';
commit;
$source$]);
commit;
