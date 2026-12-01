"""Persist immutable verification evidence; never authorize source deletion."""
from psycopg import sql


def record_verified_archive(connection, result, *, dataset: str, subject_column: str, subject: str, schema_version: int):
    if not result.verification_result or result.min_timestamp is None or result.max_timestamp is None:
        raise ValueError('A complete verification result is required before recording coverage')
    if subject_column not in ('room_id', 'sensor_id'):
        raise ValueError('Invalid archive subject')
    query = sql.SQL('''
        insert into public.historical_archives as existing
          (dataset,{subject},started_at,ended_at,row_count,object_key,format,schema_version,byte_count,sha256_hex,status,verified_at)
        values (%s,%s,%s,%s,%s,%s,'parquet',%s,%s,%s,'verified',now())
        on conflict(object_key) do update set verified_at=now(),status='verified'
        where existing.dataset=excluded.dataset and existing.{subject}=excluded.{subject}
          and existing.started_at=excluded.started_at and existing.ended_at=excluded.ended_at
          and existing.row_count=excluded.row_count and existing.byte_count=excluded.byte_count
          and existing.sha256_hex=excluded.sha256_hex and existing.schema_version=excluded.schema_version
          and existing.status<>'deleted_from_hot'
        returning archive_id
    ''').format(subject=sql.Identifier(subject_column))
    # A savepoint prevents a failed manifest write from aborting the scheduler's
    # connection or rolling back another day's verification evidence.
    with connection.transaction():
        with connection.cursor() as cursor:
            cursor.execute(query, (dataset, subject, result.min_timestamp, result.max_timestamp, result.source_row_count, result.object_key, schema_version, result.byte_size, result.sha256))
            row = cursor.fetchone()
            if row is None:
                raise ValueError('Existing archive evidence differs; it cannot be overwritten')
