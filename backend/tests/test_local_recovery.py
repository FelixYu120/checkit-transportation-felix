"""Optional real PostgreSQL checks, restricted to the disposable local server."""
import os
import uuid
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace

import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo
import pytest

from checkit_transportation.archive.manifest import record_verified_archive
from checkit_transportation.operations.backup import run_pg_dump
from checkit_transportation.operations.backup import BackupError
from checkit_transportation.operations.restore import restore_local_dump


@pytest.fixture
def local_admin():
    value = os.getenv('CHECKIT_CYCLE_TEST_DATABASE_URL')
    if not value:
        pytest.skip('Set CHECKIT_CYCLE_TEST_DATABASE_URL to the dedicated local fixture server')
    params = conninfo_to_dict(value)
    if params.get('host') not in ('localhost', '127.0.0.1') and not params.get('host', '').startswith('/private/tmp/'):
        pytest.fail('Local recovery fixtures must not contact a remote database')
    if params.get('dbname') != 'checkit_mfa_test':
        pytest.fail('Use the isolated checkit_mfa_test database')
    return make_conninfo(**{**params, 'client_encoding': 'UTF8'})


def test_manifest_evidence_cannot_be_replaced_and_clients_have_no_access(local_admin):
    root = Path(__file__).resolve().parents[2]
    migration = (root/'supabase/migrations/20261130050000_data_cycle_manifests.sql').read_text()
    migration = '\n'.join(line for line in migration.splitlines() if line.strip().lower() not in ('begin;', 'commit;'))
    with psycopg.connect(local_admin) as connection:
        connection.execute("do $$ begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if; end $$")
        connection.execute('create table public.sensors(sensor_id varchar primary key)')
        identity = '00000000-0000-0000-0000-000000000001'
        connection.execute('insert into public.sensors values(%s)', (identity,))
        connection.execute(migration)
        result = SimpleNamespace(verification_result=True,min_timestamp=datetime(2026,1,1,tzinfo=timezone.utc),max_timestamp=datetime(2026,1,1,1,tzinfo=timezone.utc),source_row_count=1,object_key='immutable-key',byte_size=10,sha256='0'*64)
        record_verified_archive(connection,result,dataset='traffic_passages',subject_column='sensor_id',subject=identity,schema_version=1)
        record_verified_archive(connection,result,dataset='traffic_passages',subject_column='sensor_id',subject=identity,schema_version=1)
        result.sha256='1'*64
        with pytest.raises(ValueError,match='cannot be overwritten'):
            record_verified_archive(connection,result,dataset='traffic_passages',subject_column='sensor_id',subject=identity,schema_version=1)
        assert connection.execute('select sha256_hex from public.historical_archives').fetchone()[0].strip()=='0'*64
        assert connection.execute("select has_table_privilege('anon','public.historical_archives','select'),has_table_privilege('authenticated','public.historical_archives','insert')").fetchone()==(False,False)
        connection.rollback()


def test_actual_database_dump_restores_data_and_security_grants(local_admin,tmp_path):
    params=conninfo_to_dict(local_admin)
    suffix=uuid.uuid4().hex[:12]
    source='checkit_restore_source_'+suffix
    target='checkit_restore_target_'+suffix
    with psycopg.connect(local_admin,autocommit=True) as admin:
        admin.execute(sql.SQL('create database {}').format(sql.Identifier(source)))
        admin.execute(sql.SQL('create database {}').format(sql.Identifier(target)))
        try:
            source_url=make_conninfo(**{**params,'dbname':source})
            target_url=make_conninfo(**{**params,'dbname':target})
            with psycopg.connect(source_url) as connection:
                connection.execute('create table public.recovery_fixture(id int primary key,value text)')
                connection.execute("insert into public.recovery_fixture values(1,'synthetic offline fixture')")
                connection.execute('revoke all on public.recovery_fixture from public')
                connection.execute('alter table public.recovery_fixture enable row level security')
                connection.execute('create schema auth; create table auth.users(id uuid primary key)')
                connection.execute("insert into auth.users values('00000000-0000-0000-0000-000000000099')")
            dump=tmp_path/'fixture.dump'
            with psycopg.connect(source_url) as connection:
                connection.execute('set transaction isolation level repeatable read read only')
                token=connection.execute('select pg_export_snapshot()').fetchone()[0]
                run_pg_dump(source_url,dump,token)
            result=restore_local_dump(dump,target_url,"select (select count(*)=1 from public.recovery_fixture), (select relrowsecurity from pg_class where oid='public.recovery_fixture'::regclass), (select not exists(select 1 from aclexplode(coalesce(relacl,acldefault('r',relowner))) a where a.grantee=0 and a.privilege_type='SELECT') from pg_class where oid='public.recovery_fixture'::regclass)", deletion_ledger=[])
            assert result['database_restore_checks']=='passed'
            assert result['production_modified'] is False
            admin.execute(sql.SQL('drop database {} with (force)').format(sql.Identifier(target)))
            admin.execute(sql.SQL('create database {}').format(sql.Identifier(target)))
            with pytest.raises(BackupError,match='removed_accounts_reappeared'):
                restore_local_dump(dump,target_url,'select true',deletion_ledger=[{'user_id':'00000000-0000-0000-0000-000000000099'}])
        finally:
            admin.execute(sql.SQL('drop database {} with (force)').format(sql.Identifier(target)))
            admin.execute(sql.SQL('drop database {} with (force)').format(sql.Identifier(source)))


def test_account_removal_records_only_identity_and_time_for_restore_checks(local_admin):
    root=Path(__file__).resolve().parents[2]
    migration=(root/'supabase/migrations/20261130060000_deleted_account_ledger.sql').read_text()
    migration='\n'.join(line for line in migration.splitlines() if line.strip().lower() not in ('begin;','commit;'))
    with psycopg.connect(local_admin) as connection:
        connection.execute("do $$ begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if; end $$")
        connection.execute('create schema auth; create schema checkit_accounts_private; create table auth.users(id uuid primary key)')
        connection.execute(migration)
        connection.execute("insert into auth.users values('00000000-0000-0000-0000-000000000001')")
        connection.execute('delete from auth.users')
        assert connection.execute('select count(*),count(deleted_at) from checkit_accounts_private.deleted_accounts').fetchone()==(1,1)
        assert connection.execute("select has_table_privilege('anon','checkit_accounts_private.deleted_accounts','select'),has_table_privilege('authenticated','checkit_accounts_private.deleted_accounts','select')").fetchone()==(False,False)
        connection.rollback()
