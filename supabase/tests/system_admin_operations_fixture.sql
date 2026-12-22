update public.profile set assigned_institute='a' where id='00000000-0000-0000-0000-000000000001';
alter table public.profile add column full_name text,add column email text;
update public.profile set full_name=case id::text when '00000000-0000-0000-0000-000000000001' then 'Root' when '00000000-0000-0000-0000-000000000002' then 'Alice Admin' else 'Member' end,email=id::text||'@example.test';
alter table checkit_private.team_invitation_requests add column actor_id uuid;
create table auth.users(id uuid primary key,raw_user_meta_data jsonb);
create table auth.audit_log_entries(id uuid primary key default gen_random_uuid(),created_at timestamptz not null default clock_timestamp(),payload json);
create schema checkit_accounts_private;
create function public.record_invitation_delivery(actor_profile_id uuid,target_profile_id uuid,delivery_started_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
begin if not exists(select 1 from public.profile where id=actor_profile_id and role='checkit_admin') then raise exception 'denied' using errcode='42501';end if;return '{"setup_required":true}'::jsonb;end $$;
revoke all on function public.record_invitation_delivery(uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.record_invitation_delivery(uuid,uuid,timestamptz) to service_role;
insert into public.profile(id,role,assigned_institute,full_name,email) values('00000000-0000-0000-0000-000000000011','checkit_admin',null,'Second Root','root2@example.test');
insert into auth.audit_log_entries(id,created_at,payload) values
 ('a0000000-0000-0000-0000-000000000001','2026-12-01T00:00:00Z','{"action":"login","actor_id":"00000000-0000-0000-0000-000000000002","actor_username":"alice@example.test","secret":"must never be exposed"}'),
 ('a0000000-0000-0000-0000-000000000002','2026-12-01T00:00:00Z','{"action":"login","actor_id":"00000000-0000-0000-0000-000000000009","actor_username":"review@example.test"}');

create function checkit_private.team_permissions(subject uuid) returns text[] language sql stable security definer set search_path='' as $$ select array['analytics.read','team.users.invite']::text[] $$;
create function checkit_private.team_unrestricted(subject uuid) returns boolean language sql stable security definer set search_path='' as $$ select true $$;
alter table public.devices add column radar_id text;

insert into checkit_private.team_access values('00000000-0000-0000-0000-000000000002','a');

create function public.authorize_invitation_delivery(actor_profile_id uuid,target_profile_id uuid default null) returns jsonb language sql security definer set search_path='' as $$ select '{}'::jsonb $$;
create function public.authorize_invitation_delivery(actor_profile_id uuid,target_profile_id uuid,invitation_plan_id uuid) returns jsonb language sql security definer set search_path='' as $$ select '{}'::jsonb $$;
revoke all on function public.authorize_invitation_delivery(uuid,uuid),public.authorize_invitation_delivery(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.authorize_invitation_delivery(uuid,uuid),public.authorize_invitation_delivery(uuid,uuid,uuid) to service_role;
