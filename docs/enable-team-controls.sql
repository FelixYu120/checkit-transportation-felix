-- Apply only with the matching Teams invite backends ready for release.
-- This is a live authorization cutover: older invite handlers stop sending.
-- No existing role or assignment is changed and no invitation email is sent.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
select pg_advisory_xact_lock(hashtextextended('checkit:team-controls-release',0));
do $team_release_preflight$
begin
  if to_regprocedure('public.require_mfa()') is null
    or to_regprocedure('public.portal_account_ready()') is null
    or to_regprocedure('public.checkit_review_institute_visible(text)') is null
    or to_regprocedure('public.pending_team_account_removals()') is null
    or to_regprocedure('public.authorize_invitation_delivery(uuid,uuid)') is null
    or to_regprocedure('public.record_invitation_delivery(uuid,uuid,timestamptz)') is null
    or to_regclass('checkit_accounts_private.removals') is null then
    raise exception 'Install the existing authentication/removal prerequisites before this release.'; end if;
  if exists(select 1 from supabase_migrations.schema_migrations where version in ('20261130080000','20261130090000','20261130100000'))
    or to_regprocedure('checkit_private.multi_institute_access(text)') is not null
    or to_regprocedure('public.checkit_admin_institutes()') is not null
    or to_regclass('checkit_private.team_access') is not null then
    raise exception 'Some Teams updates are already installed. Review the pending versions instead of reapplying this bundle.'; end if;
end $team_release_preflight$;

-- 20261130080000_multi_institute_admin_access.sql
-- Only CheckIt admins may span institutes. No account roles or assignments change.
set local lock_timeout='5s';
set local statement_timeout='30s';
create schema if not exists checkit_private;
revoke all on schema checkit_private from public;
grant usage on schema checkit_private to authenticated,service_role;

create function checkit_private.multi_institute_admin()
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.portal_account_ready(),false) and exists(
    select 1 from public.profile p where p.id=auth.uid() and p.role='checkit_admin');
$$;
revoke all on function checkit_private.multi_institute_admin() from public,anon;
grant execute on function checkit_private.multi_institute_admin() to authenticated,service_role;

create function checkit_private.multi_institute_access(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.portal_account_ready(),false)
    and public.checkit_review_institute_visible(target)
    and exists(select 1 from public.profile p where p.id=auth.uid() and (
      p.role='checkit_admin' or (p.role in ('viewer','user','admin','field_operator','checkit_field_operator')
        and nullif(btrim(p.assigned_institute::text),'') is not null
        and p.assigned_institute::text=target)));
$$;
create function checkit_private.multi_institute_sensor(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.sensors s where s.sensor_id::text=target
    and checkit_private.multi_institute_access(s.institute_id::text));
$$;
revoke all on function checkit_private.multi_institute_access(text),
  checkit_private.multi_institute_sensor(text) from public,anon;
grant execute on function checkit_private.multi_institute_access(text),
  checkit_private.multi_institute_sensor(text) to authenticated,service_role;

-- Only the global role receives an additional permissive read. Narrower local
-- permissions are preserved. The restrictive boundary defeats old broad policies
-- for other roles, including writes. Existing MFA/reviewer policies and grants still apply.
do $$ declare item record; begin
  for item in select * from (values
    ('institutes','checkit_private.multi_institute_access(institute_id::text)'),
    ('sensors','checkit_private.multi_institute_access(institute_id::text)'),
    ('ten_minute_summaries','checkit_private.multi_institute_sensor(sensor_id::text)'),
    ('traffic_passages','checkit_private.multi_institute_sensor(sensor_id::text)'),
    ('sensor_health','checkit_private.multi_institute_sensor(sensor_id::text)')
  ) as tables(name,condition) loop
    execute format('alter table public.%I enable row level security',item.name);
    execute format('create policy multi_institute_read on public.%I for select to authenticated using((select checkit_private.multi_institute_admin()) and (%s))',item.name,item.condition);
    execute format('create policy multi_institute_boundary on public.%I as restrictive for all to authenticated using(%s) with check(%s)',item.name,item.condition,item.condition);
  end loop;
end $$;
notify pgrst,'reload schema';

-- 20261130090000_checkit_admin_institutes.sql
-- Authenticated CheckIt-admin-only overview. Counts obey the caller's RLS.
set local lock_timeout='5s';
set local statement_timeout='30s';
create function public.checkit_admin_institutes()
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if not checkit_private.multi_institute_admin() then
    raise exception 'CheckIt administrator access required.' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'institute_id',i.institute_id,'full_name',i.full_name,
    'area_count',(select count(distinct coalesce(s.area_name,'Unassigned Area')) from public.sensors s where s.institute_id=i.institute_id),
    'location_count',(select count(*) from public.sensors s where s.institute_id=i.institute_id),'location_label','Corridors'
  ) order by i.full_name,i.institute_id) from public.institutes i),'[]'::jsonb);
end $$;
revoke all on function public.checkit_admin_institutes() from public,anon;
grant execute on function public.checkit_admin_institutes() to authenticated;
notify pgrst,'reload schema';

-- 20261130100000_team_management.sql
-- Team controls: private grants, label-only groups and shared invitation budgets.
set local lock_timeout='5s';
set local statement_timeout='30s';
create table checkit_private.team_access (
  profile_id uuid primary key references public.profile(id) on delete cascade,
  institute_id text not null,
  access_mode text not null check(access_mode in ('all','selected')),
  locations jsonb not null default '[]' check(jsonb_typeof(locations)='array'),
  groups text[] not null default '{}',
  updated_at timestamptz not null default clock_timestamp()
);
create table checkit_private.team_invitation_requests (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  email_hash text not null,
  institute_id text,
  access_mode text not null,
  locations jsonb not null,
  groups text[] not null,
  authorized_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create index on checkit_private.team_invitation_requests(actor_id,created_at);
create index on checkit_private.team_invitation_requests(email_hash,created_at);
create index on checkit_private.team_invitation_requests(institute_id,created_at);
alter table checkit_private.team_access enable row level security;
alter table checkit_private.team_invitation_requests enable row level security;
revoke all on checkit_private.team_access,checkit_private.team_invitation_requests from public,anon,authenticated;

create function checkit_private.team_unrestricted(subject uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profile p where p.id=subject and (p.role='checkit_admin'
    or (nullif(p.assigned_institute::text,'') is not null and not exists(
      select 1 from checkit_private.team_access a where a.profile_id=p.id
      and (a.access_mode='selected' or a.institute_id is distinct from p.assigned_institute::text)))));
$$;

create function checkit_private.team_location_valid(destination text,place jsonb)
returns boolean language sql stable security definer set search_path='' as $$
  select case place->>'kind'
    when 'campus' then exists(select 1 from public.sensors s where coalesce(nullif(btrim(s.area_name),''),'Unassigned Area')=place->>'id' and s.institute_id::text=destination)
    when 'corridor' then exists(select 1 from public.sensors s where s.sensor_id::text=place->>'id' and s.institute_id::text=destination)
    else false end;
$$;
create function checkit_private.team_can_delegate(subject uuid,place jsonb)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profile p where p.id=subject and
    (p.role='checkit_admin' or (checkit_private.team_location_valid(p.assigned_institute::text,place) and
      not exists(select 1 from checkit_private.team_access t where t.profile_id=p.id and
        (t.institute_id is distinct from p.assigned_institute::text or (t.access_mode='selected' and not exists(
          select 1 from jsonb_array_elements(t.locations) g where g=place or
            (g->>'kind'='campus' and place->>'kind'='corridor' and exists(
              select 1 from public.sensors s where s.sensor_id::text=place->>'id'
                and coalesce(nullif(btrim(s.area_name),''),'Unassigned Area')=g->>'id')))))))));
