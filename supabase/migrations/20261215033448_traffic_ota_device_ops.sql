-- Device Ops inventory and immutable operator uploads for Transportation.
-- Does not enroll sensors, assign firmware, or change account authority.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

create function public.traffic_ota_inventory() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare fleet jsonb; releases jsonb;
begin
 perform traffic_ota_private.assert_admin();
 select coalesce(jsonb_agg(jsonb_build_object(
  'sensor_id',s.sensor_id,'sensor_name',s.sensor_name,'area_name',s.area_name,
  'lane_name',s.corridor_name,'status',s.status,
  'firmware_target',d.firmware_target,
  'enrolled',coalesce(d.active and d.key_hash is not null,false),
  'enrollment_expires_at',case when d.active and d.key_hash is null then d.enroll_until else null end,
  'last_seen_at',h.last_seen_at,'reported_version',h.firmware_version,
  'firmware_state',to_jsonb(f)
 ) order by s.sensor_id),'[]'::jsonb) into fleet
 from public.sensors s
 left join traffic_ota_private.devices d on d.sensor_id=s.sensor_id
 left join public.device_firmware_state f on f.sensor_id=s.sensor_id
 left join public.sensor_health h on h.sensor_id=s.sensor_id
 where public.checkit_review_institute_visible(s.institute_id::text)
   and checkit_private.team_sensor_row_visible(s.sensor_id::text,s.institute_id::text,s.area_name::text);
 select coalesce(jsonb_agg(to_jsonb(r) order by r.created_at desc),'[]'::jsonb) into releases
 from public.firmware_releases r;
 return jsonb_build_object('sensors',fleet,'releases',releases);
end $$;
revoke all on function public.traffic_ota_inventory() from public,anon,authenticated,service_role;
grant execute on function public.traffic_ota_inventory() to authenticated;

-- Existing ALL guard denied operator uploads as well as reads. Keep private
-- anonymous reads, updates and deletes blocked. Verified operators may read
-- private binaries and insert only new, canonical application images.
drop policy traffic_firmware_private_guard on storage.objects;
create policy traffic_firmware_no_anonymous on storage.objects as restrictive
for all to anon using(bucket_id<>'traffic-firmware') with check(bucket_id<>'traffic-firmware');
create policy traffic_firmware_private_read on storage.objects as restrictive
for select to authenticated using(bucket_id<>'traffic-firmware' or traffic_ota_private.is_admin());
create policy traffic_firmware_operator_read on storage.objects
for select to authenticated using(bucket_id='traffic-firmware' and traffic_ota_private.is_admin());
create policy traffic_firmware_immutable_update on storage.objects as restrictive
for update to authenticated using(bucket_id<>'traffic-firmware') with check(bucket_id<>'traffic-firmware');
create policy traffic_firmware_immutable_delete on storage.objects as restrictive
for delete to authenticated using(bucket_id<>'traffic-firmware');

create function traffic_ota_private.can_upload(p_name text) returns boolean
language sql stable security definer set search_path='' as $$
 select traffic_ota_private.is_admin()
 and length(p_name)<=180 and position('..' in p_name)=0
 and p_name ~ '^traffic/radar/(radar_node|radar_connected|radar_node_cell|radar_node_sim7080g|radar_node_esp32_ota)/[0-9]+\.[0-9]+\.[0-9]+[A-Za-z0-9._-]*/firmware\.bin$'
 and length(split_part(p_name,'/',4))<=63
 and not exists(select 1 from public.firmware_releases r where r.storage_path=p_name);
$$;
revoke all on function traffic_ota_private.can_upload(text) from public,anon,authenticated,service_role;
grant execute on function traffic_ota_private.can_upload(text) to authenticated;
create policy traffic_firmware_upload_boundary on storage.objects as restrictive
for insert to authenticated with check(bucket_id<>'traffic-firmware' or traffic_ota_private.can_upload(name));
create policy traffic_firmware_operator_upload on storage.objects
for insert to authenticated with check(bucket_id='traffic-firmware' and traffic_ota_private.can_upload(name));

notify pgrst,'reload schema';
commit;
