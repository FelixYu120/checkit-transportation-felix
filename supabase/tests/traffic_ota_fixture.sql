\set ON_ERROR_STOP on
begin;
create role anon nologin;create role authenticated nologin;create role service_role nologin;
create schema auth;create schema checkit_private;create schema storage;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('ota.test_user',true),'')::uuid$$;
grant usage on schema auth to authenticated,service_role;
create table public.profile(id uuid primary key,role text);
create table public.sensors(sensor_id varchar primary key,institute_id varchar,area_name text,status varchar default 'active');
insert into public.profile values('00000000-0000-0000-0000-000000000001','checkit_admin'),('00000000-0000-0000-0000-000000000002','admin'),('00000000-0000-0000-0000-000000000003','viewer');
insert into public.sensors values('test','real','a','active'),('other','real','a','active'),('hidden','review','r','active');
create function public.portal_account_ready() returns boolean language sql stable as $$ select current_setting('ota.test_ready',true)='true' $$;
create function public.team_has_permission(text) returns boolean language sql stable as $$ select current_setting('ota.test_permission',true)='true' $$;
create function public.checkit_review_institute_visible(text) returns boolean language sql stable as $$ select $1<>'review' $$;
create function checkit_private.team_sensor_row_visible(text,text,text) returns boolean language sql stable as $$ select $2<>'review' $$;
create table storage.buckets(id text primary key,public boolean);
create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,metadata jsonb);
alter table storage.objects enable row level security;
create policy legacy_storage_access on storage.objects for all to anon,authenticated using(true) with check(true);
grant usage on schema storage to anon,authenticated;
grant select,insert,update,delete on storage.objects to anon,authenticated;
insert into storage.buckets values('traffic-firmware',false);
insert into storage.objects(bucket_id,name,metadata) values
 ('traffic-firmware','traffic/radar/radar_node_sim7080g/3.2.0/firmware.bin','{"size":1500}'),
 ('traffic-firmware','traffic/radar/radar_node_sim7080g/3.2.1/firmware.bin','{"size":1500}');
