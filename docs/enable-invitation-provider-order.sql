-- Apply only the invitation provider-order repair; no account rows are changed.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:invitation-provider-order',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261202030000') then raise exception 'Install invitation profile preparation first.';end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261202060000') then raise exception 'Invitation provider-order repair is already installed.';end if;
 if not exists(select 1 from pg_trigger where tgrelid='public.profile'::regclass and tgname='aaa_prepare_invited_profile' and tgenabled='O') then raise exception 'Review invitation profile trigger.';end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='30s';
create or replace function checkit_private.prepare_invited_profile()
returns trigger language plpgsql security definer set search_path='' as $$
declare person auth.users; plan checkit_private.team_invitation_requests;
begin
 if exists(select 1 from public.profile where id=new.id) then return new;end if;
 select * into person from auth.users where id=new.id;
 if person.raw_user_meta_data->>'team_invitation_plan' is null then return new;end if;
 select * into plan from checkit_private.team_invitation_requests
  where id::text=person.raw_user_meta_data->>'team_invitation_plan' for share;
 if plan.id is null or plan.authorized_at is null
  or plan.created_at<clock_timestamp()-interval '15 minutes'
  or plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(person.email)),'UTF8')),'hex')
  or plan.actor_id::text is distinct from person.raw_user_meta_data->>'invited_by'
  or plan.invited_role is null then
  raise exception 'Invitation access could not be verified.' using errcode='42501';end if;
 perform public.authorize_invitation_delivery(plan.actor_id,null);
 new.role:=plan.invited_role;
 new.assigned_institute:=plan.institute_id;
 return new;
end $$;
revoke all on function checkit_private.prepare_invited_profile() from public,anon,authenticated;

create function checkit_private.validate_provider_invitation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.raw_user_meta_data->>'team_invitation_plan' is null then return new;end if;
 -- Read the final row: NEW is the original INSERT image, before sendInvite.
 if exists(select 1 from auth.users where id=new.id and invited_at is null) then
  raise exception 'Invitation access could not be verified.' using errcode='42501';end if;
 return new;
end $$;
revoke all on function checkit_private.validate_provider_invitation() from public,anon,authenticated;
create constraint trigger checkit_validate_provider_invitation
 after insert on auth.users deferrable initially deferred
 for each row execute function checkit_private.validate_provider_invitation();
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261202060000','invitation_provider_order',array[$source$-- GoTrue inserts the identity before sendInvite writes invited_at in the same
-- transaction. Validate that timestamp at transaction completion, not INSERT.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create or replace function checkit_private.prepare_invited_profile()
returns trigger language plpgsql security definer set search_path='' as $$
declare person auth.users; plan checkit_private.team_invitation_requests;
begin
 if exists(select 1 from public.profile where id=new.id) then return new;end if;
 select * into person from auth.users where id=new.id;
 if person.raw_user_meta_data->>'team_invitation_plan' is null then return new;end if;
 select * into plan from checkit_private.team_invitation_requests
  where id::text=person.raw_user_meta_data->>'team_invitation_plan' for share;
 if plan.id is null or plan.authorized_at is null
  or plan.created_at<clock_timestamp()-interval '15 minutes'
  or plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(person.email)),'UTF8')),'hex')
  or plan.actor_id::text is distinct from person.raw_user_meta_data->>'invited_by'
  or plan.invited_role is null then
  raise exception 'Invitation access could not be verified.' using errcode='42501';end if;
 perform public.authorize_invitation_delivery(plan.actor_id,null);
 new.role:=plan.invited_role;
 new.assigned_institute:=plan.institute_id;
 return new;
end $$;
revoke all on function checkit_private.prepare_invited_profile() from public,anon,authenticated;

create function checkit_private.validate_provider_invitation()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.raw_user_meta_data->>'team_invitation_plan' is null then return new;end if;
 -- Read the final row: NEW is the original INSERT image, before sendInvite.
 if exists(select 1 from auth.users where id=new.id and invited_at is null) then
  raise exception 'Invitation access could not be verified.' using errcode='42501';end if;
 return new;
end $$;
revoke all on function checkit_private.validate_provider_invitation() from public,anon,authenticated;
create constraint trigger checkit_validate_provider_invitation
 after insert on auth.users deferrable initially deferred
 for each row execute function checkit_private.validate_provider_invitation();
notify pgrst,'reload schema';
commit;
$source$]);
commit;
