#pragma once

#include <Arduino.h>
#include <Preferences.h>
#include "OtaProtocol.h"

namespace CheckIt {

// Owned and called exclusively by CloudTelemetry's worker, including modem
// requests. The radar loop never waits for enrollment, HTTPS or downloads.
class OtaManager {
 public:
  void tick(const char *sensorId, const char *projectUrl);

 private:
  bool loadKey(const char *sensorId);
  bool enroll(const char *sensorId);
  int request(const char *method, const char *path, const String &payload,
              String &response, const char *sensorId, bool authenticated);
  bool report(const char *sensorId, const char *status, const char *error,
              bool confirm = false);
  bool download(const OtaCommand &command, const char *sensorId);
  void fail(const char *sensorId, const char *error);

  Preferences preferences_;
  String deviceKey_;
  String apiUrl_;
  String assignmentId_;
  uint32_t nextCheckMs_ = 0;
  uint32_t nextEnrollMs_ = 0;
  bool started_ = false;
  bool keyLoaded_ = false;
};

}  // namespace CheckIt
