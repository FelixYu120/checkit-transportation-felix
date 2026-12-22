-- Retain organization records while suspending customer access.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
alter table public.institutes add column archived_at timestamptz, add column archived_by uuid;
alter table public.institutes add constraint organization_archive_pair check ((archived_at is null)=(archived_by is null));
create table checkit_private.organization_lifecycle_authorizations (
 transaction_id text not null, subject_id text not null, actor_id uuid not null,
 action text not null check(action in ('archive','restore')), primary key(transaction_id,subject_id)
);
create table checkit_private.organization_lifecycle_audit (
 id uuid primary key default gen_random_uuid(), subject_id text not null, actor_id uuid not null,
 action text not null, organization_name text not null, occurred_at timestamptz not null default clock_timestamp()
);
alter table checkit_private.organization_lifecycle_authorizations enable row level security;
alter table checkit_private.organization_lifecycle_audit enable row level security;
revoke all on checkit_private.organization_lifecycle_authorizations,checkit_private.organization_lifecycle_audit from public,anon,authenticated,service_role;

create function checkit_private.organization_actor_active()
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile p where p.id=auth.uid() and
  (p.role='checkit_admin' or not exists(select 1 from public.institutes i
    where i.institute_id::text=p.assigned_institute::text and i.archived_at is not null)));
