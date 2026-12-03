-- Apply once after managed groups. Existing data and authority are preserved.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:definition-limits-release',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261201050000') then raise exception 'Install managed groups first.'; end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261201070000') then raise exception 'Definition limits are already installed. Do not reapply.'; end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='30s';
create index team_role_definition_actor_rate on checkit_private.team_role_audit(actor_id,created_at) where action in ('create_role','update_role','archive_role');
create index team_group_definition_actor_rate on checkit_private.team_group_audit(actor_id,created_at) where action in ('create_group','update_group','archive_group');
create index team_role_definition_institute_rate on checkit_private.team_role_audit((coalesce(after_state->>'institute_id',before_state->>'institute_id')),created_at) where action='create_role';
create index team_group_definition_institute_rate on checkit_private.team_group_audit((coalesce(after_state->>'institute_id',before_state->>'institute_id')),created_at) where action='create_group';

create function checkit_private.assert_team_definition_budget(destination text,kind text,creating boolean)
returns void language plpgsql security definer set search_path='' as $$
declare active_count integer; definition_limit integer; mutations integer; creations integer; institute_creations integer;
begin
 -- Use the same lock as definition editing, transfers and invitation reservations.
 -- The fresh audit read after acquiring it prevents concurrent quota races.
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 if kind='role' then perform checkit_private.assert_role_institute(destination); definition_limit:=50;
 elsif kind='group' then perform checkit_private.assert_team_group_manager(destination); definition_limit:=100;
 else raise exception 'Choose a supported definition type.' using errcode='22023'; end if;
 select count(*),count(*) filter(where action in ('create_role','create_group')) into mutations,creations from (
  select actor_id,action,created_at from checkit_private.team_role_audit where action in ('create_role','update_role','archive_role') and actor_id=auth.uid() and created_at>clock_timestamp()-interval '1 minute'
  union all
  select actor_id,action,created_at from checkit_private.team_group_audit where action in ('create_group','update_group','archive_group') and actor_id=auth.uid() and created_at>clock_timestamp()-interval '1 minute'
 ) recent;
 if mutations>=30 then raise exception 'Too many role or group changes. Wait a minute before trying again.' using errcode='P0429'; end if;
 if creating then
  if creations>=10 then raise exception 'Too many new roles or groups. Wait a minute before adding another.' using errcode='P0429'; end if;
  select count(*) into institute_creations from (
   select id from checkit_private.team_role_audit where action='create_role' and coalesce(after_state->>'institute_id',before_state->>'institute_id')=destination and created_at>clock_timestamp()-interval '1 hour'
   union all
   select id from checkit_private.team_group_audit where action='create_group' and coalesce(after_state->>'institute_id',before_state->>'institute_id')=destination and created_at>clock_timestamp()-interval '1 hour'
  ) recent;
  if institute_creations>=50 then raise exception 'This institution has added too many roles or groups. Try again later.' using errcode='P0429'; end if;
  if kind='role' then select count(*) into active_count from checkit_private.team_roles where institute_id=destination and archived_at is null;
  else select count(*) into active_count from checkit_private.team_groups where institute_id=destination and archived_at is null; end if;
  if active_count>=definition_limit then raise exception 'This institution has reached its % limit (%). Remove an unused item before adding another.',kind,definition_limit using errcode='P0429'; end if;
 end if;
end $$;

