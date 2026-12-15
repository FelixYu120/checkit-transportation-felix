-- Traffic-only OTA control plane. No existing sensor is enrolled or assigned.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create schema traffic_ota_private;
revoke all on schema traffic_ota_private from public,anon,authenticated;
create table public.firmware_releases (
 id uuid primary key default gen_random_uuid(),
 firmware_target text not null check(firmware_target in ('radar_node','radar_connected','radar_node_cell','radar_node_sim7080g','radar_node_esp32_ota')),
 version text not null check(length(version)<=63 and version ~ '^[0-9]+\.[0-9]+\.[0-9]+[A-Za-z0-9._-]*$'),
 storage_path text not null unique, firmware_sha256 text not null check(firmware_sha256 ~ '^[0-9a-f]{64}$'),
 byte_size integer not null check(byte_size between 100 and 3145728),
 created_at timestamptz not null default now(), created_by uuid,
 unique(firmware_target,version),
 check(storage_path='traffic/radar/'||firmware_target||'/'||version||'/firmware.bin'),
 check(firmware_target<>'radar_node_esp32_ota' or byte_size<=1966080)
);
create table traffic_ota_private.devices (
 sensor_id varchar primary key references public.sensors(sensor_id) on delete cascade,
 firmware_target text not null check(firmware_target in ('radar_node','radar_connected','radar_node_cell','radar_node_sim7080g','radar_node_esp32_ota')),
 key_hash text check(key_hash ~ '^[0-9a-f]{64}$'), key_prefix text,
 active boolean not null default true, enroll_until timestamptz, enrolled_at timestamptz,
 updated_at timestamptz not null default now()
);
create table public.device_firmware_state (
 sensor_id varchar primary key references traffic_ota_private.devices(sensor_id) on delete cascade,
 current_version text, desired_version text,
 assigned_firmware_id uuid references public.firmware_releases(id),
 assignment_id uuid not null default gen_random_uuid(),
 ota_enabled boolean not null default false, ota_pending boolean not null default false,
 ota_window_start timestamptz, ota_window_end timestamptz,
 last_ota_status text, last_ota_error text, last_seen_at timestamptz,
 updated_at timestamptz not null default now(),
 check(ota_window_end is null or ota_window_start is null or ota_window_end>ota_window_start)
);
create table traffic_ota_private.audit (
 id bigint generated always as identity primary key, sensor_id text, actor_id uuid,
 action text not null, detail jsonb not null default '{}', created_at timestamptz not null default now()
);
create table traffic_ota_private.request_limits (
 key_hash text not null check(length(key_hash)=64), minute timestamptz not null,
 requests integer not null, primary key(key_hash,minute)
);
create index on traffic_ota_private.request_limits(minute);
alter table public.firmware_releases enable row level security;
alter table public.device_firmware_state enable row level security;
alter table traffic_ota_private.devices enable row level security;
alter table traffic_ota_private.audit enable row level security;
alter table traffic_ota_private.request_limits enable row level security;
revoke all on public.firmware_releases,public.device_firmware_state from public,anon,authenticated;
revoke all on all tables in schema traffic_ota_private from public,anon,authenticated;

create function traffic_ota_private.is_admin() returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(public.portal_account_ready(),false)
 and coalesce(public.team_has_permission('devices.operate'),false)
 and exists(select 1 from public.profile p where p.id=auth.uid() and p.role::text='checkit_admin');
