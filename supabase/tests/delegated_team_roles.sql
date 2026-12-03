reset role;
select set_config('checkit.test.ready','true',true);
insert into public.profile(id,role,assigned_institute,email) values
 ('00000000-0000-0000-0000-000000000010','viewer','a','editor@example.test'),
 ('00000000-0000-0000-0000-000000000011','viewer','b','foreign@example.test'),
 ('00000000-0000-0000-0000-000000000012','viewer','a','stronger@example.test'),
 ('00000000-0000-0000-0000-000000000013','viewer','a','wider@example.test');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.save_team_role(null,'a','Delegation Basic',array['analytics.read'],null) as basic \gset
select public.save_team_role(null,'a','Assignment Supervisor',array['analytics.read','team.roles.assign'],null) as supervisor \gset
select public.save_team_role(null,'a','Definition Editor',array['analytics.read','team.roles.manage'],null) as editor \gset
select public.save_team_role(null,'a','Stronger Operator',array['analytics.read','locations.manage'],null) as stronger \gset
select public.save_team_role(null,'b','Foreign Basic',array['analytics.read'],null) as foreign_basic \gset
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000003',(:'supervisor'::jsonb->>'id')::uuid);
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000004',(:'basic'::jsonb->>'id')::uuid);
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000010',(:'editor'::jsonb->>'id')::uuid);
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000011',(:'foreign_basic'::jsonb->>'id')::uuid);
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000012',(:'stronger'::jsonb->>'id')::uuid);
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000013',(:'basic'::jsonb->>'id')::uuid);
do $$ declare library jsonb; science jsonb; subject uuid; begin
 library:=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]' else '[{"kind":"corridor","id":"sensor_a"}]' end;
 science:=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000004"}]' else '[{"kind":"corridor","id":"science"}]' end;
 foreach subject in array array['00000000-0000-0000-0000-000000000010'::uuid,'00000000-0000-0000-0000-000000000012'::uuid] loop
  perform public.update_team_member_access(subject,'selected',library,'{}');
 end loop;
 perform public.update_team_member_access('00000000-0000-0000-0000-000000000013','selected',science,'{}');
end $$;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000003',true);
select pg_temp.assert_true(public.team_has_permission('team.roles.assign') and not public.team_has_permission('team.roles.manage'),'Assignment and definition permissions are separate');
select pg_temp.assert_true((public.team_roles_workspace()->'actor_permissions') @> '["team.roles.assign"]','Supervisor receives authoritative capabilities');
select pg_temp.assert_true(jsonb_array_length(public.team_roles_workspace()->'institutes')=1,'Delegated directory remains institution scoped');
select pg_temp.assert_true(jsonb_array_length(public.team_roles_workspace()->'editable_role_ids')=0,'Assign-only supervisors have no editable definitions');
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000004',(:'basic'::jsonb->>'id')::uuid);
reset role;
insert into checkit_accounts_private.removals values('00000000-0000-0000-0000-000000000004','a','field_operator');
set local role authenticated;
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000004'',%L)',:'basic'::jsonb->>'id'),'42501');
reset role;
delete from checkit_accounts_private.removals where target_id='00000000-0000-0000-0000-000000000004';
set local role authenticated;
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Denied create'',array[''analytics.read''],null)','42501');
select pg_temp.expect_error(format('select public.archive_team_role(%L,1)',:'basic'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000003'',%L)',:'basic'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000012'',%L)',:'basic'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000004'',%L)',:'stronger'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000013'',%L)',:'basic'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000011'',%L)',:'foreign_basic'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000002'',%L)',:'basic'::jsonb->>'id'),'42501');
select pg_temp.expect_error('select public.update_team_member_role(''00000000-0000-0000-0000-000000000004'',''admin'')','42501');
select pg_temp.expect_error('select public.update_team_member_access(''00000000-0000-0000-0000-000000000004'',''all'',''[]'',''{}'')','42501');
select pg_temp.expect_error('select public.prepare_team_account_removal(''00000000-0000-0000-0000-000000000004'')','42501');
select pg_temp.expect_error('select public.reserve_team_invitation(''forged@example.test'',''admin'',''a'')','42501');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000010',true);
select public.save_team_role(null,'a','Editor Created',array['analytics.read'],null) as created \gset
select public.save_team_role((:'created'::jsonb->>'id')::uuid,'a','Editor Renamed',array['analytics.read'],1);
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Stale'',array[''analytics.read''],1)',:'created'::jsonb->>'id'),'40001');
select public.archive_team_role((:'created'::jsonb->>'id')::uuid,2);
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000004'',%L)',:'basic'::jsonb->>'id'),'42501');
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Escalated'',array[''analytics.read'',''team.roles.assign''],null)','42501');
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Own authority'',array[''analytics.read''],1)',:'editor'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Stronger authority'',array[''analytics.read''],1)',:'stronger'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Wider shared'',array[''analytics.read''],1)',:'basic'::jsonb->>'id'),'42501');
select pg_temp.expect_error('select public.save_team_role(null,''b'',''Foreign create'',array[''analytics.read''],null)','42501');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_true(jsonb_array_length(public.team_roles_workspace()->'locations')=0,'Basic members do not receive delegation location metadata');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000003'',%L)',:'basic'::jsonb->>'id'),'42501');

-- Definition editors respect the scope of live invitation plans too.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.save_team_role(null,'a','Delegated Plan',array['analytics.read'],null) as plan_role \gset
select public.reserve_team_invitation('delegated-plan@example.test','field_operator','a','selected',case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]'::jsonb else '[{"kind":"corridor","id":"sensor_a"}]'::jsonb end,'{}',null,(:'plan_role'::jsonb->>'id')::uuid);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000010',true);
select public.save_team_role((:'plan_role'::jsonb->>'id')::uuid,'a','Plan Within Scope',array['analytics.read'],1);
reset role;
update checkit_private.team_invitation_requests set locations=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000004"}]'::jsonb else '[{"kind":"corridor","id":"science"}]'::jsonb end where custom_role_id=(:'plan_role'::jsonb->>'id')::uuid;
set local role authenticated;
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Plan Beyond Scope'',array[''analytics.read''],2)',:'plan_role'::jsonb->>'id'),'42501');

-- Live revocation takes effect on the next call without an application refresh.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.save_team_role((:'supervisor'::jsonb->>'id')::uuid,'a','Revoked Supervisor',array['analytics.read'],1);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000003',true);
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000004'',%L)',:'basic'::jsonb->>'id'),'42501');
select pg_temp.assert_true(not public.team_has_permission('team.roles.assign'),'Revocation is immediate');
select set_config('checkit.test.ready','false',true);
select pg_temp.expect_error('select public.team_roles_workspace()','42501');
reset role;
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.delegated_team_workspace()','execute'),'Private workspace helper cannot be called directly');
select pg_temp.assert_true(not has_function_privilege('anon','public.assign_team_custom_role(uuid,uuid)','execute'),'Anonymous assignment is denied');
rollback;
