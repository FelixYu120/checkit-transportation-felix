#!/bin/bash
cd "$(dirname "$0")"
echo "CheckIt radar runner - leave this window open. Close it to stop."
exec ~/.platformio/penv/bin/python runner.py
