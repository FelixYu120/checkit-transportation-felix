alter table public.profile add column email text;
update public.profile set email=id::text||'@example.test';
create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb default '{}');
insert into auth.users(id,email) select id,email from public.profile;
create function public.require_mfa() returns void language plpgsql as $$ begin
  if not public.portal_account_ready() then raise exception 'Sign-in required.' using errcode='42501'; end if;
end $$;
alter table public.sensors add column corridor_name text default 'Main';
insert into public.areas values('10000000-0000-0000-0000-000000000004','a','Science');
insert into public.buildings values('20000000-0000-0000-0000-000000000004','10000000-0000-0000-0000-000000000004','Science Building');
insert into public.rooms values('30000000-0000-0000-0000-000000000004','20000000-0000-0000-0000-000000000004','201','science');
insert into public.room_history values(4,'30000000-0000-0000-0000-000000000004',20);
insert into public.occupancy_daily_summary values(4,'30000000-0000-0000-0000-000000000004',20);
insert into public.sensors(sensor_id,institute_id,area_name) values('science','a','Science');
insert into public.ten_minute_summaries values('science',20);
insert into public.sensor_health values('science',20);
insert into public.traffic_passages values('science',20);
insert into public.buildings values('20000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000001','Another Library Building');
insert into public.rooms values('30000000-0000-0000-0000-000000000005','20000000-0000-0000-0000-000000000005','301','other-library');
create table public.saved_reports(id int primary key,content text);
alter table public.saved_reports enable row level security;
create policy legacy_report_read on public.saved_reports for select to authenticated using(true);
grant select on public.saved_reports to authenticated;
insert into public.saved_reports values(1,'Wider snapshot');
create function public.insights_report_workspace() returns jsonb language plpgsql security definer as $$ begin return '{"snapshot":"Wider data"}'::jsonb; end $$;
create function public.authorize_invitation_delivery(actor_profile_id uuid,target_profile_id uuid default null)
returns jsonb language sql security definer as $$ select jsonb_build_object('setup_required',target_profile_id is not null,'delivery_started_at',clock_timestamp()); $$;
revoke all on function public.authorize_invitation_delivery(uuid,uuid) from public,anon,authenticated;
grant execute on function public.authorize_invitation_delivery(uuid,uuid) to service_role;
create schema checkit_accounts_private;
create table checkit_accounts_private.removals(target_id uuid primary key,original_institute text,original_role text);
create function public.pending_team_account_removals() returns table(id uuid) language sql stable security definer as $$
  select r.target_id from checkit_accounts_private.removals r join public.profile a on a.id=auth.uid()
    where a.role='checkit_admin' or (a.role='admin' and a.assigned_institute=r.original_institute and r.original_role in ('viewer','user','field_operator'));
$$;
create function public.update_team_member_role(target_profile_id uuid,new_role text) returns jsonb language plpgsql security definer as $$
/* BEGIN inside a comment must not absorb the scope guard. */
begin
  if new_role not in ('viewer','field_operator','admin','checkit_field_operator','checkit_admin') or
    ((select role from public.profile where id=auth.uid())='admin' and new_role not in ('viewer','field_operator')) then
    raise exception 'Role not allowed.' using errcode='42501'; end if;
  update public.profile set role=new_role where id=target_profile_id;
  return jsonb_build_object('id',target_profile_id,'role',new_role);
end $$;
create function public.prepare_team_account_removal(target_profile_id uuid) returns jsonb language plpgsql security definer as $$
declare target public.profile; actor public.profile; original_institute text; original_role text;
begin
  select * into actor from public.profile where id=auth.uid();
  select * into target from public.profile where id=target_profile_id;
  select r.original_institute,r.original_role into original_institute,original_role from checkit_accounts_private.removals r where r.target_id=target.id;
  if actor.id=target.id or target.id is null or (actor.role<>'checkit_admin' and
    (actor.role<>'admin' or coalesce(original_institute,target.assigned_institute) is distinct from actor.assigned_institute or
      coalesce(original_role,target.role) not in ('viewer','user','field_operator'))) then raise exception 'Removal not allowed.' using errcode='42501'; end if;
  return jsonb_build_object('target_id',target.id,'personal_objects','[]'::jsonb);
