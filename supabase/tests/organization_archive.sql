create function pg_temp.assert_true(value boolean,message text) returns void language plpgsql as $$ begin
 if value is distinct from true then raise exception '%',message; end if; end $$;
create function pg_temp.denied(statement text) returns void language plpgsql as $$ begin
 begin execute statement; exception when insufficient_privilege then return; end;
 raise exception 'Expected permission denial: %',statement; end $$;
update public.profile set assigned_institute='a' where id='00000000-0000-0000-0000-000000000001';
select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select pg_temp.assert_true(public.portal_account_ready(),'Active system admin ready');
select pg_temp.denied($q$update public.institutes set archived_at=now(),archived_by=auth.uid() where institute_id='a'$q$);
select pg_temp.denied($q$insert into public.institutes(institute_id,full_name,archived_at,archived_by) values('bad','Bad',now(),auth.uid())$q$);
select pg_temp.denied($q$select public.system_admin_institute_lifecycle_status('rvbd290f')$q$);
create temp table reviewed as select public.system_admin_institute_lifecycle_status('a') as data;
select public.set_system_admin_institute_archived('a',data->>'confirmation_name',data->>'version',true) from reviewed;
select pg_temp.assert_true(public.portal_account_ready(),'System admin remains ready in archived home organization');
select pg_temp.assert_true(not public.checkit_review_institute_visible('a'),'Archived location hidden even from normal system-admin analytics');
select pg_temp.assert_true(exists(select 1 from jsonb_array_elements(public.system_admin_organization_directory()) x where x->>'institute_id'='a' and x->>'archived_at' is not null),'Management directory retains archive metadata');
do $$ begin
 begin perform public.set_system_admin_institute_archived('a','First',(select data->>'version' from reviewed),false);
 exception when serialization_failure then return; end;
 raise exception 'Stale review accepted';end $$;
reset role;
select pg_temp.assert_true((select count(*)=1 from checkit_private.organization_lifecycle_audit where subject_id='a'),'Archive recorded');
select pg_temp.assert_true(not exists(select 1 from checkit_private.organization_lifecycle_authorizations),'One-use authorization consumed');
select pg_temp.denied($q$insert into checkit_private.team_invitation_requests(institute_id) values('a')$q$);
select pg_temp.denied($q$update public.profile set assigned_institute='a' where id='00000000-0000-0000-0000-000000000010'$q$);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
set local role authenticated;
select pg_temp.assert_true(not public.portal_account_ready(),'Existing ordinary session loses readiness');
select pg_temp.assert_true(not public.mfa_access_allowed(),'MFA-only endpoints deny archived actor');
select pg_temp.assert_true((public.portal_organization_access_status()->>'archived')::boolean,'Self-only archive feedback');
select pg_temp.assert_true(not exists(select 1 from public.institutes),'Archived member cannot read directory');
\if :platform_occupancy
select pg_temp.assert_true(not exists(select 1 from public.rooms),'Archived member cannot read rooms');
\endif
\if :platform_traffic
select pg_temp.assert_true(not exists(select 1 from public.sensors),'Archived member cannot read sensors');
\endif
\if :platform_occupancy
select pg_temp.assert_true(not exists(select 1 from public.room_history),'Archived member cannot read retained history');
\else
select pg_temp.assert_true(not exists(select 1 from public.traffic_passages),'Archived member cannot read retained history');
\endif
select pg_temp.denied($q$select public.system_admin_institute_lifecycle_status('a')$q$);
select pg_temp.denied($q$select checkit_private.portal_account_ready_before_organization_archive()$q$);
reset role;
set local role anon;
select pg_temp.assert_true(not exists(select 1 from public.institutes where institute_id='a'),'Public directory hides archive');
select pg_temp.denied($q$select public.system_admin_organization_directory()$q$);
reset role;
set local role service_role;
select pg_temp.assert_true(exists(select 1 from public.rooms),'Ingestion service retains data access');
reset role;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select public.set_system_admin_institute_archived('a',d->>'confirmation_name',d->>'version',false)
 from (select public.system_admin_institute_lifecycle_status('a') d) x;
reset role;
select pg_temp.assert_true((select count(*)=2 from checkit_private.organization_lifecycle_audit where subject_id='a'),'Restore recorded');
select pg_temp.assert_true((select role='admin' and assigned_institute='a' from public.profile where id='00000000-0000-0000-0000-000000000002'),'Restore preserves canonical role and membership');
select pg_temp.assert_true((select count(*)=3 from public.rooms),'Company data retained');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
set local role authenticated;
select pg_temp.assert_true(public.portal_account_ready(),'Restored existing session can resume');
select pg_temp.assert_true(exists(select 1 from public.rooms),'Restored scope visible');
reset role;
select pg_temp.assert_true(not exists(select 1 from original_access_oids before join pg_proc after on before.proname=after.proname join pg_namespace n on n.oid=after.pronamespace and n.nspname='public' where before.oid<>after.oid),'Existing policy function OIDs retained');
select set_config('checkit.test.mfa','false',true);
select pg_temp.assert_true(not public.portal_account_ready(),'Original MFA requirement remains after restore');
select pg_temp.assert_true(not public.mfa_access_allowed(),'MFA snapshot retains verification rule');
select set_config('checkit.test.ready','false',true);
select pg_temp.assert_true(not public.portal_account_ready(),'Original password/setup requirement remains');
rollback;
