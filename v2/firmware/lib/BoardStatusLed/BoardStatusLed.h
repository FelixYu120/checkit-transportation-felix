#pragma once

#include <Arduino.h>

namespace CheckIt {

// H606's blue onboard LED is driven by the AXP2101, not an ESP32 GPIO.
// Changes only the LED register; power rails and charging settings are retained.
class BoardStatusLed {
 public:
  bool begin();
  void update(uint32_t nowMs);

 private:
  bool set(bool on);
  bool ready_ = false;
  bool on_ = false;
  uint32_t lastRecoveryMs_ = 0;
  uint32_t lastToggleMs_ = 0;
  uint32_t lastReportMs_ = 0;
  uint32_t transitions_ = 0;
};

}  // namespace CheckIt
