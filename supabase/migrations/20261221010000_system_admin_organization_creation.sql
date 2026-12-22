-- A narrow creation entry point; existing institution/profile access stays intact.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create function public.create_system_admin_institute(organization_name text, organization_slug text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  clean_name text;
  clean_slug text;
  created jsonb;
begin
  -- Serialize creation with canonical profile role changes and removal.
  perform 1 from public.profile where id = auth.uid() and role = 'checkit_admin' for share;
  if not found or not coalesce(public.portal_account_ready(), false) then
    raise exception 'System admin access and completed sign-in required.' using errcode = '42501';
  end if;

  clean_name := btrim(regexp_replace(organization_name, '[[:space:]]+', ' ', 'g'));
  clean_slug := lower(btrim(organization_slug));
  if clean_name is null or char_length(clean_name) not between 2 and 150 then
    raise exception 'Enter an organization name between 2 and 150 characters.' using errcode = '22023';
  end if;
  if clean_slug is null or char_length(clean_slug) not between 2 and 50
    or clean_slug !~ '^[a-z][a-z0-9]*(-[a-z0-9]+)*$' then
    raise exception 'Use 2–50 lowercase letters, numbers, or hyphens for the slug. Start with a letter.' using errcode = '22023';
  end if;
  if clean_slug = 'rvbd290f' then
    raise exception 'That organization slug is reserved. Choose another.' using errcode = '22023';
  end if;

  insert into public.institutes as i (institute_id, full_name)
  values (clean_slug, clean_name)
  on conflict (institute_id) do nothing
  returning jsonb_build_object('institute_id', i.institute_id, 'full_name', i.full_name) into created;
  if created is null then
    raise exception 'That organization slug is already in use. Choose another.' using errcode = '23505';
  end if;
  return created;
end;
$$;
revoke all on function public.create_system_admin_institute(text, text) from public, anon, service_role;
grant execute on function public.create_system_admin_institute(text, text) to authenticated;
notify pgrst, 'reload schema';
commit;
