import io
import json
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest
from checkit_transportation.operations import backup
from checkit_transportation.operations.backup_cli import check_backup
from checkit_transportation.operations.restore import validate_local_target


class Objects:
    def __init__(self):
        self.objects = {}
        self.corrupt = False

    def put_object(self, *, Bucket, Key, Body, IfNoneMatch, **kwargs):
        assert IfNoneMatch == '*'
        if Key in self.objects:
            raise RuntimeError('cannot overwrite')
        self.objects[Key] = Body.read() if hasattr(Body, 'read') else Body

    def get_object(self, *, Bucket, Key):
        value = self.objects[Key]
        if self.corrupt and Key.endswith('database.dump'):
            value += b'corrupt'
        return {'Body': io.BytesIO(value)}


def fake_source(monkeypatch):
    @contextmanager
    def snapshot(spec):
        yield 'snapshot', [{'bucket_id': 'profile-photos', 'name': 'private/photo.webp'}], [{'id': 'profile-photos', 'public': False}], [], []
    monkeypatch.setattr(backup, 'snapshot', snapshot)
    monkeypatch.setattr(backup, 'run_pg_dump', lambda url, path, token: path.write_bytes(b'permission-preserving-dump'))
    monkeypatch.setattr(backup, 'inspect_dump', lambda path: None)
    monkeypatch.setattr(backup, 'fetch_storage_file', lambda spec, item, path: path.write_bytes(b'actual-image-bytes'))
    return backup.BackupSpec('postgres://reader:private-password@example/db', 'https://example.supabase.co', 'private-server-key', 'private-backup', 'occupancy')


def test_backups_include_file_bytes_and_publish_success_only_after_verification(monkeypatch):
    spec = fake_source(monkeypatch)
    objects = Objects()
    result = backup.backup_project(spec, objects)
    manifest = json.loads(objects.objects[result['manifest_key']])
    assert manifest['permissions_in_dump'] is True
    assert manifest['restore_tested'] is False
    assert objects.objects[manifest['files'][0]['key']] == b'actual-image-bytes'
    assert manifest['files'][0]['name'] == 'private/photo.webp'
    assert list(objects.objects)[-1].endswith('/complete.json')
    assert 'private-password' not in repr(spec)
    assert 'private-server-key' not in repr(spec)


def test_corruption_and_storage_failure_never_publish_a_success_marker(monkeypatch):
    spec = fake_source(monkeypatch)
    objects = Objects(); objects.corrupt = True
    with pytest.raises(backup.BackupError, match='database_verification'):
        backup.backup_project(spec, objects)
    assert not any(key.endswith('complete.json') for key in objects.objects)
    assert any(key.endswith('failed.json') for key in objects.objects)
    objects = Objects()
    def failure(*args):
        raise RuntimeError('secret credential in upstream error')
    monkeypatch.setattr(backup, 'fetch_storage_file', failure)
    with pytest.raises(backup.BackupError) as error:
        backup.backup_project(spec, objects)
    assert 'secret' not in str(error.value)
    assert not any(key.endswith('complete.json') for key in objects.objects)


def test_database_password_is_not_passed_in_arguments_and_permissions_are_kept(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(backup.shutil, 'which', lambda command: '/bin/' + command)
    def run(args, **kwargs):
        calls.append(args)
        assert 'private-password' not in ' '.join(args)
        assert '--no-owner' not in args and '--no-acl' not in args
        passfile = Path(kwargs['env']['PGPASSFILE'])
        assert passfile.stat().st_mode & 0o777 == 0o600
        assert 'private-password' in passfile.read_text()
        assert 'sslmode=verify-full' in args[args.index('--dbname') + 1]
        return SimpleNamespace(returncode=1)
    monkeypatch.setattr(backup.subprocess, 'run', run)
    with pytest.raises(backup.BackupError, match='database_dump_failed'):
        backup.run_pg_dump('postgres://reader:private-password@example/db', tmp_path / 'backup.dump', 'snapshot')
    assert calls


@pytest.mark.parametrize('target', ['postgres://localhost/production', 'postgres://example.com/checkit_restore_test', 'service=production dbname=checkit_restore_test', 'dbname=checkit_restore_test'])
def test_restore_drills_refuse_production_and_ambiguous_targets(target):
    with pytest.raises(backup.BackupError):
        validate_local_target(target)


def test_backup_freshness_detects_missing_stale_and_failed_runs():
    now = datetime.now(timezone.utc)
    class Client:
        entries = []
        def get_paginator(self, name): return self
        def paginate(self, **kwargs): return [{'Contents': self.entries}]
        def get_object(self, **kwargs): return {'Body': io.BytesIO(json.dumps({'version': 1, 'status': 'verified', 'permissions_in_dump': True, 'database': {'sha256': '0'*64}, 'files': [], 'restore_tested': False}).encode())}
    client = Client()
    with pytest.raises(backup.BackupError, match='missing'): check_backup(client, 'bucket', 'project')
    client.entries = [{'Key': 'run/complete.json', 'LastModified': now-timedelta(hours=27)}]
    with pytest.raises(backup.BackupError, match='stale'): check_backup(client, 'bucket', 'project')
    client.entries = [{'Key': 'run/complete.json', 'LastModified': now-timedelta(hours=1)}]
    assert check_backup(client, 'bucket', 'project')['restore_tested'] is False
    client.entries.append({'Key': 'other/failed.json', 'LastModified': now})
    with pytest.raises(backup.BackupError, match='failed_since'): check_backup(client, 'bucket', 'project')
