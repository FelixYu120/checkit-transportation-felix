# usage: flash_esp32.sh <port> [build_dir]  erase + full flash for classic ESP32 (4 MB)
P="$1"; B="${2:-fw_esp32/.pio/build/radar_node_esp32}"
ET=~/.platformio/packages/tool-esptoolpy/esptool.py; PY=~/.platformio/penv/bin/python
BA=$(find ~/.platformio/packages/framework-arduinoespressif32/tools/partitions -name boot_app0.bin | head -1)
echo 1 > hold.txt; sleep 1
$PY $ET --chip esp32 --port "$P" --baud 460800 erase_flash 2>&1 | grep -E "Chip is|MAC|erased|rror"
$PY $ET --chip esp32 --port "$P" --baud 460800 --before default_reset --after hard_reset write_flash -z \
  --flash_mode dio --flash_freq 40m --flash_size 4MB \
  0x1000 "$B/bootloader.bin" 0x8000 "$B/partitions.bin" 0xe000 "$BA" 0x10000 "$B/firmware.bin" 2>&1 | grep -E "Wrote|verified|rror"
rc=${PIPESTATUS[0]}; echo 0 > hold.txt; exit $rc
