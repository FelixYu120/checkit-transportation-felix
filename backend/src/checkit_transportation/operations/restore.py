"""Restore drills are restricted to empty, explicitly named LOCAL databases."""
import ipaddress
import os
import shutil
import subprocess
import tempfile
import time
import uuid
from pathlib import Path

import psycopg
from psycopg.conninfo import conninfo_to_dict, make_conninfo
from .backup import BackupError


def validate_local_target(database_url: str) -> dict:
    params = conninfo_to_dict(database_url)
    host = params.get('host', '')
    if params.get('service') or not params.get('dbname', '').startswith('checkit_restore_'):
        raise BackupError('restore_requires_named_local_test_database')
    if host not in ('localhost', '127.0.0.1', '::1') and not host.startswith(('/private/tmp/', '/tmp/')):
        raise BackupError('restore_requires_local_test_host')
    return params


def restore_local_dump(dump: Path, database_url: str, validation_sql: str, *, deletion_ledger: list | None = None) -> dict:
    params = validate_local_target(database_url)
    if deletion_ledger is None:
        raise BackupError('current_deletion_ledger_required')
    deleted_ids = [str(uuid.UUID(str(item['user_id']))) for item in deletion_ledger]
    if not validation_sql.strip().lower().startswith('select '):
        raise BackupError('restore_requires_read_only_acceptance_query')
    started = time.monotonic()
    with psycopg.connect(database_url, client_encoding='UTF8') as connection:
        address, name = connection.execute('select inet_server_addr()::text,current_database()').fetchone()
        if (address and not ipaddress.ip_address(address).is_loopback) or not name.startswith('checkit_restore_'):
            raise BackupError('restore_target_is_not_local')
        if connection.execute("select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_toast%' and c.relkind in ('r','p','v','m','S')").fetchone()[0]:
            raise BackupError('restore_target_is_not_empty')
    executable = shutil.which('pg_restore')
    if not executable:
        raise BackupError('pg_restore_missing')
    password = params.pop('password', '')
    with tempfile.TemporaryDirectory(prefix='checkit-restore-pass-') as directory:
        passfile = Path(directory) / 'pgpass'
        escape = lambda value: str(value).replace('\\', '\\\\').replace(':', '\\:')
        values = [params.get('host', 'localhost'), params.get('port', '5432'), params['dbname'], params.get('user', 'postgres'), password]
        if any('\n' in str(value) or '\r' in str(value) for value in values):
            raise BackupError('invalid_restore_configuration')
        passfile.touch(mode=0o600)
        passfile.write_text(':'.join(escape(value) for value in values) + '\n')
        environment = {**os.environ, 'PGPASSFILE': str(passfile)}
        environment.pop('PGPASSWORD', None)
        result = subprocess.run([executable, '--dbname', make_conninfo(**params), '--single-transaction', '--exit-on-error', '--no-password', str(dump)], env=environment, capture_output=True)
        if result.returncode:
            raise BackupError('isolated_restore_failed')
    with psycopg.connect(database_url, client_encoding='UTF8') as connection:
        connection.execute('set transaction read only')
        if deleted_ids:
            if not connection.execute("select to_regclass('auth.users')").fetchone()[0]:
                raise BackupError('deleted_identity_check_cannot_run')
            if connection.execute('select exists(select 1 from auth.users where id=any(%s::uuid[]))', (deleted_ids,)).fetchone()[0]:
                raise BackupError('removed_accounts_reappeared_reapply_removal_before_access')
        checks = connection.execute(validation_sql).fetchone()
        if not checks or any(value is not True for value in checks):
            raise BackupError('restore_acceptance_checks_failed')
    return {'database_restore_checks': 'passed', 'seconds': round(time.monotonic() - started, 2), 'production_modified': False,
            'storage_file_restore_and_application_login_still_require_acceptance': True}
