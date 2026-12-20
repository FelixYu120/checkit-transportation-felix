#pragma once
#include <stdint.h>
#include <string.h>

namespace CheckIt {
// Correlates the explicit installer decision with the draft that was checked.
// Wi-Fi association alone never authorizes a persistent deployment.
class SetupConfirmation {
 public:
  static constexpr uint32_t kTimeoutMs = 300000;
  bool begin(const char *id, uint32_t now) {
    if (!validId(id)) return false;
    reset();
    strcpy(id_, id);
    startedAt_ = now;
    return true;
  }
  static bool validId(const char *id) {
    if (!id || !*id || strlen(id) > 24) return false;
    for (const char *p = id; *p; ++p)
      if (!((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') ||
            (*p >= '0' && *p <= '9') || *p == '-' || *p == '_')) return false;
    return true;
  }
  bool matches(const char *id) const { return *id_ && id && strcmp(id_, id) == 0; }
  void networkResult(bool connected) { networkReady_ = connected; if (!connected) cloudReady_ = false; }
  bool prepare(const char *id) { return prepared_ = matches(id) && networkReady_; }
  bool restore(const char *id, uint32_t now) {
    if (!begin(id, now)) return false;
    prepared_ = true;
    return true;
  }
  void cloudResult(bool success) { if (prepared_) cloudReady_ = success; }
  bool canConfirm(const char *id, uint32_t now) const {
    return matches(id) && prepared_ && cloudReady_ && !expired(now);
  }
  bool pending() const { return prepared_; }
  bool expired(uint32_t now) const { return *id_ && uint32_t(now - startedAt_) >= kTimeoutMs; }
  const char *id() const { return id_; }
  void reset() { memset(id_, 0, sizeof(id_)); networkReady_ = prepared_ = cloudReady_ = false; startedAt_ = 0; }
 private:
  char id_[25]{};
  uint32_t startedAt_ = 0;
  bool networkReady_ = false, prepared_ = false, cloudReady_ = false;
};
}
