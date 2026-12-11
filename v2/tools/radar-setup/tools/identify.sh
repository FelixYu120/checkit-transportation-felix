# Reads chip MAC + flash size of every connected ESP32 (ports released while running).
echo 1 > hold.txt; sleep 1
ET=~/.platformio/packages/tool-esptoolpy/esptool.py
for p in /dev/cu.usbmodem*; do
  [ -e "$p" ] || { echo "NO PORTS"; break; }
  echo "=== $p"
  ~/.platformio/penv/bin/python $ET --port "$p" flash_id 2>&1 | grep -E "Chip is|Features|MAC:|Detected flash size|Error|error" | sort -u
done
echo 0 > hold.txt
