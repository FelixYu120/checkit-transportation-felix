"""Opt-in backup, freshness check and failure notification entry point."""
import argparse
import json
import os
from datetime import datetime, timezone
from urllib.request import Request, urlopen

from checkit_transportation.config import Settings
from checkit_transportation.storage.r2 import create_client
from .backup import BackupError, BackupSpec, backup_project


def check_backup(client, bucket: str, project: str, max_age_hours: float = 26) -> dict:
    if max_age_hours <= 0:
        raise BackupError('invalid_backup_age_limit')
    objects = []
    for page in client.get_paginator('list_objects_v2').paginate(Bucket=bucket, Prefix=f'backups/project={project}/'):
        objects.extend(item for item in page.get('Contents', []) if item['Key'].endswith(('/complete.json', '/failed.json')))
    completed = sorted((item for item in objects if item['Key'].endswith('/complete.json')), key=lambda item: item['LastModified'], reverse=True)
    if not completed:
        raise BackupError('verified_backup_missing')
    latest = completed[0]
    age = (datetime.now(timezone.utc) - latest['LastModified']).total_seconds() / 3600
    if age < 0 or age > max_age_hours:
        raise BackupError('verified_backup_stale')
    if any(item['Key'].endswith('/failed.json') and item['LastModified'] > latest['LastModified'] for item in objects):
        raise BackupError('backup_failed_since_last_success')
    response = client.get_object(Bucket=bucket, Key=latest['Key'])
    try:
        raw = response['Body'].read(8 * 1024**2 + 1)
    finally:
        response['Body'].close()
    if len(raw) > 8 * 1024**2:
        raise BackupError('backup_manifest_too_large')
    manifest = json.loads(raw)
    if manifest.get('version') != 1 or manifest.get('status') != 'verified' or not manifest.get('permissions_in_dump') or not manifest.get('database', {}).get('sha256'):
        raise BackupError('backup_manifest_invalid')
    return {'status': 'fresh', 'age_hours': round(age, 2), 'files': len(manifest['files']), 'restore_tested': manifest.get('restore_tested') is True}


def notify_failure(project: str) -> bool:
    endpoint = os.environ.get('CHECKIT_BACKUP_ALERT_WEBHOOK', '')
    if not endpoint:
        print('Backup failure is recorded in the failed workflow; an external alert webhook is not configured. Transportation notification-bell integration is on hold.')
        return False
    if not endpoint.startswith('https://'):
        raise BackupError('alert_webhook_requires_https')
    payload = json.dumps({'text': f'CheckIt {project}: backup or verification failed. Review the protected workflow logs.'}).encode()
    try:
        with urlopen(Request(endpoint, data=payload, headers={'Content-Type': 'application/json'}), timeout=15) as response:
            if response.status not in (200, 201, 202, 204):
                raise BackupError('backup_alert_failed')
    except Exception:
        raise BackupError('backup_alert_failed') from None
    return True


def main(project: str) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    parser.add_argument('--alert-only', action='store_true')
    args = parser.parse_args()
    if args.alert_only and args.check:
        parser.error('Failure reporting cannot be combined with success checks.')
    try:
        if args.alert_only:
            notify_failure(project)
            return 0
        settings = Settings.from_env(require_database=not args.check)
        client = create_client(settings)
        if args.check:
            result = check_backup(client, settings.r2_bucket, project, float(os.getenv('CHECKIT_BACKUP_MAX_AGE_HOURS', '26')))
        else:
            result = backup_project(BackupSpec(settings.database_url, os.environ.get('SUPABASE_URL', ''), os.environ.get('SUPABASE_SERVICE_ROLE_KEY', ''), settings.r2_bucket, project), client)
        print(json.dumps(result))
        return 0
    except Exception as error:
        # Third-party exceptions may contain a DSN, a signed URL or object name.
        print(json.dumps({'status': 'failed', 'stage': str(error) if isinstance(error, BackupError) else 'backup_configuration_or_service_failed'}))
        return 1