end $$;
\i :team_migration
create function public.test_definer_room_write() returns void language plpgsql security definer set search_path='' as $$ begin update public.rooms set room_name='Forbidden' where id='30000000-0000-0000-0000-000000000004'; end $$;
create function public.test_definer_sensor_write() returns void language plpgsql security definer set search_path='' as $$ begin update public.sensors set corridor_name='Forbidden' where sensor_id='science'; end $$;
create function pg_temp.assert_true(value boolean,message text) returns void language plpgsql as $$ begin
  if value is distinct from true then raise exception '%',message; end if;
end $$;
create function pg_temp.expect_error(statement text,expected text) returns void language plpgsql as $$ begin
  begin execute statement; exception when others then
    if sqlstate=expected then return; end if; raise;
  end;
  raise exception 'Expected %: %',expected,statement;
end $$;
select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
set local role authenticated;
select pg_temp.assert_true(jsonb_array_length(public.team_workspace()->'institutes')=1,'Local admin directory is institution scoped');
select pg_temp.assert_true(jsonb_array_length(public.team_workspace()->'locations')>=2,'Manager sees location choices');
do $$ declare selected jsonb; begin
  selected:=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]' else '[{"kind":"campus","id":"Library"}]' end;
  perform public.update_team_member_access('00000000-0000-0000-0000-000000000003','selected',selected,array['Library','Facilities']);
  perform pg_temp.expect_error($q$select public.update_team_member_access('00000000-0000-0000-0000-000000000002','all','[]','{}')$q$,'42501');
  perform pg_temp.expect_error($q$select public.update_team_member_access('00000000-0000-0000-0000-000000000003','selected','[]','{}')$q$,'22023');
end $$;
select public.update_team_member_role('00000000-0000-0000-0000-000000000003','field_operator');
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000003',true);
do $$ begin
  if current_setting('checkit.test.platform')='occupancy' then
    perform pg_temp.assert_true((select count(*)=1 from public.rooms),'Only selected building rooms visible');
    perform pg_temp.assert_true((select count(*)=1 from public.room_history),'History cannot bypass building scope');
    perform pg_temp.assert_true((select count(*)=1 from public.occupancy_daily_summary),'Summaries cannot bypass building scope');
    perform pg_temp.assert_true(not exists(select 1 from public.buildings where name='Science Building'),'Another campus stays hidden');
    perform pg_temp.assert_true(not exists(select 1 from public.buildings where name='Another Library Building'),'A neighboring building in the same campus stays hidden');
    perform pg_temp.expect_error('select public.test_definer_room_write()','42501');
  else
    perform pg_temp.assert_true((select count(*)=1 from public.sensors),'Only selected campus sensor visible');
    perform pg_temp.assert_true((select count(*)=1 from public.ten_minute_summaries),'Speed summaries follow scope');
    perform pg_temp.assert_true((select count(*)=1 from public.traffic_passages),'Passages follow scope');
    perform pg_temp.expect_error('select public.test_definer_sensor_write()','42501');
  end if;
  perform pg_temp.expect_error('select public.team_workspace()','42501');
  perform pg_temp.assert_true((select count(*)=0 from public.saved_reports),'Cached wider reports stay hidden');
  perform pg_temp.expect_error('select public.insights_report_workspace()','42501');
  perform pg_temp.assert_true(exists(select 1 from jsonb_array_elements(public.team_group_directory()) member where member->>'id'=auth.uid()::text and member->'groups' @> '["Library"]'),'Groups remain visible without granting locations');
  perform pg_temp.expect_error($q$select public.reserve_team_invitation('abuse@example.test','viewer','a')$q$,'42501');
  perform pg_temp.expect_error($q$update checkit_private.team_access set access_mode='all'$q$,'42501');
