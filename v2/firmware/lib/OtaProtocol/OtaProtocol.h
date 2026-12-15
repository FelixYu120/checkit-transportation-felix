#pragma once

#include <stddef.h>
#include <stdint.h>

namespace CheckIt {

// Occupancy's /v1/ota contract, with a required traffic build target so an
// ESP32, S3, cellular or connected-reader image cannot be interchanged.
struct OtaCommand {
  bool found = false;
  bool enabled = false;
  bool pending = false;
  char assignmentId[37]{};
  char desiredVersion[64]{};
  char firmwareVersion[64]{};
  char firmwareTarget[64]{};
  char firmwareUrl[768]{};
  char sha256[65]{};
  int64_t windowStart = 0;
  int64_t windowEnd = 0;
};

enum class OtaAction { Idle, Confirm, Wait, Expired, Download, Invalid };
bool parseOtaCommand(const char *json, size_t length, OtaCommand &command);
bool parseOtaTimestamp(const char *text, int64_t &epoch);
bool validOtaStorageUrl(const char *url, const char *projectUrl, const char *target);
OtaAction evaluateOtaCommand(const OtaCommand &command, const char *currentVersion,
    const char *target, const char *projectUrl, int64_t now);
uint32_t otaRecheckDelayMs(const OtaCommand &command, int64_t now);

}  // namespace CheckIt
