-- Preserve the production composite return type and original authorization checks.
CREATE OR REPLACE FUNCTION public.update_team_member_role(target_profile_id uuid, new_role text)
 RETURNS profile
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  actor public.profile;
  target public.profile;
  normalized_new_role text := lower(trim(new_role));
BEGIN
  select * into actor from public.profile where id = auth.uid();
  select * into target from public.profile where id = target_profile_id;

  if actor.id is null or target.id is null then
    raise exception 'Profile not found.';
  end if;

  if actor.id = target.id then
    raise exception 'You cannot change your own role.';
  end if;

  if actor.role = 'checkit_admin' then
    if normalized_new_role not in ('checkit_admin', 'checkit_field_operator', 'admin', 'field_operator', 'viewer') then
      raise exception 'Role is not allowed.';
    end if;
  elsif actor.role = 'admin' then
    if actor.assigned_institute is distinct from target.assigned_institute then
      raise exception 'You can only manage members in your institution.';
    end if;

    if target.role not in ('field_operator', 'viewer', 'user') then
      raise exception 'You can only manage field operators or viewers.';
    end if;

    if normalized_new_role not in ('field_operator', 'viewer') then
      raise exception 'Institution admins can only assign field operator or viewer.';
    end if;
  else
    raise exception 'Only admins can manage team roles.';
  end if;

  update public.profile
  set role = normalized_new_role
  where id = target_profile_id
  returning * into target;

  return target;
end;
$function$;
