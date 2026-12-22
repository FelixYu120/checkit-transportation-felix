"""Run login/MFA regression checks in a disposable local PostgreSQL cluster."""
import argparse
from pathlib import Path
import subprocess
import sys
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--postgres-bin', default='/Applications/Postgres.app/Contents/Versions/18/bin')
args = parser.parse_args()
binary = Path(args.postgres_bin)
tests = Path(__file__).resolve().parent
with tempfile.TemporaryDirectory(prefix='checkit-login-access-', dir='/private/tmp') as directory:
    root = Path(directory)
    data = root / 'data'
    subprocess.run([str(binary / 'initdb'), '-D', str(data), '-U', 'postgres', '-A', 'trust',
                    '--no-locale', '--encoding=UTF8', '--no-sync'], check=True)
    subprocess.run([str(binary / 'pg_ctl'), '-D', str(data), '-l', str(root / 'postgres.log'),
                    '-o', f"-F -k {root} -p 55451 -c listen_addresses=''", '-w', 'start'], check=True)
    try:
        subprocess.run([str(binary / 'createdb'), '-h', str(root), '-p', '55451', '-U', 'postgres',
                        'checkit_mfa_test'], check=True)
        subprocess.run([sys.executable, str(tests / 'run_mfa.py'), '--host', str(root), '--port',
                        '55451', '--psql', str(binary / 'psql')], check=True)
    finally:
        subprocess.run([str(binary / 'pg_ctl'), '-D', str(data), '-m', 'fast', '-w', 'stop'], check=True)