$$;
create function checkit_private.team_sensor_visible(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select checkit_private.multi_institute_sensor(target) and checkit_private.team_can_delegate(auth.uid(),jsonb_build_object('kind','corridor','id',target));
$$;
create function checkit_private.team_sensor_write_allowed(target text,destination text,area text)
returns boolean language sql stable security definer set search_path='' as $$
  select checkit_private.multi_institute_access(destination) and
    (checkit_private.team_unrestricted(auth.uid())
      or checkit_private.team_can_delegate(auth.uid(),jsonb_build_object('kind','campus','id',coalesce(nullif(btrim(area),''),'Unassigned Area')))
      or exists(select 1 from public.sensors s where s.sensor_id::text=target and s.institute_id::text=destination
        and coalesce(nullif(btrim(s.area_name),''),'Unassigned Area')=coalesce(nullif(btrim(area),''),'Unassigned Area')
        and checkit_private.team_sensor_visible(target)));
$$;
create function checkit_private.team_sensor_row_visible(target text,destination text,area text)
returns boolean language sql stable security definer set search_path='' as $$
  select checkit_private.team_sensor_visible(target)
    or (checkit_private.team_unrestricted(auth.uid()) and checkit_private.multi_institute_access(destination))
    or checkit_private.team_can_delegate(auth.uid(),jsonb_build_object('kind','campus','id',coalesce(nullif(btrim(area),''),'Unassigned Area')));
$$;
create function checkit_private.team_location_options(subject uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(row order by row->>'institute_id',row->>'label'),'[]'::jsonb) from (
    select distinct jsonb_build_object('kind','campus','id',coalesce(nullif(btrim(s.area_name),''),'Unassigned Area'),
      'label',coalesce(nullif(btrim(s.area_name),''),'Unassigned Area'),'institute_id',s.institute_id) row
      from public.sensors s where public.checkit_review_institute_visible(s.institute_id::text)
        and checkit_private.team_can_delegate(subject,jsonb_build_object('kind','campus','id',coalesce(nullif(btrim(s.area_name),''),'Unassigned Area')))
    union all
    select jsonb_build_object('kind','corridor','id',s.sensor_id,'label',coalesce(s.area_name,'Unassigned Area')||' / '||coalesce(s.corridor_name,s.sensor_id::text),'institute_id',s.institute_id)
      from public.sensors s where public.checkit_review_institute_visible(s.institute_id::text)
        and checkit_private.team_can_delegate(subject,jsonb_build_object('kind','corridor','id',s.sensor_id::text))
  ) options;
$$;


create function checkit_private.validate_team_access(destination text,mode text,places jsonb,labels text[])
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; place jsonb; label text;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin') or actor.id is null then
    raise exception 'Admin access required.' using errcode='42501'; end if;
  if not exists(select 1 from public.institutes i where i.institute_id::text=destination
    and public.checkit_review_institute_visible(i.institute_id::text)) then
    raise exception 'Choose an available location.' using errcode='42501'; end if;
  if actor.role='admin' and actor.assigned_institute::text is distinct from destination then
    raise exception 'Choose a location in your institution.' using errcode='42501'; end if;
  if mode is null or mode not in ('all','selected') or places is null or jsonb_typeof(places)<>'array'
    or jsonb_array_length(places)>100 or labels is null or cardinality(labels)>10 then
    raise exception 'Invalid team access selection.' using errcode='22023'; end if;
  if mode='all' and (jsonb_array_length(places)>0 or not checkit_private.team_unrestricted(actor.id)) then
    raise exception 'You cannot grant access beyond your assigned locations.' using errcode='42501'; end if;
  if mode='selected' and jsonb_array_length(places)=0 then
    raise exception 'Choose at least one campus or building.' using errcode='22023'; end if;
  foreach label in array labels loop
    if label is null or length(btrim(label)) not between 1 and 40 or label<>btrim(label) then
      raise exception 'Group names must be 1–40 characters.' using errcode='22023'; end if;
  end loop;
  for place in select value from jsonb_array_elements(places) loop
    if not checkit_private.team_location_valid(destination,place)
      or not checkit_private.team_can_delegate(actor.id,place) then
      raise exception 'Choose locations within your own access.' using errcode='42501'; end if;
  end loop;
end $$;

create function public.team_group_directory()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('viewer','user','field_operator','admin','checkit_field_operator','checkit_admin') then
    raise exception 'Active membership required.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'groups',coalesce(a.groups,'{}'::text[]),'access_mode',coalesce(a.access_mode,'all')))
    from public.profile p left join checkit_private.team_access a on a.profile_id=p.id
    where (actor.role='checkit_admin' or p.assigned_institute=actor.assigned_institute)
      and p.assigned_institute is not null and public.checkit_review_institute_visible(p.assigned_institute::text)),'[]'::jsonb);
end $$;
revoke all on function public.team_group_directory() from public,anon;
grant execute on function public.team_group_directory() to authenticated;

create function public.team_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin') then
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

create function checkit_private.assert_team_member_scope(target_profile_id uuid,allow_pending boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.profile; target public.profile; grant_record checkit_private.team_access; place jsonb; target_institute text; target_role text;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false)
    or coalesce(actor.role::text,'') not in ('admin','checkit_admin') then
    raise exception 'You cannot manage this member.' using errcode='42501'; end if;
  -- The original removal routine owns its retry journal and self/role checks.
  if allow_pending and checkit_private.team_unrestricted(actor.id) then return; end if;
  select * into target from public.profile where id=target_profile_id for update;
  if target.id is null or target.id=actor.id then raise exception 'You cannot manage this member.' using errcode='42501'; end if;
  if actor.role='checkit_admin' then return; end if;
  target_institute:=target.assigned_institute::text; target_role:=target.role::text;
  if allow_pending and target_institute is null then
    select r.original_institute::text,r.original_role::text into target_institute,target_role
      from checkit_accounts_private.removals r where r.target_id=target.id;
  end if;
  if target_institute is distinct from actor.assigned_institute::text
    or coalesce(target_role,'') not in ('viewer','user','field_operator') then
    raise exception 'You cannot manage this member.' using errcode='42501'; end if;
  if checkit_private.team_unrestricted(actor.id) then return; end if;
  select * into grant_record from checkit_private.team_access where profile_id=target.id;
  if grant_record.profile_id is null or grant_record.access_mode<>'selected'
    or grant_record.institute_id is distinct from target_institute
    or jsonb_array_length(grant_record.locations)=0 then
    raise exception 'This member has access beyond your assigned locations.' using errcode='42501'; end if;
  for place in select value from jsonb_array_elements(grant_record.locations) loop
    if not checkit_private.team_can_delegate(actor.id,place) then
      raise exception 'This member has access beyond your assigned locations.' using errcode='42501'; end if;
  end loop;
