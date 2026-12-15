#include "WifiCredentialCheck.h"
#include <string.h>

namespace CheckIt {
uint32_t WifiCredentialCheck::requestId(const uint8_t *data, size_t length) {
  if (!data || length < 6) return 0;
  return uint32_t(data[2]) | uint32_t(data[3]) << 8 |
      uint32_t(data[4]) << 16 | uint32_t(data[5]) << 24;
}
bool WifiCredentialCheck::running() const {
  return status_ == WifiCheckStatus::PENDING || status_ == WifiCheckStatus::CONNECTING;
}
bool WifiCredentialCheck::takeDisconnectRequest() {
  const bool requested = disconnectRequested_;
  disconnectRequested_ = false;
  return requested;
}
void WifiCredentialCheck::cancel() {
  memset(ssid_, 0, sizeof(ssid_)); memset(password_, 0, sizeof(password_));
  status_ = WifiCheckStatus::IDLE; id_ = 0; session_ = 0;
  disconnectRequested_ = false;
}
WifiCheckStatus WifiCredentialCheck::request(uint32_t session, const uint8_t *data, size_t length) {
  const uint32_t id = requestId(data, length);
  if (!data || length < 6 || data[0] != 1 || id == 0) return WifiCheckStatus::INVALID_REQUEST;
  if (data[1] == 2 || data[1] == 3) {
    if (length != 6 || session != session_ || id != id_) return WifiCheckStatus::INVALID_REQUEST;
    if (data[1] == 3) { cancel(); return WifiCheckStatus::IDLE; }
    // Release the temporary association after the authenticated client has
    // received success, so final prov-config can configure and reconnect STA.
    if (status_ == WifiCheckStatus::CONNECTED) disconnectRequested_ = true;
    return status_;
  }
  if (data[1] != 1 || length < 8) return WifiCheckStatus::INVALID_REQUEST;
  const size_t ssidLength = data[6], passwordLength = data[7];
  if (ssidLength == 0 || ssidLength > 32 || passwordLength > 64 ||
      length != 8 + ssidLength + passwordLength ||
      memchr(data + 8, 0, ssidLength + passwordLength)) return WifiCheckStatus::INVALID_REQUEST;
  if (running()) return session == session_ && id == id_ &&
      strlen(ssid_) == ssidLength && strlen(password_) == passwordLength &&
      memcmp(ssid_, data + 8, ssidLength) == 0 &&
      memcmp(password_, data + 8 + ssidLength, passwordLength) == 0
          ? status_ : WifiCheckStatus::INVALID_REQUEST;
  cancel(); session_ = session; id_ = id;
  bool passwordValid = passwordLength == 0 || passwordLength >= 8;
  if (passwordLength == 64) {
    for (size_t i = 8 + ssidLength; i < length; ++i) {
      const uint8_t c = data[i];
      if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F'))) passwordValid = false;
    }
  }
  if (!passwordValid) return status_ = WifiCheckStatus::CREDENTIALS_REJECTED;
  memcpy(ssid_, data + 8, ssidLength);
  memcpy(password_, data + 8 + ssidLength, passwordLength);
  return status_ = WifiCheckStatus::PENDING;
}
bool WifiCredentialCheck::takeCredentials(char (&ssid)[33], char (&password)[65], uint32_t now) {
  if (status_ != WifiCheckStatus::PENDING) return false;
  memcpy(ssid, ssid_, sizeof(ssid_)); memcpy(password, password_, sizeof(password_));
  startedAt_ = now; status_ = WifiCheckStatus::CONNECTING; return true;
}
void WifiCredentialCheck::finish(WifiCheckStatus result) {
  if (status_ != WifiCheckStatus::CONNECTING) return;
  status_ = result;
  memset(ssid_, 0, sizeof(ssid_)); memset(password_, 0, sizeof(password_));
}
void WifiCredentialCheck::tick(uint32_t now) {
  if (status_ == WifiCheckStatus::CONNECTING && uint32_t(now - startedAt_) >= 20000UL)
    finish(WifiCheckStatus::TIMEOUT);
}
}
