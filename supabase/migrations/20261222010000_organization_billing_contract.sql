-- Manually maintained commercial records; private and restricted to active System Admins.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
alter table checkit_private.organization_details add column commercial jsonb not null default '{}';

create function checkit_private.validate_organization_commercial(commercial jsonb)
returns void language plpgsql immutable set search_path='' as $$
declare item record; parsed date;
begin
 if commercial is null or jsonb_typeof(commercial)<>'object' or pg_column_size(commercial)>20000 then
  raise exception 'Check billing and contract details.' using errcode='22023'; end if;
 for item in select key,value from jsonb_each(commercial) loop
  if jsonb_typeof(item.value)<>'string' or char_length(item.value #>> '{}')=0 then
   raise exception 'Commercial values must be nonempty strings.' using errcode='22023'; end if;
  case item.key
  when 'billing_status' then if (item.value #>> '{}') not in ('Trial','Current','Past due','Paused','Closed') then raise exception 'Invalid billing_status.' using errcode='22023'; end if;
  when 'billing_cycle' then if (item.value #>> '{}') not in ('Monthly','Quarterly','Annually','One-time','Custom') then raise exception 'Invalid billing_cycle.' using errcode='22023'; end if;
  when 'contract_status' then if (item.value #>> '{}') not in ('Draft','Sent','Signed','Expired','Terminated') then raise exception 'Invalid contract_status.' using errcode='22023'; end if;
  when 'auto_renewal' then if (item.value #>> '{}') not in ('Yes','No') then raise exception 'Invalid auto_renewal.' using errcode='22023'; end if;
  when 'billing_email' then if char_length(item.value #>> '{}')>254 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'currency' then if char_length(item.value #>> '{}')>3 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'amount' then if char_length(item.value #>> '{}')>13 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'next_invoice_date' then if char_length(item.value #>> '{}')>10 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'payment_terms' then if char_length(item.value #>> '{}')>200 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'billing_notes' then if char_length(item.value #>> '{}')>2000 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'contract_reference' then if char_length(item.value #>> '{}')>150 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'start_date' then if char_length(item.value #>> '{}')>10 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'end_date' then if char_length(item.value #>> '{}')>10 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'renewal_date' then if char_length(item.value #>> '{}')>10 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'renewal_terms' then if char_length(item.value #>> '{}')>500 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  when 'contract_notes' then if char_length(item.value #>> '{}')>2000 then raise exception 'Commercial value too long.' using errcode='22023'; end if;
  else raise exception 'Unknown commercial field.' using errcode='22023';
  end case;
 end loop;
 if commercial ? 'billing_email' and commercial->>'billing_email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  or commercial ? 'currency' and commercial->>'currency' !~ '^[A-Z]{3}$'
  or commercial ? 'amount' and (commercial->>'amount' !~ '^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$' or not commercial ? 'currency') then
  raise exception 'Check billing email, currency and amount.' using errcode='22023'; end if;
 for item in select key,value #>> '{}' as value from jsonb_each(commercial) where key in ('next_invoice_date','start_date','end_date','renewal_date') loop
  begin
   parsed:=item.value::date;
   if item.value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char(parsed,'YYYY-MM-DD')<>item.value then raise exception 'Invalid date.' using errcode='22023'; end if;
  exception when invalid_datetime_format or datetime_field_overflow then raise exception 'Invalid date.' using errcode='22023';
  end;
 end loop;
 if commercial ? 'start_date' and commercial ? 'end_date' and commercial->>'end_date'<commercial->>'start_date' then
  raise exception 'Contract end date must follow its start date.' using errcode='22023'; end if;
end $$;
revoke all on function checkit_private.validate_organization_commercial(jsonb) from public,anon,authenticated,service_role;

create or replace function public.system_admin_organization_details(target_institute text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare organization public.institutes; details checkit_private.organization_details;
begin
 perform checkit_private.require_organization_removal_admin();
 select * into organization from public.institutes where institute_id::text=target_institute;
 if not found or target_institute='rvbd290f' then raise exception 'Organization is unavailable.' using errcode='42501'; end if;
 select * into details from checkit_private.organization_details where subject_id=target_institute;
 return jsonb_build_object('institute_id',organization.institute_id,'full_name',organization.full_name,'archived_at',organization.archived_at,
 'commercial',coalesce(details.commercial,'{}'::jsonb),
 'contacts',coalesce(details.contacts,'[]'),'onboarding_status',coalesce(details.onboarding_status,'not_started'),'version',coalesce(details.version,0)::text,
 'area_count',(select count(distinct coalesce(area_name,'Unassigned Area')) from public.sensors where institute_id::text=target_institute),
 'location_count',(select count(*) from public.sensors where institute_id::text=target_institute),'location_label','Lanes',
 'device_count',(select count(*) from public.sensors where institute_id::text=target_institute),
 'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'full_name',p.full_name,'email',p.email,'role',p.role,'suspended_at',p.suspended_at) order by p.full_name,p.email,p.id)
  from public.profile p where p.assigned_institute::text=target_institute and p.role<>'checkit_admin'),'[]'::jsonb));
end $$;


create function public.save_system_admin_organization_commercial(target_institute text,expected_version text,contacts jsonb,onboarding_status text,commercial jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform checkit_private.require_organization_removal_admin();
 perform checkit_private.validate_organization_commercial(commercial);
 -- Existing writer locks organization and actor, verifies the version and saves contacts.
 -- Both writes commit atomically and use a single shared version.
 perform public.save_system_admin_organization_details(target_institute,expected_version,contacts,onboarding_status);
 update checkit_private.organization_details d set commercial=save_system_admin_organization_commercial.commercial where d.subject_id=target_institute;
 return public.system_admin_organization_details(target_institute);
end $$;
revoke all on function public.save_system_admin_organization_commercial(text,text,jsonb,text,jsonb) from public,anon,service_role;
grant execute on function public.save_system_admin_organization_commercial(text,text,jsonb,text,jsonb) to authenticated;

create function checkit_private.capture_organization_commercial_activity()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.commercial is distinct from old.commercial then
  perform checkit_private.append_admin_activity('organization_commercial_updated','organization',new.subject_id,
   (select full_name from public.institutes where institute_id::text=new.subject_id),new.subject_id);
 end if;
 return null;
end $$;
revoke all on function checkit_private.capture_organization_commercial_activity() from public,anon,authenticated,service_role;
create trigger admin_activity_commercial after update of commercial on checkit_private.organization_details
 for each row execute function checkit_private.capture_organization_commercial_activity();
notify pgrst,'reload schema';
commit;