-- MIGRATION
create function pg_temp.ok(value boolean,message text) returns void language plpgsql as $$ begin if value is distinct from true then raise exception '%',message;end if;end $$;
create function pg_temp.denied(statement text,code text default '42501') returns void language plpgsql as $$ begin begin execute statement;exception when others then if sqlstate=code then return;end if;raise;end;raise exception 'Unexpected success: %',statement;end $$;
select set_config('ota.test_ready','true',true),set_config('ota.test_permission','true',true),set_config('ota.test_user','00000000-0000-0000-0000-000000000002',true);
set role authenticated;
select pg_temp.denied($q$select public.traffic_ota_open_enrollment('test','radar_node_sim7080g')$q$);
select pg_temp.ok((select count(*)=0 from public.firmware_releases),'Institution admin cannot see global OTA releases');
select set_config('ota.test_user','00000000-0000-0000-0000-000000000001',true);
select set_config('ota.test_ready','false',true);
select pg_temp.denied($q$select public.traffic_ota_open_enrollment('test','radar_node_sim7080g')$q$);
select set_config('ota.test_ready','true',true),set_config('ota.test_permission','false',true);
select pg_temp.denied($q$select public.traffic_ota_open_enrollment('test','radar_node_sim7080g')$q$);
select set_config('ota.test_permission','true',true);
select pg_temp.denied($q$select public.traffic_ota_open_enrollment('hidden','radar_node_sim7080g')$q$);
select pg_temp.denied($q$select public.traffic_ota_open_enrollment('test','radar_node_sim7080g',31)$q$,'22023');
select public.traffic_ota_open_enrollment('test','radar_node_sim7080g');
select public.traffic_ota_open_enrollment('other','radar_node');
select public.traffic_ota_register_release('radar_node_sim7080g','3.2.0','traffic/radar/radar_node_sim7080g/3.2.0/firmware.bin',repeat('a',64),1500) as release1 \gset
select public.traffic_ota_register_release('radar_node_sim7080g','3.2.1','traffic/radar/radar_node_sim7080g/3.2.1/firmware.bin',repeat('b',64),1500) as release2 \gset
select pg_temp.denied($q$select public.traffic_ota_register_release('radar_node_sim7080g','3.2.9','traffic/radar/radar_node_sim7080g/3.2.9/firmware.bin',repeat('c',64),1500)$q$,'22023');
select pg_temp.denied($q$update public.firmware_releases set version='forged'$q$);
select pg_temp.denied($q$select * from traffic_ota_private.devices$q$);
select pg_temp.ok((select count(*)=0 from storage.objects),'Private binaries cannot be listed despite legacy permissive Storage policy');
select pg_temp.denied($q$insert into storage.objects(bucket_id,name) values('traffic-firmware','forged')$q$);
select pg_temp.denied($q$select public.traffic_ota_device_rate(repeat('0',64))$q$);
reset role;set role anon;
select pg_temp.denied($q$select * from public.device_firmware_state$q$);
select pg_temp.denied($q$select public.traffic_ota_device_command('test','radar_node_sim7080g',repeat('7',64))$q$);
reset role;set role service_role;
select pg_temp.ok(public.traffic_ota_device_claim('test','radar_node_sim7080g',repeat('7',64),'ckd_test','3.1.5-led-pulse'),'First claim succeeds');
select pg_temp.ok(not public.traffic_ota_device_claim('test','radar_node_sim7080g',repeat('8',64),'ckd_else','3.1.5-led-pulse'),'Second claim cannot replace a stored key');
select pg_temp.ok(not public.traffic_ota_device_claim('missing','radar_node_sim7080g',repeat('8',64),'ckd_else','3.1.5-led-pulse'),'Unknown enrollment is denied');
select pg_temp.denied($q$select public.traffic_ota_device_command('test','radar_node_cell',repeat('7',64))$q$);
select pg_temp.denied($q$select public.traffic_ota_device_command('test','radar_node_sim7080g',repeat('8',64))$q$);
select pg_temp.ok(bool_and(public.traffic_ota_device_rate(repeat('d',64))),'First 30 requests permitted') from generate_series(1,30);
select pg_temp.ok(not public.traffic_ota_device_rate(repeat('d',64)),'Rate limit enforced');
reset role;set role authenticated;
select pg_temp.denied(format('select public.traffic_ota_assign(%L,%L)','other',:'release1'),'22023');
select public.traffic_ota_assign('test',:'release1') as assignment1 \gset
reset role;set role service_role;
select pg_temp.ok((public.traffic_ota_device_command('test','radar_node_sim7080g',repeat('7',64))->>'desired_version')='3.2.0','Assigned device receives its release');
select pg_temp.ok(public.traffic_ota_device_status('test','radar_node_sim7080g',repeat('7',64),:'assignment1','failed','interrupted',null,false),'Failure status accepted');
select pg_temp.ok((public.traffic_ota_device_command('test','radar_node_sim7080g',repeat('7',64))->>'ota_pending')::boolean,'Failure keeps pending');
select pg_temp.denied(format('select public.traffic_ota_device_status(%L,%L,%L,%L,%L,%L,null,true)','test','radar_node_sim7080g',repeat('7',64),:'assignment1','failed','bad'),'22023');
reset role;set role authenticated;
select public.traffic_ota_assign('test',:'release2') as assignment2 \gset
reset role;set role service_role;
select pg_temp.ok(not public.traffic_ota_device_status('test','radar_node_sim7080g',repeat('7',64),:'assignment1','success','','3.2.0',true),'Old success cannot clear a newer assignment');
select pg_temp.ok(not public.traffic_ota_device_status('test','radar_node_sim7080g',repeat('7',64),:'assignment2','success','','3.2.0',true),'Wrong running version cannot clear pending');
select pg_temp.ok(public.traffic_ota_device_status('test','radar_node_sim7080g',repeat('7',64),:'assignment2','success','','3.2.1',true),'Matching post-boot success accepted');
select pg_temp.ok(not (public.traffic_ota_device_command('test','radar_node_sim7080g',repeat('7',64))->>'ota_pending')::boolean,'Matching success clears pending');
reset role;set role authenticated;
select public.traffic_ota_cancel('test',true);
reset role;set role service_role;
select pg_temp.denied($q$select public.traffic_ota_device_command('test','radar_node_sim7080g',repeat('7',64))$q$);
reset role;
delete from public.sensors where sensor_id='test';
select pg_temp.ok(not exists(select 1 from traffic_ota_private.devices where sensor_id='test'),'Sensor removal revokes OTA identity');
select pg_temp.ok(not exists(select 1 from public.device_firmware_state where sensor_id='test'),'Sensor removal clears OTA state');
rollback;
\echo Traffic OTA database/authorization checks passed.
