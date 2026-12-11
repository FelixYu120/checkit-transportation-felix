# usage: flash_full.sh <port> <build_dir>  writes bootloader + partition table + boot_app0 + app (NVS kept)
P="$1"; B="$2"; echo 1 > hold.txt; sleep 1
ET=~/.platformio/packages/tool-esptoolpy/esptool.py; PY=~/.platformio/penv/bin/python
BA=$(find ~/.platformio/packages/framework-arduinoespressif32/tools/partitions -name boot_app0.bin | head -1)
for t in 1 2 3 4 5; do
  until [ -e "$P" ]; do sleep 0.1; done
  $PY $ET --chip esp32s3 --port "$P" --baud 921600 --before default_reset --after hard_reset write_flash -z \
    --flash_mode dio --flash_freq 80m --flash_size 16MB \
    0x0 "$B/bootloader.bin" 0x8000 "$B/partitions.bin" 0xe000 "$BA" 0x10000 "$B/firmware.bin" > /tmp/ff.log 2>&1 && { grep -E "Wrote|verified" /tmp/ff.log; ok=1; break; }
  echo "try $t: $(grep -m1 -iE 'fatal|error' /tmp/ff.log)"; sleep 0.5
done
echo 0 > hold.txt; [ -n "$ok" ]
