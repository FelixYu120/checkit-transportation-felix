#pragma once
#include <stddef.h>
#include <stdint.h>

namespace CheckIt {
enum class WifiCheckStatus : uint8_t {
  IDLE = 0, PENDING = 1, CONNECTING = 2, CONNECTED = 3,
  CREDENTIALS_REJECTED = 4, NETWORK_NOT_FOUND = 5, TIMEOUT = 6,
  CONNECTION_FAILED = 7, INVALID_REQUEST = 8
};

// A temporary connection check, never a provisioning commit. Requests and
// responses are carried by the authenticated Security 1 checkit-wifi endpoint.
class WifiCredentialCheck {
 public:
  WifiCheckStatus request(uint32_t session, const uint8_t *data, size_t length);
  bool takeCredentials(char (&ssid)[33], char (&password)[65], uint32_t now);
  void finish(WifiCheckStatus result);
  void tick(uint32_t now);
  void cancel();
  bool running() const;
  bool takeDisconnectRequest();
  WifiCheckStatus status() const { return status_; }
  static uint32_t requestId(const uint8_t *data, size_t length);
 private:
  uint32_t session_ = 0, id_ = 0, startedAt_ = 0;
  char ssid_[33]{}, password_[65]{};
  WifiCheckStatus status_ = WifiCheckStatus::IDLE;
  bool disconnectRequested_ = false;
};
}
