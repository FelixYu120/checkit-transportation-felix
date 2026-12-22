create function pg_temp.assert_true(value boolean, message text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception '%', message; end if; end $$;
create function pg_temp.expect_error(statement text, expected text) returns void language plpgsql as $$
begin
  begin execute statement;
  exception when others then
    if sqlstate = expected then return; end if;
    raise;
  end;
  raise exception 'Expected SQLSTATE % for %', expected, statement;
end $$;

select set_config('checkit.test.ready', 'true', true);
set local role authenticated;
-- auth.jwt() in the base fixture falsely claims system admin for every subject.
do $$ declare subject text; begin
  foreach subject in array array[
    '00000000-0000-0000-0000-000000000002',
    '00000000-0000-0000-0000-000000000003',
    '00000000-0000-0000-0000-000000000004',
    '00000000-0000-0000-0000-000000000005',
    '00000000-0000-0000-0000-000000000006',
    '00000000-0000-0000-0000-000000000007',
    '00000000-0000-0000-0000-000000000008',
    '00000000-0000-0000-0000-000000000009',
    '00000000-0000-0000-0000-000000000099', ''
  ] loop
    perform set_config('checkit.test.user', subject, true);
    perform pg_temp.expect_error($q$select public.create_system_admin_institute('Unauthorized', 'unauthorized')$q$, '42501');
  end loop;
end $$;

select set_config('checkit.test.user', '00000000-0000-0000-0000-000000000001', true);
select set_config('checkit.test.ready', 'false', true);
select pg_temp.expect_error($q$select public.create_system_admin_institute('Not ready', 'not-ready')$q$, '42501');
select set_config('checkit.test.ready', 'true', true);

do $$ declare invalid text; begin
  foreach invalid in array array[null, '', 'x', '9campus', '-campus', 'campus-', 'campus--a', 'campus_a', 'two words', repeat('a', 51), 'rvbd290f', 'RVBD290F'] loop
    perform pg_temp.expect_error(format('select public.create_system_admin_institute(%L, %L)', 'Campus', invalid), '22023');
  end loop;
  foreach invalid in array array[null, '', '  ', 'x', repeat('x', 151)] loop
    perform pg_temp.expect_error(format('select public.create_system_admin_institute(%L, %L)', invalid, 'valid-campus'), '22023');
  end loop;
end $$;

select pg_temp.assert_true(
  public.create_system_admin_institute(E'  Acme\t University  ', '  ACME-UNIVERSITY  ')
    = '{"institute_id":"acme-university","full_name":"Acme University"}'::jsonb,
  'Creation must return the normalized, persisted organization'
);
select pg_temp.assert_true((select full_name = 'Acme University' from public.institutes where institute_id = 'acme-university'), 'Organization was not persisted');
select pg_temp.assert_true(exists(select 1 from jsonb_array_elements(public.checkit_admin_institutes()) i where i->>'institute_id' = 'acme-university' and (i->>'area_count')::int = 0 and (i->>'location_count')::int = 0), 'New organization is missing from the existing directory');
select pg_temp.expect_error($q$select public.create_system_admin_institute('Replacement name', 'ACME-UNIVERSITY')$q$, '23505');
select pg_temp.expect_error($q$select public.create_system_admin_institute('Replacement name', 'a')$q$, '22023');
select pg_temp.assert_true((select full_name = 'Acme University' from public.institutes where institute_id = 'acme-university'), 'Duplicate creation overwrote an existing organization');
reset role;
select pg_temp.assert_true((select full_name = 'Review' from public.institutes where institute_id = 'rvbd290f'), 'Reserved review workspace changed');
select pg_temp.assert_true((select count(*) = 9 from public.profile), 'Creation changed profiles');
select pg_temp.assert_true((select count(*) = 1 from public.profile where role = 'checkit_admin'), 'Creation promoted a profile');

-- Demotion is checked at the mutation, even after this actor created successfully.
update public.profile set role = 'admin', assigned_institute = 'a' where id = '00000000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.expect_error($q$select public.create_system_admin_institute('After demotion', 'after-demotion')$q$, '42501');
reset role;

set local role anon;
select pg_temp.expect_error($q$select public.create_system_admin_institute('Anonymous', 'anonymous')$q$, '42501');
reset role;
set local role service_role;
select pg_temp.expect_error($q$select public.create_system_admin_institute('Service call', 'service-call')$q$, '42501');
reset role;
select pg_temp.assert_true((select count(*) = 5 from public.institutes), 'Rejected calls left unexpected organizations behind');
rollback;
