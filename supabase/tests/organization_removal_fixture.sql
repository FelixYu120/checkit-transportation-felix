-- Model cascades, legacy references and the catalog automatically seeded today.
alter table public.profile add foreign key(assigned_institute) references public.institutes(institute_id) on delete set null;
alter table public.sensors drop constraint sensors_institute_id_fkey;
alter table public.sensors add foreign key(institute_id) references public.institutes(institute_id) on delete cascade;
create table public.devices(id text primary key,institute_id text);
create table public.saved_reports(id int primary key,assigned_institute text,institute_id text);
create table public.institute_email_domains(domain text primary key,institute_id text references public.institutes(institute_id) on delete cascade);
create table checkit_private.report_scopes(report_id int primary key,institutes text[]);
create table checkit_private.team_roles(id uuid primary key default gen_random_uuid(),institute_id text not null,name text not null,
 permissions text[] not null default array['analytics.read'],version int not null default 1,archived_at timestamptz);
create table checkit_private.team_groups(id uuid primary key default gen_random_uuid(),institute_id text not null);
create table checkit_private.team_access(profile_id uuid primary key,institute_id text not null);
create table checkit_private.team_role_memberships(profile_id uuid primary key,institute_id text not null,role_id uuid references checkit_private.team_roles);
create table checkit_private.team_invitation_requests(id uuid primary key default gen_random_uuid(),institute_id text,custom_role_id uuid references checkit_private.team_roles);
create function checkit_private.seed_institute_team_role() returns trigger language plpgsql security definer set search_path='' as $$
begin insert into checkit_private.team_roles(institute_id,name) values(new.institute_id,'Viewer');return new;end $$;
create trigger seed_institute_team_role after insert on public.institutes for each row execute function checkit_private.seed_institute_team_role();
insert into public.institutes(institute_id,full_name) values
 ('org-delete','Organization to remove'),('org-members','Members'),('org-devices','Devices'),
 ('org-sensors','Sensors'),('org-reports','Reports'),('org-scopes','Report scopes'),
 ('org-invites','Invitations'),('org-groups','Groups'),('org-roles','Roles'),('org-domains','Domains'),
 ('org-access','Access'),('org-assignments','Assignments'),('org-future','Future references'),('org-race','New data'),('org-stale','Stale confirmation');
insert into public.profile values('00000000-0000-0000-0000-000000000010','viewer','org-members');
insert into public.devices values('device','org-devices');
insert into public.sensors(sensor_id,institute_id) values('protected_sensor','org-sensors');
insert into public.saved_reports values(1,'org-reports',null);
insert into checkit_private.report_scopes values(1,array['a','org-scopes']);
insert into checkit_private.team_invitation_requests(institute_id) values('org-invites');
insert into checkit_private.team_groups(institute_id) values('org-groups');
update checkit_private.team_roles set version=2 where institute_id='org-roles';
insert into public.institute_email_domains values('example.test','org-domains');
insert into checkit_private.team_access values('00000000-0000-0000-0000-000000000001','org-access');
insert into checkit_private.team_role_memberships select '00000000-0000-0000-0000-000000000001','org-assignments',id from checkit_private.team_roles where institute_id='org-assignments';
