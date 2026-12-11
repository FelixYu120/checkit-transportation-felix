#pragma once
// SIM7670G (SIMCom A76xx family) cellular link for the T-SIM7670G-S3.
// All calls must come from ONE task (the CloudTelemetry task).
#include <Arduino.h>

namespace CheckIt {

class ModemLink {
 public:
  // Powers the modem if needed and configures it. Safe to call repeatedly;
  // returns true once the modem answers AT.
  bool ensureReady();
  // True when registered on LTE (home or roaming) with a data address.
  bool linkUp();
  // Reads network time (AT+CCLK) and sets the ESP32 system clock (UTC).
  bool syncTime();
  bool timeSynced() const { return timeSynced_; }
  int signalQuality();  // CSQ 0-31, 99 unknown

  // HTTPS POST. headers is "Name: value\r\nName: value" (real CR/LF).
  // Returns HTTP status (>0) or a negative / 7xx modem error code.
  int httpsPost(const String &url, const String &headers,
                const String &body, String *response);

  // Upload the CA bundle to the modem and enable certificate checks.
  void setCaBundle(const char *pem) { caPem_ = pem; }
  void setTimeUrl(const String &url) { timeUrl_ = url; }

 private:
  String cmd(const String &c, uint32_t timeoutMs = 3000,
             const char *until = "OK");
  bool waitFor(const char *token, uint32_t timeoutMs, String *captured);
  bool configureTls();

  bool begun_ = false;
  bool configured_ = false;
  bool tlsReady_ = false;
  bool timeSynced_ = false;
  const char *caPem_ = nullptr;
  String timeUrl_;
  uint32_t lastLinkCheckMs_ = 0;
  bool lastLink_ = false;
};

ModemLink &modemLink();

}  // namespace CheckIt
