select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.save_team_role(null,'a','Library Analyst',array['analytics.read'],null) as created \gset
select pg_temp.assert_true((:'created'::jsonb->>'version')::int=1,'Role starts versioned');
select pg_temp.assert_true(jsonb_array_length(public.team_roles_workspace()->'custom_roles')>=2,'Institution sees reusable roles');
select pg_temp.expect_error($q$select public.save_team_role(null,'missing','Foreign',array['analytics.read'],null)$q$,'42501');
select pg_temp.expect_error($q$select public.save_team_role(null,'a','System Admin',array['analytics.read'],null)$q$,'22023');
select pg_temp.expect_error($q$select public.save_team_role(null,'a','Bad',array['analytics.read','team.manage'],null)$q$,'22023');
select pg_temp.expect_error($q$select public.save_team_role(null,'a','Bad',array['analytics.read',null],null)$q$,'22023');
select pg_temp.expect_error($q$select public.save_team_role(null,'a','Nested',array[['analytics.read'],['devices.operate']],null)$q$,'22023');
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000003',(:'created'::jsonb->>'id')::uuid);
select pg_temp.expect_error($q$select public.update_team_member_role('00000000-0000-0000-0000-000000000003','field_operator')$q$,'42501');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000003',true);
select pg_temp.assert_true(public.team_has_permission('analytics.read'),'Custom analyst reads dashboards');
select pg_temp.assert_true(not public.team_has_permission('locations.manage'),'Custom analyst cannot edit metadata');
select pg_temp.assert_true(not public.team_has_permission('devices.operate'),'Custom analyst cannot provision sensors');
select pg_temp.assert_true((select count(*)=0 from public.devices),'Read-only role cannot read credential records');
select pg_temp.assert_true(not public.team_has_permission('assistant.use'),'Custom analyst cannot use assistant');
select pg_temp.expect_error($q$select public.save_team_role(null,'a','Forged',array['analytics.read'],null)$q$,'42501');
select pg_temp.expect_error($q$select * from checkit_private.team_role_memberships$q$,'42501');
select pg_temp.expect_error($q$select * from checkit_private.team_roles$q$,'42501');
select pg_temp.expect_error($q$select public.test_definer_report_write()$q$,'42501');
select pg_temp.expect_error($q$select public.test_definer_telemetry_write()$q$,'42501');
do $$ begin
 if current_setting('checkit.test.platform')='occupancy' then
  perform pg_temp.expect_error('select public.test_definer_room_write()','42501');
 else
  perform pg_temp.expect_error('select public.test_definer_sensor_write()','42501');
 end if;
end $$;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select pg_temp.expect_error(format('select public.archive_team_role(%L,1)',:'created'::jsonb->>'id'),'23503');
select public.save_team_role((:'created'::jsonb->>'id')::uuid,'a','Library Manager',array['analytics.read','locations.manage','reports.manage'],1);
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Overwrite'',array[''analytics.read''],1)',:'created'::jsonb->>'id'),'40001');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000003',true);
select pg_temp.assert_true(public.team_has_permission('locations.manage'),'Role edit immediately updates existing member permissions');
select public.test_definer_report_write();
-- Assign a real per-person scope independently of the reusable template.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
do $$ declare selected jsonb; begin
 selected:=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]' else '[{"kind":"corridor","id":"sensor_a"}]' end;
 perform public.update_team_member_access('00000000-0000-0000-0000-000000000003','selected',selected,array['Library']);
end $$;
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000003',(:'created'::jsonb->>'id')::uuid);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000003',true);
do $$ begin
 if current_setting('checkit.test.platform')='occupancy' then
  perform pg_temp.assert_true((select count(*)=1 from public.rooms),'Custom role preserves building scope');
  perform pg_temp.assert_true((select count(*)=1 from public.get_occupancy_observations()),'Direct analytics RPC obeys building scope');
  perform pg_temp.expect_error('select public.test_definer_room_write()','42501');
 else
  perform pg_temp.assert_true((select count(*)=1 from public.sensors),'Custom role preserves lane scope');
  perform pg_temp.assert_true((select count(*)=1 from public.get_speed_events_near_corridor()),'Direct analytics RPC obeys lane scope');
  perform pg_temp.expect_error('select public.test_definer_sensor_write()','42501');
 end if;
