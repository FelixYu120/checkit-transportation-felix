-- Apply once after the delegated group permissions release.
begin;
select pg_advisory_xact_lock(hashtextextended('checkit:report-scope-release',0));
do $preflight$ begin
 if not exists(select 1 from supabase_migrations.schema_migrations where version='20261202010000') then raise exception 'Install delegated group permissions first.';end if;
 if exists(select 1 from supabase_migrations.schema_migrations where version='20261202020000') then raise exception 'Report scopes are already installed.';end if;
end $preflight$;
set local lock_timeout='5s';
set local statement_timeout='60s';
create table checkit_private.report_scopes (
 report_id uuid primary key references public.saved_reports(id) on delete cascade deferrable initially deferred,
 institutes text[] not null default '{}',locations jsonb not null default '[]',verified boolean not null default false,
 check(jsonb_typeof(locations)='array' and jsonb_array_length(locations)<=1000)
);
alter table checkit_private.report_scopes enable row level security;
revoke all on checkit_private.report_scopes from public,anon,authenticated;
create function checkit_private.report_resolve_target(target jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare identifier text:=target->>'id';level text:=target->>'level';institute text;sensor text;places jsonb:='[]';begin
 if level in ('floor','room','corridor') then
  select s.institute_id::text into institute from public.sensors s where s.sensor_id::text=identifier;
  places:=jsonb_build_array(jsonb_build_object('kind','corridor','id',identifier));
 elsif level='area' then
  select i.institute_id::text into institute from public.institutes i where i.institute_id::text=identifier;
  if jsonb_typeof(target->'sensorIds')='array' and jsonb_array_length(target->'sensorIds')>0 then
   for sensor in select jsonb_array_elements_text(target->'sensorIds') loop
    if not exists(select 1 from public.sensors s where s.sensor_id::text=sensor and s.institute_id::text=identifier) then raise exception 'Report lane is outside its institute.' using errcode='22023';end if;
    places:=places||jsonb_build_array(jsonb_build_object('kind','corridor','id',sensor));
   end loop;
  else places:=jsonb_build_array(jsonb_build_object('kind','institute','id',identifier));end if;
 else raise exception 'Unsupported report source.' using errcode='22023';end if;
 if institute is null then raise exception 'Report source is unavailable.' using errcode='22023';end if;
 return jsonb_build_object('locations',places,'institutes',jsonb_build_array(institute));
end $$;
create function checkit_private.report_selection_target(selection jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select case when nullif(selection->>'floorNumber','') is not null then jsonb_build_object('level','floor','id',selection->>'floorNumber')
 else jsonb_build_object('level','area','id',selection->>'areaId') end;
$$;
create function checkit_private.report_layout_scope(document jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare layout jsonb:=document; elements jsonb; element jsonb; context jsonb; source jsonb; targets jsonb; resolved jsonb;
 places jsonb:='[]'; institutes text[]:='{}'; verified boolean:=true; has_data boolean; source_count integer;
begin
 if jsonb_typeof(layout)='string' then begin layout:=(layout#>>'{}')::jsonb;exception when others then return '{"verified":false,"locations":[],"institutes":[]}';end;end if;
 elements:=case when jsonb_typeof(layout)='array' then layout else layout->'elements' end;
 if jsonb_typeof(elements) is distinct from 'array' or jsonb_array_length(elements)>500 then return '{"verified":false,"locations":[],"institutes":[]}';end if;
 for element in select value from jsonb_array_elements(elements) loop
  if coalesce(element->>'type','') not in ('chart','summary','table','maxUsage') then
   if coalesce(element->>'type','') not in ('text','divider','image','attachment','link','data-notes') then verified:=false;end if;
   continue;end if;
  targets:='[]';context:=element->'snapshotContext';
  has_data:=element->'snapshotData' is not null and element->'snapshotData'<>'null'::jsonb;
  if has_data and jsonb_typeof(context)='object' then
   targets:=jsonb_build_array(context->'target',context->'secondaryTarget');
   if jsonb_typeof(context->'targets')='array' then targets:=targets||(context->'targets');end if;
  elsif has_data and nullif(element->>'snapshotKey','') is not null then
   begin
    context:=(element->>'snapshotKey')::jsonb;
    targets:=jsonb_build_array(jsonb_build_object('level',context->>'targetLevel','id',context->>'targetId','floorNumber',context->>'targetFloorNumber'));
    if jsonb_typeof(context->'targets')='array' then targets:=targets||(context->'targets');end if;
    if context->>'mode'='comparison' then targets:=targets||jsonb_build_array(jsonb_build_object('level',context->>'secondaryTargetLevel','id',context->>'secondaryTargetId','floorNumber',context->>'secondaryTargetFloorNumber'));end if;
   exception when others then verified:=false;end;
  elsif nullif(element->>'attachedChartId','') is not null and exists(select 1 from jsonb_array_elements(elements) chart where chart->>'type'='chart' and chart->>'id'=element->>'attachedChartId') then
   -- Linked tables and summaries render the attached chart's recorded sources.
   continue;
  elsif has_data then verified:=false;
  else
   source:=case when jsonb_typeof(element->'selections')='object' then element->'selections' else layout->'selections' end;
   targets:=jsonb_build_array(checkit_private.report_selection_target(source));
   if layout->>'mode'='comparison' then
    source:=case when jsonb_typeof(element->'comparisonSelections')='object' then element->'comparisonSelections' else layout->'comparisonSelections' end;
    targets:=targets||jsonb_build_array(checkit_private.report_selection_target(source));
    if jsonb_typeof(element->'comparisonSelectionList')='array' then
     for source in select value from jsonb_array_elements(element->'comparisonSelectionList') loop targets:=targets||jsonb_build_array(checkit_private.report_selection_target(source));end loop;
    end if;
   end if;
  end if;
  source_count:=0;
  for source in select value from jsonb_array_elements(targets) loop
   if nullif(source->>'id','') is null then continue;end if;
   source_count:=source_count+1;
   begin
    resolved:=checkit_private.report_resolve_target(source);
    places:=places||(resolved->'locations');
    institutes:=institutes||array(select jsonb_array_elements_text(resolved->'institutes'));
   exception when invalid_parameter_value then verified:=false;end;
  end loop;
  if has_data and source_count=0 then verified:=false;end if;
 end loop;
 select coalesce(jsonb_agg(value order by value->>'kind',value->>'id'),'[]') into places from(select distinct value from jsonb_array_elements(places)) p;
 if jsonb_array_length(places)>1000 then raise exception 'This report has too many source scopes. Start another report.' using errcode='22023';end if;
 select coalesce(array_agg(distinct i order by i),'{}') into institutes from unnest(institutes) i;
 return jsonb_build_object('verified',verified,'locations',places,'institutes',to_jsonb(institutes));
end $$;
create function checkit_private.report_subject_scope(subject uuid,institutes text[],places jsonb,verified boolean)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;place jsonb;
begin
 select * into actor from public.profile where id=subject;
 if actor.id is null or not 'analytics.read'=any(checkit_private.team_permissions(subject)) then return false;end if;
 -- Preserve the existing isolated review-workspace boundary even for System Admins.
 if exists(select 1 from unnest(institutes) i where not public.checkit_review_institute_visible(i)) then return false;end if;
 if actor.role='checkit_admin' then return true;end if;
 if not coalesce(verified,false) or places is null or jsonb_typeof(places) is distinct from 'array' or institutes is null or nullif(actor.assigned_institute::text,'') is null or cardinality(institutes)=0
  or exists(select 1 from unnest(institutes) i where i is distinct from actor.assigned_institute::text or not public.checkit_review_institute_visible(i)) then return false;end if;
 for place in select value from jsonb_array_elements(places) loop
  if place->>'kind'='institute' then
   if place->>'id' is distinct from actor.assigned_institute::text or not checkit_private.team_unrestricted(subject) then return false;end if;
  elsif not checkit_private.team_location_valid(actor.assigned_institute::text,place) or not checkit_private.team_can_delegate(subject,place) then return false;
  end if;
 end loop;
 return true;
end $$;
create function checkit_private.report_scope_for_user(target uuid,subject uuid)
returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from checkit_private.report_scopes s where s.report_id=target and checkit_private.report_subject_scope(subject,s.institutes,s.locations,s.verified));
$$;
create function public.report_scope_access(target uuid)
returns boolean language sql volatile security definer set search_path='' as $$
 select public.portal_account_ready() and public.mfa_access_allowed() and checkit_private.report_scope_for_user(target,auth.uid());
$$;
revoke all on function public.report_scope_access(uuid) from public,anon;
grant execute on function public.report_scope_access(uuid) to authenticated;
-- Seed source metadata only: retain all report contents, owners, timestamps and history.
do $backfill$ declare report record;version record;scope jsonb;places jsonb;institutes text[];verified boolean;begin
 for report in select * from public.saved_reports loop
  scope:=checkit_private.report_layout_scope(to_jsonb(report.layout_data));places:=scope->'locations';institutes:=array(select jsonb_array_elements_text(scope->'institutes'));verified:=(scope->>'verified')::boolean;
  for version in select snapshot from public.insight_report_versions where report_id=report.id loop
   scope:=checkit_private.report_layout_scope(version.snapshot->'layout_data');places:=places||(scope->'locations');institutes:=institutes||array(select jsonb_array_elements_text(scope->'institutes'));verified:=verified and (scope->>'verified')::boolean;
  end loop;
  if cardinality(institutes)=0 and nullif(report.assigned_institute::text,'') is not null then institutes:=array[report.assigned_institute::text];end if;
  select coalesce(jsonb_agg(value order by value->>'kind',value->>'id'),'[]') into places from(select distinct value from jsonb_array_elements(places)) p;
  select coalesce(array_agg(distinct i order by i),'{}') into institutes from unnest(institutes) i;
  insert into checkit_private.report_scopes values(report.id,institutes,places,verified);
 end loop;
end $backfill$;
create function checkit_private.record_report_scope()
returns trigger language plpgsql security definer set search_path='' as $$
declare scoped_report_id uuid;layout jsonb;scope jsonb;previous checkit_private.report_scopes;places jsonb;institutes text[];verified boolean;recipient public.profile;recipient_email text;
begin
 if tg_table_name='saved_reports' then
  if auth.uid() is not null and tg_op='UPDATE' then
   if new.owner_id is distinct from old.owner_id then raise exception 'Report ownership changes require the trusted account-management service.' using errcode='42501';end if;
   if auth.uid() is distinct from old.owner_id and (new.shared_with_emails is distinct from old.shared_with_emails or new.shared_access is distinct from old.shared_access) then raise exception 'Only the report owner can manage sharing.' using errcode='42501';end if;
  end if;
  scoped_report_id:=new.id;layout:=to_jsonb(new.layout_data);
 else scoped_report_id:=new.report_id;layout:=new.snapshot->'layout_data';end if;
 scope:=checkit_private.report_layout_scope(layout);
 select * into previous from checkit_private.report_scopes s where s.report_id=scoped_report_id for update;
 places:=coalesce(previous.locations,'[]')||(scope->'locations');institutes:=coalesce(previous.institutes,'{}')||array(select jsonb_array_elements_text(scope->'institutes'));
 verified:=coalesce(previous.verified,true) and (scope->>'verified')::boolean;
 if cardinality(institutes)=0 and tg_table_name='saved_reports' then
  select array[coalesce(nullif(new.assigned_institute::text,''),p.assigned_institute::text)] into institutes from public.profile p where p.id=coalesce(new.owner_id,auth.uid());
  institutes:=array_remove(institutes,null);
 end if;
 select coalesce(jsonb_agg(value order by value->>'kind',value->>'id'),'[]') into places from(select distinct value from jsonb_array_elements(places)) p;
 select coalesce(array_agg(distinct i order by i),'{}') into institutes from unnest(institutes) i;
 if jsonb_array_length(places)>1000 then raise exception 'This report has too many source scopes. Start another report.' using errcode='22023';end if;
 if auth.uid() is not null and not checkit_private.report_subject_scope(auth.uid(),institutes,places,verified) then
  raise exception 'This report includes inaccessible sources or unverifiable history. Create a new report using sources within your location access.' using errcode='42501';end if;
 if tg_table_name='saved_reports' then
  if cardinality(institutes)=1 then new.assigned_institute:=institutes[1];end if;
  -- Scope changes cannot silently widen a recipient's shared snapshot access.
  if auth.uid() is not null and (tg_op='INSERT' or new.shared_with_emails is distinct from old.shared_with_emails or new.shared_access is distinct from old.shared_access or places is distinct from previous.locations or institutes is distinct from previous.institutes) then
   foreach recipient_email in array coalesce(new.shared_with_emails,'{}') loop
    select * into recipient from public.profile p where lower(p.email)=lower(recipient_email);
    if recipient.id is null or not checkit_private.report_subject_scope(recipient.id,institutes,places,verified)
     or (new.shared_access->>lower(recipient_email)='editor' and not 'reports.manage'=any(checkit_private.team_permissions(recipient.id))) then
     raise exception 'Share only with members whose permissions and location access cover this report.' using errcode='42501';end if;
   end loop;
  end if;
 end if;
 insert into checkit_private.report_scopes values(scoped_report_id,institutes,places,verified)
 on conflict on constraint report_scopes_pkey do update set institutes=excluded.institutes,locations=excluded.locations,verified=excluded.verified
 where (report_scopes.institutes,report_scopes.locations,report_scopes.verified) is distinct from (excluded.institutes,excluded.locations,excluded.verified);
 return new;
end $$;
create trigger zzzz_record_report_scope before insert or update on public.saved_reports for each row execute function checkit_private.record_report_scope();
create trigger zzzz_record_version_scope before insert on public.insight_report_versions for each row execute function checkit_private.record_report_scope();
-- Replace the old all-or-nothing snapshot block with the recorded live scope.
do $policies$ declare item record;condition text;begin
 for item in select tablename from pg_tables where schemaname='public' and (tablename='saved_reports' or tablename like 'insight_report_%' or tablename='report_shares') loop
  condition:=case when item.tablename='saved_reports' then 'public.report_scope_access(id)' else 'public.report_scope_access(report_id)' end;
  execute format('drop policy if exists team_snapshot_boundary on public.%I',item.tablename);
  execute format('create policy team_snapshot_boundary on public.%I as restrictive for all to authenticated using(%s) with check(%s)',item.tablename,condition,condition);
 end loop;
end $policies$;
-- Every SECURITY DEFINER workflow path must check the same scope, including
-- owner/editor shares, historical versions and delegated report commands.
do $guards$ declare original text;definition text;item record;body text;begin
 select prosrc into body from pg_proc where oid='checkit_reports_private.access(uuid,uuid,boolean)'::regprocedure;
 body:=regexp_replace(body,';[[:space:]]*$','');
 execute format('create or replace function checkit_reports_private.access(p_report_id uuid,p_user_id uuid,p_edit boolean default false) returns boolean language plpgsql volatile security definer set search_path='''' as %L',
  'begin if not coalesce(('||body||'),false) then return false;end if; if p_edit and not ''reports.manage''=any(checkit_private.team_permissions(p_user_id)) then return false;end if;return checkit_private.report_scope_for_user(p_report_id,p_user_id);end;');
 for item in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where (n.nspname='checkit_reports_private' and p.proname='command') or (n.nspname='public' and p.proname in ('insights_report_workspace','update_saved_report_access')) loop
  original:=pg_get_functiondef(item.oid);
  definition:=replace(original,$old$if auth.uid() is not null and not checkit_private.team_unrestricted(auth.uid()) then raise exception 'Full location access is required for saved reports.' using errcode='42501'; end if;$old$,
   $new$if auth.uid() is not null and not public.report_scope_access(p_report_id) then raise exception 'This report is outside your current location access.' using errcode='42501';end if;$new$);
  if definition=original then raise exception 'Review the scoped report entry point %.',item.oid::regprocedure;end if;execute definition;
 end loop;
 original:=pg_get_functiondef('checkit_private.team_capability_write_guard()'::regprocedure);
 definition:=replace(original,$old$if permission='reports.manage' and not checkit_private.team_unrestricted(auth.uid()) then raise exception 'Full location access is required for saved reports.' using errcode='42501'; end if;$old$,'');
 if definition=original then raise exception 'Review the report write capability guard.';end if;execute definition;
end $guards$;
create function public.authorize_report_scope(p_report_id uuid default null,p_layout_data jsonb default null)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare scope jsonb;institutes text[];begin
 perform public.require_mfa();
 if not public.portal_account_ready() or not public.mfa_access_allowed() or not public.team_has_permission('analytics.read') then raise exception 'Sign in to verify report access.' using errcode='42501';end if;
 if p_report_id is not null and not checkit_reports_private.access(p_report_id,auth.uid(),false) then raise exception 'This report is outside your current access.' using errcode='42501';end if;
 if p_layout_data is not null then
  scope:=checkit_private.report_layout_scope(p_layout_data);institutes:=array(select jsonb_array_elements_text(scope->'institutes'));
  if cardinality(institutes)=0 then select array[assigned_institute::text] into institutes from public.profile where id=auth.uid();end if;
  if not checkit_private.report_subject_scope(auth.uid(),institutes,scope->'locations',(scope->>'verified')::boolean) then raise exception 'Select report sources within your location access. Replace chart snapshots whose source locations cannot be verified.' using errcode='42501';end if;
 end if;
 return true;
end $$;
revoke all on function public.authorize_report_scope(uuid,jsonb) from public,anon;
grant execute on function public.authorize_report_scope(uuid,jsonb) to authenticated;
revoke all on function checkit_private.report_resolve_target(jsonb),checkit_private.report_selection_target(jsonb),checkit_private.report_layout_scope(jsonb),checkit_private.report_subject_scope(uuid,text[],jsonb,boolean),checkit_private.report_scope_for_user(uuid,uuid),checkit_private.record_report_scope() from public,anon,authenticated;
notify pgrst,'reload schema';
insert into supabase_migrations.schema_migrations(version,name,statements) values('20261202020000','scoped_insight_reports',array[$source$-- Server-owned source envelopes for reports and their retained history.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create table checkit_private.report_scopes (
 report_id uuid primary key references public.saved_reports(id) on delete cascade deferrable initially deferred,
 institutes text[] not null default '{}',locations jsonb not null default '[]',verified boolean not null default false,
 check(jsonb_typeof(locations)='array' and jsonb_array_length(locations)<=1000)
);
alter table checkit_private.report_scopes enable row level security;
revoke all on checkit_private.report_scopes from public,anon,authenticated;
create function checkit_private.report_resolve_target(target jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare identifier text:=target->>'id';level text:=target->>'level';institute text;sensor text;places jsonb:='[]';begin
 if level in ('floor','room','corridor') then
  select s.institute_id::text into institute from public.sensors s where s.sensor_id::text=identifier;
  places:=jsonb_build_array(jsonb_build_object('kind','corridor','id',identifier));
 elsif level='area' then
  select i.institute_id::text into institute from public.institutes i where i.institute_id::text=identifier;
  if jsonb_typeof(target->'sensorIds')='array' and jsonb_array_length(target->'sensorIds')>0 then
   for sensor in select jsonb_array_elements_text(target->'sensorIds') loop
    if not exists(select 1 from public.sensors s where s.sensor_id::text=sensor and s.institute_id::text=identifier) then raise exception 'Report lane is outside its institute.' using errcode='22023';end if;
    places:=places||jsonb_build_array(jsonb_build_object('kind','corridor','id',sensor));
   end loop;
  else places:=jsonb_build_array(jsonb_build_object('kind','institute','id',identifier));end if;
 else raise exception 'Unsupported report source.' using errcode='22023';end if;
 if institute is null then raise exception 'Report source is unavailable.' using errcode='22023';end if;
 return jsonb_build_object('locations',places,'institutes',jsonb_build_array(institute));
end $$;
create function checkit_private.report_selection_target(selection jsonb)
returns jsonb language sql immutable set search_path='' as $$
 select case when nullif(selection->>'floorNumber','') is not null then jsonb_build_object('level','floor','id',selection->>'floorNumber')
 else jsonb_build_object('level','area','id',selection->>'areaId') end;
$$;
create function checkit_private.report_layout_scope(document jsonb)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare layout jsonb:=document; elements jsonb; element jsonb; context jsonb; source jsonb; targets jsonb; resolved jsonb;
 places jsonb:='[]'; institutes text[]:='{}'; verified boolean:=true; has_data boolean; source_count integer;
begin
 if jsonb_typeof(layout)='string' then begin layout:=(layout#>>'{}')::jsonb;exception when others then return '{"verified":false,"locations":[],"institutes":[]}';end;end if;
 elements:=case when jsonb_typeof(layout)='array' then layout else layout->'elements' end;
 if jsonb_typeof(elements) is distinct from 'array' or jsonb_array_length(elements)>500 then return '{"verified":false,"locations":[],"institutes":[]}';end if;
 for element in select value from jsonb_array_elements(elements) loop
  if coalesce(element->>'type','') not in ('chart','summary','table','maxUsage') then
   if coalesce(element->>'type','') not in ('text','divider','image','attachment','link','data-notes') then verified:=false;end if;
   continue;end if;
  targets:='[]';context:=element->'snapshotContext';
  has_data:=element->'snapshotData' is not null and element->'snapshotData'<>'null'::jsonb;
  if has_data and jsonb_typeof(context)='object' then
   targets:=jsonb_build_array(context->'target',context->'secondaryTarget');
   if jsonb_typeof(context->'targets')='array' then targets:=targets||(context->'targets');end if;
  elsif has_data and nullif(element->>'snapshotKey','') is not null then
   begin
    context:=(element->>'snapshotKey')::jsonb;
    targets:=jsonb_build_array(jsonb_build_object('level',context->>'targetLevel','id',context->>'targetId','floorNumber',context->>'targetFloorNumber'));
    if jsonb_typeof(context->'targets')='array' then targets:=targets||(context->'targets');end if;
    if context->>'mode'='comparison' then targets:=targets||jsonb_build_array(jsonb_build_object('level',context->>'secondaryTargetLevel','id',context->>'secondaryTargetId','floorNumber',context->>'secondaryTargetFloorNumber'));end if;
   exception when others then verified:=false;end;
  elsif nullif(element->>'attachedChartId','') is not null and exists(select 1 from jsonb_array_elements(elements) chart where chart->>'type'='chart' and chart->>'id'=element->>'attachedChartId') then
   -- Linked tables and summaries render the attached chart's recorded sources.
   continue;
  elsif has_data then verified:=false;
  else
   source:=case when jsonb_typeof(element->'selections')='object' then element->'selections' else layout->'selections' end;
   targets:=jsonb_build_array(checkit_private.report_selection_target(source));
   if layout->>'mode'='comparison' then
    source:=case when jsonb_typeof(element->'comparisonSelections')='object' then element->'comparisonSelections' else layout->'comparisonSelections' end;
    targets:=targets||jsonb_build_array(checkit_private.report_selection_target(source));
    if jsonb_typeof(element->'comparisonSelectionList')='array' then
     for source in select value from jsonb_array_elements(element->'comparisonSelectionList') loop targets:=targets||jsonb_build_array(checkit_private.report_selection_target(source));end loop;
    end if;
   end if;
  end if;
  source_count:=0;
  for source in select value from jsonb_array_elements(targets) loop
   if nullif(source->>'id','') is null then continue;end if;
   source_count:=source_count+1;
   begin
    resolved:=checkit_private.report_resolve_target(source);
    places:=places||(resolved->'locations');
    institutes:=institutes||array(select jsonb_array_elements_text(resolved->'institutes'));
   exception when invalid_parameter_value then verified:=false;end;
  end loop;
  if has_data and source_count=0 then verified:=false;end if;
 end loop;
 select coalesce(jsonb_agg(value order by value->>'kind',value->>'id'),'[]') into places from(select distinct value from jsonb_array_elements(places)) p;
 if jsonb_array_length(places)>1000 then raise exception 'This report has too many source scopes. Start another report.' using errcode='22023';end if;
 select coalesce(array_agg(distinct i order by i),'{}') into institutes from unnest(institutes) i;
 return jsonb_build_object('verified',verified,'locations',places,'institutes',to_jsonb(institutes));
end $$;
create function checkit_private.report_subject_scope(subject uuid,institutes text[],places jsonb,verified boolean)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare actor public.profile;place jsonb;
begin
 select * into actor from public.profile where id=subject;
 if actor.id is null or not 'analytics.read'=any(checkit_private.team_permissions(subject)) then return false;end if;
 -- Preserve the existing isolated review-workspace boundary even for System Admins.
 if exists(select 1 from unnest(institutes) i where not public.checkit_review_institute_visible(i)) then return false;end if;
 if actor.role='checkit_admin' then return true;end if;
 if not coalesce(verified,false) or places is null or jsonb_typeof(places) is distinct from 'array' or institutes is null or nullif(actor.assigned_institute::text,'') is null or cardinality(institutes)=0
  or exists(select 1 from unnest(institutes) i where i is distinct from actor.assigned_institute::text or not public.checkit_review_institute_visible(i)) then return false;end if;
 for place in select value from jsonb_array_elements(places) loop
  if place->>'kind'='institute' then
   if place->>'id' is distinct from actor.assigned_institute::text or not checkit_private.team_unrestricted(subject) then return false;end if;
  elsif not checkit_private.team_location_valid(actor.assigned_institute::text,place) or not checkit_private.team_can_delegate(subject,place) then return false;
  end if;
 end loop;
 return true;
end $$;
create function checkit_private.report_scope_for_user(target uuid,subject uuid)
returns boolean language sql volatile security definer set search_path='' as $$
 select exists(select 1 from checkit_private.report_scopes s where s.report_id=target and checkit_private.report_subject_scope(subject,s.institutes,s.locations,s.verified));
$$;
create function public.report_scope_access(target uuid)
returns boolean language sql volatile security definer set search_path='' as $$
 select public.portal_account_ready() and public.mfa_access_allowed() and checkit_private.report_scope_for_user(target,auth.uid());
$$;
revoke all on function public.report_scope_access(uuid) from public,anon;
grant execute on function public.report_scope_access(uuid) to authenticated;
-- Seed source metadata only: retain all report contents, owners, timestamps and history.
do $backfill$ declare report record;version record;scope jsonb;places jsonb;institutes text[];verified boolean;begin
 for report in select * from public.saved_reports loop
  scope:=checkit_private.report_layout_scope(to_jsonb(report.layout_data));places:=scope->'locations';institutes:=array(select jsonb_array_elements_text(scope->'institutes'));verified:=(scope->>'verified')::boolean;
  for version in select snapshot from public.insight_report_versions where report_id=report.id loop
   scope:=checkit_private.report_layout_scope(version.snapshot->'layout_data');places:=places||(scope->'locations');institutes:=institutes||array(select jsonb_array_elements_text(scope->'institutes'));verified:=verified and (scope->>'verified')::boolean;
  end loop;
  if cardinality(institutes)=0 and nullif(report.assigned_institute::text,'') is not null then institutes:=array[report.assigned_institute::text];end if;
  select coalesce(jsonb_agg(value order by value->>'kind',value->>'id'),'[]') into places from(select distinct value from jsonb_array_elements(places)) p;
  select coalesce(array_agg(distinct i order by i),'{}') into institutes from unnest(institutes) i;
  insert into checkit_private.report_scopes values(report.id,institutes,places,verified);
 end loop;
end $backfill$;
create function checkit_private.record_report_scope()
returns trigger language plpgsql security definer set search_path='' as $$
declare scoped_report_id uuid;layout jsonb;scope jsonb;previous checkit_private.report_scopes;places jsonb;institutes text[];verified boolean;recipient public.profile;recipient_email text;
begin
 if tg_table_name='saved_reports' then
  if auth.uid() is not null and tg_op='UPDATE' then
   if new.owner_id is distinct from old.owner_id then raise exception 'Report ownership changes require the trusted account-management service.' using errcode='42501';end if;
   if auth.uid() is distinct from old.owner_id and (new.shared_with_emails is distinct from old.shared_with_emails or new.shared_access is distinct from old.shared_access) then raise exception 'Only the report owner can manage sharing.' using errcode='42501';end if;
  end if;
  scoped_report_id:=new.id;layout:=to_jsonb(new.layout_data);
 else scoped_report_id:=new.report_id;layout:=new.snapshot->'layout_data';end if;
 scope:=checkit_private.report_layout_scope(layout);
 select * into previous from checkit_private.report_scopes s where s.report_id=scoped_report_id for update;
 places:=coalesce(previous.locations,'[]')||(scope->'locations');institutes:=coalesce(previous.institutes,'{}')||array(select jsonb_array_elements_text(scope->'institutes'));
 verified:=coalesce(previous.verified,true) and (scope->>'verified')::boolean;
 if cardinality(institutes)=0 and tg_table_name='saved_reports' then
  select array[coalesce(nullif(new.assigned_institute::text,''),p.assigned_institute::text)] into institutes from public.profile p where p.id=coalesce(new.owner_id,auth.uid());
  institutes:=array_remove(institutes,null);
 end if;
 select coalesce(jsonb_agg(value order by value->>'kind',value->>'id'),'[]') into places from(select distinct value from jsonb_array_elements(places)) p;
 select coalesce(array_agg(distinct i order by i),'{}') into institutes from unnest(institutes) i;
 if jsonb_array_length(places)>1000 then raise exception 'This report has too many source scopes. Start another report.' using errcode='22023';end if;
 if auth.uid() is not null and not checkit_private.report_subject_scope(auth.uid(),institutes,places,verified) then
  raise exception 'This report includes inaccessible sources or unverifiable history. Create a new report using sources within your location access.' using errcode='42501';end if;
 if tg_table_name='saved_reports' then
  if cardinality(institutes)=1 then new.assigned_institute:=institutes[1];end if;
  -- Scope changes cannot silently widen a recipient's shared snapshot access.
  if auth.uid() is not null and (tg_op='INSERT' or new.shared_with_emails is distinct from old.shared_with_emails or new.shared_access is distinct from old.shared_access or places is distinct from previous.locations or institutes is distinct from previous.institutes) then
   foreach recipient_email in array coalesce(new.shared_with_emails,'{}') loop
    select * into recipient from public.profile p where lower(p.email)=lower(recipient_email);
    if recipient.id is null or not checkit_private.report_subject_scope(recipient.id,institutes,places,verified)
     or (new.shared_access->>lower(recipient_email)='editor' and not 'reports.manage'=any(checkit_private.team_permissions(recipient.id))) then
     raise exception 'Share only with members whose permissions and location access cover this report.' using errcode='42501';end if;
   end loop;
  end if;
 end if;
 insert into checkit_private.report_scopes values(scoped_report_id,institutes,places,verified)
 on conflict on constraint report_scopes_pkey do update set institutes=excluded.institutes,locations=excluded.locations,verified=excluded.verified
 where (report_scopes.institutes,report_scopes.locations,report_scopes.verified) is distinct from (excluded.institutes,excluded.locations,excluded.verified);
 return new;
end $$;
create trigger zzzz_record_report_scope before insert or update on public.saved_reports for each row execute function checkit_private.record_report_scope();
create trigger zzzz_record_version_scope before insert on public.insight_report_versions for each row execute function checkit_private.record_report_scope();
-- Replace the old all-or-nothing snapshot block with the recorded live scope.
do $policies$ declare item record;condition text;begin
 for item in select tablename from pg_tables where schemaname='public' and (tablename='saved_reports' or tablename like 'insight_report_%' or tablename='report_shares') loop
  condition:=case when item.tablename='saved_reports' then 'public.report_scope_access(id)' else 'public.report_scope_access(report_id)' end;
  execute format('drop policy if exists team_snapshot_boundary on public.%I',item.tablename);
  execute format('create policy team_snapshot_boundary on public.%I as restrictive for all to authenticated using(%s) with check(%s)',item.tablename,condition,condition);
 end loop;
end $policies$;
-- Every SECURITY DEFINER workflow path must check the same scope, including
-- owner/editor shares, historical versions and delegated report commands.
do $guards$ declare original text;definition text;item record;body text;begin
 select prosrc into body from pg_proc where oid='checkit_reports_private.access(uuid,uuid,boolean)'::regprocedure;
 body:=regexp_replace(body,';[[:space:]]*$','');
 execute format('create or replace function checkit_reports_private.access(p_report_id uuid,p_user_id uuid,p_edit boolean default false) returns boolean language plpgsql volatile security definer set search_path='''' as %L',
  'begin if not coalesce(('||body||'),false) then return false;end if; if p_edit and not ''reports.manage''=any(checkit_private.team_permissions(p_user_id)) then return false;end if;return checkit_private.report_scope_for_user(p_report_id,p_user_id);end;');
 for item in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where (n.nspname='checkit_reports_private' and p.proname='command') or (n.nspname='public' and p.proname in ('insights_report_workspace','update_saved_report_access')) loop
  original:=pg_get_functiondef(item.oid);
  definition:=replace(original,$old$if auth.uid() is not null and not checkit_private.team_unrestricted(auth.uid()) then raise exception 'Full location access is required for saved reports.' using errcode='42501'; end if;$old$,
   $new$if auth.uid() is not null and not public.report_scope_access(p_report_id) then raise exception 'This report is outside your current location access.' using errcode='42501';end if;$new$);
  if definition=original then raise exception 'Review the scoped report entry point %.',item.oid::regprocedure;end if;execute definition;
 end loop;
 original:=pg_get_functiondef('checkit_private.team_capability_write_guard()'::regprocedure);
 definition:=replace(original,$old$if permission='reports.manage' and not checkit_private.team_unrestricted(auth.uid()) then raise exception 'Full location access is required for saved reports.' using errcode='42501'; end if;$old$,'');
 if definition=original then raise exception 'Review the report write capability guard.';end if;execute definition;
end $guards$;
create function public.authorize_report_scope(p_report_id uuid default null,p_layout_data jsonb default null)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare scope jsonb;institutes text[];begin
 perform public.require_mfa();
 if not public.portal_account_ready() or not public.mfa_access_allowed() or not public.team_has_permission('analytics.read') then raise exception 'Sign in to verify report access.' using errcode='42501';end if;
 if p_report_id is not null and not checkit_reports_private.access(p_report_id,auth.uid(),false) then raise exception 'This report is outside your current access.' using errcode='42501';end if;
 if p_layout_data is not null then
  scope:=checkit_private.report_layout_scope(p_layout_data);institutes:=array(select jsonb_array_elements_text(scope->'institutes'));
  if cardinality(institutes)=0 then select array[assigned_institute::text] into institutes from public.profile where id=auth.uid();end if;
  if not checkit_private.report_subject_scope(auth.uid(),institutes,scope->'locations',(scope->>'verified')::boolean) then raise exception 'Select report sources within your location access. Replace chart snapshots whose source locations cannot be verified.' using errcode='42501';end if;
 end if;
 return true;
end $$;
revoke all on function public.authorize_report_scope(uuid,jsonb) from public,anon;
grant execute on function public.authorize_report_scope(uuid,jsonb) to authenticated;
revoke all on function checkit_private.report_resolve_target(jsonb),checkit_private.report_selection_target(jsonb),checkit_private.report_layout_scope(jsonb),checkit_private.report_subject_scope(uuid,text[],jsonb,boolean),checkit_private.report_scope_for_user(uuid,uuid),checkit_private.record_report_scope() from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
$source$]);
commit;
