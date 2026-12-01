"""Complete database + Storage-file backups. Completion is published last.

This job never deletes source records or old backups. Only the private R2
destination is written. A readable dump is not labeled a successful restore.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

import psycopg
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from psycopg.rows import dict_row


class BackupError(RuntimeError):
    """Public stage codes contain no credentials, database rows or upstream errors."""


@dataclass(frozen=True)
class BackupSpec:
    database_url: str = field(repr=False)
    supabase_url: str
    service_key: str = field(repr=False)
    bucket: str
    project: str


def secure_database_url(value: str) -> str:
    parameters = conninfo_to_dict(value)
    parameters['sslmode'] = 'verify-full'
    parameters['client_encoding'] = 'UTF8'
    parameters.setdefault('connect_timeout', '15')
    return make_conninfo(**parameters)


@contextmanager
def snapshot(spec: BackupSpec):
    with psycopg.connect(secure_database_url(spec.database_url), row_factory=dict_row) as connection:
        connection.execute('set transaction isolation level repeatable read read only')
        token = connection.execute('select pg_export_snapshot() as token').fetchone()['token']
        files = connection.execute('select bucket_id,name,updated_at,metadata from storage.objects order by bucket_id,name').fetchall()
        buckets = connection.execute('select id,public from storage.buckets order by id').fetchall()
        roles = connection.execute('select rolname,rolbypassrls,rolinherit from pg_roles order by rolname').fetchall()
        if not connection.execute("select to_regclass('checkit_accounts_private.deleted_accounts') as relation").fetchone()['relation']:
            raise BackupError('deleted_account_ledger_migration_required')
        deletions = connection.execute('select user_id,deleted_at from checkit_accounts_private.deleted_accounts order by deleted_at,user_id').fetchall()
        yield token, files, buckets, roles, deletions


def run_pg_dump(database_url: str, destination: Path, snapshot_id: str) -> None:
    parameters = conninfo_to_dict(secure_database_url(database_url))
    password = parameters.pop('password', '')
    if 'sslpassword' in parameters:
        raise BackupError('client_key_password_configuration_requires_review')
    executable = shutil.which('pg_dump')
    if not executable:
        raise BackupError('pg_dump_missing')
    with tempfile.TemporaryDirectory(prefix='checkit-pgpass-') as directory:
        passfile = Path(directory) / 'pgpass'
        escape = lambda value: str(value).replace('\\', '\\\\').replace(':', '\\:')
        values = [parameters.get('host', 'localhost'), parameters.get('port', '5432'), parameters.get('dbname', 'postgres'), parameters.get('user', 'postgres'), password]
        if any('\n' in str(value) or '\r' in str(value) for value in values):
            raise BackupError('invalid_database_configuration')
        passfile.touch(mode=0o600)
        passfile.write_text(':'.join(escape(value) for value in values) + '\n')
        environment = {**os.environ, 'PGPASSFILE': str(passfile)}
        environment.pop('PGPASSWORD', None)
        destination.touch(mode=0o600)
        result = subprocess.run([executable, '--dbname', make_conninfo(**parameters), '--format=custom', '--no-password', '--snapshot', snapshot_id, '--file', str(destination)], env=environment, capture_output=True)
        if result.returncode:
            raise BackupError('database_dump_failed')


def inspect_dump(path: Path) -> None:
    executable = shutil.which('pg_restore')
    if not executable or subprocess.run([executable, '--list', str(path)], capture_output=True).returncode:
        raise BackupError('database_dump_unreadable')


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def verified_upload(client, bucket: str, key: str, path: Path) -> dict:
    size, checksum = path.stat().st_size, sha256(path)
    if size > 5 * 1024**3:
        raise BackupError('backup_object_exceeds_atomic_upload_limit')
    with path.open('rb') as body:
        client.put_object(Bucket=bucket, Key=key, Body=body, IfNoneMatch='*', Metadata={'sha256': checksum})
    response = client.get_object(Bucket=bucket, Key=key)
    received, digest = 0, hashlib.sha256()
    try:
        for block in iter(lambda: response['Body'].read(1024 * 1024), b''):
            received += len(block)
            if received > size:
                raise BackupError('backup_download_size_mismatch')
            digest.update(block)
    finally:
        response['Body'].close()
    if received != size or digest.hexdigest() != checksum:
        raise BackupError('backup_download_checksum_mismatch')
    return {'key': key, 'bytes': size, 'sha256': checksum}


def fetch_storage_file(spec: BackupSpec, item: dict, destination: Path) -> None:
    url = spec.supabase_url.rstrip('/') + '/storage/v1/object/authenticated/' + quote(item['bucket_id'], safe='') + '/' + quote(item['name'], safe='')
    request = Request(url, headers={'apikey': spec.service_key, 'Authorization': f'Bearer {spec.service_key}'})
    size = 0
    destination.touch(mode=0o600)
    try:
        with urlopen(request, timeout=60) as response, destination.open('wb') as output:
            while block := response.read(1024 * 1024):
                size += len(block)
                if size > 100 * 1024**2:
                    raise BackupError('storage_object_exceeds_backup_limit')
                output.write(block)
    except BackupError:
        raise
    except Exception:
        raise BackupError('storage_file_download_failed') from None
    # Storage bytes must still match the metadata included in the dump snapshot.
    with psycopg.connect(secure_database_url(spec.database_url), row_factory=dict_row) as connection:
        current = connection.execute('select updated_at,metadata from storage.objects where bucket_id=%s and name=%s', (item['bucket_id'], item['name'])).fetchone()
    if not current or current['updated_at'] != item['updated_at'] or current['metadata'] != item['metadata']:
        raise BackupError('storage_changed_during_backup_retry_required')
    expected = (item.get('metadata') or {}).get('size')
    if expected is not None and size != int(expected):
        raise BackupError('storage_file_size_mismatch')


def write_json(client, bucket: str, key: str, value: dict) -> None:
    client.put_object(Bucket=bucket, Key=key, Body=json.dumps(value, default=str, sort_keys=True).encode(), ContentType='application/json', IfNoneMatch='*')


def backup_project(spec: BackupSpec, client) -> dict:
    if not re.fullmatch(r'[a-z0-9_-]{1,80}', spec.project):
        raise BackupError('invalid_project_name')
    parsed = urlsplit(spec.supabase_url)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.query or parsed.fragment or parsed.path not in ('', '/'):
        raise BackupError('invalid_storage_service_url')
    if not spec.service_key:
        raise BackupError('storage_backup_credentials_missing')
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    prefix = f'backups/project={spec.project}/run={stamp}-{uuid.uuid4().hex}'
    stage = 'starting'
    try:
        write_json(client, spec.bucket, prefix + '/started.json', {'version': 1, 'started_at': stamp, 'status': 'running'})
        with tempfile.TemporaryDirectory(prefix='checkit-backup-') as directory:
            work = Path(directory)
            stage = 'source_snapshot'
            with snapshot(spec) as (snapshot_id, items, buckets, roles, deletions):
                write_json(client, spec.bucket, prefix + '/deletions.json', {'captured_at': datetime.now(timezone.utc).isoformat(), 'deletion_ledger': deletions})
                stage = 'database_dump'
                dump = work / 'database.dump'
                run_pg_dump(spec.database_url, dump, snapshot_id)
                inspect_dump(dump)
                stage = 'database_verification'
                database = verified_upload(client, spec.bucket, prefix + '/database.dump', dump)
                files = []
                stage = 'storage_files'
                for item in items:
                    identity = hashlib.sha256(json.dumps([item['bucket_id'], item['name']]).encode()).hexdigest()
                    path = work / identity
                    fetch_storage_file(spec, item, path)
                    saved = verified_upload(client, spec.bucket, prefix + '/files/' + identity, path)
                    files.append({**saved, 'bucket': item['bucket_id'], 'name': item['name']})
                    path.unlink()
            manifest = {'version': 1, 'status': 'verified', 'completed_at': datetime.now(timezone.utc).isoformat(), 'database': database, 'files': files, 'buckets': buckets, 'role_inventory': roles, 'deletion_ledger': deletions, 'permissions_in_dump': True, 'restore_tested': False}
            # This immutable marker is the only success authority. Partial uploads
            # never count as a successful backup.
            stage = 'completion_manifest'
            write_json(client, spec.bucket, prefix + '/complete.json', manifest)
            return {'status': 'verified', 'manifest_key': prefix + '/complete.json', 'files': len(files), 'restore_tested': False}
    except Exception:
        try:
            write_json(client, spec.bucket, prefix + '/failed.json', {'version': 1, 'status': 'failed', 'stage': stage})
        except Exception:
            pass
        raise BackupError(f'backup_failed_at_{stage}') from None
