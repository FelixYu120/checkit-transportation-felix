"""Run actual team migrations in the isolated local fixture; all changes roll back."""
from pathlib import Path
import subprocess
root = Path(__file__).resolve().parent
base = (root / 'multi_institute_access.sql').read_text().split('\\i :review_file')[0]
def migration(name):
    return '\n'.join(line for line in (root.parent / 'migrations' / name).read_text().splitlines() if line.strip().lower() not in ('begin;', 'commit;'))
sql = base + migration('20261130010000_isolate_app_review_workspace.sql') + migration('20261130080000_multi_institute_admin_access.sql') + migration('20261130090000_checkit_admin_institutes.sql')
sql += (root / 'team_management.sql').read_text().replace('\\i :team_migration', migration('20261130100000_team_management.sql'))
subprocess.run(['/Applications/Postgres.app/Contents/Versions/latest/bin/psql', '-X', '-h', '/private/tmp/checkit-review-workspace-sock', '-p', '55441', '-U', 'postgres', '-d', 'checkit_mfa_test', '-v', 'ON_ERROR_STOP=1', '-v', 'platform=transportation'], input=sql, text=True, check=True)