end $$;
revoke all on function checkit_private.assert_team_member_scope(uuid,boolean) from public,anon,authenticated;
-- Keep the original role/removal implementations and their self/role safeguards.
do $$ declare item record; definition text; begin
  for item in select p.oid,p.oid::regprocedure signature,p.proname,p.proargnames,l.lanname from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
    where n.nspname='public' and p.proname in ('update_team_member_role','prepare_team_account_removal') loop
    if item.lanname<>'plpgsql' or not 'target_profile_id'=any(coalesce(item.proargnames,'{}'::text[])) then
      raise exception 'Review the member-scope guard for %',item.signature; end if;
    definition:=pg_get_functiondef(item.oid);
    if definition !~* E'(^|\\n)[ \t]*BEGIN\\M' then raise exception 'Review the member guard body for %',item.signature; end if;
    execute regexp_replace(definition,'^[ \t]*BEGIN\M',case when item.proname='prepare_team_account_removal' then E'BEGIN\n  perform checkit_private.assert_team_member_scope(target_profile_id,true);' else E'BEGIN\n  perform checkit_private.assert_team_member_scope(target_profile_id);' end,'in');
  end loop;
end $$;

create function public.update_team_member_access(target_profile_id uuid,access_mode text,locations jsonb,groups text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.profile; target public.profile;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  select * into target from public.profile where id=target_profile_id for update;
  perform checkit_private.assert_team_member_scope(target_profile_id);
  if target.id is null or target.id=actor.id or coalesce(actor.role::text,'') not in ('admin','checkit_admin') or actor.id is null
    or (actor.role='admin' and coalesce(target.role::text,'') not in ('viewer','user','field_operator')) then
    raise exception 'You cannot edit this member.' using errcode='42501'; end if;
  if target.role='checkit_admin' and access_mode<>'all' then
    raise exception 'CheckIt admins retain access across locations.' using errcode='22023'; end if;
  perform checkit_private.validate_team_access(target.assigned_institute::text,access_mode,locations,groups);
  insert into checkit_private.team_access(profile_id,institute_id,access_mode,locations,groups)
    values(target.id,target.assigned_institute::text,access_mode,locations,groups)
    on conflict(profile_id) do update set institute_id=excluded.institute_id,access_mode=excluded.access_mode,
      locations=excluded.locations,groups=excluded.groups,updated_at=clock_timestamp();
  return jsonb_build_object('id',target.id,'access_mode',access_mode,'locations',locations,'groups',groups);
end $$;

create function public.reserve_team_invitation(invite_email text,invite_role text,target_institute text,
  access_mode text default 'all',locations jsonb default '[]',groups text[] default '{}',resend_profile_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.profile; target public.profile; request_id uuid; hashed text; existing checkit_private.team_access;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin') then
    raise exception 'Admin access required.' using errcode='42501'; end if;
  if invite_email is null or length(invite_email)>254 or invite_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or lower(btrim(invite_email))=lower(actor.email::text) then
    raise exception 'Enter another member’s valid email address.' using errcode='22023'; end if;
  if resend_profile_id is not null then
    perform checkit_private.assert_team_member_scope(resend_profile_id);
    select * into target from public.profile where id=resend_profile_id;
    if target.id is null or lower(target.email::text) is distinct from lower(btrim(invite_email)) or target.id=actor.id
      or (actor.role='admin' and (target.assigned_institute is distinct from actor.assigned_institute
        or coalesce(target.role::text,'') not in ('viewer','user','field_operator'))) then
      raise exception 'Invite not allowed.' using errcode='42501'; end if;
    target_institute:=target.assigned_institute::text;
    select * into existing from checkit_private.team_access where profile_id=target.id;
    access_mode:=coalesce(existing.access_mode,'all'); locations:=coalesce(existing.locations,'[]'::jsonb); groups:=coalesce(existing.groups,'{}'::text[]);
  else
    if invite_role is null or invite_role not in ('viewer','field_operator','admin','checkit_field_operator','checkit_admin')
      or (actor.role='admin' and invite_role not in ('viewer','field_operator')) then
      raise exception 'You cannot assign this role.' using errcode='42501'; end if;
    if invite_role='checkit_admin' and access_mode<>'all' then
      raise exception 'CheckIt admins retain access across locations.' using errcode='22023'; end if;
    perform checkit_private.validate_team_access(target_institute,access_mode,locations,groups);
  end if;
  -- Shared transactional lock prevents concurrent/serverless requests racing quotas.
  perform pg_advisory_xact_lock(hashtextextended('checkit:team-invitations',0));
  hashed:=encode(sha256(convert_to(lower(btrim(invite_email)),'UTF8')),'hex');
  delete from checkit_private.team_invitation_requests where created_at<clock_timestamp()-interval '14 days';
  if exists(select 1 from checkit_private.team_invitation_requests r where r.email_hash=hashed and r.created_at>clock_timestamp()-interval '60 seconds')
    or (select count(*) from checkit_private.team_invitation_requests r where r.actor_id=actor.id and r.created_at>clock_timestamp()-interval '1 hour')>=30
    or (select count(*) from checkit_private.team_invitation_requests r where r.actor_id=actor.id and r.created_at>clock_timestamp()-interval '1 day')>=100
    or (select count(*) from checkit_private.team_invitation_requests r where r.institute_id=target_institute and r.created_at>clock_timestamp()-interval '1 day')>=500 then
    raise exception 'Invite limit reached. Wait before trying again.' using errcode='P0429'; end if;
  insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups)
    values(actor.id,hashed,target_institute,access_mode,locations,groups) returning id into request_id;
  return jsonb_build_object('id',request_id);
end $$;

-- Retire the old service entry point: stale backend deployments must fail
-- closed instead of sending mail without a quota reservation. The existing
-- SECURITY DEFINER delivery recorder can still call the base guard as owner.
create function public.authorize_invitation_delivery(actor_profile_id uuid,target_profile_id uuid,invitation_plan_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare plan checkit_private.team_invitation_requests; target_email text; allowed jsonb;
begin
  select * into plan from checkit_private.team_invitation_requests where id=invitation_plan_id for update;
  if plan.id is null or plan.actor_id<>actor_profile_id or plan.created_at<clock_timestamp()-interval '5 minutes' then
    raise exception 'Reserve an invitation before sending.' using errcode='42501'; end if;
  if plan.authorized_at is not null then raise exception 'Invitation attempt already used.' using errcode='P0429'; end if;
  if target_profile_id is not null then
    select email::text into target_email from public.profile where id=target_profile_id;
    if plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(target_email)),'UTF8')),'hex') then
      raise exception 'Invitation reservation does not match this member.' using errcode='42501'; end if;
  end if;
  allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);
  update checkit_private.team_invitation_requests set authorized_at=clock_timestamp() where id=plan.id;
  return allowed;
