from pathlib import Path
import subprocess
root=Path(__file__).resolve().parents[1]
migration=(root/'migrations/20261215025051_traffic_firmware_ota.sql').read_text()
migration='\n'.join(line for line in migration.splitlines() if line.strip().lower() not in ('begin;','commit;'))
fixture=(root/'tests/traffic_ota_fixture.sql').read_text().replace('-- MIGRATION',migration)
subprocess.run(['/Applications/Postgres.app/Contents/Versions/18/bin/psql','-X','-h','/private/tmp/checkit-traffic-ota-service/pg-sock','-p','55483','-U','jonathanchau','-d','postgres','-v','ON_ERROR_STOP=1'],input=fixture,text=True,check=True)
