-- Apply once after the invitation profile plan repair.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:shared-field-teams-access',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261202030000') then raise exception 'Install invitation profile preparation first.';end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261202040000') then raise exception 'Shared Field Teams access is already installed.';end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='30s';
create or replace function public.team_permission_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; member_access checkit_private.team_access; assigned_role checkit_private.team_roles; permissions text[];
begin
 perform public.require_mfa();
 if not coalesce(public.portal_account_ready(),false) or not coalesce(public.mfa_access_allowed(),false) then raise exception 'Complete sign-in first.' using errcode='42501';end if;
 select * into actor from public.profile where id=auth.uid();
 if actor.id is null then raise exception 'Your profile is unavailable.' using errcode='42501';end if;
 select r.* into assigned_role from checkit_private.team_role_memberships m join checkit_private.team_roles r on r.id=m.role_id
  where m.profile_id=actor.id and r.institute_id=actor.assigned_institute::text and r.archived_at is null and actor.role in ('viewer','field_operator');
 select * into member_access from checkit_private.team_access where profile_id=actor.id and institute_id=actor.assigned_institute::text;
 permissions:=checkit_private.team_permissions(actor.id);
 return jsonb_build_object('access_version',2,'profile_id',actor.id,'role',actor.role,'institute_id',actor.assigned_institute,
  'role_name',coalesce(assigned_role.name,case actor.role when 'checkit_admin' then 'System Admin' when 'admin' then 'Admin'
    when 'checkit_field_operator' then 'CheckIt Field Operator' when 'field_operator' then 'Field Operator' else 'Viewer' end),
  'custom_role_id',assigned_role.id,'permissions',to_jsonb(permissions),
  'access_mode',case when checkit_private.team_unrestricted(actor.id) then 'all' else 'selected' end,
  'locations',coalesce(member_access.locations,'[]'::jsonb),'groups',to_jsonb(coalesce(member_access.groups,'{}'::text[])));
end $$;
revoke all on function public.team_permission_status() from public,anon;
grant execute on function public.team_permission_status() to authenticated;
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261202040000','shared_field_teams_access',array[$source$-- Field Teams and the portals consume one current, self-only authority record.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create or replace function public.team_permission_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; member_access checkit_private.team_access; assigned_role checkit_private.team_roles; permissions text[];
begin
 perform public.require_mfa();
 if not coalesce(public.portal_account_ready(),false) or not coalesce(public.mfa_access_allowed(),false) then raise exception 'Complete sign-in first.' using errcode='42501';end if;
 select * into actor from public.profile where id=auth.uid();
 if actor.id is null then raise exception 'Your profile is unavailable.' using errcode='42501';end if;
 select r.* into assigned_role from checkit_private.team_role_memberships m join checkit_private.team_roles r on r.id=m.role_id
  where m.profile_id=actor.id and r.institute_id=actor.assigned_institute::text and r.archived_at is null and actor.role in ('viewer','field_operator');
 select * into member_access from checkit_private.team_access where profile_id=actor.id and institute_id=actor.assigned_institute::text;
 permissions:=checkit_private.team_permissions(actor.id);
 return jsonb_build_object('access_version',2,'profile_id',actor.id,'role',actor.role,'institute_id',actor.assigned_institute,
  'role_name',coalesce(assigned_role.name,case actor.role when 'checkit_admin' then 'System Admin' when 'admin' then 'Admin'
    when 'checkit_field_operator' then 'CheckIt Field Operator' when 'field_operator' then 'Field Operator' else 'Viewer' end),
  'custom_role_id',assigned_role.id,'permissions',to_jsonb(permissions),
  'access_mode',case when checkit_private.team_unrestricted(actor.id) then 'all' else 'selected' end,
  'locations',coalesce(member_access.locations,'[]'::jsonb),'groups',to_jsonb(coalesce(member_access.groups,'{}'::text[])));
end $$;
revoke all on function public.team_permission_status() from public,anon;
grant execute on function public.team_permission_status() to authenticated;
notify pgrst,'reload schema';
commit;
$source$]);
commit;
