"""Exercise the actual migrations in a rollback-only local database."""
import argparse
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--host', default='/private/tmp/checkit-review-workspace-sock')
parser.add_argument('--port', default='55441')
parser.add_argument('--psql', default='/Applications/Postgres.app/Contents/Versions/latest/bin/psql')
args = parser.parse_args()
if args.host not in ('localhost', '127.0.0.1') and not args.host.startswith(('/private/tmp/', '/tmp/')):
    parser.error('Use a disposable local test server.')
tests = Path(__file__).resolve().parent
platform = 'transportation'
def migration(name):
    value = (tests.parent / 'migrations' / name).read_text()
    return '\n'.join(line for line in value.splitlines() if line.strip().lower() not in ('begin;', 'commit;'))
sql = (tests / 'multi_institute_access.sql').read_text()
sql = sql.replace('\\i :review_file', migration('20261130010000_isolate_app_review_workspace.sql'))
sql = sql.replace('\\i :migration_file', migration('20261130080000_multi_institute_admin_access.sql') + '\n' + migration('20261130090000_checkit_admin_institutes.sql'))
subprocess.run([args.psql, '-X', '-h', args.host, '-p', args.port, '-U', 'postgres',
                '-d', 'checkit_mfa_test', '-v', 'ON_ERROR_STOP=1', '-v', 'platform='+platform],
               input=sql, text=True, check=True)
