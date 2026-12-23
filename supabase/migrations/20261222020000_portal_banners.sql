-- System-managed announcements with server-owned audience, schedule and dismissal state.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
create table checkit_private.portal_banners (
 id uuid primary key, internal_name text not null, tag text not null default '', title text not null, body text not null,
 button_type text not null check(button_type in ('none','link','book_call','changelog')),
 button_label text not null default '', button_url text not null default '',
 audience_mode text not null check(audience_mode in ('everyone','selected')),
 starts_at timestamptz, ends_at timestamptz, priority integer not null default 0,
 enabled boolean not null default true, dismissible boolean not null default true, repeat_sign_in boolean not null default false,
 version bigint not null default 1, created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 created_by uuid not null, updated_by uuid not null,
 check(char_length(internal_name) between 1 and 150), check(char_length(tag)<=40),
 check(char_length(title) between 1 and 60), check(char_length(body) between 1 and 220),
 check(char_length(button_label)<=60), check(char_length(button_url)<=2000), check(priority between -100000 and 100000),
 check(ends_at is null or starts_at is null or ends_at>starts_at)
);
create table checkit_private.portal_banner_audiences (
 banner_id uuid not null references checkit_private.portal_banners on delete cascade,
 institute_id text not null references public.institutes(institute_id) on delete cascade,
 primary key(banner_id,institute_id)
);
create table checkit_private.portal_banner_dismissals (
 banner_id uuid not null references checkit_private.portal_banners on delete cascade,
 profile_id uuid not null references public.profile(id) on delete cascade,
 session_id uuid, dismissed_at timestamptz not null default clock_timestamp(), restored_at timestamptz,
 primary key(banner_id,profile_id)
);
create index portal_banner_dismissals_profile on checkit_private.portal_banner_dismissals(profile_id);
alter table checkit_private.portal_banners enable row level security;
alter table checkit_private.portal_banner_audiences enable row level security;
alter table checkit_private.portal_banner_dismissals enable row level security;
revoke all on checkit_private.portal_banners,checkit_private.portal_banner_audiences,checkit_private.portal_banner_dismissals from public,anon,authenticated,service_role;

create function checkit_private.banner_status(b checkit_private.portal_banners)
returns text language sql stable set search_path='' as $$
 select case when not b.enabled then 'off' when b.ends_at<=statement_timestamp() then 'ended'
 when b.starts_at>statement_timestamp() then 'scheduled' else 'live' end;
$$;
create function checkit_private.banner_for_organization(b checkit_private.portal_banners,institution text)
returns boolean language sql stable security definer set search_path='' as $$
 select institution is not null and institution<>'rvbd290f' and
 (b.audience_mode='everyone' or (b.audience_mode='selected' and exists(select 1 from checkit_private.portal_banner_audiences a where a.banner_id=b.id and a.institute_id=institution)));
$$;
create function checkit_private.admin_banner_json(b checkit_private.portal_banners)
returns jsonb language sql stable security definer set search_path='' as $$
 select (to_jsonb(b)-array['created_by','updated_by','version'])||jsonb_build_object('version',b.version::text,'status',checkit_private.banner_status(b),
 'institute_ids',coalesce((select jsonb_agg(a.institute_id order by a.institute_id) from checkit_private.portal_banner_audiences a where a.banner_id=b.id),'[]'),
 'closed_count',(select count(*) from checkit_private.portal_banner_dismissals d where d.banner_id=b.id));
$$;
create function public.system_admin_banners()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform checkit_private.require_organization_removal_admin();
 return jsonb_build_object('server_now',statement_timestamp(),
 'banners',coalesce((select jsonb_agg(checkit_private.admin_banner_json(b) order by b.created_at desc,b.id) from checkit_private.portal_banners b),'[]'),
 'organizations',coalesce((select jsonb_agg(jsonb_build_object('id',i.institute_id,'name',i.full_name,'archived',i.archived_at is not null) order by i.full_name,i.institute_id) from public.institutes i where i.institute_id::text<>'rvbd290f'),'[]'));
