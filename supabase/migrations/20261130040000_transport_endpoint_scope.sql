-- Close authenticated cross-institute reads, client telemetry mutation and the
-- anonymous analytics RPC. Legacy anonymous firmware uploads need a separate,
-- coordinated device-credential cutover; do not bulk-revoke them here.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create schema if not exists checkit_private;
revoke all on schema checkit_private from public;
grant usage on schema checkit_private to authenticated,service_role;

create function checkit_private.can_read_transport_sensor(target_sensor text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.sensors s join public.profile p on p.id=auth.uid()
    where s.sensor_id::text=target_sensor and (
      p.role='checkit_admin' or (p.role in ('viewer','user','admin','field_operator','checkit_field_operator')
        and nullif(trim(p.assigned_institute::text),'') is not null
        and s.institute_id::text=p.assigned_institute::text))
  );
$$;
revoke all on function checkit_private.can_read_transport_sensor(text) from public,anon;
grant execute on function checkit_private.can_read_transport_sensor(text) to authenticated,service_role;

do $policies$ declare target_table text; item record; begin
  foreach target_table in array array['sensors','ten_minute_summaries','traffic_passages','sensor_health'] loop
    execute format('create policy endpoint_institute_read on public.%I as restrictive for select to authenticated using((select public.portal_account_ready()) and checkit_private.can_read_transport_sensor(sensor_id::text))',target_table);
    if target_table<>'sensors' then
      execute format('revoke insert,update,delete on public.%I from public,authenticated',target_table);
      for item in select column_name from information_schema.columns where table_schema='public' and information_schema.columns.table_name=target_table loop
        execute format('revoke insert(%I),update(%I) on public.%I from public,authenticated',item.column_name,item.column_name,target_table);
      end loop;
    end if;
  end loop;
end $policies$;

-- SECURITY INVOKER makes the analytics function obey the same sensor and
-- summary policies, including MFA/readiness. Remove inherited PUBLIC execution.
do $$ declare item record; begin
  for item in select p.oid::regprocedure as signature from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='get_speed_events_near_corridor'
  loop
    execute format('alter function %s security invoker',item.signature);
    execute format('revoke all on function %s from public,anon',item.signature);
    execute format('grant execute on function %s to authenticated,service_role',item.signature);
  end loop;
end $$;
notify pgrst,'reload schema';
commit;