end $$;
select pg_temp.expect_error('select public.test_definer_report_write()','42501');
-- Regular Admins can invite, but cannot mutate any role, member, or scope.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000003'',%L)',:'created'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Changed'',array[''analytics.read''],2)',:'created'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.archive_team_role(%L,2)',:'created'::jsonb->>'id'),'42501');
select pg_temp.expect_error('select public.prepare_team_account_removal(''00000000-0000-0000-0000-000000000003'')','42501');
select pg_temp.expect_error('select public.update_team_member_access(''00000000-0000-0000-0000-000000000003'',''all'',''[]'',''{}'')','42501');
select pg_temp.expect_error('select public.update_team_member_role(''00000000-0000-0000-0000-000000000003'',''admin'')','42501');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
-- The invite budget remains shared and its plan installs role + scope atomically.
select public.reserve_team_invitation('custom-invite@example.test','field_operator','a','selected',case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]'::jsonb else '[{"kind":"corridor","id":"sensor_a"}]'::jsonb end,array['Library'],null,(:'created'::jsonb->>'id')::uuid) as invitation \gset
select pg_temp.expect_error($q$select public.reserve_team_invitation('legacy@example.test','viewer','a')$q$,'42501');
select pg_temp.expect_error(format('select public.archive_team_role(%L,2)',:'created'::jsonb->>'id'),'23503');
reset role;
set local role service_role;
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000001',null,(:'invitation'::jsonb->>'id')::uuid);
reset role;
insert into auth.users(id,email,raw_user_meta_data) values('00000000-0000-0000-0000-000000000099','custom-invite@example.test',jsonb_build_object('team_invitation_plan',:'invitation'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000001'));
insert into public.profile(id,role,assigned_institute,email) values('00000000-0000-0000-0000-000000000099','field_operator','a','custom-invite@example.test');
select pg_temp.assert_true(exists(select 1 from checkit_private.team_role_memberships where profile_id='00000000-0000-0000-0000-000000000099' and role_id=(:'created'::jsonb->>'id')::uuid),'Invite installs selected custom role in profile transaction');
select pg_temp.assert_true(exists(select 1 from checkit_private.team_access where profile_id='00000000-0000-0000-0000-000000000099' and access_mode='selected'),'Invite installs per-person scope in same transaction');
-- Device capability and its scope are both required, independently of the base enum.
set local role authenticated;
select public.save_team_role(null,'a','Sensor Installer',array['analytics.read','devices.operate'],null) as installer \gset
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000004',(:'installer'::jsonb->>'id')::uuid);
do $$ begin
 perform public.update_team_member_access('00000000-0000-0000-0000-000000000004','selected',case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]'::jsonb else '[{"kind":"corridor","id":"sensor_a"}]'::jsonb end,'{}');
end $$;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_true(public.team_has_permission('devices.operate'),'Installer has device capability');
select pg_temp.assert_true(public.authorize_team_device(case current_setting('checkit.test.platform') when 'occupancy' then 'radar_a' else 'sensor_a' end),'Installer can provision its assigned sensor');
select pg_temp.assert_true(not public.authorize_team_device('science'),'Neighboring sensor remains outside scope');
select pg_temp.assert_true(not public.authorize_team_device('unknown'),'Unassigned sensor does not bypass custom scope');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.save_team_role((:'installer'::jsonb->>'id')::uuid,'a','Sensor Installer',array['analytics.read'],1);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_true(not public.team_has_permission('devices.operate'),'Template edit revokes capability without changing base role');
select pg_temp.assert_true(not public.authorize_team_device(case current_setting('checkit.test.platform') when 'occupancy' then 'radar_a' else 'sensor_a' end),'Revoked device permission is enforced immediately');
reset role;
update public.profile set assigned_institute='b' where id='00000000-0000-0000-0000-000000000004';
set local role authenticated;
select pg_temp.assert_true(not public.team_has_permission('analytics.read'),'Stale cross-institution role assignment fails closed');
do $$ begin
 if current_setting('checkit.test.platform')='occupancy' then
  perform pg_temp.assert_true((select count(*)=0 from public.rooms),'Stale role cannot read newly assigned institute rooms');
  perform pg_temp.assert_true((select count(*)=0 from public.room_history),'Stale role cannot read telemetry');
 else
  perform pg_temp.assert_true((select count(*)=0 from public.sensors),'Stale role cannot read newly assigned institute lanes');
  perform pg_temp.assert_true((select count(*)=0 from public.traffic_passages),'Stale role cannot read telemetry');
 end if;
end $$;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.save_team_role(null,'a','Unused role',array['analytics.read'],null) as unused \gset
select pg_temp.assert_true((public.archive_team_role((:'unused'::jsonb->>'id')::uuid,1)->>'archived')::boolean,'Unused role can be deleted');
select pg_temp.assert_true(not exists(select 1 from jsonb_array_elements(public.team_role_directory()->'roles') r where r->>'id'=:'unused'::jsonb->>'id'),'Deleted role leaves assignment choices');
reset role;
select pg_temp.assert_true(not has_function_privilege('anon','public.get_speed_events_near_corridor()','execute'),'Anonymous analytics RPC denied');
select pg_temp.assert_true(not has_function_privilege('anon','public.save_team_role(uuid,text,text,text[],integer)','execute'),'Anonymous role creation denied');
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.base_update_team_member_role(uuid,text)','execute'),'Private legacy setter cannot bypass custom roles');
set local role authenticated;

-- Regular Admin invitations are fixed to Admin, same institution, inherited scope.
reset role;
insert into checkit_private.team_access(profile_id,institute_id,access_mode,locations,groups)
 values('00000000-0000-0000-0000-000000000002','a','selected',case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]'::jsonb else '[{"kind":"corridor","id":"sensor_a"}]'::jsonb end,array['Library']);
set local role authenticated;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select pg_temp.expect_error($q$select public.reserve_team_invitation('forged-system@example.test','checkit_admin','a')$q$,'42501');
select pg_temp.expect_error($q$select public.reserve_team_invitation('forged-foreign@example.test','admin','b')$q$,'42501');
select pg_temp.expect_error(format('select public.reserve_team_invitation(''forged-custom@example.test'',''field_operator'',''a'',''all'',''[]'',''{}'',null,%L)',:'created'::jsonb->>'id'),'42501');
select public.reserve_team_invitation('regular-invite@example.test','admin','a','all','[{"kind":"campus","id":"forged"}]',array['Forged']) as regular_invitation \gset
select pg_temp.assert_true(:'regular_invitation'::jsonb->>'role'='admin','Regular invitation level is Admin');
select pg_temp.expect_error($q$select public.reserve_team_invitation('regular-invite@example.test','admin','a')$q$,'P0429');
reset role;
select pg_temp.assert_true(exists(select 1 from checkit_private.team_invitation_requests r join checkit_private.team_access a on a.profile_id=r.actor_id
 where r.id=(:'regular_invitation'::jsonb->>'id')::uuid and r.access_mode=a.access_mode and r.locations=a.locations and r.groups=a.groups and r.invited_role='admin' and r.custom_role_id is null),'Scope and groups inherit from database despite forged form fields');
set local role service_role;
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000002',null,(:'regular_invitation'::jsonb->>'id')::uuid);
reset role;
insert into auth.users(id,email,raw_user_meta_data) values('00000000-0000-0000-0000-000000000100','regular-invite@example.test',jsonb_build_object('team_invitation_plan',:'regular_invitation'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000002'));
select pg_temp.expect_error($q$insert into public.profile(id,role,assigned_institute,email) values('00000000-0000-0000-0000-000000000100','checkit_admin','a','regular-invite@example.test')$q$,'42501');
insert into public.profile(id,role,assigned_institute,email) values('00000000-0000-0000-0000-000000000100','admin','a','regular-invite@example.test');
select pg_temp.assert_true(exists(select 1 from checkit_private.team_access a join checkit_private.team_access parent on parent.profile_id='00000000-0000-0000-0000-000000000002'
 where a.profile_id='00000000-0000-0000-0000-000000000100' and a.access_mode=parent.access_mode and a.locations=parent.locations),'New Admin receives inherited scope atomically');
set local role service_role;
select pg_temp.assert_true((public.record_invitation_delivery('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000100',clock_timestamp())->>'setup_required')::boolean,'Delivery recorder can authorize a pending Admin in scope');
reset role;
update checkit_private.team_invitation_requests set created_at=clock_timestamp()-interval '2 minutes' where id=(:'regular_invitation'::jsonb->>'id')::uuid;
set local role authenticated;
select public.reserve_team_invitation('regular-invite@example.test','admin','a','all','[]','{}','00000000-0000-0000-0000-000000000100') as resent_regular \gset
select pg_temp.expect_error($q$select public.reserve_team_invitation('00000000-0000-0000-0000-000000000003@example.test','admin','a','all','[]','{}','00000000-0000-0000-0000-000000000003')$q$,'42501');
-- A scope revocation between reservation and delivery blocks the stale plan.
select public.reserve_team_invitation('revoked-scope@example.test','admin','a') as revoked_plan \gset
reset role;
update checkit_private.team_access set locations=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000004"}]'::jsonb else '[{"kind":"corridor","id":"science"}]'::jsonb end where profile_id='00000000-0000-0000-0000-000000000002';
set local role service_role;
select pg_temp.expect_error(format('select public.authorize_invitation_delivery(''00000000-0000-0000-0000-000000000002'',null,%L)',:'revoked_plan'::jsonb->>'id'),'42501');
reset role;
-- Quotas remain common to regular-Admin invitations and all other invite paths.
insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups,created_at)
 select '00000000-0000-0000-0000-000000000002','hour-limit-'||n,'a','all','[]','{}',clock_timestamp() from generate_series(1,30) n;
set local role authenticated;
select pg_temp.expect_error($q$select public.reserve_team_invitation('hour-limit@example.test','admin','a')$q$,'P0429');
reset role;
delete from checkit_private.team_invitation_requests where email_hash like 'hour-limit-%';
insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups,created_at)
 select '00000000-0000-0000-0000-000000000002','day-limit-'||n,'a','all','[]','{}',clock_timestamp()-interval '2 hours' from generate_series(1,100) n;
set local role authenticated;
select pg_temp.expect_error($q$select public.reserve_team_invitation('day-limit@example.test','admin','a')$q$,'P0429');
reset role;
delete from checkit_private.team_invitation_requests where email_hash like 'day-limit-%';
insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups,created_at)
 select '00000000-0000-0000-0000-000000000001','institute-limit-'||n,'a','all','[]','{}',clock_timestamp() from generate_series(1,500) n;
set local role authenticated;
select pg_temp.expect_error($q$select public.reserve_team_invitation('institute-limit@example.test','admin','a')$q$,'P0429');
reset role;
delete from checkit_private.team_invitation_requests where email_hash like 'institute-limit-%';
set local role authenticated;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);

select set_config('checkit.test.ready','false',true);
set local role authenticated;
select pg_temp.expect_error('select public.team_roles_workspace()','42501');
select pg_temp.expect_error('select public.team_permission_status()','42501');
reset role;
select pg_temp.assert_true((select count(*)>=3 from checkit_private.team_role_audit),'Role changes are audited');
rollback;
