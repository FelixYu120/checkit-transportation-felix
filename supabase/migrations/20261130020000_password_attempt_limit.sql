-- Activate the password-verification Auth hook separately after testing this migration.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create schema if not exists checkit_accounts_private;
create table checkit_accounts_private.password_attempt_limits (
  user_id uuid primary key references auth.users(id) on delete cascade,
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 5),
  window_started_at timestamptz not null default clock_timestamp(),
  locked_until timestamptz
);
alter table checkit_accounts_private.password_attempt_limits enable row level security;
revoke all on checkit_accounts_private.password_attempt_limits from public, anon, authenticated, service_role;
grant usage on schema checkit_accounts_private to supabase_auth_admin;
grant select, insert, update on checkit_accounts_private.password_attempt_limits to supabase_auth_admin;
create policy password_attempts_auth_only on checkit_accounts_private.password_attempt_limits
  for all to supabase_auth_admin using (true) with check (true);

-- Invoker privileges: only Auth may supply the trusted password-verification result.
create function public.checkit_password_verification_attempt(event jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  subject uuid := (event->>'user_id')::uuid;
  attempt checkit_accounts_private.password_attempt_limits;
  checked_at timestamptz;
  remaining_seconds integer;
begin
  if subject is null or jsonb_typeof(event->'valid') is distinct from 'boolean' then
    raise exception 'Invalid password verification event.';
  end if;

  insert into checkit_accounts_private.password_attempt_limits(user_id)
    values (subject) on conflict (user_id) do nothing;
  select * into strict attempt from checkit_accounts_private.password_attempt_limits
    where user_id = subject for update;
  -- Read the clock after acquiring the lock so concurrent requests use the current state.
  checked_at := clock_timestamp();

  if attempt.locked_until > checked_at then
    remaining_seconds := greatest(1, ceil(extract(epoch from attempt.locked_until - checked_at))::integer);
    return jsonb_build_object('decision', 'reject', 'should_logout_user', false,
      'message', format('Too many failed sign-in attempts. Try again in %s seconds.', remaining_seconds));
  end if;

  if (event->>'valid')::boolean then
    update checkit_accounts_private.password_attempt_limits set
      failed_attempts = 0, window_started_at = checked_at, locked_until = null
      where user_id = subject;
    return jsonb_build_object('decision', 'continue');
  end if;

  if attempt.failed_attempts = 0 or attempt.locked_until is not null
    or attempt.window_started_at <= checked_at - interval '15 minutes' then
    attempt.failed_attempts := 0;
    attempt.window_started_at := checked_at;
  end if;
  attempt.failed_attempts := attempt.failed_attempts + 1;
  attempt.locked_until := case when attempt.failed_attempts >= 5 then checked_at + interval '15 minutes' else null end;
  update checkit_accounts_private.password_attempt_limits set
    failed_attempts = attempt.failed_attempts,
    window_started_at = attempt.window_started_at,
    locked_until = attempt.locked_until
    where user_id = subject;

  if attempt.locked_until is not null then
    -- A rejection denies this sign-in without revoking any existing sessions.
    return jsonb_build_object('decision', 'reject', 'should_logout_user', false,
      'message', 'Too many failed sign-in attempts. Try again in 900 seconds.');
  end if;
  return jsonb_build_object('decision', 'continue');
end;
$$;
revoke all on function public.checkit_password_verification_attempt(jsonb) from public, anon, authenticated, service_role;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.checkit_password_verification_attempt(jsonb) to supabase_auth_admin;

comment on function public.checkit_password_verification_attempt(jsonb) is
  'Auth-only hook: five wrong passwords in a 15-minute window cause a fixed 15-minute cooldown.';
commit;