end $$;
revoke all on function public.authorize_invitation_delivery(uuid,uuid) from service_role;
revoke all on function public.authorize_invitation_delivery(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.authorize_invitation_delivery(uuid,uuid,uuid) to service_role;

-- Apply the prevalidated plan in the profile creation transaction, before the
-- invited account can acquire any ordinary portal access. Client metadata cannot
-- write grants: only a real plan, matching Auth email/actor, is accepted.
create function checkit_private.apply_team_invitation_plan()
returns trigger language plpgsql security definer set search_path='' as $$
declare person auth.users; plan checkit_private.team_invitation_requests; plan_id text;
begin
  select * into person from auth.users where id=new.id;
  plan_id:=person.raw_user_meta_data->>'team_invitation_plan';
  if plan_id is null then return new; end if;
  select * into plan from checkit_private.team_invitation_requests where id::text=plan_id;
  if plan.id is null or plan.authorized_at is null or plan.created_at<clock_timestamp()-interval '15 minutes'
    or plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(person.email)),'UTF8')),'hex')
    or plan.actor_id::text is distinct from person.raw_user_meta_data->>'invited_by' then
    raise exception 'Invitation access could not be verified.' using errcode='42501'; end if;
  insert into checkit_private.team_access(profile_id,institute_id,access_mode,locations,groups)
    values(new.id,plan.institute_id,plan.access_mode,plan.locations,plan.groups)
    on conflict(profile_id) do nothing;
  return new;
end $$;
create trigger team_invitation_access after insert on public.profile for each row execute function checkit_private.apply_team_invitation_plan();

revoke all on function checkit_private.team_unrestricted(uuid),checkit_private.validate_team_access(text,text,jsonb,text[]),
  checkit_private.apply_team_invitation_plan() from public,anon,authenticated;
revoke all on function public.team_workspace(),public.update_team_member_access(uuid,text,jsonb,text[]),
  public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) from public,anon;
grant execute on function public.team_workspace(),public.update_team_member_access(uuid,text,jsonb,text[]),
  public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) to authenticated;
-- Additional restrictive policies never expand existing role grants or public access.
do $$ declare item record; begin
  for item in select * from (values
    ('sensors','checkit_private.team_sensor_row_visible(sensor_id::text,institute_id::text,area_name)','checkit_private.team_sensor_write_allowed(sensor_id::text,institute_id::text,area_name)'),
    ('ten_minute_summaries','checkit_private.team_sensor_visible(sensor_id::text)','checkit_private.team_sensor_visible(sensor_id::text)'),
    ('traffic_passages','checkit_private.team_sensor_visible(sensor_id::text)','checkit_private.team_sensor_visible(sensor_id::text)'),
    ('sensor_health','checkit_private.team_sensor_visible(sensor_id::text)','checkit_private.team_sensor_visible(sensor_id::text)')
  ) tables(name,condition,write_condition) loop
    if to_regclass('public.'||item.name) is null then continue; end if;
    execute format('create policy team_location_boundary on public.%I as restrictive for all to authenticated using(%s) with check(%s)',item.name,item.condition,item.write_condition);
  end loop;
end $$;

-- Prevent definer mutation routines from skipping location boundaries. Service
-- ingestion has no user identity and retains its existing authorization path.
create function checkit_private.team_location_write_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare row jsonb;
begin
  if auth.uid() is null then return coalesce(new,old); end if;
  if not coalesce(public.portal_account_ready(),false) then raise exception 'Complete sign-in first.' using errcode='42501'; end if;
  if tg_op<>'INSERT' then
    row:=to_jsonb(old);
    if not (checkit_private.team_sensor_write_allowed(row->>'sensor_id',row->>'institute_id',row->>'area_name')) then raise exception 'Location access required.' using errcode='42501'; end if;
  end if;
  if tg_op<>'DELETE' then
    row:=to_jsonb(new);
    if not (checkit_private.team_sensor_write_allowed(row->>'sensor_id',row->>'institute_id',row->>'area_name')) then raise exception 'Location access required.' using errcode='42501'; end if;
  end if;
  return coalesce(new,old);
end $$;
do $$ declare name text; begin
  foreach name in array array['sensors'] loop
    if to_regclass('public.'||name) is not null then
      execute format('create trigger team_location_write_guard before insert or update or delete on public.%I for each row execute function checkit_private.team_location_write_guard()',name);
    end if;
  end loop;
end $$;

-- Retained reports can contain data collected before a member was restricted.
-- Deny those snapshots to restricted accounts until report-level scope exists.
do $$ declare item record; definition text; begin
  for item in select tablename from pg_tables where schemaname='public'
    and (tablename like 'insight_%' or tablename in ('saved_reports','report_shares')) loop
    execute format('create policy team_snapshot_boundary on public.%I as restrictive for all to authenticated using(public.portal_account_ready() and checkit_private.team_unrestricted(auth.uid())) with check(public.portal_account_ready() and checkit_private.team_unrestricted(auth.uid()))',item.tablename);
  end loop;
  for item in select p.oid,p.oid::regprocedure signature,l.lanname from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
    where (n.nspname='checkit_reports_private' and p.proname='command') or
      (n.nspname='public' and p.proname in ('insights_report_workspace','update_saved_report_access')) loop
    if item.lanname<>'plpgsql' then raise exception 'Review scoped report command %',item.signature; end if;
    definition:=pg_get_functiondef(item.oid);
    execute regexp_replace(definition,'\mBEGIN\M',E'BEGIN\n  if auth.uid() is not null and not checkit_private.team_unrestricted(auth.uid()) then raise exception ''Full location access is required for saved reports.'' using errcode=''42501''; end if;','i');
  end loop;
end $$;
-- Profile labels/grants cannot be self-edited; only checked RPCs write them.
do $$ declare item record; begin
  for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='checkit_private' and p.proname in ('team_location_valid','team_can_delegate','team_area_visible',
      'team_building_visible','team_room_visible','team_device_visible','team_sensor_visible','team_area_write_allowed','team_building_write_allowed','team_sensor_write_allowed','team_area_row_visible','team_building_row_visible','team_sensor_row_visible','team_location_options','team_location_write_guard') loop
    execute format('revoke all on function %s from public,anon,authenticated',item.signature);
    -- RLS calls these boolean predicates under the authenticated role.
    if item.signature::text !~ 'team_location_options|team_location_write_guard' then
      execute format('grant execute on function %s to authenticated',item.signature);
    end if;
  end loop;
