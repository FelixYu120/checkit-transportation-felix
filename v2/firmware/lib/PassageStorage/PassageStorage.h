#pragma once

#include "CheckItConfig.h"
#if CHECKIT_JOURNAL_USE_LITTLEFS
#include <LittleFS.h>
#define CHECKIT_PASSAGE_FS LittleFS
#else
#include <FFat.h>
#define CHECKIT_PASSAGE_FS FFat
#endif

namespace CheckIt {
#if CHECKIT_JOURNAL_USE_LITTLEFS
constexpr char kPassageInitializedKey[] = "lfs-init";
constexpr char kPassageAcknowledgedKey[] = "lfs-ack";
inline bool mountPassageStorage() {
  return LittleFS.begin(false, "/littlefs", 4, "spiffs");
}
#else
constexpr char kPassageInitializedKey[] = "ffat-init";
constexpr char kPassageAcknowledgedKey[] = "pass-ack";
inline bool mountPassageStorage() {
#if CONFIG_IDF_TARGET_ESP32
  return FFat.begin(false, "/ffat", 4, "ffat");
#else
  return FFat.begin(false);
#endif
}
#endif
}  // namespace CheckIt
