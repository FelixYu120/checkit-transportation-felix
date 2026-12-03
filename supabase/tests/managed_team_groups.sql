reset role;
select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.save_team_role(null,'a','Replacement Role',array['analytics.read'],null) as replacement \gset
select public.save_team_role(null,'a','Delete Used Role',array['analytics.read'],null) as used_role \gset
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000004',(:'used_role'::jsonb->>'id')::uuid);
select pg_temp.expect_error(format('select public.delete_team_role(%L,1)',:'used_role'::jsonb->>'id'),'23503');
select pg_temp.expect_error(format('select public.delete_team_role(%L,1,%L)',:'used_role'::jsonb->>'id',:'used_role'::jsonb->>'id'),'22023');
select public.delete_team_role((:'used_role'::jsonb->>'id')::uuid,1,(:'replacement'::jsonb->>'id')::uuid);
select pg_temp.assert_true((public.team_roles_workspace()->'role_assignments') @> jsonb_build_array(jsonb_build_object('id','00000000-0000-0000-0000-000000000004','custom_role_id',:'replacement'::jsonb->>'id')),'Deletion explicitly transfers assigned members');
select pg_temp.assert_true(not (public.team_roles_workspace()->'custom_roles') @> jsonb_build_array(jsonb_build_object('id',:'used_role'::jsonb->>'id')),'Deleted role disappears');

select set_config('checkit.test.library',case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]' else '[{"kind":"corridor","id":"sensor_a"}]' end,true);
select set_config('checkit.test.science',case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000004"}]' else '[{"kind":"corridor","id":"science"}]' end,true);
select public.save_team_group(null,'a','Library Team','selected',current_setting('checkit.test.library')::jsonb,null) as library_group \gset
select public.save_team_group(null,'a','Science Team','selected',current_setting('checkit.test.science')::jsonb,null) as science_group \gset
select public.update_team_member_groups('00000000-0000-0000-0000-000000000004',array['Library Team']);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_true((case current_setting('checkit.test.platform') when 'occupancy' then (select count(*)=1 from public.room_history) else (select count(*)=1 from public.sensors where sensor_id='sensor_a') end),'Group access is enforced by existing row policies');
select pg_temp.expect_error('select public.save_team_group(null,''a'',''Denied'',''all'',''[]'',null)','42501');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.update_team_member_groups('00000000-0000-0000-0000-000000000004',array['Library Team','Science Team']);
select pg_temp.assert_true((public.team_roles_workspace()->'members') @> jsonb_build_array(jsonb_build_object('id','00000000-0000-0000-0000-000000000004','locations',current_setting('checkit.test.library')::jsonb||current_setting('checkit.test.science')::jsonb)),'Multiple groups combine locations');
select pg_temp.expect_error(format('select public.archive_team_group(%L,1)',:'library_group'::jsonb->>'id'),'23503');
select pg_temp.expect_error(format('select public.save_team_group(%L,''b'',''Foreign rename'',''selected'',%L,1)',:'library_group'::jsonb->>'id',current_setting('checkit.test.library')),'42501');
select public.update_team_member_groups('00000000-0000-0000-0000-000000000004',array['Library Team']);
select public.save_team_group((:'library_group'::jsonb->>'id')::uuid,'a','Renamed Team','selected',current_setting('checkit.test.science')::jsonb,1);
select pg_temp.assert_true((public.team_roles_workspace()->'members') @> jsonb_build_array(jsonb_build_object('id','00000000-0000-0000-0000-000000000004','groups',jsonb_build_array('Renamed Team'),'locations',current_setting('checkit.test.science')::jsonb)),'Scope edits and renames update members atomically');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_true((case current_setting('checkit.test.platform') when 'occupancy' then (select count(*)=0 from public.room_history where room_id='30000000-0000-0000-0000-000000000001') else (select count(*)=0 from public.sensors where sensor_id='sensor_a') end),'Removing a group location revokes it on the next request');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.update_team_member_groups('00000000-0000-0000-0000-000000000004','{}');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_true((case current_setting('checkit.test.platform') when 'occupancy' then (select count(*)=0 from public.rooms) else (select count(*)=0 from public.sensors) end),'Leaving the last group grants no implicit all-location access');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select pg_temp.expect_error(format('select public.save_team_group(%L,''a'',''Stale'',''selected'',%L,1)',:'library_group'::jsonb->>'id',current_setting('checkit.test.library')),'40001');
select public.archive_team_group((:'library_group'::jsonb->>'id')::uuid,2);
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000004'',array[''Renamed Team''])','22023');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000001'',array[''Science Team''])','42501');
select public.reserve_team_invitation('group-scope@example.test','admin','a','all','[]',array['Science Team']);
select pg_temp.expect_error(format('select public.save_team_group(%L,''a'',''Changed pending'',''selected'',%L,1)',:'science_group'::jsonb->>'id',current_setting('checkit.test.library')),'23503');
reset role;
select pg_temp.assert_true(exists(select 1 from checkit_private.team_invitation_requests where groups=array['Science Team'] and access_mode='selected' and locations=current_setting('checkit.test.science')::jsonb),'Invitations receive canonical group scope instead of client all-locations');
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.resolve_team_groups(text,text[],boolean)','execute'),'Group resolver is private');
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.update_team_member_access_without_groups(uuid,text,jsonb,text[])','execute'),'Old access endpoint cannot bypass group scope');
select pg_temp.assert_true(not has_function_privilege('anon','public.save_team_group(uuid,text,text,text,jsonb,integer)','execute'),'Anonymous management is denied');
set local role authenticated;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select pg_temp.expect_error('select public.save_team_group(null,''b'',''Foreign'',''all'',''[]'',null)','42501');

-- A restricted Admin can manage only groups and members within their live scope.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.update_team_member_access('00000000-0000-0000-0000-000000000002','selected',current_setting('checkit.test.library')::jsonb,'{}');
select public.update_team_member_access('00000000-0000-0000-0000-000000000004','selected',current_setting('checkit.test.library')::jsonb,'{}');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select public.save_team_group(null,'a','Admin Local','selected',current_setting('checkit.test.library')::jsonb,null) as admin_local \gset
select public.update_team_member_groups('00000000-0000-0000-0000-000000000004',array['Admin Local']);
select pg_temp.expect_error(format('select public.save_team_group(null,''a'',''Too wide'',''selected'',%L,null)',current_setting('checkit.test.science')),'42501');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000004'',array[''Science Team''])','42501');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000002'',array[''Admin Local''])','42501');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000011'',array[''Admin Local''])','42501');
select pg_temp.expect_error(format('select public.save_team_group(%L,''a'',''Expand scope'',''all'',''[]'',1)',:'admin_local'::jsonb->>'id'),'42501');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.update_team_member_groups('00000000-0000-0000-0000-000000000002',array['Admin Local']);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select pg_temp.expect_error(format('select public.save_team_group(%L,''a'',''Own scope'',''selected'',%L,1)',:'admin_local'::jsonb->>'id',current_setting('checkit.test.library')),'42501');
reset role;
insert into public.profile(id,role,assigned_institute,email) values('00000000-0000-0000-0000-000000000099',null,'a','null-role@example.test');
set local role authenticated;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000099',true);
select pg_temp.expect_error('select public.save_team_group(null,''a'',''Null role denied'',''all'',''[]'',null)','42501');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select set_config('checkit.test.ready','false',true);
select pg_temp.expect_error('select public.save_team_group(null,''a'',''Not ready'',''all'',''[]'',null)','42501');
rollback;
