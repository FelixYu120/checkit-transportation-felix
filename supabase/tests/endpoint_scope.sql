\set ON_ERROR_STOP on
begin;
do $$ begin if current_database()<>'checkit_mfa_test' then raise exception 'Use the isolated checkit_mfa_test database.'; end if; end $$;
do $$ begin
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('checkit.test_user',true),'')::uuid $$;
grant usage on schema auth to authenticated,service_role;
create function public.portal_account_ready() returns boolean language sql stable as $$
  select auth.uid() is not null and current_setting('checkit.test_ready',true)='true';
$$;
create table public.profile(id uuid primary key,role text,assigned_institute text);
create table public.sensors(sensor_id text primary key,institute_id text);
create table public.ten_minute_summaries(sensor_id text primary key,value int);
create table public.traffic_passages(sensor_id text primary key,value int);
create table public.sensor_health(sensor_id text primary key,value int);
insert into public.profile values
 ('00000000-0000-0000-0000-000000000001','viewer','a'),
 ('00000000-0000-0000-0000-000000000002','admin','b'),
 ('00000000-0000-0000-0000-000000000003','checkit_admin',null),
 ('00000000-0000-0000-0000-000000000004','viewer',null);
insert into public.sensors values('sensor_a','a'),('sensor_b','b');
insert into public.ten_minute_summaries values('sensor_a',1),('sensor_b',2);
insert into public.traffic_passages select * from public.ten_minute_summaries;
insert into public.sensor_health select * from public.ten_minute_summaries;
do $$ declare t text; begin
 foreach t in array array['sensors','ten_minute_summaries','traffic_passages','sensor_health'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('create policy old_public_access on public.%I for all to anon,authenticated using(true) with check(true)',t);
  execute format('grant select,insert,update,delete on public.%I to anon,authenticated',t);
 end loop;
end $$;
create function public.get_speed_events_near_corridor() returns setof public.ten_minute_summaries
language sql security definer as $$ select * from public.ten_minute_summaries $$;
create function pg_temp.assert_true(value boolean,message text) returns void language plpgsql as $$ begin if value is distinct from true then raise exception '%',message; end if; end $$;
create function pg_temp.denied(statement text) returns void language plpgsql as $$ begin begin execute statement; exception when insufficient_privilege then return; end; raise exception 'Unexpected authorization success: %',statement; end $$;
\i :scope_file
select set_config('checkit.test_ready','true',true);
select set_config('checkit.test_user','00000000-0000-0000-0000-000000000001',true);
set role authenticated;
select pg_temp.assert_true((select count(*)=1 and min(sensor_id)='sensor_a' from public.sensors),'Viewer sees only own institution despite old permissive policies');
select pg_temp.assert_true((select count(*)=1 and min(sensor_id)='sensor_a' from public.ten_minute_summaries),'Viewer cannot read foreign summaries');
select pg_temp.assert_true((select count(*)=1 from public.traffic_passages),'Passages obey institution scope');
select pg_temp.assert_true((select count(*)=1 from public.sensor_health),'Health obeys institution scope');
select pg_temp.assert_true((select count(*)=1 from public.get_speed_events_near_corridor()),'Analytics obey caller RLS');
select pg_temp.denied($q$update public.ten_minute_summaries set value=999$q$);
select pg_temp.denied($q$insert into public.traffic_passages values('forged',999)$q$);
select pg_temp.denied($q$update public.sensor_health set value=999$q$);
select set_config('checkit.test_user','00000000-0000-0000-0000-000000000002',true);
select pg_temp.assert_true((select count(*)=1 and min(sensor_id)='sensor_b' from public.sensors),'Institution admin cannot read another institution');
select set_config('checkit.test_user','00000000-0000-0000-0000-000000000003',true);
select pg_temp.assert_true((select count(*)=2 from public.sensors),'System admin retains authorized global access');
select set_config('checkit.test_ready','false',true);
select pg_temp.assert_true((select count(*)=0 from public.get_speed_events_near_corridor()),'Incomplete sign-in cannot read via analytics');
select set_config('checkit.test_ready','true',true);
select set_config('checkit.test_user','00000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_true((select count(*)=0 from public.sensor_health),'Removed membership cannot read health');
reset role;
set role anon;
select pg_temp.denied($q$select * from public.get_speed_events_near_corridor()$q$);
-- Felix's separate device cutover must remove this compatibility access.
insert into public.sensor_health values('legacy',3);
update public.sensor_health set value=4 where sensor_id='legacy';
reset role;
select pg_temp.assert_true((select value=4 from public.sensor_health where sensor_id='legacy'),'Existing firmware reporting remains available during staged cutover');
rollback;
\echo Transportation endpoint scope checks passed.
