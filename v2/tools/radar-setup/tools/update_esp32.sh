# usage: update_esp32.sh <port> [build_dir]  app-only update (keeps NVS setup + FFat data)
P="$1"; B="${2:-fw_esp32/.pio/build/radar_node_esp32}"
echo 1 > hold.txt; sleep 1
~/.platformio/penv/bin/python ~/.platformio/packages/tool-esptoolpy/esptool.py --chip esp32 --port "$P" --baud 460800 --before default_reset --after hard_reset write_flash -z --flash_mode dio --flash_freq 40m --flash_size 4MB 0x10000 "$B/firmware.bin" 2>&1 | grep -E "Wrote|verified|rror"
rc=${PIPESTATUS[0]}; echo 0 > hold.txt; exit $rc
