reset role;
select pg_temp.assert_true(current_setting('checkit.test.invite_roles_before')=(select md5(coalesce(string_agg(to_jsonb(r)::text,',' order by id),'')) from checkit_private.team_roles r),'No existing custom role receives Invite users automatically');
select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.mfa','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
update checkit_private.team_role_audit set created_at=clock_timestamp()-interval '2 days';
update checkit_private.team_group_audit set created_at=clock_timestamp()-interval '2 days';
-- This synthetic actor has already finished password signup, like a live delegate.
create or replace function checkit_accounts_private.password_setup_complete(subject_id uuid) returns boolean language sql security definer as $$ select subject_id in ('00000000-0000-0000-0000-000000000001'::uuid,'00000000-0000-0000-0000-000000000002'::uuid,'80000000-0000-0000-0000-000000000010'::uuid) $$;
insert into auth.users(id,email,raw_user_meta_data) values('80000000-0000-0000-0000-000000000010','invitation-delegate@example.test','{}');
update public.profile set assigned_institute='a' where id='80000000-0000-0000-0000-000000000010';
set local role authenticated;
select pg_temp.assert_true(public.team_has_permission('team.users.invite'),'System Admin has explicit invitation authority');
select public.save_team_role(null,'a','Invitation Delegate',array['analytics.read','team.users.invite'],null) as invite_delegate \gset
select public.save_team_role(null,'a','Invitation Reader',array['analytics.read'],null) as invite_reader \gset
select public.save_team_role(null,'a','Invitation Stronger',array['analytics.read','locations.manage'],null) as invite_stronger \gset
select public.save_team_role(null,'b','Invitation Foreign',array['analytics.read'],null) as invite_foreign \gset
select public.assign_team_custom_role('80000000-0000-0000-0000-000000000010',(:'invite_delegate'::jsonb->>'id')::uuid);
select public.update_team_member_access('80000000-0000-0000-0000-000000000010','selected',current_setting('checkit.test.report_scope_a')::jsonb,'{}');
select set_config('checkit.test.user','80000000-0000-0000-0000-000000000010',true);
select pg_temp.assert_true(public.team_has_permission('team.users.invite') and not public.team_has_permission('team.roles.assign') and not public.team_has_permission('team.roles.manage') and not public.team_has_permission('team.groups.manage'),'Invitation capability does not grant other Teams administration');
select pg_temp.assert_true((public.team_roles_workspace()->>'invite_users_version')::int=1 and jsonb_array_length(public.team_roles_workspace()->'locations')>0,'Invite-only delegate gets the current scoped workspace');
select pg_temp.assert_true((public.team_permission_status()->>'invite_users_version')::int=1 and public.team_permission_status()->'permissions' @> '["team.users.invite"]','Self-only permission status advertises enforced invitation setup');
select pg_temp.expect_error('select public.reserve_team_invitation(''invite-admin-denied@example.test'',''admin'',''a'')','42501');
select pg_temp.expect_error('select public.reserve_team_invitation(''invite-system-denied@example.test'',''checkit_admin'',''a'')','42501');
select pg_temp.expect_error(format('select public.reserve_team_invitation(''invite-stronger@example.test'',''field_operator'',''a'',''all'',''[]'',''{}'',null,%L)',:'invite_stronger'::jsonb->>'id'),'42501');
select pg_temp.expect_error(format('select public.reserve_team_invitation(''invite-foreign@example.test'',''field_operator'',''b'',''all'',''[]'',''{}'',null,%L)',:'invite_foreign'::jsonb->>'id'),'42501');
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Cannot edit roles'',array[''analytics.read''],null)','42501');
select pg_temp.expect_error('select public.update_team_member_groups(''00000000-0000-0000-0000-000000000004'',''{}'')','42501');
-- Client-supplied all-location/group values cannot widen the inherited scope.
select public.reserve_team_invitation('invite-delegated@example.test','field_operator','a','all','[]',array['Forged Group'],null,(:'invite_reader'::jsonb->>'id')::uuid) as delegated_plan \gset
reset role;
select pg_temp.assert_true(exists(select 1 from checkit_private.team_invitation_requests where id=(:'delegated_plan'::jsonb->>'id')::uuid and access_mode='selected' and locations=current_setting('checkit.test.report_scope_a')::jsonb and groups='{}'),'Delegate invitation inherits only the current server scope and groups');
set local role service_role;
select public.authorize_invitation_delivery('80000000-0000-0000-0000-000000000010',null,(:'delegated_plan'::jsonb->>'id')::uuid);
reset role;
select set_config('checkit.test.user','',true);
insert into auth.users(id,email,raw_user_meta_data) values('80000000-0000-0000-0000-000000000001','invite-delegated@example.test',jsonb_build_object('team_invitation_plan',:'delegated_plan'::jsonb->>'id','invited_by','80000000-0000-0000-0000-000000000010'));
update auth.users set invited_at=clock_timestamp() where id='80000000-0000-0000-0000-000000000001';
set constraints all immediate;
set constraints all deferred;
select pg_temp.assert_true(exists(select 1 from public.profile where id='80000000-0000-0000-0000-000000000001' and role='field_operator' and assigned_institute='a'),'A delegated plan completes the real Auth/profile creation chain');
select pg_temp.assert_true(exists(select 1 from checkit_private.team_role_memberships where profile_id='80000000-0000-0000-0000-000000000001' and role_id=(:'invite_reader'::jsonb->>'id')::uuid),'The chosen weaker custom role is installed');
select pg_temp.assert_true(exists(select 1 from checkit_private.team_access where profile_id='80000000-0000-0000-0000-000000000001' and locations=current_setting('checkit.test.report_scope_a')::jsonb),'Delegated recipient gets only inherited locations');
update checkit_private.team_invitation_requests set created_at=clock_timestamp()-interval '2 minutes' where id=(:'delegated_plan'::jsonb->>'id')::uuid;
select set_config('checkit.test.user','80000000-0000-0000-0000-000000000010',true);
set local role authenticated;
select public.reserve_team_invitation('invite-delegated@example.test','field_operator','a','all','[]','{}','80000000-0000-0000-0000-000000000001',null) as resend_plan \gset
reset role;
set local role service_role;
select public.authorize_invitation_delivery('80000000-0000-0000-0000-000000000010','80000000-0000-0000-0000-000000000001',(:'resend_plan'::jsonb->>'id')::uuid);
reset role;
-- Permission/scope are checked again after reservation, before service delivery.
set local role authenticated;
select public.reserve_team_invitation('invite-revocation@example.test','field_operator','a','all','[]','{}',null,(:'invite_reader'::jsonb->>'id')::uuid) as revocation_plan \gset
reset role;
update checkit_private.team_access set locations='[]' where profile_id='80000000-0000-0000-0000-000000000010';
set local role service_role;
select pg_temp.expect_error(format('select public.authorize_invitation_delivery(''80000000-0000-0000-0000-000000000010'',null,%L)',:'revocation_plan'::jsonb->>'id'),'42501');
reset role;
update checkit_private.team_access set locations=current_setting('checkit.test.report_scope_a')::jsonb where profile_id='80000000-0000-0000-0000-000000000010';
-- A changed recipient role cannot become stronger between reservation and send.
update checkit_private.team_roles set permissions=array['analytics.read','devices.operate'] where id=(:'invite_reader'::jsonb->>'id')::uuid;
set local role service_role;
select pg_temp.expect_error(format('select public.authorize_invitation_delivery(''80000000-0000-0000-0000-000000000010'',null,%L)',:'revocation_plan'::jsonb->>'id'),'42501');
reset role;
update checkit_private.team_roles set permissions=array['analytics.read'] where id=(:'invite_reader'::jsonb->>'id')::uuid;
-- A delegated resend cannot reach a wider target even in the same institution.
update checkit_private.team_access set access_mode='all',locations='[]' where profile_id='80000000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.expect_error('select public.reserve_team_invitation(''invite-delegated@example.test'',''field_operator'',''a'',''all'',''[]'',''{}'',''80000000-0000-0000-0000-000000000001'',null)','42501');
reset role;
update checkit_private.team_access set access_mode='selected',locations=current_setting('checkit.test.report_scope_a')::jsonb where profile_id='80000000-0000-0000-0000-000000000001';
-- Removing permission after authorization still blocks Auth/profile creation.
set local role authenticated;
select public.reserve_team_invitation('invite-revoked-after-authorization@example.test','field_operator','a','all','[]','{}',null,(:'invite_reader'::jsonb->>'id')::uuid) as revoked_creation_plan \gset
reset role;
set local role service_role;
select public.authorize_invitation_delivery('80000000-0000-0000-0000-000000000010',null,(:'revoked_creation_plan'::jsonb->>'id')::uuid);
reset role;
update checkit_private.team_roles set permissions=array['analytics.read'] where id=(:'invite_delegate'::jsonb->>'id')::uuid;
select set_config('checkit.test.revoked_invite_metadata',jsonb_build_object('team_invitation_plan',:'revoked_creation_plan'::jsonb->>'id','invited_by','80000000-0000-0000-0000-000000000010')::text,true);
select set_config('checkit.test.user','',true);
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data) values(''80000000-0000-0000-0000-000000000002'',''invite-revoked-after-authorization@example.test'',current_setting(''checkit.test.revoked_invite_metadata'')::jsonb)','42501');
select pg_temp.assert_true(not exists(select 1 from auth.users where id='80000000-0000-0000-0000-000000000002') and not exists(select 1 from public.profile where id='80000000-0000-0000-0000-000000000002'),'Revoked permission leaves no partial invited account');
update checkit_private.team_roles set permissions=array['analytics.read','team.users.invite'] where id=(:'invite_delegate'::jsonb->>'id')::uuid;
select set_config('checkit.test.user','80000000-0000-0000-0000-000000000010',true);
-- The same recipient/actor/institution budgets still apply to delegates.
update checkit_private.team_invitation_requests set created_at=clock_timestamp()-interval '2 days' where actor_id='80000000-0000-0000-0000-000000000010';
set local role authenticated;
select set_config('checkit.test.invite_reader_role',:'invite_reader'::jsonb->>'id',true);
do $$ declare n integer;begin for n in 1..30 loop
 perform public.reserve_team_invitation('delegate-budget-'||n||'@example.test','field_operator','a','all','[]','{}',null,current_setting('checkit.test.invite_reader_role')::uuid);
