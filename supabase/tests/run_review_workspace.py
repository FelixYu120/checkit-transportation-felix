"""Run the App Review directory-boundary regression in a disposable local database."""
import argparse
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--host', default='/private/tmp/checkit-review-workspace-sock')
parser.add_argument('--port', default='55441')
parser.add_argument('--psql', default='/Applications/Postgres.app/Contents/Versions/latest/bin/psql')
args = parser.parse_args()
tests = Path(__file__).resolve().parent
migration = (tests.parent / 'migrations/20261130010000_isolate_app_review_workspace.sql').read_text()
# Keep the actual migration inside the fixture's rollback transaction.
migration = '\n'.join(line for line in migration.splitlines() if line.strip().lower() not in ('begin;', 'commit;'))
sql = (tests / 'review_workspace.sql').read_text().replace('\\i :migration_file', migration)
subprocess.run([args.psql, '-X', '-h', args.host, '-p', args.port, '-U', 'postgres',
                '-d', 'checkit_review_workspace_test', '-v', 'ON_ERROR_STOP=1',
                '-v', 'platform=transportation'], input=sql, text=True, check=True)
