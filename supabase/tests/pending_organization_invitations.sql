create function pg_temp.assert_true(value boolean,message text) returns void language plpgsql as $$ begin if value is distinct from true then raise exception '%',message;end if;end $$;
create function pg_temp.denied(statement text) returns void language plpgsql as $$ begin begin execute statement;exception when insufficient_privilege then return;end;raise exception 'Expected permission denial: %',statement;end $$;
select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
create temp table profile_before as select * from public.profile;
create temp table access_before as select * from checkit_private.team_access;
set local role authenticated;
create temp table original_invites as select public.system_admin_organization_invitations('a') as data;
select pg_temp.assert_true(jsonb_array_length(data)=3,'Only pending customer invitations in this organization') from original_invites;
select pg_temp.assert_true(exists(select 1 from jsonb_array_elements(data) e where e->>'email'='expired@example.test' and e->>'status'='expired'),'Expired invite state is authoritative') from original_invites;
select pg_temp.denied($q$select public.system_admin_organization_invitations('rvbd290f')$q$);
select pg_temp.denied($q$select public.revoke_system_admin_organization_invitation('a','00000000-0000-0000-0000-000000000016',now(),'other@example.test')$q$);
select public.revoke_system_admin_organization_invitation('a','00000000-0000-0000-0000-000000000013',(entry->>'invitation_sent_at')::timestamptz,'pending@example.test') from original_invites cross join lateral jsonb_array_elements(data) entry where entry->>'email'='pending@example.test';
select public.revoke_system_admin_organization_invitation('a','00000000-0000-0000-0000-000000000013',(entry->>'invitation_sent_at')::timestamptz,'pending@example.test') from original_invites cross join lateral jsonb_array_elements(data) entry where entry->>'email'='pending@example.test';
select pg_temp.assert_true(exists(select 1 from jsonb_array_elements(public.system_admin_organization_invitations('a')) e where e->>'email'='pending@example.test' and e->>'status'='revoked'),'Revoked invite state is visible');
reset role;
select pg_temp.assert_true((select count(*)=1 from checkit_private.admin_activity where action='invitation_revoked'),'Revocation retries do not duplicate history');
select pg_temp.assert_true(not checkit_accounts_private.password_setup_complete('00000000-0000-0000-0000-000000000013'),'Revoked signup cannot become password-ready');
select pg_temp.denied($q$update auth.users set encrypted_password='new-chosen-password' where id='00000000-0000-0000-0000-000000000013'$q$);
select pg_temp.assert_true(not exists((select * from public.profile except select * from profile_before) union all (select * from profile_before except select * from public.profile)),'Revocation leaves member roles, profile and institution unchanged');
select pg_temp.assert_true(not exists((select * from checkit_private.team_access except select * from access_before) union all (select * from access_before except select * from checkit_private.team_access)),'All location grants retained');
do $$ begin
 begin perform public.record_invitation_delivery('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000013',clock_timestamp()-interval '6 minutes');exception when serialization_failure then return;end;raise exception 'An in-flight pre-revocation email renewed the invite';end $$;
select public.record_invitation_delivery('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000013',clock_timestamp());
set local role authenticated;
select pg_temp.assert_true(exists(select 1 from jsonb_array_elements(public.system_admin_organization_invitations('a')) e where e->>'email'='pending@example.test' and e->>'status'='pending'),'Explicit new resend renews invitation without changing membership');
do $$ declare issued timestamptz;begin
 select (entry->>'invitation_sent_at')::timestamptz into issued from original_invites cross join lateral jsonb_array_elements(data) entry where entry->>'email'='pending@example.test';
 begin perform public.revoke_system_admin_organization_invitation('a','00000000-0000-0000-0000-000000000013',issued,'pending@example.test');exception when serialization_failure then return;end;raise exception 'Stale invite review revoked a newer invitation';end $$;
reset role;
-- Real provider password-setup guard marks a newly completed signup atomically.
update auth.users set encrypted_password='user-chosen' where id='00000000-0000-0000-0000-000000000018';
set local role authenticated;
do $$ declare issued timestamptz;begin
 select (entry->>'invitation_sent_at')::timestamptz into issued from original_invites cross join lateral jsonb_array_elements(data) entry where entry->>'email'='accepting@example.test';
 begin perform public.revoke_system_admin_organization_invitation('a','00000000-0000-0000-0000-000000000018',issued,'accepting@example.test');exception when serialization_failure then return;end;raise exception 'A completed signup was revoked';end $$;
reset role;
select pg_temp.assert_true((select encrypted_password='user-chosen' from auth.users where id='00000000-0000-0000-0000-000000000018'),'Accepted account remains intact');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
set local role authenticated;
select pg_temp.denied($q$select public.system_admin_organization_invitations('a')$q$);
reset role;
set local role anon;
select pg_temp.denied($q$select public.system_admin_organization_invitations('a')$q$);
select pg_temp.denied($q$select public.revoke_system_admin_organization_invitation('a','00000000-0000-0000-0000-000000000013',now(),'pending@example.test')$q$);
reset role;
rollback;
