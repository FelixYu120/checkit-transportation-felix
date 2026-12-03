-- The complete provider transaction now succeeds with the same authorized plan.
insert into auth.users(id,email,raw_user_meta_data) values('70000000-0000-0000-0000-000000000001','provider-order@example.test',current_setting('checkit.test.provider_order_metadata')::jsonb);
select pg_temp.assert_true(exists(select 1 from public.profile where id='70000000-0000-0000-0000-000000000001' and role='admin' and assigned_institute='a'),'The plan sets authority before the provider timestamp, ignoring forged role metadata');
update auth.users set invited_at=clock_timestamp() where id='70000000-0000-0000-0000-000000000001';
set constraints all immediate;
set constraints all deferred;
select pg_temp.assert_true(exists(select 1 from checkit_private.team_access where profile_id='70000000-0000-0000-0000-000000000001' and locations=current_setting('checkit.test.report_scope_a')::jsonb and access_mode='selected'),'Provider ordering preserves exact location scope');
-- Omitting the provider's final timestamp still fails and rolls back all grants.
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data) values(''70000000-0000-0000-0000-000000000002'',''provider-order-incomplete@example.test'',current_setting(''checkit.test.provider_order_incomplete_metadata'')::jsonb); set constraints all immediate','42501');
select pg_temp.assert_true(not exists(select 1 from auth.users where id='70000000-0000-0000-0000-000000000002') and not exists(select 1 from public.profile where id='70000000-0000-0000-0000-000000000002') and not exists(select 1 from checkit_private.team_access where profile_id='70000000-0000-0000-0000-000000000002'),'Incomplete provider creation leaves no identity, profile or access');
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data) values(''70000000-0000-0000-0000-000000000003'',''wrong-order@example.test'',current_setting(''checkit.test.provider_order_metadata'')::jsonb)','42501');
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data) values(''70000000-0000-0000-0000-000000000003'',''provider-order@example.test'',jsonb_set(current_setting(''checkit.test.provider_order_metadata'')::jsonb,''{invited_by}'',''"00000000-0000-0000-0000-000000000002"''))','42501');
-- An expired plan cannot create even a provisional profile.
update checkit_private.team_invitation_requests set created_at=clock_timestamp()-interval '2 days' where id=(:'provider_order_plan'::jsonb->>'id')::uuid;
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data) values(''70000000-0000-0000-0000-000000000003'',''provider-order@example.test'',current_setting(''checkit.test.provider_order_metadata'')::jsonb)','42501');
update auth.users set email='PROVIDER-ORDER@example.test' where id='70000000-0000-0000-0000-000000000001';
select pg_temp.assert_true(exists(select 1 from public.profile where id='70000000-0000-0000-0000-000000000001' and role='admin' and assigned_institute='a'),'Email sync still preserves existing authority after expiry');
-- Exercise custom role creation through the same two provider writes.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.reserve_team_invitation('provider-order-custom@example.test','field_operator','a','selected',current_setting('checkit.test.report_scope_a')::jsonb,'{}',null,(:'report_editor'::jsonb->>'id')::uuid) as provider_order_custom_plan \gset
reset role;
set local role service_role;
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000001',null,(:'provider_order_custom_plan'::jsonb->>'id')::uuid);
reset role;
select set_config('checkit.test.user','',true);
insert into auth.users(id,email,raw_user_meta_data) values('70000000-0000-0000-0000-000000000004','provider-order-custom@example.test',jsonb_build_object('team_invitation_plan',:'provider_order_custom_plan'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000001'));
update auth.users set invited_at=clock_timestamp() where id='70000000-0000-0000-0000-000000000004';
set constraints all immediate;
set constraints all deferred;
select pg_temp.assert_true(exists(select 1 from checkit_private.team_role_memberships where profile_id='70000000-0000-0000-0000-000000000004' and role_id=(:'report_editor'::jsonb->>'id')::uuid),'The provider sequence preserves the approved reusable custom role');
select pg_temp.assert_true(not has_function_privilege('anon','checkit_private.validate_provider_invitation()','EXECUTE') and not has_function_privilege('authenticated','checkit_private.validate_provider_invitation()','EXECUTE'),'Deferred verification is private');
select pg_temp.assert_true(exists(select 1 from pg_trigger where tgrelid='auth.users'::regclass and tgname='checkit_validate_provider_invitation' and tgdeferrable and tginitdeferred),'Provider verification runs at transaction completion');
-- A reserved plan without delivery authorization still fails before insertion.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.reserve_team_invitation('provider-order-unauthorized@example.test','admin','a','all','[]','{}',null,null) as provider_order_unauthorized_plan \gset
reset role;
select set_config('checkit.test.user','',true);
select set_config('checkit.test.provider_order_unauthorized_metadata',jsonb_build_object('team_invitation_plan',:'provider_order_unauthorized_plan'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000001')::text,true);
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data) values(''70000000-0000-0000-0000-000000000005'',''provider-order-unauthorized@example.test'',current_setting(''checkit.test.provider_order_unauthorized_metadata'')::jsonb)','42501');
rollback;
