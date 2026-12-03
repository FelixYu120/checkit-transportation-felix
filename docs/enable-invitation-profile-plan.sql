-- Apply once after the scoped-report release.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:invitation-profile-plan',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261202020000') then raise exception 'Install the scoped-report prerequisite first.';end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261202030000') then raise exception 'Invitation profile preparation is already installed.';end if;
 if not exists(select 1 from pg_trigger where tgrelid='auth.users'::regclass and tgname='on_auth_user_created_checkit_profile') then raise exception 'Review the Auth profile creation trigger.';end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='30s';
create function checkit_private.prepare_invited_profile()
returns trigger language plpgsql security definer set search_path='' as $$
declare person auth.users; plan checkit_private.team_invitation_requests;
begin
 -- BEFORE INSERT also runs for INSERT ... ON CONFLICT. Existing members must
 -- keep their current authority on email syncs, resends and profile upserts.
 if exists(select 1 from public.profile where id=new.id) then return new;end if;
 select * into person from auth.users where id=new.id;
 if person.raw_user_meta_data->>'team_invitation_plan' is null then return new;end if;
 select * into plan from checkit_private.team_invitation_requests
  where id::text=person.raw_user_meta_data->>'team_invitation_plan' for share;
 if person.invited_at is null or plan.id is null or plan.authorized_at is null
  or plan.created_at<clock_timestamp()-interval '15 minutes'
  or plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(person.email)),'UTF8')),'hex')
  or plan.actor_id::text is distinct from person.raw_user_meta_data->>'invited_by'
  or plan.invited_role is null then
  raise exception 'Invitation access could not be verified.' using errcode='42501';end if;
 -- Recheck the sender's current server authority. This internal overload is
 -- unavailable to clients and does not reserve or send another invitation.
 perform public.authorize_invitation_delivery(plan.actor_id,null);
 new.role:=plan.invited_role;
 new.assigned_institute:=plan.institute_id;
 return new;
end $$;
revoke all on function checkit_private.prepare_invited_profile() from public,anon,authenticated;
create trigger aaa_prepare_invited_profile before insert on public.profile
 for each row execute function checkit_private.prepare_invited_profile();
-- Existing AFTER INSERT checks still validate current Admin limits/custom roles
-- and install access/membership atomically. Never trust editable Auth role data.
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261202030000','invitation_profile_plan',array[$source$-- Resolve validated invitation grants before legacy Auth profile seeders run.
-- Existing profiles, sessions and role/group assignments are unchanged.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create function checkit_private.prepare_invited_profile()
returns trigger language plpgsql security definer set search_path='' as $$
declare person auth.users; plan checkit_private.team_invitation_requests;
begin
 -- BEFORE INSERT also runs for INSERT ... ON CONFLICT. Existing members must
 -- keep their current authority on email syncs, resends and profile upserts.
 if exists(select 1 from public.profile where id=new.id) then return new;end if;
 select * into person from auth.users where id=new.id;
 if person.raw_user_meta_data->>'team_invitation_plan' is null then return new;end if;
 select * into plan from checkit_private.team_invitation_requests
  where id::text=person.raw_user_meta_data->>'team_invitation_plan' for share;
 if person.invited_at is null or plan.id is null or plan.authorized_at is null
  or plan.created_at<clock_timestamp()-interval '15 minutes'
  or plan.email_hash is distinct from encode(sha256(convert_to(lower(btrim(person.email)),'UTF8')),'hex')
  or plan.actor_id::text is distinct from person.raw_user_meta_data->>'invited_by'
  or plan.invited_role is null then
  raise exception 'Invitation access could not be verified.' using errcode='42501';end if;
 -- Recheck the sender's current server authority. This internal overload is
 -- unavailable to clients and does not reserve or send another invitation.
 perform public.authorize_invitation_delivery(plan.actor_id,null);
 new.role:=plan.invited_role;
 new.assigned_institute:=plan.institute_id;
 return new;
end $$;
revoke all on function checkit_private.prepare_invited_profile() from public,anon,authenticated;
create trigger aaa_prepare_invited_profile before insert on public.profile
 for each row execute function checkit_private.prepare_invited_profile();
-- Existing AFTER INSERT checks still validate current Admin limits/custom roles
-- and install access/membership atomically. Never trust editable Auth role data.
notify pgrst,'reload schema';
commit;
$source$]);
commit;