$$;
revoke all on function checkit_private.organization_actor_active() from public,anon,authenticated,service_role;
-- Preserve the installed password, provider and MFA rules and their policy OIDs.
-- Private snapshots cannot be called by browser or service clients.
do $wrap$
declare function_name text; definition text; replacement text;
begin
 foreach function_name in array array['portal_account_ready','mfa_access_allowed'] loop
  definition:=pg_get_functiondef(to_regprocedure('public.'||function_name||'()'));
  if definition is null or position('organization_actor_active' in definition)>0 then
   raise exception 'Unexpected account-access function: %',function_name;
  end if;
  replacement:=replace(definition,'FUNCTION public.'||function_name||'()',
    'FUNCTION checkit_private.'||function_name||'_before_organization_archive()');
  if replacement=definition then raise exception 'Cannot preserve account-access function'; end if;
  execute replacement;
  execute format('revoke all on function checkit_private.%I() from public,anon,authenticated,service_role',function_name||'_before_organization_archive');
  execute format('create or replace function public.%I() returns boolean language sql stable security definer set search_path='''' as %L',function_name,
    'select checkit_private.organization_actor_active() and checkit_private.'||function_name||'_before_organization_archive();');
 end loop;
end $wrap$;

create or replace function public.checkit_review_institute_visible(target_institute text)
returns boolean language sql stable security definer set search_path='' as $$
 select (target_institute is distinct from 'rvbd290f' or exists(
   select 1 from public.profile p where p.id=(select auth.uid()) and p.assigned_institute='rvbd290f'))
 and not exists(select 1 from public.institutes i where i.institute_id::text=target_institute and i.archived_at is not null);
$$;

create function public.portal_organization_access_status()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('archived',exists(select 1 from public.profile p join public.institutes i
  on i.institute_id::text=p.assigned_institute::text where p.id=auth.uid() and p.role<>'checkit_admin' and i.archived_at is not null));
$$;
revoke all on function public.portal_organization_access_status() from public,anon,service_role;
grant execute on function public.portal_organization_access_status() to authenticated;

create function checkit_private.guard_organization_lifecycle()
returns trigger language plpgsql security definer set search_path='' as $$
declare authorized uuid; operation text;
begin
 if tg_op='INSERT' then
  if new.archived_at is not null or new.archived_by is not null then
   raise exception 'Use the verified organization archive action.' using errcode='42501'; end if;
  return new;
 end if;
 if new.archived_at is not distinct from old.archived_at and new.archived_by is not distinct from old.archived_by then return new; end if;
 operation:=case when new.archived_at is null then 'restore' else 'archive' end;
 delete from checkit_private.organization_lifecycle_authorizations a
  where a.transaction_id=pg_current_xact_id()::text and a.subject_id=old.institute_id::text
   and a.actor_id=auth.uid() and a.action=operation returning a.actor_id into authorized;
 if authorized is null or new.institute_id is distinct from old.institute_id or old.institute_id='rvbd290f' then
  raise exception 'Use the verified organization archive action.' using errcode='42501'; end if;
 insert into checkit_private.organization_lifecycle_audit(subject_id,actor_id,action,organization_name)
  values(old.institute_id::text,authorized,operation,old.full_name);
 return new;
end $$;
revoke all on function checkit_private.guard_organization_lifecycle() from public,anon,authenticated,service_role;
create trigger aaa_verified_organization_lifecycle before insert or update on public.institutes
 for each row execute function checkit_private.guard_organization_lifecycle();

create function public.system_admin_institute_lifecycle_status(target_institute text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare item record;
begin
 perform checkit_private.require_organization_removal_admin();
 select i.*,i.xmin::text||':'||i.ctid::text as revision into item from public.institutes i where i.institute_id::text=target_institute;
 if not found or target_institute='rvbd290f' then raise exception 'Organization is unavailable.' using errcode='42501'; end if;
 return jsonb_build_object('institute_id',item.institute_id,'confirmation_name',item.full_name,
  'version',item.revision,'archived_at',item.archived_at);
end $$;

create function public.set_system_admin_institute_archived(target_institute text,confirmation_name text,expected_version text,archive boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; item record; operation text;
begin
 actor:=checkit_private.require_organization_removal_admin();
 -- Lock the actor against concurrent demotion, and the organization against
 -- invitation/assignment checks until the state transition commits.
 perform 1 from public.profile where id=actor and role='checkit_admin' for share;
 if not found then raise exception 'System admin access required.' using errcode='42501'; end if;
 select i.*,i.xmin::text||':'||i.ctid::text as revision into item from public.institutes i
  where i.institute_id::text=target_institute for update;
 if not found or target_institute='rvbd290f' or archive is null then raise exception 'Organization is unavailable.' using errcode='42501'; end if;
 if confirmation_name is distinct from item.full_name or expected_version is distinct from item.revision
  or archive=(item.archived_at is not null) then
  raise exception 'Organization changed. Check it again.' using errcode='40001'; end if;
 operation:=case when archive then 'archive' else 'restore' end;
 insert into checkit_private.organization_lifecycle_authorizations values(pg_current_xact_id()::text,target_institute,actor,operation);
 update public.institutes set archived_at=case when archive then clock_timestamp() else null end,
  archived_by=case when archive then actor else null end where institute_id::text=target_institute;
 return jsonb_build_object('institute_id',target_institute,'archived',archive,'full_name',item.full_name);
end $$;
revoke all on function public.system_admin_institute_lifecycle_status(text),public.set_system_admin_institute_archived(text,text,text,boolean) from public,anon,service_role;
grant execute on function public.system_admin_institute_lifecycle_status(text),public.set_system_admin_institute_archived(text,text,text,boolean) to authenticated;

-- A service-role invitation must not bypass archived organization membership.
create function checkit_private.require_active_organization_assignment()
returns trigger language plpgsql security definer set search_path='' as $$
declare destination text; inactive timestamptz;
begin
 if tg_table_name='profile' then
  if tg_op='UPDATE' and new.assigned_institute is not distinct from old.assigned_institute then return new; end if;
  destination:=new.assigned_institute::text;
 else destination:=new.institute_id::text;
 end if;
 select i.archived_at into inactive from public.institutes i where i.institute_id::text=destination for share;
 if inactive is not null then raise exception 'This organization is archived. Restore it before assigning or inviting members.' using errcode='42501'; end if;
 return new;
end $$;
revoke all on function checkit_private.require_active_organization_assignment() from public,anon,authenticated,service_role;
create trigger zzz_active_organization_assignment before insert or update on public.profile
 for each row execute function checkit_private.require_active_organization_assignment();
create trigger zzz_active_organization_invitation before insert or update on checkit_private.team_invitation_requests
 for each row execute function checkit_private.require_active_organization_assignment();

create function public.system_admin_organization_directory()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform checkit_private.require_organization_removal_admin();
 return coalesce((select jsonb_agg(jsonb_build_object(
  'institute_id',i.institute_id,'full_name',i.full_name,'archived_at',i.archived_at,
  'area_count',(select count(*) from public.areas a where a.institute_id=i.institute_id),
  'area_names',(select coalesce(jsonb_agg(n.name),'[]'::jsonb) from (select distinct a.name from public.areas a where a.institute_id=i.institute_id and nullif(btrim(a.name),'') is not null order by a.name limit 3) n),
  'location_count',(select count(*) from public.sensors s where s.institute_id=i.institute_id),'location_label','Sensors'
 ) order by i.full_name,i.institute_id) from public.institutes i where i.institute_id::text<>'rvbd290f'
  or exists(select 1 from public.profile p where p.id=auth.uid() and p.assigned_institute='rvbd290f')),'[]'::jsonb);
end $$;
revoke all on function public.system_admin_organization_directory() from public,anon,service_role;
grant execute on function public.system_admin_organization_directory() to authenticated;
notify pgrst,'reload schema';
commit;