end $$;
grant execute on function checkit_private.team_unrestricted(uuid) to authenticated;

notify pgrst,'reload schema';

insert into supabase_migrations.schema_migrations(version,name,statements) values
('20261130080000','multi_institute_admin_access',array[$team_source_20261130080000$-- Only CheckIt admins may span institutes. No account roles or assignments change.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create schema if not exists checkit_private;
revoke all on schema checkit_private from public;
grant usage on schema checkit_private to authenticated,service_role;

create function checkit_private.multi_institute_admin()
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.portal_account_ready(),false) and exists(
    select 1 from public.profile p where p.id=auth.uid() and p.role='checkit_admin');
$$;
revoke all on function checkit_private.multi_institute_admin() from public,anon;
grant execute on function checkit_private.multi_institute_admin() to authenticated,service_role;

create function checkit_private.multi_institute_access(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.portal_account_ready(),false)
    and public.checkit_review_institute_visible(target)
    and exists(select 1 from public.profile p where p.id=auth.uid() and (
      p.role='checkit_admin' or (p.role in ('viewer','user','admin','field_operator','checkit_field_operator')
        and nullif(btrim(p.assigned_institute::text),'') is not null
        and p.assigned_institute::text=target)));
$$;
create function checkit_private.multi_institute_sensor(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.sensors s where s.sensor_id::text=target
    and checkit_private.multi_institute_access(s.institute_id::text));
$$;
revoke all on function checkit_private.multi_institute_access(text),
  checkit_private.multi_institute_sensor(text) from public,anon;
grant execute on function checkit_private.multi_institute_access(text),
  checkit_private.multi_institute_sensor(text) to authenticated,service_role;

-- Only the global role receives an additional permissive read. Narrower local
-- permissions are preserved. The restrictive boundary defeats old broad policies
-- for other roles, including writes. Existing MFA/reviewer policies and grants still apply.
do $$ declare item record; begin
  for item in select * from (values
    ('institutes','checkit_private.multi_institute_access(institute_id::text)'),
    ('sensors','checkit_private.multi_institute_access(institute_id::text)'),
    ('ten_minute_summaries','checkit_private.multi_institute_sensor(sensor_id::text)'),
    ('traffic_passages','checkit_private.multi_institute_sensor(sensor_id::text)'),
    ('sensor_health','checkit_private.multi_institute_sensor(sensor_id::text)')
  ) as tables(name,condition) loop
    execute format('alter table public.%I enable row level security',item.name);
    execute format('create policy multi_institute_read on public.%I for select to authenticated using((select checkit_private.multi_institute_admin()) and (%s))',item.name,item.condition);
    execute format('create policy multi_institute_boundary on public.%I as restrictive for all to authenticated using(%s) with check(%s)',item.name,item.condition,item.condition);
  end loop;
end $$;
notify pgrst,'reload schema';
commit;
$team_source_20261130080000$]),
('20261130090000','checkit_admin_institutes',array[$team_source_20261130090000$-- Authenticated CheckIt-admin-only overview. Counts obey the caller's RLS.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create function public.checkit_admin_institutes()
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if not checkit_private.multi_institute_admin() then
    raise exception 'CheckIt administrator access required.' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'institute_id',i.institute_id,'full_name',i.full_name,
    'area_count',(select count(distinct coalesce(s.area_name,'Unassigned Area')) from public.sensors s where s.institute_id=i.institute_id),
    'location_count',(select count(*) from public.sensors s where s.institute_id=i.institute_id),'location_label','Corridors'
  ) order by i.full_name,i.institute_id) from public.institutes i),'[]'::jsonb);
