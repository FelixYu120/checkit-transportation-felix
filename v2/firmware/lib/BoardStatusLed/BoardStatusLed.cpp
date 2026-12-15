#include "BoardStatusLed.h"
#include "CheckItConfig.h"

#if CHECKIT_BOARD_AXP2101_LED
#include <Wire.h>

namespace {
TwoWire pmuWire(1);
constexpr uint8_t kAddress = 0x34;
constexpr uint8_t kChipIdRegister = 0x03;
constexpr uint8_t kLedRegister = 0x69;

bool readRegister(uint8_t reg, uint8_t &value) {
  pmuWire.beginTransmission(kAddress);
  pmuWire.write(reg);
  if (pmuWire.endTransmission(false) != 0 ||
      pmuWire.requestFrom(kAddress, uint8_t(1)) != 1) return false;
  value = pmuWire.read();
  return true;
}
}  // namespace
#endif

namespace CheckIt {
bool BoardStatusLed::set(bool on) {
#if CHECKIT_BOARD_AXP2101_LED
  uint8_t previous = 0;
  if (!readRegister(kLedRegister, previous)) return false;
  // AXP2101 manual LED control, matching XPowersLib's ON/OFF modes.
  // Preserve reserved bits and change no voltage, regulator or charger register.
  const uint8_t value = (previous & 0xC8) | 0x05 | (on ? 0x30 : 0x00);
  pmuWire.beginTransmission(kAddress);
  pmuWire.write(kLedRegister);
  pmuWire.write(value);
  if (pmuWire.endTransmission() != 0) return false;
  uint8_t verified = 0;
  if (!readRegister(kLedRegister, verified) || verified != value) return false;
  on_ = on;
  ++transitions_;
  return true;
#else
  (void)on;
  return false;
#endif
}

bool BoardStatusLed::begin() {
#if CHECKIT_BOARD_AXP2101_LED
  ready_ = false;
  lastRecoveryMs_ = millis();
  if (!pmuWire.begin(15, 7, 100000)) {
    Serial.println("[BOARD LED] PMU I2C startup failed");
    return false;
  }
  pmuWire.setTimeOut(20);
  uint8_t id = 0;
  if (!readRegister(kChipIdRegister, id) || id != 0x4A) {
    Serial.println("[BOARD LED] AXP2101 not found; onboard LED unavailable");
    return false;
  }
  uint8_t powerStatus = 0;
  if (readRegister(0x00, powerStatus)) {
    Serial.printf("[BOARD POWER] USB=%s battery=%s\n",
        powerStatus & 0x20 ? "present" : "absent",
        powerStatus & 0x08 ? "present" : "absent");
  }
  ready_ = set(true);
  lastToggleMs_ = lastReportMs_ = millis();
  Serial.println(ready_
      ? "[BOARD LED] AXP2101 verified; blue LED on; firmware heartbeat: 100 ms flash every 5 seconds"
      : "[BOARD LED] LED write/readback failed");
#endif
  return ready_;
}

void BoardStatusLed::update(uint32_t nowMs) {
#if CHECKIT_BOARD_AXP2101_LED
  if (!ready_) {
    if (static_cast<uint32_t>(nowMs - lastRecoveryMs_) >= 2000UL) {
      // A transient I2C or readback failure must not leave the LED off until
      // the next power cycle. Retry at a bounded rate and verify the PMU again.
      pmuWire.end();
      if (begin()) Serial.println("[BOARD LED] heartbeat restored after PMU retry");
    }
    return;
  }
#endif
  // A short pulse gives a visible heartbeat at a nominal 2% LED duty cycle.
  const uint32_t phaseMs = on_ ? 100UL : 4900UL;
  if (!ready_ || static_cast<uint32_t>(nowMs - lastToggleMs_) < phaseMs) return;
  lastToggleMs_ = nowMs;
  if (!set(!on_)) {
    ready_ = false;
    lastRecoveryMs_ = nowMs;
    Serial.println("[BOARD LED] PMU write/readback failed; retrying in 2 seconds");
    return;
  }
  if (static_cast<uint32_t>(nowMs - lastReportMs_) >= 10000UL) {
    lastReportMs_ = nowMs;
    Serial.printf("[BOARD LED] heartbeat verified; transitions=%lu state=%s\n",
        static_cast<unsigned long>(transitions_), on_ ? "on" : "off");
  }
}
}  // namespace CheckIt
