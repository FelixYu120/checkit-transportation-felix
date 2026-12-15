"""Check the compiled ESP32-S3 provisioning callbacks fit their stack budget."""
from pathlib import Path
import os
import re
import subprocess
import sys

elf = Path(sys.argv[1])
core = Path(os.environ.get('PLATFORMIO_CORE_DIR', str(Path.home() / '.platformio')))
prefix = core / 'packages/toolchain-xtensa-esp32s3/bin/xtensa-esp32s3-elf-'
symbols = subprocess.check_output([str(prefix) + 'nm', '-C', str(elf)], text=True)
frames = {}
for method in ('onConfigEndpoint', 'parseConfigPayload'):
    matches = re.findall(r'^([0-9a-f]+) T CheckIt::ProvisioningManager::' + method + r'\(', symbols, re.M)
    if len(matches) != 1:
        raise SystemExit(f'Expected one compiled {method} function')
    address = int(matches[0], 16)
    instructions = subprocess.check_output([
        str(prefix) + 'objdump', '-d', f'--start-address={address}',
        f'--stop-address={address+6}', str(elf),
    ], text=True)
    match = re.search(r'\bentry\s+a1,\s*(0x[0-9a-f]+|\d+)', instructions)
    if not match:
        raise SystemExit(f'Could not determine {method} stack allocation')
    frames[method] = int(match[1], 0)
    if frames[method] > 256:
        raise SystemExit(f'{method} exceeds 256-byte stack budget: {frames[method]}')
if sum(frames.values()) > 384:
    raise SystemExit(f'Combined setup callback stack exceeds 384 bytes: {frames}')
print(f'PASS: compiled setup stack frames {frames}; combined={sum(frames.values())} bytes')