$$;
create function traffic_ota_private.assert_admin(p_sensor_id text default null) returns void
language plpgsql stable security definer set search_path='' as $$
begin
 -- SQL Editor/Management API database-owner sessions already have full project
 -- authority. Never use current_user here: SECURITY DEFINER changes that value.
 -- App/PostgREST sessions use authenticator and still require the checks below.
 if session_user in ('postgres','supabase_admin') then
  if p_sensor_id is not null and not exists(select 1 from public.sensors where sensor_id=p_sensor_id)
   then raise exception 'Unknown sensor' using errcode='22023';end if;
  return;
 end if;
 if not traffic_ota_private.is_admin() then raise exception 'System Admin sign-in required' using errcode='42501'; end if;
 if p_sensor_id is not null and not exists(select 1 from public.sensors s where s.sensor_id::text=p_sensor_id
   and public.checkit_review_institute_visible(s.institute_id::text)
   and checkit_private.team_sensor_row_visible(s.sensor_id::text,s.institute_id::text,s.area_name::text))
 then raise exception 'Sensor is outside your authorized workspace' using errcode='42501';end if;
end $$;
create function traffic_ota_private.authenticate(p_sensor_id text,p_target text,p_hash text) returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from traffic_ota_private.devices d join public.sensors s on s.sensor_id=d.sensor_id
  where d.sensor_id::text=p_sensor_id and d.firmware_target=p_target and d.key_hash=p_hash and d.active
    and coalesce(s.status,'active')='active')
 then raise exception 'Invalid device credentials' using errcode='42501';end if;
end $$;

-- Operator RPCs use the caller's current JWT/role; service authority is never
-- substituted for an operator session. No invitation or membership is changed.
create function public.traffic_ota_open_enrollment(p_sensor_id text,p_target text,p_minutes integer default 15)
returns jsonb language plpgsql security definer set search_path='' as $$
declare until_time timestamptz;
begin
 perform traffic_ota_private.assert_admin(p_sensor_id);
 if p_minutes is null or p_minutes not between 1 and 30 then raise exception 'Enrollment must last 1-30 minutes' using errcode='22023';end if;
 until_time:=clock_timestamp()+make_interval(mins=>p_minutes);
 insert into traffic_ota_private.devices(sensor_id,firmware_target,enroll_until) values(p_sensor_id,p_target,until_time)
 on conflict(sensor_id) do update set firmware_target=excluded.firmware_target,key_hash=null,key_prefix=null,
  active=true,enroll_until=until_time,enrolled_at=null,updated_at=clock_timestamp();
 insert into public.device_firmware_state(sensor_id) values(p_sensor_id)
 on conflict(sensor_id) do update set assigned_firmware_id=null,desired_version=null,ota_enabled=false,ota_pending=false,
  assignment_id=gen_random_uuid(),updated_at=clock_timestamp();
 insert into traffic_ota_private.audit(sensor_id,actor_id,action,detail) values(p_sensor_id,auth.uid(),'open_enrollment',jsonb_build_object('target',p_target,'until',until_time));
 return jsonb_build_object('sensor_id',p_sensor_id,'enroll_until',until_time);