end $$;
revoke all on function public.checkit_admin_institutes() from public,anon;
grant execute on function public.checkit_admin_institutes() to authenticated;
notify pgrst,'reload schema';
commit;
$team_source_20261130090000$]),
('20261130100000','team_management',array[$team_source_20261130100000$-- Team controls: private grants, label-only groups and shared invitation budgets.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create table checkit_private.team_access (
  profile_id uuid primary key references public.profile(id) on delete cascade,
  institute_id text not null,
  access_mode text not null check(access_mode in ('all','selected')),
  locations jsonb not null default '[]' check(jsonb_typeof(locations)='array'),
  groups text[] not null default '{}',
  updated_at timestamptz not null default clock_timestamp()
);
create table checkit_private.team_invitation_requests (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  email_hash text not null,
  institute_id text,
  access_mode text not null,
  locations jsonb not null,
  groups text[] not null,
  authorized_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);
create index on checkit_private.team_invitation_requests(actor_id,created_at);
create index on checkit_private.team_invitation_requests(email_hash,created_at);
create index on checkit_private.team_invitation_requests(institute_id,created_at);
alter table checkit_private.team_access enable row level security;
alter table checkit_private.team_invitation_requests enable row level security;
revoke all on checkit_private.team_access,checkit_private.team_invitation_requests from public,anon,authenticated;

create function checkit_private.team_unrestricted(subject uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profile p where p.id=subject and (p.role='checkit_admin'
    or (nullif(p.assigned_institute::text,'') is not null and not exists(
      select 1 from checkit_private.team_access a where a.profile_id=p.id
      and (a.access_mode='selected' or a.institute_id is distinct from p.assigned_institute::text)))));
$$;

create function checkit_private.team_location_valid(destination text,place jsonb)
returns boolean language sql stable security definer set search_path='' as $$
  select case place->>'kind'
    when 'campus' then exists(select 1 from public.sensors s where coalesce(nullif(btrim(s.area_name),''),'Unassigned Area')=place->>'id' and s.institute_id::text=destination)
    when 'corridor' then exists(select 1 from public.sensors s where s.sensor_id::text=place->>'id' and s.institute_id::text=destination)
    else false end;
$$;
create function checkit_private.team_can_delegate(subject uuid,place jsonb)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profile p where p.id=subject and
    (p.role='checkit_admin' or (checkit_private.team_location_valid(p.assigned_institute::text,place) and
      not exists(select 1 from checkit_private.team_access t where t.profile_id=p.id and
        (t.institute_id is distinct from p.assigned_institute::text or (t.access_mode='selected' and not exists(
          select 1 from jsonb_array_elements(t.locations) g where g=place or
            (g->>'kind'='campus' and place->>'kind'='corridor' and exists(
              select 1 from public.sensors s where s.sensor_id::text=place->>'id'
                and coalesce(nullif(btrim(s.area_name),''),'Unassigned Area')=g->>'id')))))))));
$$;
create function checkit_private.team_sensor_visible(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select checkit_private.multi_institute_sensor(target) and checkit_private.team_can_delegate(auth.uid(),jsonb_build_object('kind','corridor','id',target));
$$;
create function checkit_private.team_sensor_write_allowed(target text,destination text,area text)
returns boolean language sql stable security definer set search_path='' as $$
  select checkit_private.multi_institute_access(destination) and
    (checkit_private.team_unrestricted(auth.uid())
      or checkit_private.team_can_delegate(auth.uid(),jsonb_build_object('kind','campus','id',coalesce(nullif(btrim(area),''),'Unassigned Area')))
      or exists(select 1 from public.sensors s where s.sensor_id::text=target and s.institute_id::text=destination
        and coalesce(nullif(btrim(s.area_name),''),'Unassigned Area')=coalesce(nullif(btrim(area),''),'Unassigned Area')
        and checkit_private.team_sensor_visible(target)));
$$;
create function checkit_private.team_sensor_row_visible(target text,destination text,area text)
returns boolean language sql stable security definer set search_path='' as $$
  select checkit_private.team_sensor_visible(target)
    or (checkit_private.team_unrestricted(auth.uid()) and checkit_private.multi_institute_access(destination))
    or checkit_private.team_can_delegate(auth.uid(),jsonb_build_object('kind','campus','id',coalesce(nullif(btrim(area),''),'Unassigned Area')));
$$;
create function checkit_private.team_location_options(subject uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(row order by row->>'institute_id',row->>'label'),'[]'::jsonb) from (
    select distinct jsonb_build_object('kind','campus','id',coalesce(nullif(btrim(s.area_name),''),'Unassigned Area'),
      'label',coalesce(nullif(btrim(s.area_name),''),'Unassigned Area'),'institute_id',s.institute_id) row
      from public.sensors s where public.checkit_review_institute_visible(s.institute_id::text)
        and checkit_private.team_can_delegate(subject,jsonb_build_object('kind','campus','id',coalesce(nullif(btrim(s.area_name),''),'Unassigned Area')))
    union all
    select jsonb_build_object('kind','corridor','id',s.sensor_id,'label',coalesce(s.area_name,'Unassigned Area')||' / '||coalesce(s.corridor_name,s.sensor_id::text),'institute_id',s.institute_id)
      from public.sensors s where public.checkit_review_institute_visible(s.institute_id::text)
        and checkit_private.team_can_delegate(subject,jsonb_build_object('kind','corridor','id',s.sensor_id::text))
  ) options;
$$;


create function checkit_private.validate_team_access(destination text,mode text,places jsonb,labels text[])
returns void language plpgsql stable security definer set search_path='' as $$
declare actor public.profile; place jsonb; label text;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin') or actor.id is null then
    raise exception 'Admin access required.' using errcode='42501'; end if;
  if not exists(select 1 from public.institutes i where i.institute_id::text=destination
    and public.checkit_review_institute_visible(i.institute_id::text)) then
    raise exception 'Choose an available location.' using errcode='42501'; end if;
  if actor.role='admin' and actor.assigned_institute::text is distinct from destination then
    raise exception 'Choose a location in your institution.' using errcode='42501'; end if;
  if mode is null or mode not in ('all','selected') or places is null or jsonb_typeof(places)<>'array'
    or jsonb_array_length(places)>100 or labels is null or cardinality(labels)>10 then
    raise exception 'Invalid team access selection.' using errcode='22023'; end if;
  if mode='all' and (jsonb_array_length(places)>0 or not checkit_private.team_unrestricted(actor.id)) then
    raise exception 'You cannot grant access beyond your assigned locations.' using errcode='42501'; end if;
  if mode='selected' and jsonb_array_length(places)=0 then
    raise exception 'Choose at least one campus or building.' using errcode='22023'; end if;
  foreach label in array labels loop
    if label is null or length(btrim(label)) not between 1 and 40 or label<>btrim(label) then
      raise exception 'Group names must be 1–40 characters.' using errcode='22023'; end if;
  end loop;
  for place in select value from jsonb_array_elements(places) loop
    if not checkit_private.team_location_valid(destination,place)
      or not checkit_private.team_can_delegate(actor.id,place) then
      raise exception 'Choose locations within your own access.' using errcode='42501'; end if;
  end loop;
end $$;

create function public.team_group_directory()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('viewer','user','field_operator','admin','checkit_field_operator','checkit_admin') then
    raise exception 'Active membership required.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'groups',coalesce(a.groups,'{}'::text[]),'access_mode',coalesce(a.access_mode,'all')))
    from public.profile p left join checkit_private.team_access a on a.profile_id=p.id
    where (actor.role='checkit_admin' or p.assigned_institute=actor.assigned_institute)
      and p.assigned_institute is not null and public.checkit_review_institute_visible(p.assigned_institute::text)),'[]'::jsonb);
end $$;
revoke all on function public.team_group_directory() from public,anon;
grant execute on function public.team_group_directory() to authenticated;

create function public.team_workspace()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin') then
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

create function checkit_private.assert_team_member_scope(target_profile_id uuid,allow_pending boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare actor public.profile; target public.profile; grant_record checkit_private.team_access; place jsonb; target_institute text; target_role text;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false)
    or coalesce(actor.role::text,'') not in ('admin','checkit_admin') then
    raise exception 'You cannot manage this member.' using errcode='42501'; end if;
  -- The original removal routine owns its retry journal and self/role checks.
  if allow_pending and checkit_private.team_unrestricted(actor.id) then return; end if;
  select * into target from public.profile where id=target_profile_id for update;
  if target.id is null or target.id=actor.id then raise exception 'You cannot manage this member.' using errcode='42501'; end if;
  if actor.role='checkit_admin' then return; end if;
  target_institute:=target.assigned_institute::text; target_role:=target.role::text;
  if allow_pending and target_institute is null then
    select r.original_institute::text,r.original_role::text into target_institute,target_role
      from checkit_accounts_private.removals r where r.target_id=target.id;
  end if;
  if target_institute is distinct from actor.assigned_institute::text
    or coalesce(target_role,'') not in ('viewer','user','field_operator') then
    raise exception 'You cannot manage this member.' using errcode='42501'; end if;
  if checkit_private.team_unrestricted(actor.id) then return; end if;
  select * into grant_record from checkit_private.team_access where profile_id=target.id;
  if grant_record.profile_id is null or grant_record.access_mode<>'selected'
    or grant_record.institute_id is distinct from target_institute
    or jsonb_array_length(grant_record.locations)=0 then
    raise exception 'This member has access beyond your assigned locations.' using errcode='42501'; end if;
  for place in select value from jsonb_array_elements(grant_record.locations) loop
    if not checkit_private.team_can_delegate(actor.id,place) then
      raise exception 'This member has access beyond your assigned locations.' using errcode='42501'; end if;
  end loop;
