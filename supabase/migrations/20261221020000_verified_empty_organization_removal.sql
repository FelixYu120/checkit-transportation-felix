-- Only empty organizations can be removed, through a verified system admin RPC.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create table checkit_private.organization_removal_authorizations (
 transaction_id text not null,
 institute_id text not null,
 actor_id uuid not null,
 confirmation_name text not null,
 primary key (transaction_id, institute_id)
);
create table checkit_private.organization_removal_audit (
 id uuid primary key default gen_random_uuid(),
 institute_id text not null,
 actor_id uuid not null,
 organization_snapshot jsonb not null,
 removed_at timestamptz not null default clock_timestamp()
);
alter table checkit_private.organization_removal_authorizations enable row level security;
alter table checkit_private.organization_removal_audit enable row level security;
revoke all on checkit_private.organization_removal_authorizations,
 checkit_private.organization_removal_audit from public, anon, authenticated, service_role;

create function checkit_private.require_organization_removal_admin()
returns uuid language plpgsql security definer set search_path = '' as $$
begin
 if not coalesce(public.portal_account_ready(), false) or not exists (
  select 1 from public.profile p where p.id=auth.uid() and p.role='checkit_admin'
 ) then
  raise exception 'System admin access and completed sign-in required.' using errcode='42501';
 end if;
 return auth.uid();
end $$;

-- Discover real references, including legacy fields without foreign keys and
-- retained report-scope arrays. New references are included automatically.
create function checkit_private.organization_reference_columns()
returns table(schema_name text, table_name text, column_name text, value_kind text)
language sql stable security definer set search_path = '' as $$
 select n.nspname::text,c.relname::text,a.attname::text,
  case when t.typcategory='S' then 'scalar'
   when t.typcategory='A' and et.typcategory='S' then 'array' else 'unsupported' end
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
 join pg_type t on t.oid=a.atttypid left join pg_type et on et.oid=t.typelem
 where c.relkind in ('r','p') and not c.relispartition
 and (n.nspname in ('public','checkit_private') or exists (
  select 1 from pg_constraint related where related.contype='f' and related.conrelid=c.oid
   and related.confrelid='public.institutes'::regclass
 ))
 and c.oid<>'public.institutes'::regclass
 and not (n.nspname='checkit_private' and c.relname in ('organization_removal_authorizations','organization_removal_audit'))
 and (a.attname in ('institute_id','assigned_institute','organization_id','institutes') or exists (
  select 1 from pg_constraint fk where fk.contype='f' and fk.conrelid=c.oid
   and fk.confrelid='public.institutes'::regclass and a.attnum=any(fk.conkey)
 ))
 order by n.nspname,c.relname,a.attnum;
$$;

create function checkit_private.organization_removal_blockers(target text)
returns text[] language plpgsql security definer set search_path = '' as $$
declare item record; present boolean; predicate text; label text; blockers text[]:='{}';
begin
 for item in select * from checkit_private.organization_reference_columns() loop
  if item.value_kind='unsupported' then
   raise exception 'Organization removal setup needs review.' using errcode='55000';
  end if;
  predicate:=case when item.value_kind='array' then format('$1=any(%I::text[])',item.column_name)
   else format('%I::text=$1',item.column_name) end;
  -- The insert trigger creates one unused Viewer role for a new organization.
  -- Every changed/custom role, group, assignment and invitation remains protected.
  if item.schema_name='checkit_private' and item.table_name='team_roles' then
   predicate:=predicate||$pristine$ and not coalesce((name='Viewer' and permissions=array['analytics.read']::text[]
    and version=1 and archived_at is null),false)$pristine$;
  end if;
  execute format('select exists(select 1 from %I.%I where %s)',item.schema_name,item.table_name,predicate)
   into present using target;
  if present then
   label:=case
    when item.table_name='profile' then 'members'
    when item.table_name in ('areas','buildings','rooms') then 'locations'
    when item.table_name in ('devices','sensors') then 'devices'
    when item.table_name in ('saved_reports','report_scopes') then 'reports'
    when item.table_name='team_invitation_requests' then 'invitations'
    when item.table_name in ('team_access','team_role_memberships') then 'member access'
    when item.table_name in ('team_roles','team_groups') then 'roles or groups'
    when item.table_name='institute_email_domains' then 'email domains'
    else 'linked data' end;
   if not label=any(blockers) then blockers:=array_append(blockers,label); end if;
  end if;
 end loop;
 return blockers;
end $$;

