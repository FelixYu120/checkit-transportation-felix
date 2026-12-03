reset role;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.reserve_team_invitation('provider-order@example.test','admin','a','selected',current_setting('checkit.test.report_scope_a')::jsonb,'{}',null,null) as provider_order_plan \gset
reset role;
set local role service_role;
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000001',null,(:'provider_order_plan'::jsonb->>'id')::uuid);
reset role;
select set_config('checkit.test.provider_order_metadata',jsonb_build_object('team_invitation_plan',:'provider_order_plan'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000001','role','checkit_admin','assigned_institute','b')::text,true);
select set_config('checkit.test.user','',true);
-- GoTrue's actual INSERT lacks invited_at, which sendInvite sets later.
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data) values(''70000000-0000-0000-0000-000000000001'',''provider-order@example.test'',current_setting(''checkit.test.provider_order_metadata'')::jsonb)','42501');
select pg_temp.assert_true(not exists(select 1 from auth.users where id='70000000-0000-0000-0000-000000000001'),'The previous repair reproduces the provider-order failure');

-- A separate valid plan tests missing finalization without duplicate emails.
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.reserve_team_invitation('provider-order-incomplete@example.test','admin','a','all','[]','{}',null,null) as provider_order_incomplete_plan \gset
reset role;
set local role service_role;
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000001',null,(:'provider_order_incomplete_plan'::jsonb->>'id')::uuid);
reset role;
select set_config('checkit.test.provider_order_incomplete_metadata',jsonb_build_object('team_invitation_plan',:'provider_order_incomplete_plan'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000001')::text,true);
select set_config('checkit.test.user','',true);
