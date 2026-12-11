# usage: switch_wifi.sh <port> <setup-name> <sensor-id> <device-name> <ssid> [--open-network]
# Wipes the unit's saved setup (NVS) and redoes BLE setup on a new network. Must be run within range of that network.
P="$1"; N="$2"; S="$3"; D="$4"; W="$5"; shift 5
echo 1 > hold.txt; sleep 1
~/.platformio/penv/bin/python ~/.platformio/packages/tool-esptoolpy/esptool.py --port "$P" --after hard_reset erase_region 0x9000 0x5000 2>&1 | tail -1
echo 0 > hold.txt; sleep 12
.venv/bin/python -u radar_setup.py provision --name "$N" --sensor-id "$S" --device-name "$D" --ssid "$W" "$@"
