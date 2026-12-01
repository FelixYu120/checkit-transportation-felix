-- Only CheckIt admins may span institutes. No account roles or assignments change.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create schema if not exists checkit_private;
revoke all on schema checkit_private from public;
grant usage on schema checkit_private to authenticated,service_role;

create function checkit_private.multi_institute_admin()
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.portal_account_ready(),false) and exists(
    select 1 from public.profile p where p.id=auth.uid() and p.role='checkit_admin');
$$;
revoke all on function checkit_private.multi_institute_admin() from public,anon;
grant execute on function checkit_private.multi_institute_admin() to authenticated,service_role;

create function checkit_private.multi_institute_access(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(public.portal_account_ready(),false)
    and public.checkit_review_institute_visible(target)
    and exists(select 1 from public.profile p where p.id=auth.uid() and (
      p.role='checkit_admin' or (p.role in ('viewer','user','admin','field_operator','checkit_field_operator')
        and nullif(btrim(p.assigned_institute::text),'') is not null
        and p.assigned_institute::text=target)));
$$;
create function checkit_private.multi_institute_sensor(target text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.sensors s where s.sensor_id::text=target
    and checkit_private.multi_institute_access(s.institute_id::text));
$$;
revoke all on function checkit_private.multi_institute_access(text),
  checkit_private.multi_institute_sensor(text) from public,anon;
grant execute on function checkit_private.multi_institute_access(text),
  checkit_private.multi_institute_sensor(text) to authenticated,service_role;

-- Only the global role receives an additional permissive read. Narrower local
-- permissions are preserved. The restrictive boundary defeats old broad policies
-- for other roles, including writes. Existing MFA/reviewer policies and grants still apply.
do $$ declare item record; begin
  for item in select * from (values
    ('institutes','checkit_private.multi_institute_access(institute_id::text)'),
    ('sensors','checkit_private.multi_institute_access(institute_id::text)'),
    ('ten_minute_summaries','checkit_private.multi_institute_sensor(sensor_id::text)'),
    ('traffic_passages','checkit_private.multi_institute_sensor(sensor_id::text)'),
    ('sensor_health','checkit_private.multi_institute_sensor(sensor_id::text)')
  ) as tables(name,condition) loop
    execute format('alter table public.%I enable row level security',item.name);
    execute format('create policy multi_institute_read on public.%I for select to authenticated using((select checkit_private.multi_institute_admin()) and (%s))',item.name,item.condition);
    execute format('create policy multi_institute_boundary on public.%I as restrictive for all to authenticated using(%s) with check(%s)',item.name,item.condition,item.condition);
  end loop;
end $$;
notify pgrst,'reload schema';
commit;
