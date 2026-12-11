# usage: new_unit.sh <port> [build_dir]  full flash (bootloader+partitions+app) and wipe NVS so the unit starts in BLE setup
P="$1"; B="${2:-fw/.pio/build/radar_node}"
bash tools/flash_full.sh "$P" "$B" || exit 1
echo 1 > hold.txt; sleep 1
~/.platformio/penv/bin/python ~/.platformio/packages/tool-esptoolpy/esptool.py --port "$P" --after hard_reset erase_region 0x9000 0x5000 2>&1 | tail -1
echo 0 > hold.txt
