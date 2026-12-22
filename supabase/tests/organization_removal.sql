create function pg_temp.assert_true(value boolean,message text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception '%',message;end if;end $$;
create function pg_temp.expect_error(statement text,expected text) returns void language plpgsql as $$
begin
 begin execute statement;
 exception when others then if sqlstate=expected then return;end if;raise;end;
 raise exception 'Expected SQLSTATE % for %',expected,statement;
end $$;

select set_config('checkit.test.ready','true',true);
set local role authenticated;
do $$ declare subject text;begin
 foreach subject in array array[
  '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003',
  '00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000005',
  '00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000007',
  '00000000-0000-0000-0000-000000000008','00000000-0000-0000-0000-000000000009',
  '00000000-0000-0000-0000-000000000099',''
 ] loop
  perform set_config('checkit.test.user',subject,true);
  perform pg_temp.expect_error($q$select public.system_admin_institute_removal_status('org-delete')$q$,'42501');
  perform pg_temp.expect_error($q$select public.remove_system_admin_institute('org-delete','Organization to remove','anything')$q$,'42501');
 end loop;
end $$;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select set_config('checkit.test.ready','false',true);
select pg_temp.expect_error($q$select public.system_admin_institute_removal_status('org-delete')$q$,'42501');
select pg_temp.expect_error($q$select public.remove_system_admin_institute('org-delete','Organization to remove','anything')$q$,'42501');
select set_config('checkit.test.ready','true',true);
select pg_temp.expect_error($q$select public.system_admin_institute_removal_status('rvbd290f')$q$,'42501');
select pg_temp.expect_error($q$select public.remove_system_admin_institute('rvbd290f','Review','anything')$q$,'42501');
select pg_temp.expect_error($q$select public.system_admin_institute_removal_status('missing')$q$,'P0002');

do $$ declare review jsonb;begin
 review:=public.system_admin_institute_removal_status('org-delete');
 perform pg_temp.assert_true((review->>'can_remove')::boolean and review->'blockers'='[]','An unused default Viewer role should not prevent removal');
 perform pg_temp.expect_error(format('select public.remove_system_admin_institute(%L,%L,%L)','org-delete','organization to remove',review->>'version'),'22023');
 perform pg_temp.expect_error(format('select public.remove_system_admin_institute(%L,%L,%L)','org-delete','Organization to remove ',review->>'version'),'22023');
 perform pg_temp.expect_error(format('select public.remove_system_admin_institute(%L,%L,%L)','org-delete','Organization to remove',null),'40001');
 perform pg_temp.expect_error(format('select public.remove_system_admin_institute(%L,%L,%L)','org-delete','Organization to remove','old-version'),'40001');
end $$;
select pg_temp.expect_error($q$delete from public.institutes where institute_id='org-delete'$q$,'42501');
select pg_temp.expect_error($q$insert into checkit_private.organization_removal_authorizations values('fake','org-delete',auth.uid(),'Organization to remove')$q$,'42501');
select pg_temp.expect_error($q$select checkit_private.organization_removal_blockers('org-delete')$q$,'42501');

-- Every linked-data category blocks a correctly confirmed mutation too.
do $$ declare target text;review jsonb;begin
 foreach target in array array['a','org-members','org-devices','org-sensors','org-reports','org-scopes','org-invites','org-groups','org-roles','org-domains','org-access','org-assignments'] loop
  review:=public.system_admin_institute_removal_status(target);
  perform pg_temp.assert_true(not (review->>'can_remove')::boolean and jsonb_array_length(review->'blockers')>0,'Missing linked-data blocker for '||target);
  perform pg_temp.expect_error(format('select public.remove_system_admin_institute(%L,%L,%L)',target,review->>'confirmation_name',review->>'version'),'23503');
 end loop;
end $$;
reset role;

-- References added after the migration, under an unfamiliar FK column name,
-- are discovered automatically rather than silently cascaded away.
create schema future_business;
create table future_business.customers(id int primary key,customer text references public.institutes(institute_id) on delete cascade);
insert into future_business.customers values(1,'org-future');
set local role authenticated;
do $$ declare review jsonb;begin
 review:=public.system_admin_institute_removal_status('org-future');
 perform pg_temp.assert_true(not (review->>'can_remove')::boolean,'New foreign-key references must be protected');
 perform pg_temp.expect_error(format('select public.remove_system_admin_institute(%L,%L,%L)','org-future',review->>'confirmation_name',review->>'version'),'23503');
end $$;
reset role;

-- A preview cannot authorize a renamed/replaced organization or new data.
select set_config('checkit.test.old_version',public.system_admin_institute_removal_status('org-stale')->>'version',true);
update public.institutes set full_name='Updated name' where institute_id='org-stale';
set local role authenticated;
select pg_temp.expect_error(format('select public.remove_system_admin_institute(%L,%L,%L)','org-stale','Updated name',current_setting('checkit.test.old_version')),'40001');
reset role;
select set_config('checkit.test.race_version',public.system_admin_institute_removal_status('org-race')->>'version',true);
insert into public.devices values('new_device','org-race');
set local role authenticated;
select pg_temp.expect_error(format('select public.remove_system_admin_institute(%L,%L,%L)','org-race','New data',current_setting('checkit.test.race_version')),'23503');

-- Success consumes the transaction authorization and removes only the unused seed role.
do $$ declare review jsonb;result jsonb;begin
 review:=public.system_admin_institute_removal_status('org-delete');
 result:=public.remove_system_admin_institute('org-delete',review->>'confirmation_name',review->>'version');
 perform pg_temp.assert_true(result='{"institute_id":"org-delete","removed":true}'::jsonb,'Incorrect removal confirmation');
 perform pg_temp.expect_error(format('select public.remove_system_admin_institute(%L,%L,%L)','org-delete',review->>'confirmation_name',review->>'version'),'P0002');
end $$;
reset role;
select pg_temp.assert_true(not exists(select 1 from public.institutes where institute_id='org-delete'),'Organization still exists');
select pg_temp.assert_true(not exists(select 1 from checkit_private.team_roles where institute_id='org-delete'),'Unused seed role was orphaned');
select pg_temp.assert_true(not exists(select 1 from checkit_private.organization_removal_authorizations),'Authorization was not consumed');
select pg_temp.assert_true((select count(*)=1 from checkit_private.organization_removal_audit where institute_id='org-delete' and actor_id='00000000-0000-0000-0000-000000000001' and organization_snapshot->>'full_name'='Organization to remove'),'Missing audit record');
select pg_temp.assert_true((select count(*)=10 from public.profile),'Removal changed member accounts');
select pg_temp.assert_true(exists(select 1 from public.sensors where sensor_id='protected_sensor'),'A sensor was cascaded away');
select pg_temp.assert_true(exists(select 1 from future_business.customers where id=1),'New foreign-key data was removed');
select pg_temp.assert_true(exists(select 1 from public.saved_reports where id=1),'Reports were removed');
select pg_temp.expect_error($q$delete from public.institutes where institute_id='empty'$q$,'42501');

update public.profile set role='admin',assigned_institute='a' where id='00000000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.expect_error($q$select public.system_admin_institute_removal_status('empty')$q$,'42501');
select pg_temp.expect_error($q$select public.remove_system_admin_institute('empty','Empty','anything')$q$,'42501');
reset role;
set local role anon;
select pg_temp.expect_error($q$select public.system_admin_institute_removal_status('empty')$q$,'42501');
select pg_temp.expect_error($q$select public.remove_system_admin_institute('empty','Empty','anything')$q$,'42501');
reset role;
set local role service_role;
select pg_temp.expect_error($q$select public.remove_system_admin_institute('empty','Empty','anything')$q$,'42501');
reset role;
rollback;
