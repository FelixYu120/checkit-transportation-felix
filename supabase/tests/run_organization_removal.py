"""Run verified empty-organization removal tests in a disposable local PostgreSQL cluster."""
import argparse
from pathlib import Path
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--postgres-bin', default='/Applications/Postgres.app/Contents/Versions/18/bin')
parser.add_argument('--platform', choices=['occupancy', 'transportation'], default='occupancy')
args = parser.parse_args()
binary = Path(args.postgres_bin)
tests = Path(__file__).resolve().parent


def migration(name):
    return '\n'.join(line for line in (tests.parent / 'migrations' / name).read_text().splitlines()
                     if line.strip().lower() not in ('begin;', 'commit;'))


sql = (tests / 'multi_institute_access.sql').read_text().split('\\i :review_file')[0]
# Use the narrower live field sizes before fixture policies are created.
sql = sql.replace('create table public.institutes(institute_id text primary key,full_name text);',
                  'create table public.institutes(institute_id varchar(50) primary key,full_name varchar(150));')
for name in ['20261130010000_isolate_app_review_workspace.sql',
             '20261130080000_multi_institute_admin_access.sql',
             '20261130090000_checkit_admin_institutes.sql',
             '20261221010000_system_admin_organization_creation.sql']:
    sql += '\n' + migration(name)
sql += '\n' + (tests / 'organization_removal_fixture.sql').read_text()
sql += '\n' + migration('20261221020000_verified_empty_organization_removal.sql')
sql += '\n' + (tests / 'organization_removal.sql').read_text()

with tempfile.TemporaryDirectory(prefix='checkit-org-remove-test-', dir='/private/tmp') as directory:
    root = Path(directory)
    data = root / 'data'
    subprocess.run([str(binary / 'initdb'), '-D', str(data), '-U', 'postgres', '-A', 'trust',
                    '--no-locale', '--encoding=UTF8', '--no-sync'], check=True, text=True)
    subprocess.run([str(binary / 'pg_ctl'), '-D', str(data), '-l', str(root / 'postgres.log'),
                    '-o', f"-F -k {root} -p 55448 -c listen_addresses=''", '-w', 'start'], check=True)
    try:
        connection = ['-h', str(root), '-p', '55448', '-U', 'postgres']
        subprocess.run([str(binary / 'createdb'), *connection, 'checkit_mfa_test'], check=True)
        subprocess.run([str(binary / 'psql'), '-X', *connection, '-d', 'checkit_mfa_test',
                        '-v', 'ON_ERROR_STOP=1', '-v', 'platform=' + args.platform],
                       input=sql, text=True, check=True)
    finally:
        subprocess.run([str(binary / 'pg_ctl'), '-D', str(data), '-m', 'fast', '-w', 'stop'], check=True)
