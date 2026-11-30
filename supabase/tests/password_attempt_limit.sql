\set ON_ERROR_STOP on
-- Run only in the disposable database created by run_password_attempt_limit.py.
do $$ begin
  if current_database() <> 'checkit_password_limits_test' then
    raise exception 'Use the isolated checkit_password_limits_test database.';
  end if;
end $$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role supabase_auth_admin nologin;
create schema auth;
create table auth.users (id uuid primary key);
\i :migration_file
create function public.password_test_assert(ok boolean, message text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception '%', message; end if; end $$;
insert into auth.users values
  ('00000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-000000000002'),
  ('00000000-0000-0000-0000-000000000003');

select public.password_test_assert(not has_function_privilege(role_name,
  'public.checkit_password_verification_attempt(jsonb)', 'execute'), role_name || ' cannot forge password-verification results')
  from unnest(array['anon', 'authenticated', 'service_role']) as role_name;
select public.password_test_assert(not has_table_privilege(role_name,
  'checkit_accounts_private.password_attempt_limits', 'select,insert,update,delete'), role_name || ' cannot read or reset attempt counts')
  from unnest(array['anon', 'authenticated', 'service_role']) as role_name;

set role supabase_auth_admin;
do $$ declare result jsonb; before_lock timestamptz; after_lock timestamptz; begin
  for attempt in 1..4 loop
    result := public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000001","valid":false}');
    perform public.password_test_assert(result->>'decision' = 'continue', 'First four wrong passwords use the normal invalid-credentials response');
  end loop;
  result := public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000001","valid":false}');
  perform public.password_test_assert(result->>'decision' = 'reject', 'The fifth wrong password starts the cooldown');
  perform public.password_test_assert(result->>'message' = 'Too many failed sign-in attempts. Try again in 900 seconds.', 'The cooldown lasts 15 minutes');
  perform public.password_test_assert(result->>'should_logout_user' = 'false', 'Wrong passwords must not revoke existing sessions');
  select locked_until into before_lock from checkit_accounts_private.password_attempt_limits where user_id = '00000000-0000-0000-0000-000000000001';
  perform public.password_test_assert(before_lock between clock_timestamp() + interval '899 seconds' and clock_timestamp() + interval '901 seconds', 'Cooldown uses the database clock');
  result := public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000001","valid":true}');
  perform public.password_test_assert(result->>'decision' = 'reject', 'A correct password is also blocked until the cooldown ends');
  result := public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000001","valid":false}');
  select locked_until into after_lock from checkit_accounts_private.password_attempt_limits where user_id = '00000000-0000-0000-0000-000000000001';
  perform public.password_test_assert(before_lock = after_lock, 'Requests during cooldown cannot extend the lock');
  perform public.password_test_assert((select failed_attempts = 5 from checkit_accounts_private.password_attempt_limits where user_id = '00000000-0000-0000-0000-000000000001'), 'Requests during cooldown cannot increment the count');
  result := public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000002","valid":true}');
  perform public.password_test_assert(result->>'decision' = 'continue', 'Other accounts are independent');
end $$;
reset role;

-- Move stored timestamps rather than sleeping for real cooldowns.
update checkit_accounts_private.password_attempt_limits set locked_until = clock_timestamp() - interval '1 second'
  where user_id = '00000000-0000-0000-0000-000000000001';
set role supabase_auth_admin;
select public.password_test_assert(public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000001","valid":false}')->>'decision' = 'continue', 'An expired cooldown resets automatically');
select public.password_test_assert((select failed_attempts = 1 and locked_until is null from checkit_accounts_private.password_attempt_limits where user_id = '00000000-0000-0000-0000-000000000001'), 'The first attempt after cooldown starts a new window');
select public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000001","valid":false}');
select public.password_test_assert(public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000001","valid":true}')->>'decision' = 'continue', 'A correct password below the limit is allowed');
select public.password_test_assert((select failed_attempts = 0 and locked_until is null from checkit_accounts_private.password_attempt_limits where user_id = '00000000-0000-0000-0000-000000000001'), 'Successful password verification clears previous failures');
reset role;
update checkit_accounts_private.password_attempt_limits set failed_attempts = 4, window_started_at = clock_timestamp() - interval '15 minutes'
  where user_id = '00000000-0000-0000-0000-000000000001';
set role supabase_auth_admin;
select public.password_test_assert(public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000001","valid":false}')->>'decision' = 'continue', 'Old failures expire after 15 minutes');
select public.password_test_assert((select failed_attempts = 1 from checkit_accounts_private.password_attempt_limits where user_id = '00000000-0000-0000-0000-000000000001'), 'An expired failure window starts at one');
do $$ begin
  begin
    perform public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000001","valid":"true"}');
    raise exception 'A malformed event was accepted';
  exception when raise_exception then
    if sqlerrm <> 'Invalid password verification event.' then raise; end if;
  end;
end $$;
reset role;
delete from auth.users where id = '00000000-0000-0000-0000-000000000002';
select public.password_test_assert(not exists(select 1 from checkit_accounts_private.password_attempt_limits where user_id = '00000000-0000-0000-0000-000000000002'), 'Account removal deletes its attempt history');
\echo Password attempt limits and permission checks passed.
