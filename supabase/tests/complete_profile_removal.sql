-- Test as the owner too: a trusted old profile-only endpoint must not orphan Auth.
select pg_temp.expect_error('delete from public.profile where id=''60000000-0000-0000-0000-000000000001''','42501');
select pg_temp.assert_true(exists(select 1 from auth.users where id='60000000-0000-0000-0000-000000000001') and exists(select 1 from public.profile where id='60000000-0000-0000-0000-000000000001'),'Rejected profile-only removal preserves both identity and profile');
delete from auth.users where id='60000000-0000-0000-0000-000000000001';
select pg_temp.assert_true(not exists(select 1 from auth.users where id='60000000-0000-0000-0000-000000000001') and not exists(select 1 from public.profile where id='60000000-0000-0000-0000-000000000001'),'The authorized Auth removal path still cascades to the profile');
select pg_temp.assert_true(not has_function_privilege('authenticated','checkit_accounts_private.require_complete_account_removal()','EXECUTE'),'The removal guard is not a new client entry point');
rollback;
