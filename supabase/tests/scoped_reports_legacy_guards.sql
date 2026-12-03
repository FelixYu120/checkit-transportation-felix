-- Attach the same pre-rollout boundaries after creating full workflow fixtures.
do $$ declare item text;original text;begin
 foreach item in array array['saved_reports','insight_report_versions','insight_report_workflows','insight_report_comments','insight_report_actions','insight_report_events'] loop
 execute format('create policy team_snapshot_boundary on public.%I as restrictive for all to authenticated using(public.portal_account_ready() and checkit_private.team_unrestricted(auth.uid())) with check(public.portal_account_ready() and checkit_private.team_unrestricted(auth.uid()))',item);
 execute format('create policy mfa_boundary on public.%I as restrictive for all to authenticated using(public.mfa_access_allowed()) with check(public.mfa_access_allowed())',item);
 execute format('create policy custom_role_read on public.%I as restrictive for select to authenticated using(public.team_has_permission(''analytics.read''))',item);
 execute format('create trigger team_capability_write_guard before insert or update or delete on public.%I for each row execute function checkit_private.team_capability_write_guard()',item);
 end loop;
 foreach item in array array['checkit_reports_private.command(uuid,text,jsonb)','public.insights_report_workspace(uuid)'] loop
 original:=pg_get_functiondef(item::regprocedure);
 execute regexp_replace(original,'\mBEGIN\M',E'BEGIN\n  if auth.uid() is not null and not checkit_private.team_unrestricted(auth.uid()) then raise exception ''Full location access is required for saved reports.'' using errcode=''42501''; end if;','i');
 end loop;
end $$;
-- Historical source records must be checked even when the current draft is narrower.
select set_config('checkit.test.user','',true);
insert into public.saved_reports(id,title,owner_id,assigned_institute,layout_data) values('40000000-0000-0000-0000-000000000001','Legacy opaque','00000000-0000-0000-0000-000000000002','a','{"elements":[{"id":"chart","type":"chart","snapshotData":[{"value":42}]}]}');
