#include "OtaManager.h"
#include "OtaConfig.h"
#include "CheckItConfig.h"
#include "SupabaseTrust.h"

#include <HTTPClient.h>
#include <Update.h>
#include <WiFiClientSecure.h>
#include <cJSON.h>
#include <esp_image_format.h>
#include <esp_ota_ops.h>
#include <esp_system.h>
#include <mbedtls/sha256.h>
#include <memory>
#include <time.h>
#if CHECKIT_CELLULAR
#include "ModemLink.h"
#endif

namespace CheckIt {
namespace {
constexpr char kVersionMarker[] = "CHECKIT_FIRMWARE_VERSION=" CHECKIT_FIRMWARE_VERSION;
constexpr char kTargetMarker[] = "CHECKIT_FIRMWARE_TARGET=" CHECKIT_OTA_TARGET;

String jsonString(const char *value) {
  cJSON *text = cJSON_CreateString(value);
  char *encoded = text ? cJSON_PrintUnformatted(text) : nullptr;
  String result(encoded ? encoded : "null");
  cJSON_free(encoded);
  cJSON_Delete(text);
  return result;
}

// HTTPClient decodes chunked replies before handing bytes to this bounded sink.
// This works through Edge gateways that omit Content-Length without allowing
// an unbounded String allocation or waiting on an empty 204 response.
class BoundedResponse : public Stream {
 public:
  explicit BoundedResponse(String &output) : output_(output) {}
  int available() override { return 0; }
  int read() override { return -1; }
  int peek() override { return -1; }
  void flush() override {}
  size_t write(uint8_t byte) override { return write(&byte, 1); }
  size_t write(const uint8_t *data, size_t size) override {
    if (size > 4096U - output_.length()) return 0;
    return output_.concat(reinterpret_cast<const char *>(data), size) ? size : 0;
  }
 private:
  String &output_;
};
bool readResponse(HTTPClient &http, String &out) {
  const int length = http.getSize();
  if (length > 4096 || !out.reserve(length > 0 ? length + 1 : 512)) return false;
  BoundedResponse sink(out);
  const int written = http.writeToStream(&sink);
  return written >= 0 && out.length() <= 4096 && (length < 0 || written == length);
}
}  // namespace

bool OtaManager::loadKey(const char *sensorId) {
  if (!preferences_.begin("traffic-ota", false)) return false;
  // Recommissioning under another ID or API never reuses the previous key.
  const String identity = apiUrl_ + "|" + sensorId;
  if (preferences_.getString("identity", "") != identity) {
    if (!preferences_.clear() || preferences_.putString("identity", identity) != identity.length()) return false;
  }
  deviceKey_ = preferences_.getString("device-key", "");
  keyLoaded_ = true;
  return true;
}

int OtaManager::request(const char *method, const char *path, const String &payload,
    String &response, const char *sensorId, bool authenticated) {
  response = "";
  String url(apiUrl_);
  while (url.endsWith("/")) url.remove(url.length() - 1);
  url += path;
  int status = -1;
#if CHECKIT_CELLULAR
  modemLink().setCaBundle(CHECKIT_OTA_API_CA_CERT[0] ? CHECKIT_OTA_API_CA_CERT : supabaseTrustAnchors());
  String headers = "Accept: application/json\r\nAccept-Encoding: identity\r\nX-Firmware-Target: " CHECKIT_OTA_TARGET;
  if (authenticated) headers += "\r\nX-Device-Id: " + String(sensorId) + "\r\nAuthorization: Bearer " + deviceKey_;
  status = strcmp(method, "GET") == 0
      ? modemLink().httpsGet(url, headers, response)
      : modemLink().httpsPost(url, headers, payload, &response, true);
#else
  WiFiClientSecure client;
  client.setCACert(CHECKIT_OTA_API_CA_CERT[0] ? CHECKIT_OTA_API_CA_CERT : supabaseTrustAnchors());
  client.setHandshakeTimeout(10);
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(10000);
  http.setReuse(false);
  if (!http.begin(client, url)) return -1;
  http.addHeader("Accept", "application/json");
  http.addHeader("Accept-Encoding", "identity");
  http.addHeader("X-Firmware-Target", CHECKIT_OTA_TARGET);
  if (payload.length()) http.addHeader("Content-Type", "application/json");
  if (authenticated) {
    http.addHeader("X-Device-Id", sensorId);
    http.addHeader("Authorization", "Bearer " + deviceKey_);
  }
  status = strcmp(method, "GET") == 0 ? http.GET() : http.POST(payload);
  if (status > 0 && status != 204 && status != 304 && !readResponse(http, response)) status = -2;
  http.end();
#endif
  if (authenticated && status == 401) {
    // Keep the persisted value for diagnostics/recovery; retry enrollment only
    // through an explicitly opened server window, just like Occupancy.
    deviceKey_ = "";
    nextEnrollMs_ = millis() + CHECKIT_OTA_ENROLL_RETRY_MS;
  }
  return status;
}

bool OtaManager::enroll(const char *sensorId) {
  nextEnrollMs_ = millis() + CHECKIT_OTA_ENROLL_RETRY_MS;
  String payload = "{\"radar_id\":" + jsonString(sensorId) +
      ",\"firmware_version\":" + jsonString(CHECKIT_FIRMWARE_VERSION) +
      ",\"firmware_target\":" + jsonString(CHECKIT_OTA_TARGET) + "}";
  String response;
  const int status = request("POST", "/v1/devices/enroll", payload, response, sensorId, false);
  if (status != 201) {
    Serial.printf("[OTA] enrollment unavailable HTTP %d\n", status);
    return false;
  }
  cJSON *root = cJSON_Parse(response.c_str());
  const cJSON *key = cJSON_GetObjectItemCaseSensitive(root, "device_key");
  bool valid = cJSON_IsString(key) && key->valuestring &&
      strncmp(key->valuestring, "ckd_", 4) == 0 &&
      strlen(key->valuestring) >= 20 && strlen(key->valuestring) <= 100;
  if (valid) {
    for (const char *p = key->valuestring; *p; ++p)
      if (!isalnum(static_cast<unsigned char>(*p)) && *p != '_' && *p != '-') valid = false;
  }
  if (valid) {
    const String candidate(key->valuestring);
    valid = preferences_.putString("device-key", candidate) == candidate.length();
    if (valid) deviceKey_ = candidate;
  }
  cJSON_Delete(root);
  Serial.println(valid ? "[OTA] device enrolled; key stored" : "[OTA] enrollment key invalid or could not be stored");
  return valid;
}

bool OtaManager::report(const char *sensorId, const char *status, const char *error, bool confirm) {
  String payload = "{\"status\":" + jsonString(status) + ",\"error\":" + jsonString(error) +
      ",\"clear_pending\":" + (confirm ? "true" : "false");
  if (assignmentId_.length()) payload += ",\"assignment_id\":" + jsonString(assignmentId_.c_str());
  if (confirm) payload += ",\"current_version\":" + jsonString(CHECKIT_FIRMWARE_VERSION);
  payload += '}';
  String response;
  const int result = request("POST", "/v1/ota/status", payload, response, sensorId, true);
  if (result < 200 || result >= 300) Serial.printf("[OTA] status report failed HTTP %d\n", result);
  return result >= 200 && result < 300;
}

void OtaManager::fail(const char *sensorId, const char *error) {
  if (Update.isRunning()) Update.abort();
  Serial.printf("[OTA] failed: %s\n", error);
  report(sensorId, "failed", error);
}

bool OtaManager::download(const OtaCommand &command, const char *sensorId) {
  const esp_partition_t *partition = esp_ota_get_next_update_partition(nullptr);
  const esp_partition_t *running = esp_ota_get_running_partition();
  if (!partition || !running || partition->address == running->address) {
    fail(sensorId, "No inactive OTA slot; install dual-slot firmware by USB first");
    return false;
  }

  mbedtls_sha256_context hash;
  mbedtls_sha256_init(&hash);
  mbedtls_sha256_starts_ret(&hash, 0);
  size_t written = 0;
  uint32_t total = 0;
  bool ok = true;
  auto write = [&](const uint8_t *data, size_t size) {
    if (written == 0) {
      if (size < sizeof(esp_image_header_t)) return false;
      esp_image_header_t header;
      memcpy(&header, data, sizeof(header));
#if CONFIG_IDF_TARGET_ESP32S3
      constexpr uint16_t expectedChip = 9;
#else
      constexpr uint16_t expectedChip = 0;
#endif
      if (header.magic != ESP_IMAGE_HEADER_MAGIC || header.chip_id != expectedChip ||
          total > partition->size || !Update.begin(total, U_FLASH)) return false;
    }
    if (written + size > total || Update.write(const_cast<uint8_t *>(data), size) != size) return false;
    mbedtls_sha256_update_ret(&hash, data, size);
    written += size;
    return true;
  };

#if CHECKIT_CELLULAR
  modemLink().setCaBundle(supabaseTrustAnchors());
  while (ok && (total == 0 || written < total)) {
    String chunk;
    const int status = modemLink().httpsGet(command.firmwareUrl, "Accept-Encoding: identity",
        chunk, 16384, &total, written);
    ok = status == 206 && total > 0 && total <= partition->size &&
        chunk.length() > 0 && write(reinterpret_cast<const uint8_t *>(chunk.c_str()), chunk.length());
  }
#else
  WiFiClientSecure client;
  client.setCACert(supabaseTrustAnchors());
  client.setHandshakeTimeout(10);
  HTTPClient http;
  http.setConnectTimeout(5000);
  http.setTimeout(10000);
  http.setReuse(false);
  ok = http.begin(client, command.firmwareUrl);
  if (ok) {
    http.addHeader("Accept-Encoding", "identity");
    // No API/device credential is ever sent to the Storage download host.
    const int status = http.GET();
    const int length = http.getSize();
    ok = status == 200 && length > 0 && static_cast<size_t>(length) <= partition->size;
    if (ok) total = length;
    auto *stream = http.getStreamPtr();
    uint8_t buffer[1024];
    uint32_t lastProgress = millis();
    while (ok && written < total) {
      if (!stream->available()) {
        if (!http.connected() || millis() - lastProgress > 30000) ok = false;
        delay(1);
        continue;
      }
      const size_t size = stream->readBytes(buffer, min(sizeof(buffer), static_cast<size_t>(total - written)));
      ok = size > 0 && write(buffer, size);
      lastProgress = millis();
      delay(1);
    }
  }
  http.end();
  client.stop();
#endif
  uint8_t digest[32];
  mbedtls_sha256_finish_ret(&hash, digest);
  mbedtls_sha256_free(&hash);
  if (ok && command.sha256[0]) {
    char hex[65];
    for (size_t i = 0; i < sizeof(digest); ++i) snprintf(hex + i * 2, 3, "%02x", digest[i]);
    ok = strcasecmp(hex, command.sha256) == 0;
  }
  if (!ok || written != total || total == 0) {
    fail(sensorId, "Firmware download, image validation or SHA-256 check failed");
    return false;
  }
  if (!Update.end() || !Update.isFinished()) {
    fail(sensorId, "Firmware flash did not finish");
    return false;
  }
  // Keep ota_pending set. The new firmware acknowledges success after boot.
  Serial.printf("[OTA] firmware written (%u bytes); rebooting\n", static_cast<unsigned>(written));
  delay(250);
  ESP.restart();
  return true;
}

void OtaManager::tick(const char *sensorId, const char *projectUrl) {
  if (!started_) {
    started_ = true;
    Serial.printf("[OTA] %s %s\n", kVersionMarker, kTargetMarker);
    apiUrl_ = CHECKIT_OTA_API_URL;
    if (!apiUrl_.length() && projectUrl) {
      apiUrl_ = projectUrl;
      while (apiUrl_.endsWith("/")) apiUrl_.remove(apiUrl_.length() - 1);
      apiUrl_ += "/functions/v1/traffic-device-api";
    }
  }
  if (!CHECKIT_OTA_TARGET[0] || !apiUrl_.startsWith("https://") || !sensorId || !sensorId[0]) return;
  if (!keyLoaded_ && !loadKey(sensorId)) return;
  if (!deviceKey_.length()) {
    if (static_cast<int32_t>(millis() - nextEnrollMs_) < 0 || !enroll(sensorId)) return;
  }
  if (static_cast<int32_t>(millis() - nextCheckMs_) < 0) return;
  nextCheckMs_ = millis() + CHECKIT_OTA_RETRY_MS;
  String response;
  const int status = request("GET", "/v1/ota", "", response, sensorId, true);
  if (status != 200) {
    Serial.printf("[OTA] check failed HTTP %d\n", status);
    return;
  }
  assignmentId_ = "";
  std::unique_ptr<OtaCommand> command(new (std::nothrow) OtaCommand);
  if (!command || !parseOtaCommand(response.c_str(), response.length(), *command)) {
    fail(sensorId, "Invalid OTA command");
    return;
  }
  assignmentId_ = command->assignmentId;
  nextCheckMs_ = millis() + CHECKIT_OTA_CHECK_INTERVAL_MS;
  OtaAction action = evaluateOtaCommand(*command, CHECKIT_FIRMWARE_VERSION,
      CHECKIT_OTA_TARGET, projectUrl, time(nullptr));
  if (action == OtaAction::Confirm) {
    if (!report(sensorId, "success", "", true)) nextCheckMs_ = millis() + CHECKIT_OTA_RETRY_MS;
  } else if (action == OtaAction::Wait) {
    nextCheckMs_ = millis() + otaRecheckDelayMs(*command, time(nullptr));
    Serial.println("[OTA] waiting for maintenance window");
  } else if (action == OtaAction::Expired) {
    report(sensorId, "expired", "Maintenance window expired");
  } else if (action == OtaAction::Invalid) {
    fail(sensorId, "Release version, target or Storage URL mismatch");
  } else if (action == OtaAction::Download) {
    const uint32_t jitter = esp_random() % 30001;
    const uint32_t start = millis();
    while (millis() - start < jitter) delay(25);
    // A narrow window can expire during jitter. Recheck before any flash write.
    action = evaluateOtaCommand(*command, CHECKIT_FIRMWARE_VERSION,
        CHECKIT_OTA_TARGET, projectUrl, time(nullptr));
    if (action == OtaAction::Download) download(*command, sensorId);
    else if (action == OtaAction::Expired) report(sensorId, "expired", "Maintenance window expired");
  }
}
}  // namespace CheckIt
