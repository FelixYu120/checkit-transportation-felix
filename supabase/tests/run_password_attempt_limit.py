"""Test password limits, privileges and concurrent requests in a fresh local PostgreSQL cluster."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--postgres-bin', default='/Applications/Postgres.app/Contents/Versions/latest/bin')
args = parser.parse_args()
bin_dir = Path(args.postgres_bin)
tests = Path(__file__).resolve().parent
migration = tests.parent / 'migrations/20261130020000_password_attempt_limit.sql'

with tempfile.TemporaryDirectory(prefix='checkit-pw-', dir='/private/tmp') as directory:
    base = Path(directory)
    data = base / 'data'
    started = False
    try:
        subprocess.run([str(bin_dir / 'initdb'), '-D', str(data), '-U', 'postgres', '-A', 'trust', '--no-locale', '--encoding=UTF8'], check=True, capture_output=True, text=True)
        subprocess.run([str(bin_dir / 'pg_ctl'), '-D', str(data), '-l', str(base / 'postgres.log'), '-o',
                        f"-k {base} -p 55442 -c listen_addresses=''", '-w', 'start'], check=True, capture_output=True, text=True)
        started = True
        connection = ['-h', str(base), '-p', '55442', '-U', 'postgres']
        subprocess.run([str(bin_dir / 'createdb'), *connection, 'checkit_password_limits_test'], check=True, capture_output=True, text=True)
        psql = [str(bin_dir / 'psql'), '-X', '-q', *connection, '-d', 'checkit_password_limits_test', '-v', 'ON_ERROR_STOP=1']
        result = subprocess.run([*psql, '-v', f'migration_file={migration}', '-f', str(tests / 'password_attempt_limit.sql')], check=True, capture_output=True, text=True)
        print('Password limit SQL checks passed.')

        def wrong_password(_index):
            sql = """set role supabase_auth_admin;
select public.checkit_password_verification_attempt('{"user_id":"00000000-0000-0000-0000-000000000003","valid":false}')->>'decision';"""
            return subprocess.run([*psql, '-At', '-c', sql], check=True, capture_output=True, text=True).stdout.strip()

        with ThreadPoolExecutor(max_workers=12) as executor:
            decisions = list(executor.map(wrong_password, range(12)))
        assert decisions.count('continue') == 4, decisions
        assert decisions.count('reject') == 8, decisions
        result = subprocess.run([*psql, '-At', '-c', "select failed_attempts from checkit_accounts_private.password_attempt_limits where user_id='00000000-0000-0000-0000-000000000003'"], check=True, capture_output=True, text=True)
        assert result.stdout.strip() == '5', result.stdout
        print('Concurrent request checks passed: four normal failures, then eight rejections; count stays at five.')
    except subprocess.CalledProcessError as error:
        # All data is synthetic and local. Surface the SQL assertion or startup failure.
        print(error.stderr)
        raise
    finally:
        if started:
            subprocess.run([str(bin_dir / 'pg_ctl'), '-D', str(data), '-m', 'immediate', '-w', 'stop'], check=True, capture_output=True, text=True)
