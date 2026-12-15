from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[1]
migrations = [root / 'migrations/20261215025051_traffic_firmware_ota.sql']
additions = list((root / 'migrations').glob('*_traffic_ota_device_ops.sql'))
if len(additions) != 1:
    raise SystemExit('Expected one Traffic Device Ops migration.')
migrations += additions
source = '\n'.join('\n'.join(line for line in path.read_text().splitlines()
    if line.strip().lower() not in ('begin;', 'commit;')) for path in migrations)
fixture = (root / 'tests/traffic_ota_device_ops_fixture.sql').read_text().replace('-- MIGRATIONS', source)
subprocess.run(['/Applications/Postgres.app/Contents/Versions/18/bin/psql', '-X',
    '-h', '/private/tmp/checkit-traffic-ota-service/pg-sock', '-p', '55483',
    '-U', 'jonathanchau', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'],
    input=fixture, text=True, check=True)
