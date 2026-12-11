# usage: flash.sh <port>   flashes radar_node build + erases NVS (clears old setup) on one port
P="$1"; [ -e "$P" ] || { echo "port $P missing"; exit 1; }
echo 1 > hold.txt; sleep 1
cd ../checkit-transportation-felix/v2/firmware || exit 1
ET=~/.platformio/packages/tool-esptoolpy/esptool.py
~/.platformio/penv/bin/python $ET --port "$P" read_mac 2>&1 | grep -m1 "MAC:"
~/.platformio/penv/bin/pio run -e radar_node -t nobuild -t upload --upload-port "$P" 2>&1 | grep -vE "^Writing at|^\s*$" | tail -15
rc=${PIPESTATUS[0]}
~/.platformio/penv/bin/python $ET --port "$P" --after hard_reset erase_region 0x9000 0x5000 2>&1 | tail -3
cd - >/dev/null; echo 0 > hold.txt
exit $rc