end $$;
revoke all on function checkit_private.assert_team_member_scope(uuid,boolean) from public,anon,authenticated;
-- Keep the original role/removal implementations and their self/role safeguards.
do $$ declare item record; definition text; begin
  for item in select p.oid,p.oid::regprocedure signature,p.proname,p.proargnames,l.lanname from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
    where n.nspname='public' and p.proname in ('update_team_member_role','prepare_team_account_removal') loop
    if item.lanname<>'plpgsql' or not 'target_profile_id'=any(coalesce(item.proargnames,'{}'::text[])) then
      raise exception 'Review the member-scope guard for %',item.signature; end if;
    definition:=pg_get_functiondef(item.oid);
    if definition !~* E'(^|\\n)[ \t]*BEGIN\\M' then raise exception 'Review the member guard body for %',item.signature; end if;
    execute regexp_replace(definition,'^[ \t]*BEGIN\M',case when item.proname='prepare_team_account_removal' then E'BEGIN\n  perform checkit_private.assert_team_member_scope(target_profile_id,true);' else E'BEGIN\n  perform checkit_private.assert_team_member_scope(target_profile_id);' end,'in');
  end loop;
end $$;

create function public.update_team_member_access(target_profile_id uuid,access_mode text,locations jsonb,groups text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.profile; target public.profile;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  select * into target from public.profile where id=target_profile_id for update;
  perform checkit_private.assert_team_member_scope(target_profile_id);
  if target.id is null or target.id=actor.id or coalesce(actor.role::text,'') not in ('admin','checkit_admin') or actor.id is null
    or (actor.role='admin' and coalesce(target.role::text,'') not in ('viewer','user','field_operator')) then
    raise exception 'You cannot edit this member.' using errcode='42501'; end if;
  if target.role='checkit_admin' and access_mode<>'all' then
    raise exception 'CheckIt admins retain access across locations.' using errcode='22023'; end if;
  perform checkit_private.validate_team_access(target.assigned_institute::text,access_mode,locations,groups);
  insert into checkit_private.team_access(profile_id,institute_id,access_mode,locations,groups)
    values(target.id,target.assigned_institute::text,access_mode,locations,groups)
    on conflict(profile_id) do update set institute_id=excluded.institute_id,access_mode=excluded.access_mode,
      locations=excluded.locations,groups=excluded.groups,updated_at=clock_timestamp();
  return jsonb_build_object('id',target.id,'access_mode',access_mode,'locations',locations,'groups',groups);
end $$;

create function public.reserve_team_invitation(invite_email text,invite_role text,target_institute text,
  access_mode text default 'all',locations jsonb default '[]',groups text[] default '{}',resend_profile_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor public.profile; target public.profile; request_id uuid; hashed text; existing checkit_private.team_access;
begin
  perform public.require_mfa();
  select * into actor from public.profile where id=auth.uid();
  if actor.id is null or not coalesce(public.portal_account_ready(),false) or coalesce(actor.role::text,'') not in ('admin','checkit_admin') then
    raise exception 'Admin access required.' using errcode='42501'; end if;
  if invite_email is null or length(invite_email)>254 or invite_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or lower(btrim(invite_email))=lower(actor.email::text) then
    raise exception 'Enter another member’s valid email address.' using errcode='22023'; end if;
  if resend_profile_id is not null then
    perform checkit_private.assert_team_member_scope(resend_profile_id);
    select * into target from public.profile where id=resend_profile_id;
    if target.id is null or lower(target.email::text) is distinct from lower(btrim(invite_email)) or target.id=actor.id
      or (actor.role='admin' and (target.assigned_institute is distinct from actor.assigned_institute
        or coalesce(target.role::text,'') not in ('viewer','user','field_operator'))) then
      raise exception 'Invite not allowed.' using errcode='42501'; end if;
    target_institute:=target.assigned_institute::text;
    select * into existing from checkit_private.team_access where profile_id=target.id;
    access_mode:=coalesce(existing.access_mode,'all'); locations:=coalesce(existing.locations,'[]'::jsonb); groups:=coalesce(existing.groups,'{}'::text[]);
  else
    if invite_role is null or invite_role not in ('viewer','field_operator','admin','checkit_field_operator','checkit_admin')
      or (actor.role='admin' and invite_role not in ('viewer','field_operator')) then
      raise exception 'You cannot assign this role.' using errcode='42501'; end if;
    if invite_role='checkit_admin' and access_mode<>'all' then
      raise exception 'CheckIt admins retain access across locations.' using errcode='22023'; end if;
    perform checkit_private.validate_team_access(target_institute,access_mode,locations,groups);
  end if;
  -- Shared transactional lock prevents concurrent/serverless requests racing quotas.
  perform pg_advisory_xact_lock(hashtextextended('checkit:team-invitations',0));
  hashed:=encode(sha256(convert_to(lower(btrim(invite_email)),'UTF8')),'hex');
  delete from checkit_private.team_invitation_requests where created_at<clock_timestamp()-interval '14 days';
  if exists(select 1 from checkit_private.team_invitation_requests r where r.email_hash=hashed and r.created_at>clock_timestamp()-interval '60 seconds')
    or (select count(*) from checkit_private.team_invitation_requests r where r.actor_id=actor.id and r.created_at>clock_timestamp()-interval '1 hour')>=30
    or (select count(*) from checkit_private.team_invitation_requests r where r.actor_id=actor.id and r.created_at>clock_timestamp()-interval '1 day')>=100
    or (select count(*) from checkit_private.team_invitation_requests r where r.institute_id=target_institute and r.created_at>clock_timestamp()-interval '1 day')>=500 then
    raise exception 'Invite limit reached. Wait before trying again.' using errcode='P0429'; end if;
  insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups)
    values(actor.id,hashed,target_institute,access_mode,locations,groups) returning id into request_id;
  return jsonb_build_object('id',request_id);
end $$;

-- Retire the old service entry point: stale backend deployments must fail
-- closed instead of sending mail without a quota reservation. The existing
-- SECURITY DEFINER delivery recorder can still call the base guard as owner.
create function public.authorize_invitation_delivery(actor_profile_id uuid,target_profile_id uuid,invitation_plan_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare plan checkit_private.team_invitation_requests; target_email text; allowed jsonb;
begin
  select * into plan from checkit_private.team_invitation_requests where id=invitation_plan_id for update;
  if plan.id is null or plan.actor_id<>actor_profile_id or plan.created_at<clock_timestamp()-interval '5 minutes' then
    raise exception 'Reserve an invitation before sending.' using errcode='42501'; end if;
  if plan.authorized_at is not null then raise exception 'Invitation attempt already used.' using errcode='P0429'; end if;
  if target_profile_id is not null then
    select email::text into target_email from public.profile where id=target_profile_id;
    if plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(target_email)),'UTF8')),'hex') then
      raise exception 'Invitation reservation does not match this member.' using errcode='42501'; end if;
  end if;
  allowed:=public.authorize_invitation_delivery(actor_profile_id,target_profile_id);
  update checkit_private.team_invitation_requests set authorized_at=clock_timestamp() where id=plan.id;
  return allowed;
