\set ON_ERROR_STOP on
begin;
do $$ begin if current_database()<>'checkit_mfa_test' then raise exception 'Use the isolated local checkit_mfa_test database'; end if; end $$;
select set_config('checkit.test.platform', :'platform', true);
do $$ begin
  if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
  if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
  if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
alter role service_role bypassrls;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('checkit.test.user',true),'')::uuid $$;
create function auth.jwt() returns jsonb language sql stable as $$ select '{"user_metadata":{"role":"checkit_admin"}}'::jsonb $$;
grant usage on schema auth to anon,authenticated,service_role;
create function public.portal_account_ready() returns boolean language sql stable as $$
  select auth.uid() is not null and current_setting('checkit.test.ready',true)='true';
$$;
create table public.profile(id uuid primary key,role text,assigned_institute text);
alter table public.profile enable row level security;
create policy profile_self on public.profile for select to authenticated using(id=auth.uid());
grant select on public.profile to authenticated;
create table public.institutes(institute_id text primary key,full_name text);
create table public.areas(id uuid primary key,institute_id text references public.institutes,name text);
create table public.buildings(id uuid primary key,area_id uuid references public.areas,name text);
create table public.rooms(id uuid primary key,building_id uuid references public.buildings,room_name text,radar_id text);
create table public.device_health(radar_id text primary key,value int);
create table public.device_firmware_state(radar_id text primary key,value int);
create table public.room_history(id int primary key,room_id uuid references public.rooms,value int);
create table public.occupancy_daily_summary(id int primary key,room_id uuid references public.rooms,value int);
create table public.sensors(sensor_id text primary key,institute_id text references public.institutes,area_name text default 'Library');
create table public.ten_minute_summaries(sensor_id text primary key references public.sensors,value int);
create table public.traffic_passages(sensor_id text primary key references public.sensors,value int);
create table public.sensor_health(sensor_id text primary key references public.sensors,value int);
do $$ declare t text; begin
  foreach t in array array['institutes','areas','buildings','rooms','room_history','occupancy_daily_summary','device_health','device_firmware_state','sensors','ten_minute_summaries','traffic_passages','sensor_health'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('grant select,insert,update,delete on public.%I to authenticated,service_role',t);
    -- Old broad policies must not weaken the new restrictive boundary.
    execute format('create policy legacy_broad on public.%I for all to authenticated using(true) with check(true)',t);
  end loop;
end $$;
-- The existing public directory remains public, with its review exclusion.
grant select on public.institutes to anon;
create policy public_directory on public.institutes for select to anon using(true);
insert into public.institutes values('a','First'),('b','Second'),('empty','Empty'),('rvbd290f','Review');
insert into public.areas values
 ('10000000-0000-0000-0000-000000000001','a','Library'),
 ('10000000-0000-0000-0000-000000000002','b','Library'),
 ('10000000-0000-0000-0000-000000000003','rvbd290f','Review');
insert into public.buildings select ('20000000'||substr(id::text,9))::uuid,id,'Main' from public.areas;
insert into public.rooms select ('30000000'||substr(id::text,9))::uuid,id,'101','radar_'||row_number() over() from public.buildings;
insert into public.device_health select radar_id,10 from public.rooms;
insert into public.device_firmware_state select * from public.device_health;
insert into public.room_history select row_number() over()::int,id,10 from public.rooms;
insert into public.occupancy_daily_summary select * from public.room_history;
insert into public.sensors(sensor_id,institute_id) values('sensor_a','a'),('sensor_b','b'),('review','rvbd290f');
insert into public.ten_minute_summaries values('sensor_a',10),('sensor_b',20),('review',30);
insert into public.traffic_passages select * from public.ten_minute_summaries;
insert into public.sensor_health select * from public.ten_minute_summaries;
insert into public.profile values
 ('00000000-0000-0000-0000-000000000001','checkit_admin',null),
 ('00000000-0000-0000-0000-000000000002','admin','a'),
 ('00000000-0000-0000-0000-000000000003','viewer','a'),
 ('00000000-0000-0000-0000-000000000004','user','a'),
 ('00000000-0000-0000-0000-000000000005','field_operator','a'),
 ('00000000-0000-0000-0000-000000000006','checkit_field_operator','a'),
 ('00000000-0000-0000-0000-000000000007','viewer',null),
 ('00000000-0000-0000-0000-000000000008','unknown','a'),
 ('00000000-0000-0000-0000-000000000009','field_operator','rvbd290f');

\i :review_file
\i :migration_file
create function pg_temp.assert_true(value boolean,message text) returns void language plpgsql as $$ begin
  if value is distinct from true then raise exception '%',message; end if;
end $$;
create function pg_temp.denied(statement text) returns void language plpgsql as $$ begin
  begin execute statement; exception when insufficient_privilege then return; end;
  raise exception 'Expected permission denial: %',statement;
end $$;
create function pg_temp.assert_counts(expected_directory int,expected_data int) returns void language plpgsql as $$
declare t text; actual int; tables text[];
begin
  perform pg_temp.assert_true((select count(*)=expected_directory from public.institutes),'Incorrect institute scope');
  tables:=case current_setting('checkit.test.platform') when 'occupancy' then
    array['areas','buildings','rooms','room_history','occupancy_daily_summary','device_health','device_firmware_state'] else
    array['sensors','ten_minute_summaries','traffic_passages','sensor_health'] end;
  foreach t in array tables loop
    execute format('select count(*) from public.%I',t) into actual;
    perform pg_temp.assert_true(actual=expected_data,format('Incorrect data scope for %s: %s',t,actual));
  end loop;
end $$;
select set_config('checkit.test.ready','true',true);
set local role authenticated;
do $$ declare item record; begin
  for item in select * from (values
    ('00000000-0000-0000-0000-000000000001',3,2),
    ('00000000-0000-0000-0000-000000000002',1,1),
    ('00000000-0000-0000-0000-000000000003',1,1),
    ('00000000-0000-0000-0000-000000000004',1,1),
    ('00000000-0000-0000-0000-000000000005',1,1),
    ('00000000-0000-0000-0000-000000000006',1,1),
    ('00000000-0000-0000-0000-000000000007',0,0),
    ('00000000-0000-0000-0000-000000000008',0,0),
    ('00000000-0000-0000-0000-000000000009',1,1)
  ) cases(subject,directory_count,data_count) loop
    perform set_config('checkit.test.user',item.subject,true);
    perform pg_temp.assert_counts(item.directory_count,item.data_count);
    if item.subject='00000000-0000-0000-0000-000000000001' then
      perform pg_temp.assert_true(jsonb_array_length(public.checkit_admin_institutes())=3,'Admin overview includes all customer institutes');
      perform pg_temp.assert_true(exists(select 1 from jsonb_array_elements(public.checkit_admin_institutes()) i where i->>'institute_id'='empty' and (i->>'location_count')::int=0),'Empty institute remains visible with zero locations');
      perform pg_temp.assert_true(not exists(select 1 from jsonb_array_elements(public.checkit_admin_institutes()) i where i->>'institute_id'='rvbd290f'),'Admin overview preserves reviewer isolation');
    else
      perform pg_temp.denied('select public.checkit_admin_institutes()');
    end if;
  end loop;
end $$;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select pg_temp.assert_true(not exists(select 1 from public.institutes where institute_id='b'),'Forged foreign institute ID cannot access directory');
do $$ begin
  if current_setting('checkit.test.platform')='occupancy' then
    perform pg_temp.assert_true(not exists(select 1 from public.rooms where id='30000000-0000-0000-0000-000000000002'),'Direct foreign UUID must be hidden');
    perform pg_temp.denied($q$insert into public.areas values('10000000-0000-0000-0000-000000000099','b','Forged')$q$);
    perform pg_temp.denied($q$update public.areas set institute_id='b' where institute_id='a'$q$);
    update public.areas set name='Forbidden' where institute_id='b';
    delete from public.room_history where room_id='30000000-0000-0000-0000-000000000002';
  else
    perform pg_temp.assert_true(not exists(select 1 from public.sensors where sensor_id='sensor_b'),'Direct foreign sensor must be hidden');
    perform pg_temp.denied($q$insert into public.sensors(sensor_id,institute_id) values('forged','b')$q$);
    perform pg_temp.denied($q$update public.sensors set institute_id='b' where institute_id='a'$q$);
    update public.sensors set institute_id='a' where sensor_id='sensor_b';
    delete from public.traffic_passages where sensor_id='sensor_b';
  end if;
end $$;
reset role;
-- Reproduce older reads limited to accounts with an assigned institute. The
-- global admin has no assignment and must receive the explicit new read path.
do $$ declare t text; tables text[]; begin
  tables:=case current_setting('checkit.test.platform') when 'occupancy' then
    array['institutes','areas','buildings','rooms','room_history','occupancy_daily_summary','device_health','device_firmware_state'] else
    array['institutes','sensors','ten_minute_summaries','traffic_passages','sensor_health'] end;
  foreach t in array tables loop
    execute format('drop policy legacy_broad on public.%I',t);
    execute format('create policy old_assigned_read on public.%I for select to authenticated using(exists(select 1 from public.profile p where p.id=auth.uid() and p.assigned_institute is not null))',t);
  end loop;
end $$;
set local role authenticated;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select pg_temp.assert_counts(3,2);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select set_config('checkit.test.ready','false',true);
select pg_temp.assert_counts(0,0);
select pg_temp.denied('select public.checkit_admin_institutes()');
select set_config('checkit.test.ready','true',true);
-- Same account, same session: changing its server role must remove global access.
reset role;
update public.profile set role='viewer',assigned_institute='a' where id='00000000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.assert_counts(1,1);
select pg_temp.denied('select public.checkit_admin_institutes()');
reset role;
select pg_temp.assert_true((select count(*)=1 from public.areas where institute_id='b' and name='Library'),'Foreign metadata was not changed');
select pg_temp.assert_true((select count(*)=3 from public.room_history),'Foreign history was not deleted');
select pg_temp.assert_true((select institute_id='b' from public.sensors where sensor_id='sensor_b'),'Foreign sensor was not moved');
select pg_temp.assert_true((select count(*)=3 from public.traffic_passages),'Foreign passages were not deleted');
set local role anon;
select pg_temp.denied('select public.checkit_admin_institutes()');
select pg_temp.assert_true((select count(*)=3 from public.institutes),'Existing public customer directory remains unchanged');
reset role;
select set_config('checkit.test.user','',true);
set local role service_role;
select pg_temp.assert_counts(4,3);
reset role;
rollback;
\echo CheckIt-admin-only multi-institute access, role changes and write boundaries passed.