end $$;

create function public.save_system_admin_banner(target_banner uuid,expected_version text,draft jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; previous checkit_private.portal_banners; saved checkit_private.portal_banners; item jsonb;
 start_time timestamptz; end_time timestamptz; rank integer; chosen text[]; action text;
begin
 perform set_config('lock_timeout','3s',true);
 actor:=checkit_private.require_organization_removal_admin();
 perform 1 from public.profile where id=actor and role='checkit_admin' and suspended_at is null for share;
 if not found then raise exception 'Active System Admin required.' using errcode='42501';end if;
 if target_banner is null or draft is null or jsonb_typeof(draft)<>'object' or pg_column_size(draft)>20000
 or (draft-array['internal_name','tag','title','body','button_type','button_label','button_url','audience_mode','institute_ids','starts_at','ends_at','priority','enabled','dismissible','repeat_sign_in'])<>'{}'::jsonb then
  raise exception 'Invalid banner.' using errcode='22023';end if;
 foreach action in array array['internal_name','tag','title','body','button_type','button_label','button_url','audience_mode'] loop
  if jsonb_typeof(draft->action) is distinct from 'string' then raise exception 'Invalid banner field.' using errcode='22023';end if;
 end loop;
 foreach action in array array['enabled','dismissible','repeat_sign_in'] loop
  if jsonb_typeof(draft->action) is distinct from 'boolean' then raise exception 'Invalid banner setting.' using errcode='22023';end if;
 end loop;
 if char_length(btrim(draft->>'internal_name')) not between 1 and 150 or char_length(draft->>'tag')>40
 or char_length(btrim(draft->>'title')) not between 1 and 60 or char_length(btrim(draft->>'body')) not between 1 and 220
 or char_length(draft->>'button_label')>60 or char_length(draft->>'button_url')>2000
 or draft->>'button_type' not in ('none','link','book_call','changelog') or draft->>'audience_mode' not in ('everyone','selected') then
  raise exception 'Check banner content.' using errcode='22023';end if;
 if draft->>'button_type'='none' then
  if draft->>'button_label'<>'' or draft->>'button_url'<>'' then raise exception 'No button should have no action.' using errcode='22023';end if;
 elsif btrim(draft->>'button_label')='' or not (
  draft->>'button_url' ~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?([/?#][^[:space:]\\]*)?$'
  or draft->>'button_url'='/' or (draft->>'button_url' ~ '^/[^/\\[:space:]][^\\[:space:]]*$' and position(E'\\' in draft->>'button_url')=0)) then
  raise exception 'Enter a safe button URL and label.' using errcode='22023';end if;
 if jsonb_typeof(draft->'priority') is distinct from 'number'
 or jsonb_typeof(draft->'institute_ids') is distinct from 'array' or jsonb_array_length(draft->'institute_ids')>500 then
  raise exception 'Check priority and audience.' using errcode='22023';end if;
 begin
  rank:=(draft->>'priority')::integer;
  if (draft->>'priority')::numeric<>rank or rank not between -100000 and 100000 then raise exception 'Invalid priority.' using errcode='22023';end if;
  foreach action in array array['starts_at','ends_at'] loop
   if not draft ? action or jsonb_typeof(draft->action) not in ('null','string') then raise exception 'Invalid schedule.' using errcode='22023';end if;
  end loop;
  start_time:=(draft->>'starts_at')::timestamptz;end_time:=(draft->>'ends_at')::timestamptz;
  if (start_time is not null and not isfinite(start_time)) or (end_time is not null and not isfinite(end_time)) or end_time<=start_time then raise exception 'Invalid schedule.' using errcode='22023';end if;
 exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
  raise exception 'Check schedule and priority.' using errcode='22023';
 end;
 chosen:=array[]::text[];
 for item in select value from jsonb_array_elements(draft->'institute_ids') loop
  if jsonb_typeof(item)<>'string' or not exists(select 1 from public.institutes where institute_id::text=item#>>'{}' and institute_id::text<>'rvbd290f')
   or (item#>>'{}')=any(chosen) then raise exception 'Choose valid organizations.' using errcode='22023';end if;
  chosen:=array_append(chosen,item#>>'{}');
 end loop;
 if (draft->>'audience_mode'='everyone' and cardinality(chosen)<>0) or (draft->>'audience_mode'='selected' and cardinality(chosen)=0) then raise exception 'Choose an audience.' using errcode='22023';end if;
 select * into previous from checkit_private.portal_banners where id=target_banner for update;
 if expected_version is distinct from coalesce(previous.version,0)::text then raise exception 'Banner changed. Reload it.' using errcode='40001';end if;
 insert into checkit_private.portal_banners as b(id,internal_name,tag,title,body,button_type,button_label,button_url,audience_mode,starts_at,ends_at,priority,enabled,dismissible,repeat_sign_in,created_by,updated_by)
 values(target_banner,btrim(draft->>'internal_name'),btrim(draft->>'tag'),btrim(draft->>'title'),btrim(draft->>'body'),draft->>'button_type',btrim(draft->>'button_label'),draft->>'button_url',draft->>'audience_mode',start_time,end_time,rank,(draft->>'enabled')::boolean,(draft->>'dismissible')::boolean,(draft->>'repeat_sign_in')::boolean,actor,actor)
 on conflict(id) do update set internal_name=excluded.internal_name,tag=excluded.tag,title=excluded.title,body=excluded.body,button_type=excluded.button_type,button_label=excluded.button_label,button_url=excluded.button_url,audience_mode=excluded.audience_mode,starts_at=excluded.starts_at,ends_at=excluded.ends_at,priority=excluded.priority,enabled=excluded.enabled,dismissible=excluded.dismissible,repeat_sign_in=excluded.repeat_sign_in,version=b.version+1,updated_at=clock_timestamp(),updated_by=actor
 where previous.id is not null and b.version=previous.version returning * into saved;
 if saved.id is null then raise exception 'Banner changed. Reload it.' using errcode='40001';end if;
 delete from checkit_private.portal_banner_audiences where banner_id=target_banner;
 insert into checkit_private.portal_banner_audiences select target_banner,unnest(chosen);
 perform checkit_private.append_admin_activity(case when previous.id is null then 'banner_created' else 'banner_updated' end,'banner',saved.id::text,saved.internal_name,null);
 return checkit_private.admin_banner_json(saved);
end $$;
create function public.remove_system_admin_banner(target_banner uuid,expected_version text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid;b checkit_private.portal_banners;
begin
 actor:=checkit_private.require_organization_removal_admin();
 perform 1 from public.profile where id=actor and role='checkit_admin' and suspended_at is null for share;
 if not found then raise exception 'Active System Admin required.' using errcode='42501';end if;
 select * into b from checkit_private.portal_banners where id=target_banner for update;
 if not found or b.version::text is distinct from expected_version then raise exception 'Banner changed. Reload it.' using errcode='40001';end if;
 delete from checkit_private.portal_banners where id=target_banner;
 perform checkit_private.append_admin_activity('banner_removed','banner',b.id::text,b.internal_name,null);
 return jsonb_build_object('id',target_banner,'removed',true);
end $$;

create function checkit_private.require_banner_member()
returns public.profile language plpgsql security definer set search_path='' as $$
declare p public.profile;
begin
 select * into p from public.profile where id=auth.uid();
 if not coalesce(public.portal_account_ready(),false) or p.id is null or p.role is null or p.role='checkit_admin' or p.suspended_at is not null
 or p.assigned_institute is null or p.assigned_institute::text='rvbd290f' or not exists(select 1 from public.institutes where institute_id::text=p.assigned_institute::text and archived_at is null) then
  raise exception 'Active customer access required.' using errcode='42501';end if;
 return p;
end $$;
create function checkit_private.banner_session_id()
returns uuid language plpgsql stable set search_path='' as $$
declare value text;
begin
 value:=nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id';
 if value ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then return value::uuid;end if;
 return null;
end $$;
create function checkit_private.customer_banner_json(b checkit_private.portal_banners)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',b.id,'version',b.version::text,'tag',b.tag,'title',b.title,'body',b.body,'button_type',b.button_type,'button_label',b.button_label,'button_url',b.button_url,'dismissible',b.dismissible);
$$;
create function public.portal_banner_state()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare p public.profile;session uuid;result jsonb;
begin
 p:=checkit_private.require_banner_member();session:=checkit_private.banner_session_id();
 with eligible as (
  select b.*,d.banner_id is not null and d.restored_at is null and (not b.repeat_sign_in or d.session_id=session) as closed
  from checkit_private.portal_banners b left join checkit_private.portal_banner_dismissals d on d.banner_id=b.id and d.profile_id=p.id
  where checkit_private.banner_for_organization(b,p.assigned_institute::text) and checkit_private.banner_status(b)='live' and (not b.repeat_sign_in or session is not null)
 ), ranked as (select e.*,b as banner from eligible e join checkit_private.portal_banners b on b.id=e.id)
 select jsonb_build_object('profile_id',p.id,'institute_id',p.assigned_institute,'server_now',statement_timestamp(),
 'active',(select checkit_private.customer_banner_json(banner) from ranked where not closed order by priority desc,created_at,id limit 1),
 'closed',coalesce((select jsonb_agg(checkit_private.customer_banner_json(banner) order by priority desc,created_at,id) from ranked where closed),'[]'),
 'next_change_at',(select min(moment) from checkit_private.portal_banners b cross join lateral (values(b.starts_at),(b.ends_at)) t(moment) where b.enabled and checkit_private.banner_for_organization(b,p.assigned_institute::text) and moment>statement_timestamp())) into result;
 return result;
end $$;
create function public.set_portal_banner_closed(target_banner uuid,expected_version text,closed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.profile;b checkit_private.portal_banners;session uuid;
begin
 perform 1 from public.profile where id=auth.uid() for share;
 p:=checkit_private.require_banner_member();session:=checkit_private.banner_session_id();
 perform 1 from public.institutes where institute_id::text=p.assigned_institute::text and archived_at is null for share;
 if not found then raise exception 'Active organization required.' using errcode='42501';end if;
 select * into b from checkit_private.portal_banners where id=target_banner for share;
 if not found or not checkit_private.banner_for_organization(b,p.assigned_institute::text) or checkit_private.banner_status(b)<>'live'
 or (closed and not b.dismissible) or (b.repeat_sign_in and session is null) or closed is null then raise exception 'Banner is unavailable.' using errcode='42501';end if;
 if b.version::text is distinct from expected_version then raise exception 'Banner changed. Reload it.' using errcode='40001';end if;
 if closed then
  insert into checkit_private.portal_banner_dismissals(banner_id,profile_id,session_id) values(b.id,p.id,session)
  on conflict(banner_id,profile_id) do update set session_id=excluded.session_id,dismissed_at=clock_timestamp(),restored_at=null;
 else
  update checkit_private.portal_banner_dismissals set restored_at=clock_timestamp() where banner_id=b.id and profile_id=p.id;
 end if;
 return public.portal_banner_state();
end $$;

revoke all on function checkit_private.banner_status(checkit_private.portal_banners),checkit_private.banner_for_organization(checkit_private.portal_banners,text),checkit_private.admin_banner_json(checkit_private.portal_banners),checkit_private.require_banner_member(),checkit_private.banner_session_id(),checkit_private.customer_banner_json(checkit_private.portal_banners) from public,anon,authenticated,service_role;
revoke all on function public.system_admin_banners(),public.save_system_admin_banner(uuid,text,jsonb),public.remove_system_admin_banner(uuid,text),public.portal_banner_state(),public.set_portal_banner_closed(uuid,text,boolean) from public,anon,service_role;
grant execute on function public.system_admin_banners(),public.save_system_admin_banner(uuid,text,jsonb),public.remove_system_admin_banner(uuid,text),public.portal_banner_state(),public.set_portal_banner_closed(uuid,text,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
