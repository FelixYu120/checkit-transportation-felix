\set ON_ERROR_STOP on
-- Disposable local database only. All synthetic data and DDL roll back.
begin;
do $$ begin
  if current_database() <> 'checkit_review_workspace_test' then
    raise exception 'Use the isolated checkit_review_workspace_test database.';
  end if;
end $$;
select set_config('checkit.test.platform', :'platform', true);
do $$ begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid;
$$;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb);
$$;
grant usage on schema auth to anon, authenticated, service_role;
create table public.profile(id uuid primary key, role text, assigned_institute text);
alter table public.profile enable row level security;
create policy self_profile on public.profile for select to authenticated using(id=auth.uid());
grant select on public.profile to authenticated;

create table public.institutes(institute_id text primary key, full_name text);
create table public.areas(id uuid primary key, institute_id text references public.institutes, name text);
create table public.buildings(id uuid primary key, area_id uuid references public.areas, name text);
create table public.rooms(id uuid primary key, building_id uuid references public.buildings, room_name text, display boolean);
create table public.sensors(sensor_id text primary key, institute_id text references public.institutes, sensor_name text);
do $$ declare t text; begin
  foreach t in array array['institutes','areas','buildings','rooms','sensors'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('grant select on public.%I to anon,authenticated,service_role',t);
    -- Reproduce the legacy public SELECT policies that exposed reviewer fixtures.
    execute format('create policy legacy_public on public.%I for select to anon,authenticated using(true)',t);
    execute format('create policy mfa_boundary on public.%I as restrictive for select to authenticated using(coalesce(nullif(current_setting(''checkit.test.mfa_allowed'',true),''''),''true'')::boolean)',t);
  end loop;
end $$;
create policy public_room_publication_boundary on public.rooms as restrictive for select to anon using(display is true);
create policy checkit_app_review_sensor_scope on public.sensors as restrictive for select to authenticated
using(coalesce(auth.jwt()->'app_metadata'->>'app_review_workspace','')='' or institute_id=auth.jwt()->'app_metadata'->>'app_review_workspace');
-- Transportation already denies anonymous directory queries at the grant layer.
do $$ begin
  if current_setting('checkit.test.platform')='transportation' then
    revoke select on public.institutes, public.sensors from anon;
  end if;
end $$;

insert into public.institutes values
('ucsd','UC San Diego'),('mit','MIT'),('ci','App Review Workspace'),('rvbd290f','Renamed Reviewer Sandbox');
insert into public.profile values
('00000000-0000-0000-0000-000000000001','viewer','ucsd'),
('00000000-0000-0000-0000-000000000002','admin','ucsd'),
('00000000-0000-0000-0000-000000000003','checkit_admin','ci'),
('00000000-0000-0000-0000-000000000004','field_operator','rvbd290f'),
('00000000-0000-0000-0000-000000000005','field_operator',null);
insert into public.areas values
('10000000-0000-0000-0000-000000000001','ucsd','Live Area'),
('10000000-0000-0000-0000-000000000002','mit','Other Live Area'),
('10000000-0000-0000-0000-000000000003','rvbd290f','Review Area');
insert into public.buildings select ('20000000'||substr(id::text,9))::uuid,id,name from public.areas;
insert into public.rooms select ('30000000'||substr(id::text,9))::uuid,id,name,area_id='10000000-0000-0000-0000-000000000001' from public.buildings;
insert into public.sensors values ('live-ucsd','ucsd','Live Sensor'),('live-mit','mit','Other Live Sensor'),('review','rvbd290f','Review Sensor');

\i :migration_file

create function public.review_test_assert(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception '%',message; end if; end $$;
create function public.assert_normal_review_visibility() returns void language plpgsql security invoker as $$
begin
  perform public.review_test_assert((select count(*)=3 from public.institutes),'Normal directories must exclude only the reviewer institution');
  perform public.review_test_assert(not exists(select 1 from public.institutes where institute_id='rvbd290f'),'Direct reviewer institution lookup must be hidden');
  perform public.review_test_assert(exists(select 1 from public.institutes where institute_id='ci'),'A matching display name must not hide a real institution');
  if current_setting('checkit.test.platform')='occupancy' then
    perform public.review_test_assert((select count(*)=2 from public.areas),'Normal area directories must retain both live institutions');
    perform public.review_test_assert((select count(*)=2 from public.buildings),'Direct child lookups must not expose a hidden review parent');
    perform public.review_test_assert(not exists(select 1 from public.rooms where id='30000000-0000-0000-0000-000000000003'),'Direct reviewer room lookup must be hidden');
  else
    perform public.review_test_assert((select count(*)=2 from public.sensors),'Live transportation sensors must remain visible');
    perform public.review_test_assert(not exists(select 1 from public.sensors where sensor_id='review'),'Direct reviewer sensor lookup must be hidden');
  end if;
end $$;

set local role anon;
do $$ begin
  if current_setting('checkit.test.platform')='occupancy' then
    perform public.assert_normal_review_visibility();
  else
    perform public.review_test_assert(not has_table_privilege('anon','public.institutes','select'),'Anonymous institution grants must stay denied');
    perform public.review_test_assert(not has_table_privilege('anon','public.sensors','select'),'Anonymous sensor grants must stay denied');
  end if;
end $$;
select public.review_test_assert((select count(*)=1 from public.rooms),'Existing public room publication flag must still apply') where current_setting('checkit.test.platform')='occupancy';
reset role;
set local role authenticated;
do $$ declare subject uuid; begin
  foreach subject in array array[
    '00000000-0000-0000-0000-000000000001'::uuid,
    '00000000-0000-0000-0000-000000000002'::uuid,
    '00000000-0000-0000-0000-000000000003'::uuid,
    '00000000-0000-0000-0000-000000000005'::uuid
  ] loop
    perform set_config('request.jwt.claims',jsonb_build_object('sub',subject,'role','authenticated','user_metadata',jsonb_build_object('app_review_workspace','rvbd290f'))::text,true);
    perform public.assert_normal_review_visibility();
  end loop;
end $$;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000004","role":"authenticated","app_metadata":{"app_review_workspace":"rvbd290f"}}',true);
select public.review_test_assert(exists(select 1 from public.institutes where institute_id='rvbd290f'),'Reviewer must retain its institution');
do $$ begin
  if current_setting('checkit.test.platform')='occupancy' then
    perform public.review_test_assert(exists(select 1 from public.areas where institute_id='rvbd290f'),'Reviewer must retain its area');
    perform public.review_test_assert(exists(select 1 from public.buildings where id='20000000-0000-0000-0000-000000000003'),'Reviewer must retain its building');
    perform public.review_test_assert(exists(select 1 from public.rooms where id='30000000-0000-0000-0000-000000000003'),'Reviewer must retain its room despite public display=false behavior');
  else
    perform public.review_test_assert((select count(*)=1 from public.sensors),'Existing reviewer-only sensor restriction must remain');
    perform public.review_test_assert(exists(select 1 from public.sensors where sensor_id='review'),'Reviewer must retain its test sensor');
  end if;
end $$;
select set_config('checkit.test.mfa_allowed','false',true);
select public.review_test_assert((select count(*)=0 from public.institutes),'Review membership must not bypass MFA');
select set_config('checkit.test.mfa_allowed','true',true);
reset role;
-- A stale server claim must not override current membership after revocation.
update public.profile set assigned_institute=null where id='00000000-0000-0000-0000-000000000004';
set local role authenticated;
select public.review_test_assert(not exists(select 1 from public.institutes where institute_id='rvbd290f'),'Revoked review membership must hide the sandbox immediately');
reset role;
set local role service_role;
select public.review_test_assert((select count(*)=4 from public.institutes),'Trusted service management must retain all institutions');
reset role;
rollback;
\echo App Review workspace isolation checks passed.