end $$;
create function public.traffic_ota_register_release(p_target text,p_version text,p_storage_path text,p_sha256 text,p_byte_size integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare release_id uuid;
begin
 perform traffic_ota_private.assert_admin();
 if not exists(select 1 from storage.objects o join storage.buckets b on b.id=o.bucket_id
  where o.bucket_id='traffic-firmware' and not b.public and o.name=p_storage_path and (o.metadata->>'size')::bigint=p_byte_size)
 then raise exception 'Upload the matching binary to private traffic-firmware storage first' using errcode='22023';end if;
 insert into public.firmware_releases(firmware_target,version,storage_path,firmware_sha256,byte_size,created_by)
 values(p_target,p_version,p_storage_path,lower(p_sha256),p_byte_size,auth.uid()) returning id into release_id;
 insert into traffic_ota_private.audit(actor_id,action,detail) values(auth.uid(),'register_release',jsonb_build_object('release_id',release_id,'target',p_target,'version',p_version));
 return release_id;
end $$;
create function public.traffic_ota_assign(p_sensor_id text,p_release_id uuid,p_window_start timestamptz default null,p_window_end timestamptz default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare release_row public.firmware_releases; revision uuid;
begin
 perform traffic_ota_private.assert_admin(p_sensor_id);
 select * into release_row from public.firmware_releases where id=p_release_id;
 if release_row.id is null or not exists(select 1 from traffic_ota_private.devices d where d.sensor_id=p_sensor_id and d.active and d.firmware_target=release_row.firmware_target)
 then raise exception 'Enrolled target and release must match' using errcode='22023';end if;
 if p_window_end is not null and (p_window_end<=clock_timestamp() or (p_window_start is not null and p_window_end<=p_window_start))
 then raise exception 'Invalid maintenance window' using errcode='22023';end if;
 update public.device_firmware_state set assigned_firmware_id=p_release_id,desired_version=release_row.version,
  assignment_id=gen_random_uuid(),ota_enabled=true,ota_pending=true,ota_window_start=p_window_start,ota_window_end=p_window_end,
  last_ota_status='pending',last_ota_error=null,updated_at=clock_timestamp() where sensor_id=p_sensor_id returning assignment_id into revision;
 if revision is null then raise exception 'Open enrollment first' using errcode='22023';end if;
 insert into traffic_ota_private.audit(sensor_id,actor_id,action,detail) values(p_sensor_id,auth.uid(),'assign',jsonb_build_object('release_id',p_release_id,'assignment_id',revision));
 return revision;
end $$;
create function public.traffic_ota_cancel(p_sensor_id text,p_revoke_key boolean default false)
returns void language plpgsql security definer set search_path='' as $$
begin
 perform traffic_ota_private.assert_admin(p_sensor_id);
 update public.device_firmware_state set ota_enabled=false,ota_pending=false,assignment_id=gen_random_uuid(),last_ota_status='cancelled',updated_at=clock_timestamp() where sensor_id=p_sensor_id;
 if p_revoke_key then update traffic_ota_private.devices set active=false,key_hash=null,key_prefix=null,enroll_until=null,updated_at=clock_timestamp() where sensor_id=p_sensor_id;end if;
 insert into traffic_ota_private.audit(sensor_id,actor_id,action,detail) values(p_sensor_id,auth.uid(),'cancel',jsonb_build_object('revoke_key',p_revoke_key));
end $$;

-- These RPCs are executable only by the Edge Function's service credential.
create function public.traffic_ota_device_rate(p_hash text) returns boolean
language plpgsql security definer set search_path='' as $$
declare attempts integer;
begin
 delete from traffic_ota_private.request_limits where minute<clock_timestamp()-interval '10 minutes';
 insert into traffic_ota_private.request_limits values(p_hash,date_trunc('minute',clock_timestamp()),1)
 on conflict(key_hash,minute) do update set requests=traffic_ota_private.request_limits.requests+1 returning requests into attempts;
 return attempts<=30;
end $$;
create function public.traffic_ota_device_claim(p_sensor_id text,p_target text,p_hash text,p_prefix text,p_version text)
returns boolean language plpgsql security definer set search_path='' as $$
declare changed integer;
begin
 if p_hash !~ '^[0-9a-f]{64}$' or p_prefix !~ '^ckd_[A-Za-z0-9_-]{4}$' or length(p_version)>63 then raise exception 'Invalid enrollment' using errcode='22023';end if;
 update traffic_ota_private.devices d set key_hash=p_hash,key_prefix=p_prefix,enrolled_at=clock_timestamp(),enroll_until=null,updated_at=clock_timestamp()
 where d.sensor_id::text=p_sensor_id and d.firmware_target=p_target and d.active and d.key_hash is null
  and d.enroll_until>clock_timestamp() and exists(select 1 from public.sensors s where s.sensor_id=d.sensor_id and coalesce(s.status,'active')='active');
 get diagnostics changed=row_count;
 if changed=0 then return false;end if;
 update public.device_firmware_state set current_version=p_version,updated_at=clock_timestamp() where sensor_id=p_sensor_id;
 insert into traffic_ota_private.audit(sensor_id,action) values(p_sensor_id,'enrolled');
 return true;
end $$;
create function public.traffic_ota_device_command(p_sensor_id text,p_target text,p_hash text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 perform traffic_ota_private.authenticate(p_sensor_id,p_target,p_hash);
 select jsonb_build_object('found',true,'current_version',s.current_version,'desired_version',s.desired_version,
  'assignment_id',s.assignment_id,'ota_pending',s.ota_pending,'ota_enabled',s.ota_enabled,
  'ota_window_start',s.ota_window_start,'ota_window_end',s.ota_window_end,
  'firmware_version',r.version,'firmware_target',r.firmware_target,'firmware_sha256',r.firmware_sha256,'storage_path',r.storage_path)
 into result from public.device_firmware_state s left join public.firmware_releases r on r.id=s.assigned_firmware_id where s.sensor_id=p_sensor_id;
 update public.device_firmware_state set last_seen_at=clock_timestamp() where sensor_id=p_sensor_id;
 return coalesce(result,'{"found":false}'::jsonb);
end $$;
create function public.traffic_ota_device_status(p_sensor_id text,p_target text,p_hash text,p_assignment_id uuid,p_status text,p_error text,p_current_version text,p_clear_pending boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare state public.device_firmware_state;
begin
 perform traffic_ota_private.authenticate(p_sensor_id,p_target,p_hash);
 select * into state from public.device_firmware_state where sensor_id=p_sensor_id for update;
 if state.assignment_id is distinct from p_assignment_id or not state.ota_enabled then return false;end if;
 if p_status not in ('success','failed','expired') or p_status is null or length(coalesce(p_error,''))>300 or p_clear_pending is null then raise exception 'Invalid status' using errcode='22023';end if;
 if p_status='success' then
  if not p_clear_pending or p_current_version is distinct from state.desired_version then return false;end if;
 else
  if p_clear_pending or p_current_version is not null then raise exception 'Invalid status fields' using errcode='22023';end if;
 end if;
 update public.device_firmware_state set last_ota_status=p_status,last_ota_error=coalesce(p_error,''),last_seen_at=clock_timestamp(),updated_at=clock_timestamp(),
  ota_pending=case when p_status='success' then false else ota_pending end,
  current_version=case when p_status='success' then p_current_version else current_version end where sensor_id=p_sensor_id;
 insert into traffic_ota_private.audit(sensor_id,action,detail) values(p_sensor_id,'device_status',jsonb_build_object('status',p_status,'assignment_id',p_assignment_id));
 return true;
end $$;

-- No direct Storage access, including legacy permissive policies. Signed URLs
-- are issued by the authenticated device handler only for its assigned object.
create policy traffic_firmware_private_guard on storage.objects as restrictive for all to anon,authenticated
using(bucket_id<>'traffic-firmware') with check(bucket_id<>'traffic-firmware');
grant usage on schema traffic_ota_private to authenticated;
grant execute on function traffic_ota_private.is_admin() to authenticated;
create policy traffic_ota_release_read on public.firmware_releases for select to authenticated using(traffic_ota_private.is_admin());
create policy traffic_ota_state_read on public.device_firmware_state for select to authenticated
using(traffic_ota_private.is_admin() and exists(select 1 from public.sensors s where s.sensor_id=device_firmware_state.sensor_id and public.checkit_review_institute_visible(s.institute_id::text)));
grant select on public.firmware_releases,public.device_firmware_state to authenticated;
revoke all on all functions in schema traffic_ota_private from public,anon,authenticated;
grant execute on function traffic_ota_private.is_admin() to authenticated;
do $$ declare fn record; begin
 for fn in select p.oid::regprocedure signature,p.proname name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'traffic_ota_%' loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',fn.signature);
  execute format('grant execute on function %s to %I',fn.signature,case when fn.name like 'traffic_ota_device_%' then 'service_role' else 'authenticated' end);
 end loop;
end $$;
notify pgrst,'reload schema';
commit;
