"""Validate reusable-role SQL against synthetic local data; always roll back."""
import argparse
from pathlib import Path
import subprocess
import re
import hashlib

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--release-bundle', action='store_true')
parser.add_argument('--admin-role-management', action='store_true')
args = parser.parse_args()
root = Path(__file__).resolve().parent

def strip_transactions(value):
    value = re.sub(r'^begin;[ \t]*\n', '', value, count=1, flags=re.I | re.M)
    return re.sub(r'\ncommit;\s*$', '\n', value, count=1, flags=re.I)

def migration(name):
    return strip_transactions((root.parent / 'migrations' / name).read_text()) + '\n'

sql = (root / 'multi_institute_access.sql').read_text().split('\\i :review_file')[0]
for name in ['20261130010000_isolate_app_review_workspace.sql', '20261130080000_multi_institute_admin_access.sql', '20261130090000_checkit_admin_institutes.sql']:
    sql += migration(name)
fixture, checks = (root / 'team_management.sql').read_text().split('\\i :team_migration')
if args.admin_role_management:
    start = fixture.index('create function public.update_team_member_role')
    end = fixture.index('create function public.prepare_team_account_removal', start)
    fixture = fixture[:start] + (root / 'profile_role_setter_fixture.sql').read_text() + '\n' + fixture[end:]
sql += fixture + migration('20261130100000_team_management.sql')
sql += checks.split("select set_config('checkit.test.ready'")[0]
sql += """
create table public.devices(radar_id text primary key,institute_id text);
alter table public.devices enable row level security;
create policy legacy_devices on public.devices for all to authenticated using(true) with check(true);
grant all on public.devices to authenticated,service_role;
insert into public.devices select r.radar_id,a.institute_id from public.rooms r join public.buildings b on b.id=r.building_id join public.areas a on a.id=b.area_id;
create function public.test_definer_report_write() returns void language plpgsql security definer as $$ begin insert into public.saved_reports values(88,'test'); end $$;
create function public.get_occupancy_observations() returns setof public.rooms language sql security definer as $$ select * from public.rooms $$;
create function public.get_speed_events_near_corridor() returns setof public.sensors language sql security definer as $$ select * from public.sensors $$;
create function public.test_definer_telemetry_write() returns void language plpgsql security definer as $$ begin insert into public.room_history values(99,'30000000-0000-0000-0000-000000000001',12); end $$;
"""
authorization = (root.parent / 'migrations/20261123050000_fix_provider_invite_acceptance.sql').read_text()
authorization = authorization[authorization.index('create or replace function public.authorize_invitation_delivery'):authorization.index('create or replace function public.invitation_setup_status')]
sql += """
create function checkit_accounts_private.active_setup_profile(subject_id uuid) returns boolean language sql security definer as $$ select exists(select 1 from public.profile where id=subject_id and (assigned_institute is not null or role='checkit_admin')) $$;
create function checkit_accounts_private.password_setup_complete(subject_id uuid) returns boolean language sql security definer as $$ select subject_id in ('00000000-0000-0000-0000-000000000001'::uuid,'00000000-0000-0000-0000-000000000002'::uuid) $$;
""" + authorization + """
create function public.record_invitation_delivery(actor_profile_id uuid,target_profile_id uuid,delivery_started_at timestamptz) returns jsonb language plpgsql security definer as $$ begin return public.authorize_invitation_delivery(actor_profile_id,target_profile_id); end $$;
revoke all on function public.record_invitation_delivery(uuid,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.record_invitation_delivery(uuid,uuid,timestamptz) to service_role;
"""
if args.release_bundle:
    sql += """
create schema supabase_migrations;
create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
insert into supabase_migrations.schema_migrations(version) values('20261130100000');
"""
    sql += strip_transactions((root.parent.parent / 'docs/enable-custom-team-roles.sql').read_text()) + '\n'
    sql += "select pg_temp.assert_true(exists(select 1 from supabase_migrations.schema_migrations where version='20261201010000' and statements[1] is not null),'Custom role release version must be recorded');\n"
    checksum = hashlib.md5((root.parent / 'migrations/20261201010000_custom_team_roles.sql').read_bytes()).hexdigest()
    sql += f"select pg_temp.assert_true((select md5(statements[1])='{checksum}' from supabase_migrations.schema_migrations where version='20261201010000'),'Recorded source must match the exact release migration');\n"
else:
    sql += migration('20261201010000_custom_team_roles.sql')
if args.admin_role_management:
    if args.release_bundle:
        sql += strip_transactions((root.parent.parent / 'docs/enable-admin-custom-roles.sql').read_text()) + '\n'
        checksum = hashlib.md5((root.parent / 'migrations/20261201020000_admin_custom_role_management.sql').read_bytes()).hexdigest()
        sql += f"select pg_temp.assert_true((select md5(statements[1])='{checksum}' from supabase_migrations.schema_migrations where version='20261201020000'),'Admin custom-role source must match the release migration');\n"
    else:
        sql += migration('20261201020000_admin_custom_role_management.sql')
    sql += (root / 'admin_custom_roles.sql').read_text()
else:
    sql += (root / 'custom_team_roles.sql').read_text()
subprocess.run([
    '/Applications/Postgres.app/Contents/Versions/latest/bin/psql', '-X', '-h',
    '/private/tmp/checkit-review-workspace-sock', '-p', '55441', '-U', 'postgres',
    '-d', 'checkit_mfa_test', '-v', 'ON_ERROR_STOP=1', '-v', 'platform=transportation',
], input=sql, text=True, check=True)