end $$;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
do $$ declare selected jsonb; begin
  selected:=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000002"}]' else '[{"kind":"corridor","id":"sensor_b"}]' end;
  perform pg_temp.expect_error(format('select public.update_team_member_access(%L,%L,%L,%L)','00000000-0000-0000-0000-000000000003','selected',selected,'{}'),'42501');
  perform pg_temp.expect_error($q$select public.reserve_team_invitation('bad@example.test','checkit_admin','a')$q$,'42501');
  perform pg_temp.expect_error($q$select public.reserve_team_invitation('bad@example.test','viewer','b')$q$,'42501');
end $$;
reset role;
do $$ declare reservation jsonb; begin
  reservation:=public.reserve_team_invitation('guarded@example.test','viewer','a');
  perform set_config('checkit.test.reservation',reservation->>'id',true);
end $$;
set local role service_role;
select pg_temp.expect_error($q$select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000002',null)$q$,'42501');
select pg_temp.expect_error(format('select public.authorize_invitation_delivery(%L,%L,%L)','00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003',current_setting('checkit.test.reservation')),'42501');
select public.authorize_invitation_delivery('00000000-0000-0000-0000-000000000002',null,current_setting('checkit.test.reservation')::uuid);
select pg_temp.expect_error(format('select public.authorize_invitation_delivery(%L,null,%L)','00000000-0000-0000-0000-000000000002',current_setting('checkit.test.reservation')),'P0429');
reset role;
set local role authenticated;
do $$ declare created uuid; sensor text; begin
  if current_setting('checkit.test.platform')='occupancy' then
    insert into public.areas values('10000000-0000-0000-0000-000000000006','a','New Campus') returning id into created;
    insert into public.buildings values('20000000-0000-0000-0000-000000000006',created,'New Building') returning id into created;
    insert into public.rooms values('30000000-0000-0000-0000-000000000006',created,'401','new-campus') returning id into created;
    perform pg_temp.assert_true(created='30000000-0000-0000-0000-000000000006','Existing authorized creation still works');
  else
    insert into public.sensors(sensor_id,institute_id,area_name) values('new-sensor','a','New Area') returning sensor_id into sensor;
    perform pg_temp.assert_true(sensor='new-sensor','Existing authorized sensor creation still works');
  end if;
end $$;
select public.reserve_team_invitation('new@example.test','viewer','a');
select pg_temp.expect_error($q$select public.reserve_team_invitation('NEW@example.test','viewer','a')$q$,'P0429');
reset role;
-- A valid plan is installed with profile creation, with no unrestricted interval.
do $$ declare reservation jsonb; selected jsonb; begin
  selected:=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]' else '[{"kind":"corridor","id":"sensor_a"}]' end;
  reservation:=public.reserve_team_invitation('planned@example.test','viewer','a','selected',selected,array['Library']);
  perform public.authorize_invitation_delivery(auth.uid(),null,(reservation->>'id')::uuid);
  insert into auth.users values('00000000-0000-0000-0000-000000000020','planned@example.test',jsonb_build_object('invited_by','00000000-0000-0000-0000-000000000002','team_invitation_plan',reservation->>'id'));
  insert into public.profile(id,role,assigned_institute,email) values('00000000-0000-0000-0000-000000000020','viewer','a','planned@example.test');
  perform pg_temp.assert_true((select access_mode='selected' and groups=array['Library'] from checkit_private.team_access where profile_id='00000000-0000-0000-0000-000000000020'),'Invitation plan is atomic');
