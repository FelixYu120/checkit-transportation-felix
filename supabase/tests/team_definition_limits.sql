reset role;
select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.mfa','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
-- Age only synthetic fixture audits, isolating this test's rate window.
update checkit_private.team_role_audit set created_at=clock_timestamp()-interval '1 day';
update checkit_private.team_group_audit set created_at=clock_timestamp()-interval '1 day';
set local role authenticated;
select public.save_team_role(null,'a','Quota Free Role',array['analytics.read'],null) as quota_role \gset
select public.save_team_group(null,'a','Quota Free Group','selected',current_setting('checkit.test.library')::jsonb,null) as quota_group \gset
select public.save_team_group((:'quota_group'::jsonb->>'id')::uuid,'a','Quota Group Edited','selected',current_setting('checkit.test.library')::jsonb,1);
reset role;
insert into checkit_private.team_roles(institute_id,name,permissions)
 select 'a','Capacity Role '||n,array['analytics.read'] from generate_series(1,50-(select count(*)::int from checkit_private.team_roles where institute_id='a' and archived_at is null)) n;
insert into checkit_private.team_groups(institute_id,name,access_mode,locations)
 select 'a','Capacity Group '||n,'all','[]' from generate_series(1,100-(select count(*)::int from checkit_private.team_groups where institute_id='a' and archived_at is null)) n;
set local role authenticated;
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Over role cap'',array[''analytics.read''],null)','P0429');
select pg_temp.expect_error('select public.save_team_group(null,''a'',''Over group cap'',''all'',''[]'',null)','P0429');
select public.delete_team_role((:'quota_role'::jsonb->>'id')::uuid,1,null);
select public.archive_team_group((:'quota_group'::jsonb->>'id')::uuid,2);
select public.save_team_role(null,'a','After Role Removal',array['analytics.read'],null);
select public.save_team_group(null,'a','After Group Removal','all','[]',null);
reset role;
delete from checkit_private.team_roles where name like 'Capacity Role %';
delete from checkit_private.team_groups where name like 'Capacity Group %';
update checkit_private.team_role_audit set created_at=clock_timestamp()-interval '1 day';
update checkit_private.team_group_audit set created_at=clock_timestamp()-interval '1 day';
set local role authenticated;
do $$ declare item jsonb; n integer; begin
 for n in 1..5 loop
  item:=public.save_team_role(null,'a','Rate Role '||n,array['analytics.read'],null);
  if n=1 then perform set_config('checkit.test.rate_role',item->>'id',true); end if;
  item:=public.save_team_group(null,'a','Rate Group '||n,'all','[]',null);
  if n=1 then perform set_config('checkit.test.rate_group',item->>'id',true); end if;
 end loop;
end $$;
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Rate denied role'',array[''analytics.read''],null)','P0429');
select pg_temp.expect_error('select public.save_team_group(null,''a'',''Rate denied group'',''all'',''[]'',null)','P0429');
select public.save_team_role(current_setting('checkit.test.rate_role')::uuid,'a','Edited within creation limit',array['analytics.read'],1);
do $$ declare version integer; begin
 for version in 2..20 loop
  perform public.save_team_role(current_setting('checkit.test.rate_role')::uuid,'a','Repeated edit',array['analytics.read'],version);
 end loop;
end $$;
select pg_temp.expect_error(format('select public.save_team_role(%L,''a'',''Mutation denied'',array[''analytics.read''],21)',current_setting('checkit.test.rate_role')),'P0429');
select pg_temp.expect_error(format('select public.delete_team_role(%L,21,null)',current_setting('checkit.test.rate_role')),'P0429');
select pg_temp.expect_error(format('select public.archive_team_role(%L,21)',current_setting('checkit.test.rate_role')),'P0429');
select pg_temp.expect_error(format('select public.archive_team_group(%L,1)',current_setting('checkit.test.rate_group')),'P0429');
reset role;
update checkit_private.team_role_audit set created_at=clock_timestamp()-interval '2 minutes' where created_at>clock_timestamp()-interval '1 minute';
update checkit_private.team_group_audit set created_at=clock_timestamp()-interval '2 minutes' where created_at>clock_timestamp()-interval '1 minute';
insert into checkit_private.team_role_audit(actor_id,action,after_state)
 select '00000000-0000-0000-0000-000000000090','create_role','{"institute_id":"a"}'::jsonb
 from generate_series(1,50-(select count(*)::int from (
  select id from checkit_private.team_role_audit where action='create_role' and after_state->>'institute_id'='a' and created_at>clock_timestamp()-interval '1 hour'
  union all select id from checkit_private.team_group_audit where action='create_group' and after_state->>'institute_id'='a' and created_at>clock_timestamp()-interval '1 hour') recent));
set local role authenticated;
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Institution denied role'',array[''analytics.read''],null)','P0429');
select pg_temp.expect_error('select public.save_team_group(null,''a'',''Institution denied group'',''all'',''[]'',null)','P0429');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000003',true);
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Viewer denied'',array[''analytics.read''],null)','42501');
select pg_temp.expect_error('select public.save_team_group(null,''a'',''Viewer denied group'',''all'',''[]'',null)','42501');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
select pg_temp.expect_error('select public.save_team_role(null,''b'',''Foreign denied'',array[''analytics.read''],null)','42501');
select pg_temp.expect_error('select public.save_team_group(null,''b'',''Foreign denied group'',''all'',''[]'',null)','42501');
select set_config('checkit.test.ready','false',true);
select pg_temp.expect_error('select public.save_team_role(null,''a'',''Unready denied'',array[''analytics.read''],null)','42501');
reset role;
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.save_team_role_before_definition_limits(uuid,text,text,text[],integer)','execute'),'Original role entry point cannot bypass limits');
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.save_team_group_before_definition_limits(uuid,text,text,text,jsonb,integer)','execute'),'Original group entry point cannot bypass limits');
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_private.archive_team_role_before_definition_limits(uuid,integer)','execute'),'Legacy archive cannot bypass mutation limits');
select pg_temp.assert_true(not has_function_privilege('anon','public.save_team_role(uuid,text,text,text[],integer)','execute'),'Anonymous creation remains denied');
select pg_temp.assert_true(not exists(select 1 from checkit_private.team_roles where name in ('Over role cap','Rate denied role','Institution denied role','Viewer denied','Foreign denied','Unready denied')),'Rejected creation leaves no role definitions');
select pg_temp.assert_true(not exists(select 1 from checkit_private.team_groups where name in ('Over group cap','Rate denied group','Institution denied group','Viewer denied group','Foreign denied group')),'Rejected creation leaves no group definitions');
rollback;
