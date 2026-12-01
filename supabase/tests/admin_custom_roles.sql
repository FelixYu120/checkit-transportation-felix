select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.save_team_role(null,'a','Library Analyst',array['analytics.read'],null) as analyst \gset
select public.save_team_role(null,'a','Shared Manager',array['analytics.read'],null) as shared \gset
select public.save_team_role(null,'b','Foreign Analyst',array['analytics.read'],null) as foreign_role \gset
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000003',(:'shared'::jsonb->>'id')::uuid);
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000004',(:'shared'::jsonb->>'id')::uuid);
-- The real production setter returns a profile composite, not jsonb.
select pg_temp.assert_true((public.update_team_member_role('00000000-0000-0000-0000-000000000005','admin')->>'role')='admin','Composite results are serialized for protected admin-level updates');
select public.update_team_member_role('00000000-0000-0000-0000-000000000005','admin');
do $$ declare library jsonb; science jsonb; begin
 library:=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]' else '[{"kind":"corridor","id":"sensor_a"}]' end;
 science:=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000004"}]' else '[{"kind":"corridor","id":"science"}]' end;
 perform public.update_team_member_access('00000000-0000-0000-0000-000000000002','selected',library,array['Library']);
 perform public.update_team_member_access('00000000-0000-0000-0000-000000000003','selected',library,array['Library']);
 perform public.update_team_member_access('00000000-0000-0000-0000-000000000004','selected',science,array['Facilities']);
end $$;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select public.save_team_role(null,'a','Local Coordinator',array['analytics.read','locations.manage'],null) as local_role \gset
select pg_temp.assert_true((public.team_roles_workspace()->'grantable_permissions') @> '["analytics.read"]','Admin sees grantable permissions');
select pg_temp.assert_true((public.team_roles_workspace()->'editable_role_ids') @> jsonb_build_array(:'local_role'::jsonb->>'id'),'Unassigned local template can be edited');
select pg_temp.assert_true(not ((public.team_roles_workspace()->'editable_role_ids') @> jsonb_build_array(:'shared'::jsonb->>'id')),'Shared template affecting wider locations is read-only');
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Unsafe shared edit'',array[''analytics.read''],1)',:'shared'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.archive_team_role(%L,1)',:'shared'::jsonb->>'id'),'42501');
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000003',(:'local_role'::jsonb->>'id')::uuid) as assigned \gset
select pg_temp.assert_true((:'assigned'::jsonb->>'role')='field_operator' and (:'assigned'::jsonb->>'custom_role_id')=(:'local_role'::jsonb->>'id'),'Admin assignment returns a serialized profile and validated custom role');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000004'',%L)',:'local_role'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000002'',%L)',:'local_role'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000005'',%L)',:'local_role'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000001'',%L)',:'local_role'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000003'',%L)',:'foreign_role'::jsonb->>'id'),'42501');
select pg_temp.expect_error('select public.save_team_role(null,''b'',''Foreign'',array[''analytics.read''],null)','42501');
select pg_temp.expect_error('select public.save_team_role(null,''a'',''System Admin'',array[''analytics.read''],null)','22023');
select pg_temp.expect_error('select public.update_team_member_role(''00000000-0000-0000-0000-000000000003'',''admin'')','42501');
select pg_temp.expect_error('select public.update_team_member_role(''00000000-0000-0000-0000-000000000003'',''checkit_admin'')','42501');
select pg_temp.expect_error('select public.prepare_team_account_removal(''00000000-0000-0000-0000-000000000003'')','42501');
select pg_temp.expect_error('select public.update_team_member_access(''00000000-0000-0000-0000-000000000003'',''all'',''[]'',''{}'')','42501');
select pg_temp.expect_error('select public.reserve_team_invitation(''forged@example.test'',''checkit_admin'',''a'')','42501');
select pg_temp.expect_error('select public.reserve_team_invitation(''forged@example.test'',''field_operator'',''a'')','42501');
select public.save_team_role((:'local_role'::jsonb->>'id')::uuid,'a','Library Coordinator',array['analytics.read'],1);
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Stale overwrite'',array[''analytics.read''],1)',:'local_role'::jsonb->>'id'),'40001');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000003',true);
select pg_temp.assert_true(not public.team_has_permission('locations.manage'),'Admin template update revokes capabilities immediately');
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Escalated'',array[''analytics.read''],null)','42501');
select pg_temp.expect_error('select public.test_definer_report_write()','42501');
select pg_temp.expect_error('select public.test_definer_telemetry_write()','42501');
-- After moving the second member into the Admin's scope, the shared role becomes editable.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
do $$ begin
 perform public.update_team_member_access('00000000-0000-0000-0000-000000000004','selected',case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]'::jsonb else '[{"kind":"corridor","id":"sensor_a"}]'::jsonb end,'{}');
end $$;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select public.save_team_role((:'shared'::jsonb->>'id')::uuid,'a','Shared Analyst',array['analytics.read'],1);
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.custom_role_update_member(uuid,text)','execute'),'Private setter cannot be called directly');
select pg_temp.assert_true(not has_function_privilege('anon','public.team_roles_workspace()','execute'),'Anonymous caller cannot read management workspace');
-- An outstanding custom invitation outside the Admin's scope also protects a shared template.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.reserve_team_invitation('science-plan@example.test','field_operator','a','selected',case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000004"}]'::jsonb else '[{"kind":"corridor","id":"science"}]'::jsonb end,'{}',null,(:'analyst'::jsonb->>'id')::uuid);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Plan beyond scope'',array[''analytics.read''],1)',:'analyst'::jsonb->>'id'),'42501');
-- Corrupt/stale private assignments cannot make an Admin grant unavailable capabilities.
reset role;
insert into checkit_private.team_role_memberships(profile_id,institute_id,role_id) values('00000000-0000-0000-0000-000000000002','a',(:'analyst'::jsonb->>'id')::uuid);
set local role authenticated;
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Missing capability'',array[''analytics.read''],null)','42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000003'',%L)',:'local_role'::jsonb->>'id'),'42501');
reset role;
delete from checkit_private.team_role_memberships where profile_id='00000000-0000-0000-0000-000000000002';
set local role authenticated;
select set_config('checkit.test.ready','false',true);
select pg_temp.expect_error('select public.team_roles_workspace()','42501');
select pg_temp.expect_error('select public.save_team_role(null,''a'',''No session'',array[''analytics.read''],null)','42501');
reset role;
select pg_temp.assert_true((select access_mode='selected' from checkit_private.team_access where profile_id='00000000-0000-0000-0000-000000000003'),'Role changes preserve individual location scope');
rollback;
