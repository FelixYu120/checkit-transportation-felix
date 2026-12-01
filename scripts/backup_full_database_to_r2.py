#!/usr/bin/env python3
"""Compatibility entry point for the complete database + Storage-file backup."""
from checkit_transportation.operations.backup_cli import main

if __name__ == '__main__':
    raise SystemExit(main('transportation'))
