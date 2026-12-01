"""Copy and verify eligible closed-day archives; never delete source data."""
import argparse
import json
import tempfile
from datetime import date

from ..archive.exporter import archive_day
from ..archive.retention import DEFAULT_RETENTION_DAYS, list_candidate_days, retention_cutoff
from ..config import Settings
from ..storage.postgres import connect
from ..storage.r2 import create_client


def main(project: str) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--retention-days', type=int, default=DEFAULT_RETENTION_DAYS)
    parser.add_argument('--sensor', help='Only this sensor/room ID')
    parser.add_argument('--start', type=date.fromisoformat)
    parser.add_argument('--end', type=date.fromisoformat)
    parser.add_argument('--dry-run', action='store_true')
    args = parser.parse_args()
    if args.retention_days < 1 or (args.start and args.end and args.end < args.start):
        parser.error('Use a positive age and an ordered date range.')
    completed = failed = 0
    try:
        settings = Settings.from_env(require_r2=not args.dry_run)
        client = None if args.dry_run else create_client(settings)
        subject_column = 'room_id' if project == 'occupancy' else 'sensor_id'
        with connect(settings.database_url) as connection, tempfile.TemporaryDirectory(prefix='checkit-archive-run-') as directory:
            candidates = list_candidate_days(connection, cutoff=retention_cutoff(retention_days=args.retention_days))
            selected = [item for item in candidates if (not args.sensor or str(item[subject_column]) == args.sensor)
                        and (not args.start or item['day'] >= args.start) and (not args.end or item['day'] <= args.end)]
            if args.dry_run:
                print(json.dumps({'dry_run': True, 'candidate_days': len(selected), 'source_deleted': False}))
                return 0
            for item in selected:
                try:
                    with connection.transaction():
                        archive_day(connection, client, settings.r2_bucket, str(item[subject_column]), item['day'], output_root=directory)
                    completed += 1
                except Exception:
                    failed += 1
            print(json.dumps({'verified_days': completed, 'failed_days': failed, 'source_deleted': False}))
            return 1 if failed else 0
    except Exception:
        print(json.dumps({'status': 'failed', 'stage': 'archive_configuration_or_verification_failed', 'source_deleted': False}))
        return 1
