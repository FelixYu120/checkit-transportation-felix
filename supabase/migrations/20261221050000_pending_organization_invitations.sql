-- Pending signup invitation controls; member roles and institution data stay intact.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create table checkit_accounts_private.invitation_revocations (
 user_id uuid primary key references auth.users(id) on delete cascade,
 issued_at timestamptz not null, revoked_at timestamptz not null default clock_timestamp(), revoked_by uuid not null
);
alter table checkit_accounts_private.invitation_revocations enable row level security;
revoke all on checkit_accounts_private.invitation_revocations from public,anon,authenticated,service_role;

create function public.system_admin_organization_invitations(target_institute text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform checkit_private.require_organization_removal_admin();
 if target_institute='rvbd290f' or not exists(select 1 from public.institutes where institute_id::text=target_institute) then
  raise exception 'Organization is unavailable.' using errcode='42501'; end if;
 return coalesce((select jsonb_agg(jsonb_build_object(
  'id',p.id,'full_name',p.full_name,'email',p.email,'role',p.role,'assigned_institute',p.assigned_institute,
  'suspended_at',p.suspended_at,'invitation_sent_at',t.issued_at,'invitation_expires_at',t.expires_at,
  'status',case when r.issued_at=t.issued_at then 'revoked' when t.expires_at<=clock_timestamp() then 'expired' else 'pending' end,
  'revoked_at',case when r.issued_at=t.issued_at then r.revoked_at end
 ) order by t.issued_at desc,p.id)
 from public.profile p join checkit_accounts_private.invitation_setups t on t.user_id=p.id
 left join checkit_accounts_private.invitation_revocations r on r.user_id=p.id
 where p.assigned_institute::text=target_institute and p.role<>'checkit_admin'
  and t.used_at is null and t.delivery_recorded and checkit_accounts_private.active_setup_profile(p.id)),'[]'::jsonb);
end $$;

create function public.revoke_system_admin_organization_invitation(target_institute text,target_profile_id uuid,expected_issued_at timestamptz,confirmation_email text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; member public.profile; ticket checkit_accounts_private.invitation_setups; previous checkit_accounts_private.invitation_revocations;
begin
 perform set_config('lock_timeout','3s',true);
 actor:=checkit_private.require_organization_removal_admin();
 if target_institute is null or target_institute='rvbd290f' or not exists(select 1 from public.institutes where institute_id::text=target_institute) then raise exception 'Organization is unavailable.' using errcode='42501';end if;
 perform 1 from public.profile where id=actor and role='checkit_admin' and suspended_at is null for share;
 if not found or target_profile_id=actor then raise exception 'Active System Admin access required.' using errcode='42501'; end if;
 -- Password setup uses the same Auth-user then setup-ticket lock order.
 perform 1 from auth.users where id=target_profile_id for update;
 if not found then raise exception 'Invitation changed. Reload it.' using errcode='40001'; end if;
 select * into member from public.profile where id=target_profile_id for share;
 if member.id is null or member.assigned_institute::text is distinct from target_institute or member.role='checkit_admin' or target_institute='rvbd290f' then
  raise exception 'Invitation is unavailable in this organization.' using errcode='42501'; end if;
 if confirmation_email is null or lower(btrim(confirmation_email)) is distinct from lower(member.email::text) then
  raise exception 'Type the invitation email to confirm.' using errcode='22023'; end if;
 select * into ticket from checkit_accounts_private.invitation_setups where user_id=target_profile_id for update;
 if ticket.user_id is null or ticket.used_at is not null or not ticket.delivery_recorded or ticket.issued_at is distinct from expected_issued_at
  or checkit_accounts_private.password_setup_complete(target_profile_id) then
  raise exception 'Invitation changed or signup is complete. Reload it.' using errcode='40001'; end if;
 select * into previous from checkit_accounts_private.invitation_revocations where user_id=target_profile_id;
 if previous.issued_at is distinct from ticket.issued_at then
  update checkit_accounts_private.invitation_setups set expires_at=least(expires_at,clock_timestamp()-interval '1 second') where user_id=target_profile_id;
  insert into checkit_accounts_private.invitation_revocations(user_id,issued_at,revoked_by)
   values(target_profile_id,ticket.issued_at,actor) on conflict(user_id) do update set issued_at=excluded.issued_at,revoked_at=clock_timestamp(),revoked_by=actor;
  perform checkit_private.append_admin_activity('invitation_revoked','member',target_profile_id::text,
   coalesce(nullif(member.full_name,''),member.email),target_institute,'{}',actor);
 end if;
 return jsonb_build_object('id',target_profile_id,'assigned_institute',target_institute,'invitation_sent_at',ticket.issued_at,'status','revoked');
end $$;
revoke all on function public.system_admin_organization_invitations(text),public.revoke_system_admin_organization_invitation(text,uuid,timestamptz,text) from public,anon,service_role;
grant execute on function public.system_admin_organization_invitations(text),public.revoke_system_admin_organization_invitation(text,uuid,timestamptz,text) to authenticated;

-- A delivery that began before revocation cannot silently renew that invitation.
do $$ declare definition text; replacement text; begin
 definition:=pg_get_functiondef('public.record_invitation_delivery(uuid,uuid,timestamptz)'::regprocedure);
 replacement:=replace(definition,'FUNCTION public.record_invitation_delivery(', 'FUNCTION checkit_accounts_private.record_delivery_before_pending_invites(');
 if definition=replacement then raise exception 'Review invitation delivery signature'; end if;
 execute replacement;
 revoke all on function checkit_accounts_private.record_delivery_before_pending_invites(uuid,uuid,timestamptz) from public,anon,authenticated,service_role;
end $$;
create or replace function public.record_invitation_delivery(actor_profile_id uuid,target_profile_id uuid,delivery_started_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform 1 from auth.users where id=target_profile_id for update;
 if exists(select 1 from checkit_accounts_private.invitation_revocations r where r.user_id=target_profile_id and delivery_started_at<=r.revoked_at) then
  raise exception 'This invitation was revoked. Send a new invitation.' using errcode='40001'; end if;
 return checkit_accounts_private.record_delivery_before_pending_invites(actor_profile_id,target_profile_id,delivery_started_at);
end $$;
notify pgrst,'reload schema';
commit;
