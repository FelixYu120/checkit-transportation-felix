-- System-admin history, customer details and reversible member suspension.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
alter table public.profile add column suspended_at timestamptz, add column suspended_by uuid;
alter table public.profile add constraint member_suspension_pair check ((suspended_at is null)=(suspended_by is null));
create table checkit_private.member_status_authorizations (
 transaction_id text not null, subject_id uuid not null, actor_id uuid not null, suspend boolean not null,
 primary key(transaction_id,subject_id)
);
create table checkit_private.admin_activity (
 id uuid primary key default gen_random_uuid(), occurred_at timestamptz not null default clock_timestamp(),
 actor_id uuid, actor_name text, actor_email text, action text not null, subject_kind text not null,
 subject_id text not null, subject_name text not null, workspace_id text, details jsonb not null default '{}',
 source_key text unique
);
create index admin_activity_timeline on checkit_private.admin_activity(occurred_at desc,id desc);
create index admin_activity_subject on checkit_private.admin_activity(subject_id);
create table checkit_private.organization_details (
 subject_id text primary key references public.institutes(institute_id),
 contacts jsonb not null default '[]', onboarding_status text not null default 'not_started'
  check(onboarding_status in ('not_started','in_progress','ready','on_hold')),
 version bigint not null default 1, updated_at timestamptz not null default clock_timestamp(), updated_by uuid not null
);
alter table checkit_private.member_status_authorizations enable row level security;
alter table checkit_private.admin_activity enable row level security;
alter table checkit_private.organization_details enable row level security;
revoke all on checkit_private.member_status_authorizations,checkit_private.admin_activity,checkit_private.organization_details from public,anon,authenticated,service_role;

create function checkit_private.member_access_active(subject uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profile p where p.id=subject and p.suspended_at is null and
  (p.role='checkit_admin' or not exists(select 1 from public.institutes i
   where i.institute_id::text=p.assigned_institute::text and i.archived_at is not null)));
$$;
revoke all on function checkit_private.member_access_active(uuid) from public,anon,authenticated,service_role;
create or replace function checkit_private.organization_actor_active()
returns boolean language sql stable security definer set search_path='' as $$
 select checkit_private.member_access_active(auth.uid());
