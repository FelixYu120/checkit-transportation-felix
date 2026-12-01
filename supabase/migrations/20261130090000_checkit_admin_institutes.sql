-- Authenticated CheckIt-admin-only overview. Counts obey the caller's RLS.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create function public.checkit_admin_institutes()
returns jsonb language plpgsql stable security invoker set search_path='' as $$
begin
  if not checkit_private.multi_institute_admin() then
    raise exception 'CheckIt administrator access required.' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'institute_id',i.institute_id,'full_name',i.full_name,
    'area_count',(select count(distinct coalesce(s.area_name,'Unassigned Area')) from public.sensors s where s.institute_id=i.institute_id),
    'location_count',(select count(*) from public.sensors s where s.institute_id=i.institute_id),'location_label','Corridors'
  ) order by i.full_name,i.institute_id) from public.institutes i),'[]'::jsonb);
end $$;
revoke all on function public.checkit_admin_institutes() from public,anon;
grant execute on function public.checkit_admin_institutes() to authenticated;
notify pgrst,'reload schema';
commit;