alter function public.save_team_role(uuid,text,text,text[],integer) rename to save_team_role_before_definition_limits;
alter function public.save_team_role_before_definition_limits(uuid,text,text,text[],integer) set schema checkit_private;
revoke all on function checkit_private.save_team_role_before_definition_limits(uuid,text,text,text[],integer) from public,anon,authenticated;
create function public.save_team_role(target_role_id uuid,target_institute text,role_name text,role_permissions text[],expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$ begin
 perform checkit_private.assert_team_definition_budget(target_institute,'role',target_role_id is null);
 return checkit_private.save_team_role_before_definition_limits(target_role_id,target_institute,role_name,role_permissions,expected_version);
end $$;

alter function public.save_team_group(uuid,text,text,text,jsonb,integer) rename to save_team_group_before_definition_limits;
alter function public.save_team_group_before_definition_limits(uuid,text,text,text,jsonb,integer) set schema checkit_private;
revoke all on function checkit_private.save_team_group_before_definition_limits(uuid,text,text,text,jsonb,integer) from public,anon,authenticated;
-- Preserve qualified PL/pgSQL parameters after moving the original function.
do $$ declare definition text; original text; begin
 original:=pg_get_functiondef('checkit_private.save_team_group_before_definition_limits(uuid,text,text,text,jsonb,integer)'::regprocedure);
 definition:=replace(replace(original,'save_team_group.access_mode','save_team_group_before_definition_limits.access_mode'),'save_team_group.locations','save_team_group_before_definition_limits.locations');
 if definition=original then raise exception 'Review group parameter qualification before release.'; end if;
 execute definition;
end $$;

create function public.save_team_group(target_group_id uuid,target_institute text,group_name text,access_mode text,locations jsonb,expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$ begin
 perform checkit_private.assert_team_definition_budget(target_institute,'group',target_group_id is null);
 return checkit_private.save_team_group_before_definition_limits(target_group_id,target_institute,group_name,access_mode,locations,expected_version);
end $$;

alter function public.archive_team_role(uuid,integer) rename to archive_team_role_before_definition_limits;
alter function public.archive_team_role_before_definition_limits(uuid,integer) set schema checkit_private;
revoke all on function checkit_private.archive_team_role_before_definition_limits(uuid,integer) from public,anon,authenticated;
create function public.archive_team_role(target_role_id uuid,expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$ declare destination text; begin
 select institute_id into destination from checkit_private.team_roles where id=target_role_id and archived_at is null;
 perform checkit_private.assert_team_definition_budget(destination,'role',false);
 return checkit_private.archive_team_role_before_definition_limits(target_role_id,expected_version);
end $$;

alter function public.delete_team_role(uuid,integer,uuid) rename to delete_team_role_before_definition_limits;
alter function public.delete_team_role_before_definition_limits(uuid,integer,uuid) set schema checkit_private;
revoke all on function checkit_private.delete_team_role_before_definition_limits(uuid,integer,uuid) from public,anon,authenticated;
create function public.delete_team_role(target_role_id uuid,expected_version integer,replacement_role_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$ declare destination text; begin
 select institute_id into destination from checkit_private.team_roles where id=target_role_id and archived_at is null;
 perform checkit_private.assert_team_definition_budget(destination,'role',false);
 return checkit_private.delete_team_role_before_definition_limits(target_role_id,expected_version,replacement_role_id);
end $$;

alter function public.archive_team_group(uuid,integer) rename to archive_team_group_before_definition_limits;
alter function public.archive_team_group_before_definition_limits(uuid,integer) set schema checkit_private;
revoke all on function checkit_private.archive_team_group_before_definition_limits(uuid,integer) from public,anon,authenticated;
create function public.archive_team_group(target_group_id uuid,expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$ declare destination text; begin
 select institute_id into destination from checkit_private.team_groups where id=target_group_id and archived_at is null;
 perform checkit_private.assert_team_definition_budget(destination,'group',false);
 return checkit_private.archive_team_group_before_definition_limits(target_group_id,expected_version);
end $$;

revoke all on function checkit_private.assert_team_definition_budget(text,text,boolean) from public,anon,authenticated;
revoke all on function public.save_team_role(uuid,text,text,text[],integer),public.save_team_group(uuid,text,text,text,jsonb,integer),public.archive_team_role(uuid,integer),public.delete_team_role(uuid,integer,uuid),public.archive_team_group(uuid,integer) from public,anon;
grant execute on function public.save_team_role(uuid,text,text,text[],integer),public.save_team_group(uuid,text,text,text,jsonb,integer),public.archive_team_role(uuid,integer),public.delete_team_role(uuid,integer,uuid),public.archive_team_group(uuid,integer) to authenticated;
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261201070000','team_definition_limits',array[$source$-- Bound role/group creation and repeated definition mutations at the server.
-- Existing roles, groups, memberships, scopes and permissions are unchanged.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create index team_role_definition_actor_rate on checkit_private.team_role_audit(actor_id,created_at) where action in ('create_role','update_role','archive_role');
create index team_group_definition_actor_rate on checkit_private.team_group_audit(actor_id,created_at) where action in ('create_group','update_group','archive_group');
create index team_role_definition_institute_rate on checkit_private.team_role_audit((coalesce(after_state->>'institute_id',before_state->>'institute_id')),created_at) where action='create_role';
create index team_group_definition_institute_rate on checkit_private.team_group_audit((coalesce(after_state->>'institute_id',before_state->>'institute_id')),created_at) where action='create_group';

create function checkit_private.assert_team_definition_budget(destination text,kind text,creating boolean)
returns void language plpgsql security definer set search_path='' as $$
declare active_count integer; definition_limit integer; mutations integer; creations integer; institute_creations integer;
begin
 -- Use the same lock as definition editing, transfers and invitation reservations.
 -- The fresh audit read after acquiring it prevents concurrent quota races.
 perform pg_advisory_xact_lock(hashtextextended('checkit:custom-roles',0));
 if kind='role' then perform checkit_private.assert_role_institute(destination); definition_limit:=50;
 elsif kind='group' then perform checkit_private.assert_team_group_manager(destination); definition_limit:=100;
 else raise exception 'Choose a supported definition type.' using errcode='22023'; end if;
 select count(*),count(*) filter(where action in ('create_role','create_group')) into mutations,creations from (
  select actor_id,action,created_at from checkit_private.team_role_audit where action in ('create_role','update_role','archive_role') and actor_id=auth.uid() and created_at>clock_timestamp()-interval '1 minute'
  union all
  select actor_id,action,created_at from checkit_private.team_group_audit where action in ('create_group','update_group','archive_group') and actor_id=auth.uid() and created_at>clock_timestamp()-interval '1 minute'
 ) recent;
 if mutations>=30 then raise exception 'Too many role or group changes. Wait a minute before trying again.' using errcode='P0429'; end if;
 if creating then
  if creations>=10 then raise exception 'Too many new roles or groups. Wait a minute before adding another.' using errcode='P0429'; end if;
  select count(*) into institute_creations from (
   select id from checkit_private.team_role_audit where action='create_role' and coalesce(after_state->>'institute_id',before_state->>'institute_id')=destination and created_at>clock_timestamp()-interval '1 hour'
   union all
   select id from checkit_private.team_group_audit where action='create_group' and coalesce(after_state->>'institute_id',before_state->>'institute_id')=destination and created_at>clock_timestamp()-interval '1 hour'
  ) recent;
  if institute_creations>=50 then raise exception 'This institution has added too many roles or groups. Try again later.' using errcode='P0429'; end if;
  if kind='role' then select count(*) into active_count from checkit_private.team_roles where institute_id=destination and archived_at is null;
  else select count(*) into active_count from checkit_private.team_groups where institute_id=destination and archived_at is null; end if;
  if active_count>=definition_limit then raise exception 'This institution has reached its % limit (%). Remove an unused item before adding another.',kind,definition_limit using errcode='P0429'; end if;
 end if;
end $$;

alter function public.save_team_role(uuid,text,text,text[],integer) rename to save_team_role_before_definition_limits;
alter function public.save_team_role_before_definition_limits(uuid,text,text,text[],integer) set schema checkit_private;
revoke all on function checkit_private.save_team_role_before_definition_limits(uuid,text,text,text[],integer) from public,anon,authenticated;
create function public.save_team_role(target_role_id uuid,target_institute text,role_name text,role_permissions text[],expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$ begin
 perform checkit_private.assert_team_definition_budget(target_institute,'role',target_role_id is null);
 return checkit_private.save_team_role_before_definition_limits(target_role_id,target_institute,role_name,role_permissions,expected_version);
end $$;

alter function public.save_team_group(uuid,text,text,text,jsonb,integer) rename to save_team_group_before_definition_limits;
alter function public.save_team_group_before_definition_limits(uuid,text,text,text,jsonb,integer) set schema checkit_private;
revoke all on function checkit_private.save_team_group_before_definition_limits(uuid,text,text,text,jsonb,integer) from public,anon,authenticated;
-- Preserve qualified PL/pgSQL parameters after moving the original function.
do $$ declare definition text; original text; begin
 original:=pg_get_functiondef('checkit_private.save_team_group_before_definition_limits(uuid,text,text,text,jsonb,integer)'::regprocedure);
 definition:=replace(replace(original,'save_team_group.access_mode','save_team_group_before_definition_limits.access_mode'),'save_team_group.locations','save_team_group_before_definition_limits.locations');
 if definition=original then raise exception 'Review group parameter qualification before release.'; end if;
 execute definition;
end $$;

create function public.save_team_group(target_group_id uuid,target_institute text,group_name text,access_mode text,locations jsonb,expected_version integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$ begin
 perform checkit_private.assert_team_definition_budget(target_institute,'group',target_group_id is null);
 return checkit_private.save_team_group_before_definition_limits(target_group_id,target_institute,group_name,access_mode,locations,expected_version);
end $$;

alter function public.archive_team_role(uuid,integer) rename to archive_team_role_before_definition_limits;
alter function public.archive_team_role_before_definition_limits(uuid,integer) set schema checkit_private;
revoke all on function checkit_private.archive_team_role_before_definition_limits(uuid,integer) from public,anon,authenticated;
create function public.archive_team_role(target_role_id uuid,expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$ declare destination text; begin
 select institute_id into destination from checkit_private.team_roles where id=target_role_id and archived_at is null;
 perform checkit_private.assert_team_definition_budget(destination,'role',false);
 return checkit_private.archive_team_role_before_definition_limits(target_role_id,expected_version);
end $$;

alter function public.delete_team_role(uuid,integer,uuid) rename to delete_team_role_before_definition_limits;
alter function public.delete_team_role_before_definition_limits(uuid,integer,uuid) set schema checkit_private;
revoke all on function checkit_private.delete_team_role_before_definition_limits(uuid,integer,uuid) from public,anon,authenticated;
create function public.delete_team_role(target_role_id uuid,expected_version integer,replacement_role_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$ declare destination text; begin
 select institute_id into destination from checkit_private.team_roles where id=target_role_id and archived_at is null;
 perform checkit_private.assert_team_definition_budget(destination,'role',false);
 return checkit_private.delete_team_role_before_definition_limits(target_role_id,expected_version,replacement_role_id);
end $$;

alter function public.archive_team_group(uuid,integer) rename to archive_team_group_before_definition_limits;
alter function public.archive_team_group_before_definition_limits(uuid,integer) set schema checkit_private;
revoke all on function checkit_private.archive_team_group_before_definition_limits(uuid,integer) from public,anon,authenticated;
create function public.archive_team_group(target_group_id uuid,expected_version integer)
returns jsonb language plpgsql security definer set search_path='' as $$ declare destination text; begin
 select institute_id into destination from checkit_private.team_groups where id=target_group_id and archived_at is null;
 perform checkit_private.assert_team_definition_budget(destination,'group',false);
 return checkit_private.archive_team_group_before_definition_limits(target_group_id,expected_version);
end $$;

revoke all on function checkit_private.assert_team_definition_budget(text,text,boolean) from public,anon,authenticated;
revoke all on function public.save_team_role(uuid,text,text,text[],integer),public.save_team_group(uuid,text,text,text,jsonb,integer),public.archive_team_role(uuid,integer),public.delete_team_role(uuid,integer,uuid),public.archive_team_group(uuid,integer) from public,anon;
grant execute on function public.save_team_role(uuid,text,text,text[],integer),public.save_team_group(uuid,text,text,text,jsonb,integer),public.archive_team_role(uuid,integer),public.delete_team_role(uuid,integer,uuid),public.archive_team_group(uuid,integer) to authenticated;
notify pgrst,'reload schema';
commit;
$source$]);
commit;