$$;
-- Subject-based service/report/invitation checks also lose suspended authority.
-- Retain original function OIDs, permissions and active members' scopes.
do $permissions$ declare item text; definition text; replacement text; result_type text; result_sql text; begin
 foreach item in array array['team_permissions','team_unrestricted'] loop
  definition:=pg_get_functiondef(to_regprocedure('checkit_private.'||item||'(uuid)'));
  replacement:=replace(definition,'FUNCTION checkit_private.'||item||'(', 'FUNCTION checkit_private.'||item||'_before_admin_operations(');
  if definition is null or replacement=definition then raise exception 'Review team authority function %',item;end if;
  execute replacement;
  execute format('revoke all on function checkit_private.%I(uuid) from public,anon,authenticated,service_role',item||'_before_admin_operations');
  result_type:=case when item='team_permissions' then 'text[]' else 'boolean' end;
  result_sql:=case when item='team_permissions' then 'select case when checkit_private.member_access_active(subject) then checkit_private.team_permissions_before_admin_operations(subject) else array[]::text[] end;'
   else 'select checkit_private.member_access_active(subject) and checkit_private.team_unrestricted_before_admin_operations(subject);' end;
  execute format('create or replace function checkit_private.%I(subject uuid) returns %s language sql stable security definer set search_path='''' as %L',item,result_type,result_sql);
 end loop;
end $permissions$;

create function public.portal_member_access_status()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('suspended',exists(select 1 from public.profile p where p.id=auth.uid() and p.suspended_at is not null));
$$;
revoke all on function public.portal_member_access_status() from public,anon,service_role;
grant execute on function public.portal_member_access_status() to authenticated;

create function checkit_private.append_admin_activity(event_action text,kind text,subject text,label text,workspace text,
 event_details jsonb default '{}',event_actor uuid default auth.uid(),event_source text default null,event_time timestamptz default clock_timestamp())
returns void language plpgsql security definer set search_path='' as $$
begin
 insert into checkit_private.admin_activity(occurred_at,actor_id,actor_name,actor_email,action,subject_kind,subject_id,subject_name,workspace_id,details,source_key)
 select event_time,event_actor,p.full_name,p.email,event_action,kind,subject,coalesce(nullif(label,''),subject),workspace,event_details,event_source
 from (select 1) seed left join public.profile p on p.id=event_actor on conflict(source_key) do nothing;
end $$;
revoke all on function checkit_private.append_admin_activity(text,text,text,text,text,jsonb,uuid,text,timestamptz) from public,anon,authenticated,service_role;

create function checkit_private.guard_member_status()
returns trigger language plpgsql security definer set search_path='' as $$
declare permitted uuid;
begin
 if tg_op='INSERT' then
  if new.suspended_at is not null or new.suspended_by is not null then raise exception 'Use the verified member suspension action.' using errcode='42501'; end if;
 elsif new.suspended_at is distinct from old.suspended_at or new.suspended_by is distinct from old.suspended_by then
  delete from checkit_private.member_status_authorizations a where a.transaction_id=pg_current_xact_id()::text
   and a.subject_id=old.id and a.actor_id=auth.uid() and a.suspend=(new.suspended_at is not null) returning a.actor_id into permitted;
  if permitted is null or old.id=auth.uid() or new.id is distinct from old.id then raise exception 'Use the verified member suspension action.' using errcode='42501'; end if;
 end if;
 return new;
end $$;
revoke all on function checkit_private.guard_member_status() from public,anon,authenticated,service_role;
create trigger aab_verified_member_status before insert or update on public.profile for each row execute function checkit_private.guard_member_status();

create function public.system_admin_member_status(target_profile_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare member record;
begin
 perform checkit_private.require_organization_removal_admin();
 select p.*,p.xmin::text||':'||p.ctid::text as revision into member from public.profile p where p.id=target_profile_id;
 if not found or (member.assigned_institute::text='rvbd290f' and not exists(select 1 from public.profile p where p.id=auth.uid() and p.assigned_institute::text='rvbd290f')) then raise exception 'Member is unavailable.' using errcode='42501'; end if;
 return jsonb_build_object('id',member.id,'full_name',member.full_name,'email',member.email,'role',member.role,
  'confirmation_name',coalesce(nullif(btrim(member.full_name),''),member.email),'suspended_at',member.suspended_at,
  'version',member.revision,'is_self',member.id=auth.uid());
end $$;
create function public.set_system_admin_member_suspended(target_profile_id uuid,confirmation_name text,expected_version text,suspend boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; member record; result jsonb;
begin
 perform set_config('lock_timeout','3s',true);
 actor:=checkit_private.require_organization_removal_admin();
 if target_profile_id=actor or suspend is null then raise exception 'You cannot change your own account status.' using errcode='42501'; end if;
 -- A locked, active caller always remains available to manage System Admins.
 perform 1 from public.profile where id=actor and role='checkit_admin' and suspended_at is null for share;
 if not found then raise exception 'Active System Admin access required.' using errcode='42501'; end if;
 select p.*,p.xmin::text||':'||p.ctid::text as revision into member from public.profile p where p.id=target_profile_id for update;
 if not found then raise exception 'Member is unavailable.' using errcode='42501'; end if;
 result:=public.system_admin_member_status(target_profile_id);
 if confirmation_name is distinct from result->>'confirmation_name' or expected_version is distinct from member.revision
  or suspend=(member.suspended_at is not null) then raise exception 'Member changed. Check again.' using errcode='40001'; end if;
 insert into checkit_private.member_status_authorizations values(pg_current_xact_id()::text,target_profile_id,actor,suspend);
 update public.profile set suspended_at=case when suspend then clock_timestamp() else null end,
  suspended_by=case when suspend then actor else null end where id=target_profile_id;
 return public.system_admin_member_status(target_profile_id);
end $$;
revoke all on function public.system_admin_member_status(uuid),public.set_system_admin_member_suspended(uuid,text,text,boolean) from public,anon,service_role;
grant execute on function public.system_admin_member_status(uuid),public.set_system_admin_member_suspended(uuid,text,text,boolean) to authenticated;

-- Record real committed changes, including role/group changes outside this UI.
create function checkit_private.capture_admin_activity()
returns trigger language plpgsql security definer set search_path='' as $$
declare previous jsonb:='{}'; current_row jsonb:='{}'; item jsonb; event text; subject text; label text; workspace text; kind text; changes jsonb:='{}';
begin
 if tg_op<>'INSERT' then previous:=to_jsonb(old); end if;
 if tg_op<>'DELETE' then current_row:=to_jsonb(new); end if;
 item:=case when tg_op='DELETE' then previous else current_row end;
 if tg_table_name='institutes' then
  kind:='organization';subject:=item->>'institute_id';label:=item->>'full_name';workspace:=subject;
  if tg_op='INSERT' then event:='organization_created';
  elsif tg_op='DELETE' then event:='organization_removed';
  elsif current_row->'archived_at' is distinct from previous->'archived_at' then event:=case when current_row->>'archived_at' is null then 'organization_restored' else 'organization_archived' end;
  elsif current_row->>'full_name' is distinct from previous->>'full_name' then event:='organization_updated'; else return null; end if;
 elsif tg_table_name='profile' then
  kind:='member';subject:=item->>'id';label:=coalesce(nullif(item->>'full_name',''),item->>'email',subject);workspace:=item->>'assigned_institute';
  if tg_op='DELETE' then event:='member_removed';
  elsif tg_op='INSERT' then event:='member_created';
  elsif current_row->'suspended_at' is distinct from previous->'suspended_at' then event:=case when current_row->>'suspended_at' is null then 'member_reactivated' else 'member_suspended' end;
  elsif current_row->'role' is distinct from previous->'role' or current_row->'assigned_institute' is distinct from previous->'assigned_institute' then
   event:='member_access_changed';changes:=jsonb_build_object('previous_role',previous->'role','role',current_row->'role','previous_workspace',previous->'assigned_institute');
  else return null; end if;
 elsif tg_table_name='organization_details' then
  if tg_op='UPDATE' and previous->'contacts'=current_row->'contacts' and previous->'onboarding_status'=current_row->'onboarding_status' then return null; end if;
  kind:='organization';subject:=item->>'subject_id';workspace:=subject;
  select full_name into label from public.institutes where institute_id::text=subject;
  event:='organization_details_updated';changes:=jsonb_build_object('onboarding_status',item->'onboarding_status');
 else
  if tg_op='UPDATE' and (previous-'updated_at'-'version')=(current_row-'updated_at'-'version') then return null; end if;
  workspace:=item->>'institute_id';
  if tg_table_name in ('team_access','team_role_memberships') then
   kind:='member';subject:=item->>'profile_id';select coalesce(nullif(full_name,''),email) into label from public.profile where id::text=subject;
   event:=case when tg_table_name='team_access' then 'member_scope_changed' else 'member_role_changed' end;
  else kind:=case when tg_table_name='team_roles' then 'role' else 'group' end;subject:=item->>'id';label:=item->>'name';event:=case when tg_table_name='team_roles' then 'role_changed' else 'group_changed' end;
  end if;
  changes:=jsonb_build_object('operation',lower(tg_op),'before',jsonb_build_object('permissions',previous->'permissions','access_mode',previous->'access_mode','locations',previous->'locations','groups',previous->'groups','role_id',previous->'role_id'),'after',jsonb_build_object('permissions',current_row->'permissions','access_mode',current_row->'access_mode','locations',current_row->'locations','groups',current_row->'groups','role_id',current_row->'role_id'));
 end if;
 perform checkit_private.append_admin_activity(event,kind,subject,label,workspace,changes);
 return null;
end $$;
revoke all on function checkit_private.capture_admin_activity() from public,anon,authenticated,service_role;
create trigger admin_activity_organizations after insert or update or delete on public.institutes for each row execute function checkit_private.capture_admin_activity();
create trigger admin_activity_members after insert or update or delete on public.profile for each row execute function checkit_private.capture_admin_activity();
create trigger admin_activity_details after insert or update on checkit_private.organization_details for each row execute function checkit_private.capture_admin_activity();
do $$ declare item text; begin
 foreach item in array array['team_access','team_role_memberships','team_roles','team_groups'] loop
  execute format('create trigger admin_activity_access after insert or update or delete on checkit_private.%I for each row execute function checkit_private.capture_admin_activity()',item);
 end loop;
end $$;

-- Never consume a previously reserved plan after its inviter is suspended.
create function checkit_private.guard_suspended_invitation()
returns trigger language plpgsql security definer set search_path='' as $$
declare inviter uuid;
begin
 if tg_table_name='team_invitation_requests' then inviter:=new.actor_id;
 else
  select r.actor_id into inviter from auth.users u join checkit_private.team_invitation_requests r
   on r.id::text=u.raw_user_meta_data->>'team_invitation_plan' where u.id=new.id;
 end if;
 if exists(select 1 from public.profile where (id=inviter or (tg_table_name='profile' and id=new.id)) and suspended_at is not null) then
  raise exception 'This member is suspended.' using errcode='42501'; end if;
 return new;
end $$;
revoke all on function checkit_private.guard_suspended_invitation() from public,anon,authenticated,service_role;
create trigger zzzz_unsuspended_inviter before insert or update on checkit_private.team_invitation_requests for each row execute function checkit_private.guard_suspended_invitation();
create trigger zzzz_unsuspended_profile_inviter before insert on public.profile for each row execute function checkit_private.guard_suspended_invitation();

-- Stop suspended recipients before the email API is invoked, including resends.
do $delivery$ declare definition text; replacement text; signature text; snapshot text; begin
 for signature,snapshot in select * from (values
  ('public.authorize_invitation_delivery(uuid,uuid)','authorize_invitation_member_before_admin_operations'),
  ('public.authorize_invitation_delivery(uuid,uuid,uuid)','authorize_invitation_plan_before_admin_operations')) functions(signature,snapshot) loop
  definition:=pg_get_functiondef(signature::regprocedure);
  replacement:=replace(definition,'FUNCTION public.authorize_invitation_delivery(', 'FUNCTION checkit_private.'||snapshot||'(');
  if definition=replacement then raise exception 'Review invitation authorization signature'; end if;
  execute replacement;
  execute format('revoke all on function checkit_private.%I(%s) from public,anon,authenticated,service_role',snapshot,case when snapshot like '%_plan_%' then 'uuid,uuid,uuid' else 'uuid,uuid' end);
 end loop;
end $delivery$;
create or replace function public.authorize_invitation_delivery(actor_profile_id uuid,target_profile_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.profile where id in (actor_profile_id,target_profile_id) and suspended_at is not null) then
  raise exception 'This member is suspended.' using errcode='42501'; end if;
 return checkit_private.authorize_invitation_member_before_admin_operations(actor_profile_id,target_profile_id);
end $$;
create or replace function public.authorize_invitation_delivery(actor_profile_id uuid,target_profile_id uuid,invitation_plan_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.profile where id in (actor_profile_id,target_profile_id) and suspended_at is not null) then
  raise exception 'This member is suspended.' using errcode='42501'; end if;
 return checkit_private.authorize_invitation_plan_before_admin_operations(actor_profile_id,target_profile_id,invitation_plan_id);
end $$;

-- Wrap the authoritative delivery receipt, preserving its permissions and OID.
do $$ declare definition text; replacement text; begin
 definition:=pg_get_functiondef('public.record_invitation_delivery(uuid,uuid,timestamptz)'::regprocedure);
 replacement:=replace(definition,'FUNCTION public.record_invitation_delivery(', 'FUNCTION checkit_private.record_invitation_delivery_before_admin_operations(');
 if definition=replacement then raise exception 'Review invitation delivery signature'; end if;
 execute replacement;
 revoke all on function checkit_private.record_invitation_delivery_before_admin_operations(uuid,uuid,timestamptz) from public,anon,authenticated,service_role;
end $$;
create or replace function public.record_invitation_delivery(actor_profile_id uuid,target_profile_id uuid,delivery_started_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb; member public.profile;
begin
 if exists(select 1 from public.profile where id in (actor_profile_id,target_profile_id) and suspended_at is not null) then
  raise exception 'This member is suspended.' using errcode='42501'; end if;
 result:=checkit_private.record_invitation_delivery_before_admin_operations(actor_profile_id,target_profile_id,delivery_started_at);
 select * into member from public.profile where id=target_profile_id;
 perform checkit_private.append_admin_activity('member_invited','member',target_profile_id::text,coalesce(nullif(member.full_name,''),member.email),member.assigned_institute::text,
  jsonb_build_object('role',member.role),actor_profile_id,'invitation:'||target_profile_id::text||':'||delivery_started_at::text,delivery_started_at);
 return result;
end $$;

-- Preserve already-recorded organization lifecycle events without inventing dates.
insert into checkit_private.admin_activity(id,occurred_at,actor_id,actor_name,actor_email,action,subject_kind,subject_id,subject_name,workspace_id,source_key)
 select a.id,a.occurred_at,a.actor_id,p.full_name,p.email,'organization_'||case when a.action='archive' then 'archived' else 'restored' end,
 'organization',a.subject_id,a.organization_name,a.subject_id,'lifecycle:'||a.id::text
 from checkit_private.organization_lifecycle_audit a left join public.profile p on p.id=a.actor_id;
insert into checkit_private.admin_activity(id,occurred_at,actor_id,actor_name,actor_email,action,subject_kind,subject_id,subject_name,workspace_id,source_key)
 select a.id,a.removed_at,a.actor_id,p.full_name,p.email,'organization_removed','organization',a.institute_id,
 coalesce(a.organization_snapshot->>'full_name',a.institute_id),a.institute_id,'removal:'||a.id::text
 from checkit_private.organization_removal_audit a left join public.profile p on p.id=a.actor_id on conflict do nothing;

create function public.system_admin_organization_details(target_institute text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare organization public.institutes; details checkit_private.organization_details;
begin
 perform checkit_private.require_organization_removal_admin();
 select * into organization from public.institutes where institute_id::text=target_institute;
 if not found or target_institute='rvbd290f' then raise exception 'Organization is unavailable.' using errcode='42501'; end if;
 select * into details from checkit_private.organization_details where subject_id=target_institute;
 return jsonb_build_object('institute_id',organization.institute_id,'full_name',organization.full_name,'archived_at',organization.archived_at,
 'contacts',coalesce(details.contacts,'[]'),'onboarding_status',coalesce(details.onboarding_status,'not_started'),'version',coalesce(details.version,0)::text,
 'area_count',(select count(distinct coalesce(area_name,'Unassigned Area')) from public.sensors where institute_id::text=target_institute),
 'location_count',(select count(*) from public.sensors where institute_id::text=target_institute),'location_label','Lanes',
 'device_count',(select count(*) from public.sensors where institute_id::text=target_institute),
 'members',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'full_name',p.full_name,'email',p.email,'role',p.role,'suspended_at',p.suspended_at) order by p.full_name,p.email,p.id)
  from public.profile p where p.assigned_institute::text=target_institute and p.role<>'checkit_admin'),'[]'::jsonb));
end $$;

create function public.save_system_admin_organization_details(target_institute text,expected_version text,contacts jsonb,onboarding_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid; current_version bigint; contact jsonb;
begin
 perform set_config('lock_timeout','3s',true);
 actor:=checkit_private.require_organization_removal_admin();
 perform 1 from public.profile where id=actor and role='checkit_admin' and suspended_at is null for share;
 if not found then raise exception 'Active System Admin access required.' using errcode='42501'; end if;
 perform 1 from public.institutes where institute_id::text=target_institute and institute_id::text<>'rvbd290f' for update;
 if not found then raise exception 'Organization is unavailable.' using errcode='42501'; end if;
 select version into current_version from checkit_private.organization_details where subject_id=target_institute;
 if expected_version is distinct from coalesce(current_version,0)::text then raise exception 'Details changed. Reload before saving.' using errcode='40001'; end if;
 if contacts is null or jsonb_typeof(contacts)<>'array' or jsonb_array_length(contacts)>20 or pg_column_size(contacts)>30000
  or onboarding_status is null or onboarding_status not in ('not_started','in_progress','ready','on_hold') then raise exception 'Check the contacts and onboarding status.' using errcode='22023'; end if;
 for contact in select value from jsonb_array_elements(contacts) loop
  if jsonb_typeof(contact)<>'object' or (contact-array['name','email','phone','title'])<>'{}'::jsonb
   or exists(select 1 from jsonb_each(contact) e where jsonb_typeof(e.value)<>'string')
   or char_length(btrim(coalesce(contact->>'name',''))) not between 1 and 150
   or char_length(coalesce(contact->>'email',''))>254 or char_length(coalesce(contact->>'phone',''))>40 or char_length(coalesce(contact->>'title',''))>100
   or (nullif(contact->>'email','') is not null and contact->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
   raise exception 'Each contact needs a name and valid contact details.' using errcode='22023'; end if;
 end loop;
 insert into checkit_private.organization_details as d(subject_id,contacts,onboarding_status,updated_by)
 values(target_institute,contacts,onboarding_status,actor) on conflict(subject_id) do update
  set contacts=excluded.contacts,onboarding_status=excluded.onboarding_status,version=d.version+1,updated_at=clock_timestamp(),updated_by=actor;
 return public.system_admin_organization_details(target_institute);
end $$;
revoke all on function public.system_admin_organization_details(text),public.save_system_admin_organization_details(text,text,jsonb,text) from public,anon,service_role;
grant execute on function public.system_admin_organization_details(text),public.save_system_admin_organization_details(text,text,jsonb,text) to authenticated;

create function public.system_admin_activity(page_size integer default 50,before_at timestamptz default null,before_key text default null,search text default '')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare entries jsonb; next_entry jsonb; auth_available boolean:=to_regclass('auth.audit_log_entries') is not null;
begin
 perform checkit_private.require_organization_removal_admin();
 if page_size not between 1 and 100 or page_size is null or length(coalesce(search,''))>150 or (before_at is null)<>(before_key is null) then raise exception 'Invalid activity page.' using errcode='22023'; end if;
 with events as (
  select 'app:'||a.id::text as key,a.occurred_at,a.actor_id::text,a.actor_name,a.actor_email,a.action,a.subject_kind,a.subject_id,a.subject_name,a.workspace_id,a.details,'application'::text as source
  from checkit_private.admin_activity a
  where a.workspace_id is distinct from 'rvbd290f' or exists(select 1 from public.profile where id=auth.uid() and assigned_institute::text='rvbd290f')
  union all
  select 'auth:'||a.id::text,a.created_at,a.payload->>'actor_id',p.full_name,coalesce(a.payload->>'actor_username',p.email),
   'auth_'||(a.payload->>'action'),'member',a.payload->>'actor_id',coalesce(nullif(p.full_name,''),a.payload->>'actor_username',a.payload->>'actor_id'),p.assigned_institute::text,'{}'::jsonb,'supabase_auth'
  from auth.audit_log_entries a join public.profile p on p.id::text=a.payload->>'actor_id'
  where a.payload->>'action' in ('login','logout','mfa_code_login','invite_accepted','user_signedup','user_invited','user_deleted','user_modified','user_updated_password','user_recovery_requested','token_revoked')
   and (p.assigned_institute::text is distinct from 'rvbd290f' or exists(select 1 from public.profile where id=auth.uid() and assigned_institute::text='rvbd290f'))
 ), page as (
  select * from events e where (before_at is null or (e.occurred_at,e.key)<(before_at,before_key))
   and (coalesce(search,'')='' or position(lower(search) in lower(concat_ws(' ',actor_name,actor_email,action,subject_name,workspace_id)))>0)
  order by occurred_at desc,key desc limit page_size+1
 ) select coalesce(jsonb_agg(to_jsonb(page) order by occurred_at desc,key desc),'[]'::jsonb) into entries from page;
 if jsonb_array_length(entries)>page_size then
  next_entry:=entries->(page_size-1); entries:=entries-(page_size);
 end if;
 return jsonb_build_object('entries',entries,'next_cursor',case when next_entry is null then null else jsonb_build_object('at',next_entry->'occurred_at','key',next_entry->'key') end,
  'auth_history_available',auth_available,'auth_history_has_records',exists(select 1 from auth.audit_log_entries),'history_started_at',(select obj_description('checkit_private.admin_activity'::regclass)));
end $$;
comment on table checkit_private.admin_activity is 'Admin change tracking began with the system admin operations release on 2026-12-21. Auth history includes retained events for current platform members.';
revoke all on function public.system_admin_activity(integer,timestamptz,text,text) from public,anon,service_role;
grant execute on function public.system_admin_activity(integer,timestamptz,text,text) to authenticated;
notify pgrst,'reload schema';
commit;
