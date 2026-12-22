-- Login must be able to distinguish MFA, suspension and archive states.
-- These two authenticated RPCs return only the current account's status;
-- allowing them through the pre-request hook grants no portal/data access.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create or replace function public.checkit_mfa_pre_request()
returns void language plpgsql stable security definer set search_path='' as $$
declare path text:=current_setting('request.path',true); method text:=current_setting('request.method',true);
begin
  if auth.jwt()->>'role' is distinct from 'authenticated' or public.mfa_access_allowed() then return; end if;
  if path in ('/rpc/mfa_access_status','/rpc/confirm_my_mfa_enrollment','/rpc/require_mfa','/rpc/invitation_setup_status','/rpc/password_reset_status','/rpc/portal_account_ready',
    '/rpc/portal_member_access_status','/rpc/portal_organization_access_status') then return; end if;
  if path='/profile' and (method in ('GET','HEAD') or public.mfa_profile_setup_allowed(auth.uid())) then return; end if;
  raise exception 'Authenticator verification required.' using errcode='42501';
end $$;
-- CREATE OR REPLACE preserves the hook's OID, owner and execution grants.
notify pgrst,'reload schema';
commit;
