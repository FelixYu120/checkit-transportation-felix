-- The same authorized invitation now succeeds without trusting editable role metadata.
insert into auth.users(id,email,raw_user_meta_data,invited_at) values('50000000-0000-0000-0000-000000000001','provider-admin@example.test',current_setting('checkit.test.provider_admin_metadata')::jsonb,now());
select pg_temp.assert_true(exists(select 1 from public.profile where id='50000000-0000-0000-0000-000000000001' and role='admin' and assigned_institute='a'),'Auth creation uses the approved role/institute rather than defaults or forged metadata');
select pg_temp.assert_true(exists(select 1 from checkit_private.team_access where profile_id='50000000-0000-0000-0000-000000000001' and locations=current_setting('checkit.test.report_scope_a')::jsonb and access_mode='selected'),'Provider creation installs the exact selected scope atomically');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.reserve_team_invitation('provider-custom@example.test','field_operator','a','selected',current_setting('checkit.test.report_scope_a')::jsonb,'{}',null,(:'report_editor'::jsonb->>'id')::uuid) as provider_custom_plan \gset
reset role;
set local role service_role;
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000001',null,(:'provider_custom_plan'::jsonb->>'id')::uuid);
reset role;
select set_config('checkit.test.user','',true);
select set_config('checkit.test.provider_custom_metadata',jsonb_build_object('team_invitation_plan',:'provider_custom_plan'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000001')::text,true);
insert into auth.users(id,email,raw_user_meta_data,invited_at) values('50000000-0000-0000-0000-000000000002','provider-custom@example.test',current_setting('checkit.test.provider_custom_metadata')::jsonb,now());
select pg_temp.assert_true(exists(select 1 from public.profile where id='50000000-0000-0000-0000-000000000002' and role='field_operator' and assigned_institute='a'),'Custom invite survives default Viewer normalization');
select pg_temp.assert_true(exists(select 1 from checkit_private.team_role_memberships where profile_id='50000000-0000-0000-0000-000000000002' and role_id=(:'report_editor'::jsonb->>'id')::uuid),'Custom role assignment is installed during Auth profile creation');
-- An email sync or existing-profile upsert must not reset a member or require an unexpired old plan.
update checkit_private.team_invitation_requests set created_at=clock_timestamp()-interval '2 days' where id=(:'provider_custom_plan'::jsonb->>'id')::uuid;
update auth.users set email='PROVIDER-CUSTOM@example.test' where id='50000000-0000-0000-0000-000000000002';
select pg_temp.assert_true(exists(select 1 from public.profile where id='50000000-0000-0000-0000-000000000002' and role='field_operator' and assigned_institute='a' and email='provider-custom@example.test'),'Auth email sync preserves role/scope after invitation expiry');
-- A known plan is not enough: expiry, email binding, provider invitation and sender binding still apply.
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data,invited_at) values(''50000000-0000-0000-0000-000000000003'',''wrong@example.test'',current_setting(''checkit.test.provider_admin_metadata'')::jsonb,now())','42501');
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data) values(''50000000-0000-0000-0000-000000000003'',''provider-admin@example.test'',current_setting(''checkit.test.provider_admin_metadata'')::jsonb)','42501');
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data,invited_at) values(''50000000-0000-0000-0000-000000000003'',''provider-custom@example.test'',current_setting(''checkit.test.provider_custom_metadata'')::jsonb,now())','42501');
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data,invited_at) values(''50000000-0000-0000-0000-000000000003'',''provider-admin@example.test'',jsonb_set(current_setting(''checkit.test.provider_admin_metadata'')::jsonb,''{invited_by}'',''"00000000-0000-0000-0000-000000000002"''),now())','42501');
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.prepare_invited_profile()','EXECUTE') and not has_function_privilege('anon','checkit_private.prepare_invited_profile()','EXECUTE'),'Invitation preparation is a private trigger, not a new client bypass');
-- Regular Admin invitations retain their current server-inherited access.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
set local role authenticated;
select public.reserve_team_invitation('provider-regular@example.test','admin','a','all','[]','{}',null,null) as provider_regular_plan \gset
reset role;
set local role service_role;
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000002',null,(:'provider_regular_plan'::jsonb->>'id')::uuid);
reset role;
select set_config('checkit.test.user','',true);
select set_config('checkit.test.provider_regular_metadata',jsonb_build_object('team_invitation_plan',:'provider_regular_plan'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000002')::text,true);
insert into auth.users(id,email,raw_user_meta_data,invited_at) values('50000000-0000-0000-0000-000000000004','provider-regular@example.test',current_setting('checkit.test.provider_regular_metadata')::jsonb,now());
select pg_temp.assert_true(exists(select 1 from public.profile p join checkit_private.team_access granted on granted.profile_id=p.id join checkit_private.team_access sender on sender.profile_id='00000000-0000-0000-0000-000000000002' where p.id='50000000-0000-0000-0000-000000000004' and p.role='admin' and p.assigned_institute='a' and granted.access_mode=sender.access_mode and granted.locations=sender.locations and granted.groups=sender.groups),'Regular Admin Auth creation inherits the sender location/group limits');
-- A previously authorized plan cannot survive sender-authority revocation.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
set local role authenticated;
select public.reserve_team_invitation('provider-revoked@example.test','admin','a','all','[]','{}',null,null) as provider_revoked_plan \gset
reset role;
set local role service_role;
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000002',null,(:'provider_revoked_plan'::jsonb->>'id')::uuid);
reset role;
select set_config('checkit.test.user','',true);
update public.profile set role='viewer' where id='00000000-0000-0000-0000-000000000002';
select set_config('checkit.test.provider_revoked_metadata',jsonb_build_object('team_invitation_plan',:'provider_revoked_plan'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000002')::text,true);
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data,invited_at) values(''50000000-0000-0000-0000-000000000005'',''provider-revoked@example.test'',current_setting(''checkit.test.provider_revoked_metadata'')::jsonb,now())','42501');
select pg_temp.assert_true(not exists(select 1 from auth.users where id='50000000-0000-0000-0000-000000000005'),'Revoked sender leaves no partial invited identity');
rollback;
