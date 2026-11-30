"""Run Transportation endpoint policies in a rollback-only local fixture."""
import argparse
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--host', default='/private/tmp/checkit-review-workspace-sock')
parser.add_argument('--port', default='55441')
parser.add_argument('--psql', default='/Applications/Postgres.app/Contents/Versions/latest/bin/psql')
args = parser.parse_args()
tests = Path(__file__).resolve().parent
migration = (tests.parent / 'migrations/20261130040000_transport_endpoint_scope.sql').read_text()
migration = '\n'.join(line for line in migration.splitlines() if line.strip().lower() not in ('begin;', 'commit;'))
sql = (tests / 'endpoint_scope.sql').read_text().replace('\\i :scope_file', migration)
subprocess.run([args.psql, '-X', '-h', args.host, '-p', args.port, '-U', 'postgres',
                '-d', 'checkit_mfa_test', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, check=True)