create function public.system_admin_institute_removal_status(target_institute text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare organization record; blockers text[];
begin
 perform checkit_private.require_organization_removal_admin();
 if target_institute='rvbd290f' then
  raise exception 'This organization is protected.' using errcode='42501';
 end if;
 select i.institute_id::text as id,coalesce(nullif(btrim(i.full_name),''),i.institute_id)::text as name,
  i.xmin::text||':'||i.ctid::text as version into organization from public.institutes i where i.institute_id=target_institute;
 if not found then raise exception 'Organization is unavailable.' using errcode='P0002'; end if;
 blockers:=checkit_private.organization_removal_blockers(organization.id);
 return jsonb_build_object('institute_id',organization.id,'confirmation_name',organization.name,
  'version',organization.version,'blockers',to_jsonb(blockers),'can_remove',cardinality(blockers)=0);
end $$;

-- A direct table DELETE cannot skip the checked RPC. Authorization is private,
-- transaction-bound and consumed by this trigger, not an editable session flag.
create function checkit_private.require_verified_organization_removal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare actor uuid;
begin
 delete from checkit_private.organization_removal_authorizations a
 where a.transaction_id=pg_current_xact_id()::text and a.institute_id=old.institute_id::text
  and a.actor_id=auth.uid()
  and a.confirmation_name=coalesce(nullif(btrim(old.full_name),''),old.institute_id)
 returning a.actor_id into actor;
 if not found then
  raise exception 'Use Remove in System admin and confirm the organization name.' using errcode='42501';
 end if;
 insert into checkit_private.organization_removal_audit(institute_id,actor_id,organization_snapshot)
 values(old.institute_id::text,actor,to_jsonb(old));
 return old;
end $$;
create trigger aaa_require_verified_organization_removal before delete on public.institutes
 for each row execute function checkit_private.require_verified_organization_removal();

create function public.remove_system_admin_institute(target_institute text, confirmation_name text, expected_version text)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '3s' as $$
declare actor uuid; organization record; item record; blockers text[];
begin
 actor:=checkit_private.require_organization_removal_admin();
 if target_institute='rvbd290f' then
  raise exception 'This organization is protected.' using errcode='42501';
 end if;
 -- Serialize reference writers, including fields without foreign keys. This
 -- prevents members/devices/reports arriving between the emptiness check and DELETE.
 for item in select distinct schema_name,table_name from checkit_private.organization_reference_columns()
  order by schema_name,table_name loop
  execute format('lock table %I.%I in share row exclusive mode',item.schema_name,item.table_name);
 end loop;
 lock table public.institutes in share row exclusive mode;
 perform checkit_private.require_organization_removal_admin();
 select i.institute_id::text as id,coalesce(nullif(btrim(i.full_name),''),i.institute_id)::text as name,
  i.xmin::text||':'||i.ctid::text as version into organization from public.institutes i where i.institute_id=target_institute for update;
 if not found then raise exception 'Organization is unavailable.' using errcode='P0002'; end if;
 if expected_version is null or expected_version is distinct from organization.version then
  raise exception 'This organization changed. Close this dialog and try again.' using errcode='40001';
 end if;
 if confirmation_name is null or confirmation_name is distinct from organization.name then
  raise exception 'Type the organization name exactly to confirm removal.' using errcode='22023';
 end if;
 blockers:=checkit_private.organization_removal_blockers(organization.id);
 if cardinality(blockers)>0 then
  raise exception 'This organization still has %. Only empty organizations can be removed.',array_to_string(blockers,', ')
   using errcode='23503';
 end if;
 -- Only the unmodified, unassigned seed role can be discarded. Related grants,
 -- invitations or custom definitions were checked above and are never removed.
 if to_regclass('checkit_private.team_roles') is not null then
  execute $cleanup$delete from checkit_private.team_roles where institute_id=$1 and name='Viewer'
   and permissions=array['analytics.read']::text[] and version=1 and archived_at is null$cleanup$ using organization.id;
 end if;
 insert into checkit_private.organization_removal_authorizations(transaction_id,institute_id,actor_id,confirmation_name)
 values(pg_current_xact_id()::text,organization.id,actor,organization.name);
 delete from public.institutes where institute_id=organization.id;
 return jsonb_build_object('institute_id',organization.id,'removed',true);
end $$;

revoke all on function checkit_private.require_organization_removal_admin(),
 checkit_private.organization_reference_columns(),checkit_private.organization_removal_blockers(text),
 checkit_private.require_verified_organization_removal()
 from public, anon, authenticated, service_role;
revoke all on function public.system_admin_institute_removal_status(text),
 public.remove_system_admin_institute(text,text,text) from public, anon, service_role;
grant execute on function public.system_admin_institute_removal_status(text),
 public.remove_system_admin_institute(text,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
