-- Apply once after shared Field Teams access.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:complete-profile-removal',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261202040000') then raise exception 'Install shared Field Teams access first.';end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261202050000') then raise exception 'Complete profile removal protection is already installed.';end if;
 if not exists(select 1 from pg_constraint where conrelid='public.profile'::regclass and confrelid='auth.users'::regclass and contype='f' and confdeltype='c') then raise exception 'Review the Auth/profile deletion cascade.';end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='30s';
create function checkit_accounts_private.require_complete_account_removal()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from auth.users where id=old.id) then
  raise exception 'Use Remove in Teams to delete the account and profile together.' using errcode='42501';end if;
 return old;
end $$;
revoke all on function checkit_accounts_private.require_complete_account_removal() from public,anon,authenticated;
-- Auth deletion removes the parent first; its existing CASCADE/profile cleanup
-- then passes this guard. Normal preparation, file cleanup and company-record
-- transfer still run through the existing authorized removal protocol.
create trigger aaa_require_complete_account_removal before delete on public.profile
 for each row execute function checkit_accounts_private.require_complete_account_removal();
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261202050000','complete_profile_removal',array[$source$-- A profile-only delete must never leave a sign-in identity behind.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create function checkit_accounts_private.require_complete_account_removal()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from auth.users where id=old.id) then
  raise exception 'Use Remove in Teams to delete the account and profile together.' using errcode='42501';end if;
 return old;
end $$;
revoke all on function checkit_accounts_private.require_complete_account_removal() from public,anon,authenticated;
-- Auth deletion removes the parent first; its existing CASCADE/profile cleanup
-- then passes this guard. Normal preparation, file cleanup and company-record
-- transfer still run through the existing authorized removal protocol.
create trigger aaa_require_complete_account_removal before delete on public.profile
 for each row execute function checkit_accounts_private.require_complete_account_removal();
notify pgrst,'reload schema';
commit;
$source$]);
commit;