end $$;
revoke all on function public.authorize_invitation_delivery(uuid,uuid) from service_role;
revoke all on function public.authorize_invitation_delivery(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.authorize_invitation_delivery(uuid,uuid,uuid) to service_role;

-- Apply the prevalidated plan in the profile creation transaction, before the
-- invited account can acquire any ordinary portal access. Client metadata cannot
-- write grants: only a real plan, matching Auth email/actor, is accepted.
create function checkit_private.apply_team_invitation_plan()
returns trigger language plpgsql security definer set search_path='' as $$
declare person auth.users; plan checkit_private.team_invitation_requests; plan_id text;
begin
  select * into person from auth.users where id=new.id;
  plan_id:=person.raw_user_meta_data->>'team_invitation_plan';
  if plan_id is null then return new; end if;
  select * into plan from checkit_private.team_invitation_requests where id::text=plan_id;
  if plan.id is null or plan.authorized_at is null or plan.created_at<clock_timestamp()-interval '15 minutes'
    or plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(person.email)),'UTF8')),'hex')
    or plan.actor_id::text is distinct from person.raw_user_meta_data->>'invited_by' then
    raise exception 'Invitation access could not be verified.' using errcode='42501'; end if;
  insert into checkit_private.team_access(profile_id,institute_id,access_mode,locations,groups)
    values(new.id,plan.institute_id,plan.access_mode,plan.locations,plan.groups)
    on conflict(profile_id) do nothing;
  return new;
end $$;
create trigger team_invitation_access after insert on public.profile for each row execute function checkit_private.apply_team_invitation_plan();

revoke all on function checkit_private.team_unrestricted(uuid),checkit_private.validate_team_access(text,text,jsonb,text[]),
  checkit_private.apply_team_invitation_plan() from public,anon,authenticated;
revoke all on function public.team_workspace(),public.update_team_member_access(uuid,text,jsonb,text[]),
  public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) from public,anon;
grant execute on function public.team_workspace(),public.update_team_member_access(uuid,text,jsonb,text[]),
  public.reserve_team_invitation(text,text,text,text,jsonb,text[],uuid) to authenticated;
-- Additional restrictive policies never expand existing role grants or public access.
do $$ declare item record; begin
  for item in select * from (values
    ('sensors','checkit_private.team_sensor_row_visible(sensor_id::text,institute_id::text,area_name)','checkit_private.team_sensor_write_allowed(sensor_id::text,institute_id::text,area_name)'),
    ('ten_minute_summaries','checkit_private.team_sensor_visible(sensor_id::text)','checkit_private.team_sensor_visible(sensor_id::text)'),
    ('traffic_passages','checkit_private.team_sensor_visible(sensor_id::text)','checkit_private.team_sensor_visible(sensor_id::text)'),
    ('sensor_health','checkit_private.team_sensor_visible(sensor_id::text)','checkit_private.team_sensor_visible(sensor_id::text)')
  ) tables(name,condition,write_condition) loop
    if to_regclass('public.'||item.name) is null then continue; end if;
    execute format('create policy team_location_boundary on public.%I as restrictive for all to authenticated using(%s) with check(%s)',item.name,item.condition,item.write_condition);
  end loop;
end $$;

-- Prevent definer mutation routines from skipping location boundaries. Service
-- ingestion has no user identity and retains its existing authorization path.
create function checkit_private.team_location_write_guard()
returns trigger language plpgsql security definer set search_path='' as $$
declare row jsonb;
begin
  if auth.uid() is null then return coalesce(new,old); end if;
  if not coalesce(public.portal_account_ready(),false) then raise exception 'Complete sign-in first.' using errcode='42501'; end if;
  if tg_op<>'INSERT' then
    row:=to_jsonb(old);
    if not (checkit_private.team_sensor_write_allowed(row->>'sensor_id',row->>'institute_id',row->>'area_name')) then raise exception 'Location access required.' using errcode='42501'; end if;
  end if;
  if tg_op<>'DELETE' then
    row:=to_jsonb(new);
    if not (checkit_private.team_sensor_write_allowed(row->>'sensor_id',row->>'institute_id',row->>'area_name')) then raise exception 'Location access required.' using errcode='42501'; end if;
  end if;
  return coalesce(new,old);
end $$;
do $$ declare name text; begin
  foreach name in array array['sensors'] loop
    if to_regclass('public.'||name) is not null then
      execute format('create trigger team_location_write_guard before insert or update or delete on public.%I for each row execute function checkit_private.team_location_write_guard()',name);
    end if;
  end loop;
end $$;

-- Retained reports can contain data collected before a member was restricted.
-- Deny those snapshots to restricted accounts until report-level scope exists.
do $$ declare item record; definition text; begin
  for item in select tablename from pg_tables where schemaname='public'
    and (tablename like 'insight_%' or tablename in ('saved_reports','report_shares')) loop
    execute format('create policy team_snapshot_boundary on public.%I as restrictive for all to authenticated using(public.portal_account_ready() and checkit_private.team_unrestricted(auth.uid())) with check(public.portal_account_ready() and checkit_private.team_unrestricted(auth.uid()))',item.tablename);
  end loop;
  for item in select p.oid,p.oid::regprocedure signature,l.lanname from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace join pg_language l on l.oid=p.prolang
    where (n.nspname='checkit_reports_private' and p.proname='command') or
      (n.nspname='public' and p.proname in ('insights_report_workspace','update_saved_report_access')) loop
    if item.lanname<>'plpgsql' then raise exception 'Review scoped report command %',item.signature; end if;
    definition:=pg_get_functiondef(item.oid);
    execute regexp_replace(definition,'\mBEGIN\M',E'BEGIN\n  if auth.uid() is not null and not checkit_private.team_unrestricted(auth.uid()) then raise exception ''Full location access is required for saved reports.'' using errcode=''42501''; end if;','i');
  end loop;
end $$;
-- Profile labels/grants cannot be self-edited; only checked RPCs write them.
do $$ declare item record; begin
  for item in select p.oid::regprocedure signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='checkit_private' and p.proname in ('team_location_valid','team_can_delegate','team_area_visible',
      'team_building_visible','team_room_visible','team_device_visible','team_sensor_visible','team_area_write_allowed','team_building_write_allowed','team_sensor_write_allowed','team_area_row_visible','team_building_row_visible','team_sensor_row_visible','team_location_options','team_location_write_guard') loop
    execute format('revoke all on function %s from public,anon,authenticated',item.signature);
    -- RLS calls these boolean predicates under the authenticated role.
    if item.signature::text !~ 'team_location_options|team_location_write_guard' then
      execute format('grant execute on function %s to authenticated',item.signature);
    end if;
  end loop;
end $$;
grant execute on function checkit_private.team_unrestricted(uuid) to authenticated;

notify pgrst,'reload schema';
commit;
$team_source_20261130100000$]);
commit;
