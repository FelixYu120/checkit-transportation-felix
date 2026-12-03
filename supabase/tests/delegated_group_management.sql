reset role;
select pg_temp.assert_true(current_setting('checkit.test.group_permission_roles')=(select md5(coalesce(string_agg(to_jsonb(t)::text,',' order by id),'')) from checkit_private.team_roles t),'Enabling group delegation never grants permissions to existing custom roles');
select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.mfa','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
update checkit_private.team_role_audit set created_at=clock_timestamp()-interval '1 day';
update checkit_private.team_group_audit set created_at=clock_timestamp()-interval '1 day';
set local role authenticated;
select pg_temp.assert_true(public.team_has_permission('team.groups.manage'),'System Admin retains group authority');
select public.save_team_role(null,'a','All Supported Permissions',array['analytics.read','locations.manage','reports.manage','devices.operate','assistant.use','team.roles.assign','team.roles.manage','team.groups.manage'],null) as all_supported \gset
select public.archive_team_role((:'all_supported'::jsonb->>'id')::uuid,1);
select public.save_team_role(null,'a','Group Supervisor',array['analytics.read','team.groups.manage'],null) as group_supervisor \gset
select public.save_team_role(null,'a','Group Basic Member',array['analytics.read'],null) as group_basic \gset
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000010',(:'group_supervisor'::jsonb->>'id')::uuid);
select public.assign_team_custom_role('00000000-0000-0000-0000-000000000004',(:'group_basic'::jsonb->>'id')::uuid);
select public.update_team_member_access('00000000-0000-0000-0000-000000000010','selected',current_setting('checkit.test.library')::jsonb,'{}');
select public.update_team_member_access('00000000-0000-0000-0000-000000000004','selected',current_setting('checkit.test.library')::jsonb,'{}');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000010',true);
select pg_temp.assert_true(public.team_has_permission('team.groups.manage') and not public.team_has_permission('team.roles.assign') and not public.team_has_permission('team.roles.manage'),'Group-only permission is independent of role authority');
select pg_temp.assert_true((public.team_roles_workspace()->>'can_manage_groups')::boolean and jsonb_array_length(public.team_roles_workspace()->'locations')>0,'Group delegate receives scoped workspace and group controls');
select pg_temp.assert_true(not exists(select 1 from jsonb_array_elements(public.team_roles_workspace()->'group_catalog') g where g->>'institute_id'<>'a'),'Group catalog is institution-scoped');
select public.save_team_group(null,'a','Delegate Local','selected',current_setting('checkit.test.library')::jsonb,null) as delegated_group \gset
select public.save_team_group((:'delegated_group'::jsonb->>'id')::uuid,'a','Delegate Local Renamed','selected',current_setting('checkit.test.library')::jsonb,1);
select pg_temp.expect_error(format('select public.save_team_group(%L,''a'',''Stale'', ''selected'',%L,1)',:'delegated_group'::jsonb->>'id',current_setting('checkit.test.library')),'40001');
select public.update_team_member_groups('00000000-0000-0000-0000-000000000004',array['Delegate Local Renamed']);
select pg_temp.assert_true(public.team_roles_workspace()->'members' @> '[{"id":"00000000-0000-0000-0000-000000000004","groups":["Delegate Local Renamed"]}]','Group-only delegate can assign a weaker in-scope member');
select pg_temp.expect_error(format('select public.archive_team_group(%L,2)',:'delegated_group'::jsonb->>'id'),'23503');
select public.save_team_group(null,'a','Delegate Unused','selected',current_setting('checkit.test.library')::jsonb,null) as unused_group \gset
select public.archive_team_group((:'unused_group'::jsonb->>'id')::uuid,1);
select pg_temp.expect_error('select public.save_team_group(null,''b'',''Foreign denied'',''all'',''[]'',null)','42501');
select pg_temp.expect_error(format('select public.save_team_group(null,''a'',''Wider denied'',''selected'',%L,null)',current_setting('checkit.test.science')),'42501');
select pg_temp.expect_error('select public.save_team_group(null,''a'',''All denied'',''all'',''[]'',null)','42501');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000010'',array[''Delegate Local Renamed''])','42501');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000002'',array[''Delegate Local Renamed''])','42501');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000011'',array[''Delegate Local Renamed''])','42501');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000012'',array[''Delegate Local Renamed''])','42501');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000013'',array[''Delegate Local Renamed''])','42501');
select pg_temp.expect_error(format('select public.assign_team_custom_role(''00000000-0000-0000-0000-000000000004'',%L)',:'group_basic'::jsonb->>'id'),'42501');
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Denied role'',array[''analytics.read''],null)','42501');
select pg_temp.expect_error('select public.update_team_member_access(''00000000-0000-0000-0000-000000000004'',''all'',''[]'',''{}'')','42501');
select pg_temp.expect_error('select public.reserve_team_invitation(''group-escalation@example.test'',''admin'',''a'')','42501');
select pg_temp.expect_error('select public.prepare_team_account_removal(''00000000-0000-0000-0000-000000000004'')','42501');
-- Group delegates share the same creation budget as built-in administrators.
do $$ declare n integer;begin
 for n in 1..8 loop perform public.save_team_group(null,'a','Delegate quota '||n,'selected',current_setting('checkit.test.library')::jsonb,null);end loop;
end $$;
select pg_temp.expect_error(format('select public.save_team_group(null,''a'',''Delegate quota denied'',''selected'',%L,null)',current_setting('checkit.test.library')),'P0429');
-- Pending invitation scope and self-affecting shared groups stay protected.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.reserve_team_invitation('group-permission-plan@example.test','admin','a','selected',current_setting('checkit.test.library')::jsonb,array['Delegate Local Renamed']);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000010',true);
select pg_temp.expect_error(format('select public.save_team_group(%L,''a'',''Pending denied'',''selected'',%L,2)',:'delegated_group'::jsonb->>'id',current_setting('checkit.test.library')),'23503');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.update_team_member_groups('00000000-0000-0000-0000-000000000010',array['Delegate Local Renamed']);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000010',true);
select pg_temp.expect_error(format('select public.save_team_group(%L,''a'',''Own denied'',''selected'',%L,2)',:'delegated_group'::jsonb->>'id',current_setting('checkit.test.library')),'42501');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000004',true);
select pg_temp.assert_true(not (public.team_roles_workspace()->>'can_manage_groups')::boolean,'Basic members never receive group authority');
select pg_temp.expect_error('select public.save_team_group(null,''a'',''Basic denied'',''selected'',''[]'',null)','42501');
-- Revoking this one permission immediately revokes group operations.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select public.save_team_role((:'group_supervisor'::jsonb->>'id')::uuid,'a','Revoked Group Supervisor',array['analytics.read'],1);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000010',true);
select pg_temp.assert_true(not public.team_has_permission('team.groups.manage') and not (public.team_roles_workspace()->>'can_manage_groups')::boolean,'Revocation is effective on the next call');
select pg_temp.expect_error('select public.save_team_group(null,''a'',''Revoked denied'',''selected'',''[]'',null)','42501');
select set_config('checkit.test.ready','false',true);
select pg_temp.expect_error('select public.team_roles_workspace()','42501');
reset role;
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.save_team_role_before_definition_limits(uuid,text,text,text[],integer)','execute'),'Private role writer cannot bypass limits');
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.validate_team_access(text,text,jsonb,text[])','execute'),'Arbitrary location validation remains private');
rollback;
