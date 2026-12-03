reset role;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.mfa','true',true);
update checkit_private.team_invitation_requests set created_at=clock_timestamp()-interval '2 days';
alter table auth.users add column invited_at timestamptz;
alter table public.profile add column created_at timestamptz default now();
alter table public.profile add column last_logged_in timestamptz;
create table public.roles(role_id text primary key);
insert into public.roles values('viewer'),('admin'),('checkit_admin'),('field_operator'),('checkit_field_operator');
-- Deliberately different from the selected invitation institute.
create function public.infer_institute_from_email(email text) returns text language sql as $$ select 'b'::text $$;
CREATE OR REPLACE FUNCTION public.handle_new_user_profile()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  insert into public.profile (
    id,
    email,
    full_name,
    role,
    assigned_institute,
    created_at,
    last_logged_in
  )
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1)),
    'user',
    public.infer_institute_from_email(new.email),
    now(),
    now()
  )
  on conflict (id) do update
  set email = excluded.email,
      assigned_institute = coalesce(public.profile.assigned_institute, excluded.assigned_institute);

  return new;
end;
$function$
;
CREATE TRIGGER on_auth_user_created_checkit_profile AFTER INSERT OR UPDATE OF email ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user_profile();
CREATE OR REPLACE FUNCTION public.checkit_guard_profile_security_fields()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
declare
  actor_id uuid := auth.uid();
  verified_email text := lower(coalesce(auth.jwt()->>'email', ''));
begin
  -- CURRENT_USER reflects the effective SQL role. A trusted definer RPC runs
  -- as its owner; a direct REST request runs as anon/authenticated.
  if current_user not in ('anon', 'authenticated') then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;

  if actor_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if tg_op = 'DELETE' then
    if old.id is distinct from actor_id then
      raise exception 'Profile access denied' using errcode = '42501';
    end if;
    return old;
  end if;

  if new.id is distinct from actor_id then
    raise exception 'Profile access denied' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if verified_email = '' then
      raise exception 'Verified account email required' using errcode = '42501';
    end if;
    -- jsonb_populate_record ignores fields absent from either project's profile
    -- schema, so the same guard protects both occupancy and transportation.
    new := jsonb_populate_record(new, jsonb_build_object(
      'role', 'viewer', 'email', verified_email,
      'assigned_institute', public.infer_institute_from_email(verified_email),
      'assigned_area', null, 'assigned_building', null, 'assigned_floor', null,
      'assigned_room', null, 'field_teams_role', 'viewer',
      'created_at', now(), 'last_logged_in', now()
    ));
    return new;
  end if;

  if (to_jsonb(new) - array['full_name', 'email', 'last_logged_in'])
     is distinct from
     (to_jsonb(old) - array['full_name', 'email', 'last_logged_in']) then
    raise exception 'Administrative profile fields cannot be changed directly'
      using errcode = '42501';
  end if;
  if new.email is distinct from old.email
     and lower(coalesce(new.email, '')) is distinct from verified_email then
    raise exception 'Profile email must match the authenticated account'
      using errcode = '42501';
  end if;
  return new;
end;
$function$
;
CREATE TRIGGER checkit_guard_profile_security_fields BEFORE INSERT OR DELETE OR UPDATE ON public.profile FOR EACH ROW EXECUTE FUNCTION public.checkit_guard_profile_security_fields();
CREATE OR REPLACE FUNCTION public.normalize_profile_role()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  new.role := lower(trim(coalesce(new.role, 'viewer')));

  if new.role = '' or new.role = 'user' then
    new.role := 'viewer';
  end if;

  if not exists (
    select 1 from public.roles r where r.role_id = new.role
  ) then
    new.role := 'viewer';
  end if;

  return new;
end;
$function$
;
CREATE TRIGGER normalize_profile_role_before_write BEFORE INSERT OR UPDATE OF role ON public.profile FOR EACH ROW EXECUTE FUNCTION public.normalize_profile_role();
set local role authenticated;
select public.reserve_team_invitation('provider-admin@example.test','admin','a','selected',current_setting('checkit.test.report_scope_a')::jsonb,'{}',null,null) as provider_admin_plan \gset
reset role;
set local role service_role;
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000001',null,(:'provider_admin_plan'::jsonb->>'id')::uuid);
reset role;
select set_config('checkit.test.provider_admin_metadata',jsonb_build_object('team_invitation_plan',:'provider_admin_plan'::jsonb->>'id','invited_by','00000000-0000-0000-0000-000000000001','role','checkit_admin','assigned_institute','b')::text,true);
select set_config('checkit.test.user','',true);
-- Reproduce the hosted bug through the actual Auth -> profile trigger chain.
select pg_temp.expect_error('insert into auth.users(id,email,raw_user_meta_data,invited_at) values(''50000000-0000-0000-0000-000000000001'',''provider-admin@example.test'',current_setting(''checkit.test.provider_admin_metadata'')::jsonb,now())','42501');
select pg_temp.assert_true(not exists(select 1 from auth.users where id='50000000-0000-0000-0000-000000000001'),'Failed legacy profile creation rolls back the whole identity');
