"""Validate the targeted release bundle locally; every change rolls back."""
from pathlib import Path
import subprocess
root=Path(__file__).resolve().parent
base=(root/'multi_institute_access.sql').read_text().split('\\i :review_file')[0]
def strip_transactions(sql):
    return '\n'.join(line for line in sql.splitlines() if line.strip().lower() not in ('begin;','commit;'))
review=strip_transactions((root.parent/'migrations/20261130010000_isolate_app_review_workspace.sql').read_text())
fixture,checks=(root/'team_management.sql').read_text().split('\\i :team_migration')
extra="""
create schema supabase_migrations;
create table supabase_migrations.schema_migrations(version text primary key,name text,statements text[]);
create function public.record_invitation_delivery(actor_profile_id uuid,target_profile_id uuid,delivery_started_at timestamptz)
returns jsonb language sql security definer as $$ select '{}'::jsonb $$;
"""
bundle=strip_transactions((root.parent.parent/'docs/enable-team-controls.sql').read_text())
checks=checks.replace('rollback;',"select pg_temp.assert_true((select count(*)=3 from supabase_migrations.schema_migrations),'Release versions must be recorded');\nrollback;")
sql=base+review+fixture+extra+bundle+checks
subprocess.run(['/Applications/Postgres.app/Contents/Versions/latest/bin/psql','-X','-h','/private/tmp/checkit-review-workspace-sock','-p','55441','-U','postgres','-d','checkit_mfa_test','-v','ON_ERROR_STOP=1','-v','platform=transportation'],input=sql,text=True,check=True)
