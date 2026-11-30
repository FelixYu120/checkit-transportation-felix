-- Require completed signup, a live password session and the account's MFA policy
-- at the data boundary as well as in the UI. Device/service ingestion is unchanged.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';

create or replace function public.mfa_access_allowed()
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((s->>'ready')::boolean
    and (not (s->>'required')::boolean or (s->>'verified')::boolean),false)
  from (select public.mfa_access_status() s) x;
$$;
revoke all on function public.mfa_access_allowed() from public,anon;
grant execute on function public.mfa_access_allowed() to authenticated;

-- REST's pre-request hook is not run by every database entry point. Put the
-- same check inside the existing privileged implementations, retaining their
-- role, institute and object checks. Missing optional functions are skipped.
do $guard$
declare item record; definition text;
begin
  for item in
    select p.oid, p.oid::regprocedure as signature, p.prosrc, l.lanname
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    join pg_language l on l.oid=p.prolang
    where (n.nspname='public' and p.proname in (
      'update_team_member_role','prepare_team_account_removal','delete_space_room',
      'save_firmware_release','queue_ota_update','clear_ota_update','update_saved_report_access'))
      or (n.nspname='checkit_reports_private' and p.proname='command')
  loop
    if item.lanname<>'plpgsql' then
      raise exception 'Review authorization implementation for %',item.signature;
    end if;
    if position('perform public.require_mfa();' in lower(item.prosrc))=0 then
      definition:=pg_get_functiondef(item.oid);
      if definition !~* '\mBEGIN\M' then raise exception 'Missing function body for %',item.signature; end if;
      execute regexp_replace(definition,'\mBEGIN\M',E'BEGIN\n  perform public.require_mfa();','i');
    end if;
  end loop;
end $guard$;

-- Firmware release creation is an operator action, never an anonymous RPC.
do $$ declare item record; begin
  for item in select p.oid::regprocedure as signature from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname='save_firmware_release'
  loop
    execute format('revoke all on function %s from public,anon',item.signature);
    execute format('grant execute on function %s to authenticated,service_role',item.signature);
  end loop;
end $$;
notify pgrst,'reload schema';
commit;
