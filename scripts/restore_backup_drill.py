#!/usr/bin/env python3
"""Restore a downloaded dump into an empty local checkit_restore_* database."""
import argparse
import json
import os
from pathlib import Path
from checkit_transportation.operations.backup import BackupError
from checkit_transportation.operations.restore import restore_local_dump

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--dump', required=True, type=Path)
parser.add_argument('--checks', required=True, type=Path)
parser.add_argument('--deletion-ledger', required=True, type=Path, help='Latest protected deletions.json or complete.json')
args = parser.parse_args()
try:
    print(json.dumps(restore_local_dump(args.dump, os.environ.get('CHECKIT_RESTORE_TEST_DATABASE_URL', ''), args.checks.read_text(), deletion_ledger=json.loads(args.deletion_ledger.read_text())['deletion_ledger'])))
except Exception as error:
    print(json.dumps({'status': 'failed', 'stage': str(error) if isinstance(error, BackupError) else 'isolated_restore_configuration_failed'}))
    raise SystemExit(1)
