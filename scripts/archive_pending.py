#!/usr/bin/env python3
"""Copy and record verified closed-day archives; never delete source data."""
from checkit_transportation.operations.archive_cli import main

if __name__ == '__main__':
    raise SystemExit(main('transportation'))
