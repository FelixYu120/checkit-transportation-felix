-- Preserve only deletion identity/time so a restore cannot silently reactivate
-- a removed account. This creates no accounts and deletes no production data.
begin;
set local lock_timeout='5s';
create table checkit_accounts_private.deleted_accounts (
  user_id uuid primary key,
  deleted_at timestamptz not null default now()
);
alter table checkit_accounts_private.deleted_accounts enable row level security;
revoke all on checkit_accounts_private.deleted_accounts from public,anon,authenticated;
grant usage on schema checkit_accounts_private to service_role;
grant select on checkit_accounts_private.deleted_accounts to service_role;
create function checkit_accounts_private.record_deleted_account()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into checkit_accounts_private.deleted_accounts(user_id) values(old.id)
    on conflict(user_id) do nothing;
  return old;
end $$;
revoke all on function checkit_accounts_private.record_deleted_account() from public,anon,authenticated;
create trigger checkit_record_deleted_account before delete on auth.users
  for each row execute function checkit_accounts_private.record_deleted_account();
commit;