end loop;end $$;
select pg_temp.expect_error(format('select public.reserve_team_invitation(''delegate-budget-over@example.test'',''field_operator'',''a'',''all'',''[]'',''{}'',null,%L)',:'invite_reader'::jsonb->>'id'),'P0429');
reset role;
update checkit_private.team_invitation_requests set created_at=clock_timestamp()-interval '2 days' where actor_id='80000000-0000-0000-0000-000000000010';
-- Revocation prevents both new invitations and service-only consumption.
update checkit_private.team_roles set permissions=array['analytics.read'] where id=(:'invite_delegate'::jsonb->>'id')::uuid;
set local role authenticated;
select pg_temp.expect_error(format('select public.reserve_team_invitation(''delegate-revoked@example.test'',''field_operator'',''a'',''all'',''[]'',''{}'',null,%L)',:'invite_reader'::jsonb->>'id'),'42501');
reset role;
select pg_temp.expect_error('select public.authorize_invitation_delivery(''80000000-0000-0000-0000-000000000010'',''80000000-0000-0000-0000-000000000001'')','42501');
reset role;
-- Role managers without invitation permission cannot grant it to someone else.
update checkit_private.team_roles set permissions=array['analytics.read','team.roles.manage'] where id=(:'invite_delegate'::jsonb->>'id')::uuid;
set local role authenticated;
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Unauthorized invitation grant'',array[''analytics.read'',''team.users.invite''],null)','42501');
reset role;
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.assert_invitation_plan(checkit_private.team_invitation_requests)','EXECUTE') and not has_function_privilege('anon','checkit_private.invitation_role_allowed(uuid,text,text,uuid)','EXECUTE'),'Internal authority helpers are not client endpoints');
rollback;