end $$;
-- Limits count failed delivery attempts, and cannot be bypassed by another worker.
insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups)
select '00000000-0000-0000-0000-000000000002',n::text,'a','all','[]','{}' from generate_series(1,30) n;
set local role authenticated;
select pg_temp.expect_error($q$select public.reserve_team_invitation('overflow@example.test','viewer','a')$q$,'P0429');
select set_config('checkit.test.ready','false',true);
select pg_temp.expect_error('select public.team_workspace()','42501');
reset role;
select set_config('checkit.test.ready','true',true);
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select pg_temp.assert_true(jsonb_array_length(public.team_workspace()->'institutes')=3,'CheckIt admin directory retains cross-institute access');
reset role;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000003',true);
do $$ declare selected jsonb; begin
  selected:=case current_setting('checkit.test.platform') when 'occupancy' then '[{"kind":"building","id":"20000000-0000-0000-0000-000000000001"}]' else '[{"kind":"corridor","id":"sensor_a"}]' end;
  update public.profile set role='admin' where id=auth.uid();
  -- Scoped admins cannot widen their own or delegated access to the whole campus.
  perform pg_temp.expect_error($q$select public.update_team_member_access('00000000-0000-0000-0000-000000000005','all','[]','{}')$q$,'42501');
end $$;
set local role authenticated;
select pg_temp.expect_error($q$select public.update_team_member_role('00000000-0000-0000-0000-000000000005','viewer')$q$,'42501');
select pg_temp.expect_error($q$select public.prepare_team_account_removal('00000000-0000-0000-0000-000000000005')$q$,'42501');
select pg_temp.expect_error($q$select public.reserve_team_invitation('00000000-0000-0000-0000-000000000005@example.test','field_operator','a','all','[]','{}','00000000-0000-0000-0000-000000000005')$q$,'42501');
select public.update_team_member_role('00000000-0000-0000-0000-000000000020','field_operator');
reset role;
-- A permitted pending removal remains retryable after membership detaches.
insert into checkit_accounts_private.removals values('00000000-0000-0000-0000-000000000020','a','field_operator');
update public.profile set assigned_institute=null,role='viewer' where id='00000000-0000-0000-0000-000000000020';
set local role authenticated;
select public.prepare_team_account_removal('00000000-0000-0000-0000-000000000020');
select pg_temp.assert_true(exists(select 1 from jsonb_array_elements(public.team_workspace()->'members') m where m->>'id'='00000000-0000-0000-0000-000000000020'),'Permitted pending removals retain scope metadata for retry');
reset role;
-- Sliding daily actor and shared institution quotas cannot be bypassed with a new recipient.
delete from checkit_private.team_invitation_requests;
insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups,created_at)
select '00000000-0000-0000-0000-000000000002',n::text,'a','all','[]','{}',clock_timestamp()-interval '2 hours' from generate_series(1,100) n;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000002',true);
set local role authenticated;
select pg_temp.expect_error($q$select public.reserve_team_invitation('day-overflow@example.test','viewer','a')$q$,'P0429');
reset role;
insert into checkit_private.team_invitation_requests(actor_id,email_hash,institute_id,access_mode,locations,groups,created_at)
select '00000000-0000-0000-0000-000000000002',n::text,'a','all','[]','{}',clock_timestamp()-interval '2 hours' from generate_series(101,500) n;
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000001',true);
set local role authenticated;
select pg_temp.expect_error($q$select public.reserve_team_invitation('institution-overflow@example.test','viewer','a')$q$,'P0429');
reset role;
update public.profile set role=null where id='00000000-0000-0000-0000-000000000008';
select set_config('checkit.test.user','00000000-0000-0000-0000-000000000008',true);
set local role authenticated;
select pg_temp.expect_error('select public.team_workspace()','42501');
select pg_temp.expect_error($q$select public.reserve_team_invitation('forged@example.test','viewer','a')$q$,'42501');
reset role;
select set_config('checkit.test.user','',true);
set local role anon;
select pg_temp.expect_error('select public.team_workspace()','42501');
select pg_temp.expect_error('select public.team_group_directory()','42501');
reset role;
set local role service_role;
select pg_temp.assert_true((select count(*)=case current_setting('checkit.test.platform') when 'occupancy' then 6 else 5 end from public.rooms),'Service ingestion/administration remains unaffected');
reset role;
rollback;
