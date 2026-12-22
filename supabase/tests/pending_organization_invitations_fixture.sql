alter table auth.users add column encrypted_password text,add column email_confirmed_at timestamptz;
create table auth.sessions(id uuid primary key default gen_random_uuid(),user_id uuid,created_at timestamptz default clock_timestamp(),not_after timestamptz);
create table auth.mfa_amr_claims(session_id uuid,authentication_method text);
create table checkit_accounts_private.password_reset_setups(user_id uuid,used_at timestamptz);
create table checkit_accounts_private.invitation_setups(user_id uuid primary key references auth.users(id) on delete cascade,issued_at timestamptz not null,expires_at timestamptz not null,used_at timestamptz,delivery_recorded boolean not null default true);
create function checkit_accounts_private.active_setup_profile(subject_id uuid) returns boolean language sql stable security definer set search_path='' as $$ select exists(select 1 from public.profile where id=subject_id and (role='checkit_admin' or assigned_institute is not null)) $$;
insert into auth.users(id,raw_user_meta_data,encrypted_password,email_confirmed_at) select id,'{}','chosen',clock_timestamp() from public.profile;
insert into public.profile(id,role,assigned_institute,full_name,email) values
 ('00000000-0000-0000-0000-000000000013','field_operator','a','Pending Member','pending@example.test'),
 ('00000000-0000-0000-0000-000000000014','admin','a','Expired Admin','expired@example.test'),
 ('00000000-0000-0000-0000-000000000015','viewer','a','Joined Member','joined@example.test'),
 ('00000000-0000-0000-0000-000000000016','viewer','b','Other Member','other@example.test'),
 ('00000000-0000-0000-0000-000000000017','checkit_admin','a','Root Invite','staff@example.test'),
 ('00000000-0000-0000-0000-000000000018','viewer','a','Accepting Member','accepting@example.test');
insert into auth.users(id,raw_user_meta_data,encrypted_password,email_confirmed_at) select id,'{}','provider-random',clock_timestamp() from public.profile where id::text>'00000000-0000-0000-0000-000000000012';
insert into checkit_accounts_private.invitation_setups(user_id,issued_at,expires_at,used_at)
 select id,clock_timestamp()-interval '5 minutes',clock_timestamp()+interval '10 minutes',case when full_name='Joined Member' then clock_timestamp() end from public.profile where id::text>'00000000-0000-0000-0000-000000000012';
update checkit_accounts_private.invitation_setups set expires_at=clock_timestamp()-interval '1 minute' where user_id='00000000-0000-0000-0000-000000000014';
insert into auth.sessions(user_id) select id from public.profile where id::text>'00000000-0000-0000-0000-000000000012';
insert into auth.mfa_amr_claims select id,'invite' from auth.sessions;
insert into checkit_private.team_access values('00000000-0000-0000-0000-000000000013','a');
-- Model only the existing receipt's ticket renewal, behind the actual operations wrapper.
create or replace function checkit_private.record_invitation_delivery_before_admin_operations(actor_profile_id uuid,target_profile_id uuid,delivery_started_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$ begin
 update checkit_accounts_private.invitation_setups set issued_at=delivery_started_at,expires_at=delivery_started_at+interval '15 minutes',used_at=null where user_id=target_profile_id;
 return '{"setup_required":true}'::jsonb;end $$;
