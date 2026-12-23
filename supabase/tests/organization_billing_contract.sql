
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select pg_temp.assert_true(public.system_admin_organization_details('a')->'commercial'='{}'::jsonb,'Existing records have no invented commercial data');
do $$ declare d jsonb; result jsonb; invalid jsonb; begin
 d:=public.system_admin_organization_details('a');
 result:=public.save_system_admin_organization_commercial('a',d->>'version',d->'contacts',d->>'onboarding_status','{"amount":"1234.50","currency":"USD","contract_status":"Signed","start_date":"2026-01-01","end_date":"2027-01-01"}');
 perform pg_temp.assert_true(result->'contacts'=d->'contacts' and result->>'version'=((d->>'version')::bigint+1)::text and result->'commercial'->>'amount'='1234.50','Commercial save preserves contacts and advances version once');
 begin
  perform public.save_system_admin_organization_commercial('a',d->>'version','[]','ready','{}');
  raise exception 'Stale commercial write accepted';
 exception when serialization_failure then null; end;
 for invalid in select value from jsonb_array_elements('[{"amount":"-1","currency":"USD"},{"amount":"1"},{"currency":"US"},{"billing_email":"bad"},{"contract_status":"Active"},{"start_date":"2026-02-30"},{"start_date":"2027-01-01","end_date":"2026-01-01"},{"unknown":"value"},{"amount":12},{"contract_notes":null}]') loop
  begin
   perform public.save_system_admin_organization_commercial('a',result->>'version','[]','ready',invalid);
   raise exception 'Invalid commercial write accepted: %',invalid;
  exception when invalid_parameter_value then null; end;
 end loop;
 perform pg_temp.assert_true(public.system_admin_organization_details('a')=result,'Rejected writes preserve all organization details');
 d:=public.save_system_admin_organization_details('a',result->>'version',result->'contacts',result->>'onboarding_status');
 perform pg_temp.assert_true(d->'commercial'=result->'commercial','Legacy contact saves preserve commercial details');
 result:=d;
 -- Clearing commercial fields is explicit and retains the shared metadata record.
 result:=public.save_system_admin_organization_commercial('a',result->>'version',result->'contacts',result->>'onboarding_status','{}');
 perform pg_temp.assert_true(result->'commercial'='{}'::jsonb,'Commercial fields can be cleared');
end $$;
reset role;
select pg_temp.assert_true((select count(*)=2 from checkit_private.admin_activity where action='organization_commercial_updated'),'Commercial changes audited');
select pg_temp.assert_true((select bool_and(details='{}'::jsonb) from checkit_private.admin_activity where action='organization_commercial_updated'),'Commercial activity does not expose notes or amounts');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
set local role authenticated;
select pg_temp.denied($q$select public.save_system_admin_organization_commercial('a','1','[]','ready','{}')$q$);
select pg_temp.denied($q$select * from checkit_private.organization_details$q$);
reset role;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000011',true);
set local role authenticated;
select pg_temp.denied($q$select public.save_system_admin_organization_commercial('a','1','[]','ready','{}')$q$);
reset role;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select set_config('checkit.test.ready','false',true);
set local role authenticated;
select pg_temp.denied($q$select public.save_system_admin_organization_commercial('a','1','[]','ready','{}')$q$);
reset role;
set local role anon;
select pg_temp.denied($q$select public.save_system_admin_organization_commercial('a','1','[]','ready','{}')$q$);
reset role;
rollback;
