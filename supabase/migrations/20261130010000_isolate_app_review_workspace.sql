-- App Review Workspace is reserved for the Field Teams reviewer account.
-- Keep it out of public/customer directories, including CheckIt admins whose
-- current institution is elsewhere. Supabase service-role management is unchanged.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '30s';

create function public.checkit_review_institute_visible(target_institute text)
returns boolean language sql stable security definer set search_path = '' as $$
  select target_institute is distinct from 'rvbd290f'
    or exists (
      select 1 from public.profile p
      where p.id = (select auth.uid()) and p.assigned_institute = 'rvbd290f'
    );
$$;
revoke all on function public.checkit_review_institute_visible(text) from public;
grant execute on function public.checkit_review_institute_visible(text) to anon, authenticated, service_role;

create policy checkit_review_directory on public.institutes
as restrictive for select to anon, authenticated
using (public.checkit_review_institute_visible(institute_id::text));

create policy checkit_review_directory on public.sensors
as restrictive for select to anon, authenticated
using (public.checkit_review_institute_visible(institute_id::text));

notify pgrst, 'reload schema';
commit;
