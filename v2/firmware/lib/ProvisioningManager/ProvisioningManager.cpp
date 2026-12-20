#include "ProvisioningManager.h"

#include <cJSON.h>
#include <esp_system.h>
#include <esp_wifi.h>
#include <math.h>
#include <initializer_list>
#include <memory>
#include <new>
#include <stdlib.h>
#include <string.h>
#include <wifi_provisioning/manager.h>
#include <wifi_provisioning/scheme_ble.h>

namespace CheckIt {
namespace {

constexpr char kPreferencesNamespace[] = "checkit-prov";
constexpr char kSettingsKey[] = "settings";
constexpr char kChecksumKey[] = "crc";
constexpr char kOperatingModeKey[] = "mode";
constexpr char kProvisionedKey[] = "provisioned";
constexpr char kForceSetupKey[] = "force-setup";
constexpr char kDraftKey[] = "setup-draft";
constexpr char kDraftCrcKey[] = "setup-crc";
constexpr char kDraftModeKey[] = "setup-mode";
constexpr char kDraftIdKey[] = "setup-id";
constexpr uint32_t kRestartDelayMs = 1200UL;
constexpr size_t kConfigPacketBytes = 200;
constexpr char kConfigEndpoint[] = "checkit-config";
constexpr char kWifiCheckEndpoint[] = "checkit-wifi";
constexpr uint8_t kProvisioningServiceUuid[16] = {
    0xC1, 0x7A, 0x50, 0x52, 0x4F, 0x56, 0x49, 0x53,
    0x49, 0x4F, 0x4E, 0x01, 0x00, 0x00, 0x00, 0x01};

ProvisioningManager *activeManager = nullptr;

bool setResponse(
    const char *message,
    uint8_t **output,
    ssize_t *outputLength) {
  if (message == nullptr || output == nullptr || outputLength == nullptr) {
    return false;
  }
  const size_t length = strlen(message);
  uint8_t *buffer = static_cast<uint8_t *>(malloc(length));
  if (buffer == nullptr) {
    return false;
  }
  memcpy(buffer, message, length);
  *output = buffer;
  *outputLength = static_cast<ssize_t>(length);
  return true;
}

const cJSON *jsonItem(const cJSON *object, const char *name) {
  return object == nullptr
      ? nullptr
      : cJSON_GetObjectItemCaseSensitive(object, name);
}

bool readString(
    const cJSON *object,
    const char *name,
    char *destination,
    size_t capacity) {
  const cJSON *item = jsonItem(object, name);
  if (!cJSON_IsString(item) || item->valuestring == nullptr) {
    return false;
  }
  const size_t length = strlen(item->valuestring);
  if (length >= capacity) {
    return false;
  }
  memcpy(destination, item->valuestring, length + 1U);
  return true;
}

bool readNumber(
    const cJSON *object,
    const char *name,
    double minimum,
    double maximum,
    double &value) {
  const cJSON *item = jsonItem(object, name);
  if (!cJSON_IsNumber(item) || !isfinite(item->valuedouble) ||
      item->valuedouble < minimum || item->valuedouble > maximum) {
    return false;
  }
  value = item->valuedouble;
  return true;
}

}  // namespace

ProvisioningManager::ProvisioningManager()
    : preferences_(),
      settings_{},
      draftSettings_{},
      operatingMode_(OperatingMode::RADAR_WARNING),
      draftOperatingMode_(OperatingMode::RADAR_WARNING),
      state_{},
      eventHandlerId_(0),
      restartAtMs_(0),
      managerInitialized_(false),
      endpointRegistered_(false),
      customConfigReceived_(false),
      wifiCredentialsReceived_(false),
      wifiProvisioned_(false),
      setupPop_{} {}

bool ProvisioningManager::configuredValue(const char *value) {
  return value != nullptr && value[0] != '\0' &&
      strstr(value, "YOUR_") == nullptr &&
      strstr(value, "CHANGE_ME") == nullptr;
}

bool ProvisioningManager::safeSensorId(const char *value) {
  if (!configuredValue(value)) {
    return false;
  }
  for (const char *cursor = value; *cursor != '\0'; ++cursor) {
    const char c = *cursor;
    const bool safe =
        (c >= 'a' && c <= 'z') ||
        (c >= 'A' && c <= 'Z') ||
        (c >= '0' && c <= '9') || c == '-' || c == '_';
    if (!safe) {
      return false;
    }
  }
  return true;
}

bool ProvisioningManager::copyValue(
    char *destination,
    size_t capacity,
    const String &value) {
  if (destination == nullptr || capacity == 0 ||
      value.length() >= capacity) {
    return false;
  }
  memcpy(destination, value.c_str(), value.length() + 1U);
  return true;
}

bool ProvisioningManager::constantTimeEqual(
    const char *left,
    const char *right) {
  if (left == nullptr || right == nullptr) {
    return false;
  }
  const size_t leftLength = strlen(left);
  const size_t rightLength = strlen(right);
  const size_t maximum = leftLength > rightLength ? leftLength : rightLength;
  uint8_t difference = static_cast<uint8_t>(leftLength ^ rightLength);
  for (size_t i = 0; i < maximum; ++i) {
    const uint8_t leftByte = i < leftLength
        ? static_cast<uint8_t>(left[i])
        : 0;
    const uint8_t rightByte = i < rightLength
        ? static_cast<uint8_t>(right[i])
        : 0;
    difference |= leftByte ^ rightByte;
  }
  return difference == 0;
}

uint32_t ProvisioningManager::checksum(
    const ProvisioningSettings &settings) const {
  const uint8_t *data = reinterpret_cast<const uint8_t *>(&settings);
  uint32_t crc = 0xFFFFFFFFUL;
  for (size_t i = 0; i < sizeof(settings); ++i) {
    crc ^= data[i];
    for (uint8_t bit = 0; bit < 8; ++bit) {
      const uint32_t mask = static_cast<uint32_t>(
          -static_cast<int32_t>(crc & 1U));
      crc = (crc >> 1U) ^ (0xEDB88320UL & mask);
    }
  }
  return ~crc;
}

bool ProvisioningManager::validate(
    const ProvisioningSettings &settings,
    String &error) {
  return validateForStage(settings, true, error);
}

bool ProvisioningManager::validateForStage(
    const ProvisioningSettings &settings,
    bool requireWifiCredentials,
    String &error) {
  if (!configuredValue(settings.deviceName)) {
    error = F("device_name is required");
    return false;
  }
  if (!safeSensorId(settings.sensorId)) {
    error = F("sensor_id must use letters, numbers, '-' or '_'");
    return false;
  }
  if (requireWifiCredentials && !configuredValue(settings.wifiSsid)) {
    error = F("wifi_ssid is required");
    return false;
  }
  if (!configuredValue(settings.supabaseUrl) ||
      strncmp(settings.supabaseUrl, "https://", 8) != 0) {
    error = F("supabase_url must begin with https://");
    return false;
  }
  if (!configuredValue(settings.supabaseKey) ||
      (strncmp(settings.supabaseKey, "sb_publishable_", 15) != 0 &&
       strncmp(settings.supabaseKey, "eyJ", 3) != 0)) {
    error = F("supabase_key must be publishable or legacy anon");
    return false;
  }
  if (strlen(settings.adminResetToken) < 16 ||
      !configuredValue(settings.adminResetToken)) {
    error = F("admin_reset_token must contain at least 16 characters");
    return false;
  }
  if (settings.speedLimitKmh < 1 ||
      settings.dangerSpeedKmh < settings.speedLimitKmh ||
      settings.emergencySpeedKmh < settings.dangerSpeedKmh) {
    error = F("speed thresholds must increase: limit <= danger <= emergency");
    return false;
  }
  if (!isfinite(settings.latitude) || settings.latitude < -90.0 ||
      settings.latitude > 90.0 || !isfinite(settings.longitude) ||
      settings.longitude < -180.0 || settings.longitude > 180.0 ||
      !isfinite(settings.radarHeadingDeg) ||
      settings.radarHeadingDeg < 0.0f ||
      settings.radarHeadingDeg >= 360.0f) {
    error = F("location or radar_heading_deg is outside its valid range");
    return false;
  }
  error = "";
  return true;
}

bool ProvisioningManager::loadStored() {
  if (!preferences_.getBool(kProvisionedKey, false) ||
      preferences_.getBytesLength(kSettingsKey) != sizeof(settings_)) {
    return false;
  }
  ProvisioningSettings loaded{};
  if (preferences_.getBytes(
          kSettingsKey,
          &loaded,
          sizeof(loaded)) != sizeof(loaded) ||
      preferences_.getULong(kChecksumKey, 0) != checksum(loaded)) {
    Serial.println("[SETUP] stored configuration checksum failed");
    return false;
  }
  String error;
  if (!validate(loaded, error)) {
    Serial.printf("[SETUP] stored configuration invalid: %s\n", error.c_str());
    return false;
  }
  settings_ = loaded;
  if (preferences_.isKey(kOperatingModeKey)) {
    const OperatingMode storedMode = static_cast<OperatingMode>(
        preferences_.getUChar(
            kOperatingModeKey,
            static_cast<uint8_t>(OperatingMode::RADAR_WARNING)));
    if (!operatingModeIsPersistable(storedMode)) {
      Serial.println("[SETUP] stored operating mode is invalid");
      return false;
    }
    operatingMode_ = storedMode;
  } else if (loaded.speedLimitKmh == 240 &&
             loaded.dangerSpeedKmh == 240 &&
             loaded.emergencySpeedKmh == 240) {
    operatingMode_ = OperatingMode::ROADSIDE_OBSERVATION;
  } else {
    // Configurations created before explicit modes keep their original
    // distance-based local/remote warning behavior until reprovisioned.
    operatingMode_ = OperatingMode::LEGACY_DISTANCE_ROUTED_WARNING;
  }
  state_.provisioned = true;
  return true;
}

bool ProvisioningManager::saveStored() {
  String error;
  if (!validate(settings_, error)) {
    Serial.printf("[SETUP] configuration rejected: %s\n", error.c_str());
    return false;
  }
  if (preferences_.putBytes(
          kSettingsKey,
          &settings_,
          sizeof(settings_)) != sizeof(settings_) ||
      preferences_.putULong(kChecksumKey, checksum(settings_)) !=
          sizeof(uint32_t) ||
      preferences_.putUChar(
          kOperatingModeKey,
          static_cast<uint8_t>(operatingMode_)) != sizeof(uint8_t) ||
      preferences_.putBool(kProvisionedKey, true) != sizeof(uint8_t) ||
      preferences_.putBool(kForceSetupKey, false) != sizeof(uint8_t)) {
    Serial.println("[SETUP] could not persist configuration");
    return false;
  }
  state_.provisioned = true;
  return true;
}

bool ProvisioningManager::clearStoredForSetup() {
  const bool operatingModeCleared =
      !preferences_.isKey(kOperatingModeKey) ||
      preferences_.remove(kOperatingModeKey);
  const bool cleared = preferences_.remove(kSettingsKey) &&
      preferences_.remove(kChecksumKey) &&
      operatingModeCleared &&
      preferences_.putBool(kProvisionedKey, false) == sizeof(uint8_t) &&
      preferences_.putBool(kForceSetupKey, true) == sizeof(uint8_t);
  return cleared && discardDraft();
}

bool ProvisioningManager::saveDraft() {
  // Publish the draft identifier last. An interrupted write cannot become a
  // committed deployment, and an invalid/incomplete draft is ignored at boot.
  preferences_.remove(kDraftIdKey);
  return preferences_.putBytes(kDraftKey, &draftSettings_, sizeof(draftSettings_)) == sizeof(draftSettings_) &&
      preferences_.putULong(kDraftCrcKey, checksum(draftSettings_)) == sizeof(uint32_t) &&
      preferences_.putUChar(kDraftModeKey, static_cast<uint8_t>(draftOperatingMode_)) == sizeof(uint8_t) &&
      preferences_.putString(kDraftIdKey, confirmation_.id()) == strlen(confirmation_.id());
}

bool ProvisioningManager::loadDraft() {
  const String id = preferences_.getString(kDraftIdKey, "");
  if (!SetupConfirmation::validId(id.c_str()) ||
      preferences_.getBytesLength(kDraftKey) != sizeof(settings_)) return false;
  ProvisioningSettings draft{};
  if (preferences_.getBytes(kDraftKey, &draft, sizeof(draft)) != sizeof(draft) ||
      preferences_.getULong(kDraftCrcKey, 0) != checksum(draft)) return false;
  String error;
  const auto mode = static_cast<OperatingMode>(preferences_.getUChar(kDraftModeKey, 255));
  if (!validate(draft, error) || !operatingModeIsPersistable(mode)) return false;
  settings_ = draft;
  operatingMode_ = mode;
  draftConnectivityBoot_ = true;
  return confirmation_.restore(id.c_str(), millis());
}

bool ProvisioningManager::discardDraft() {
  bool ok = true;
  for (const char *key : {kDraftKey, kDraftCrcKey, kDraftModeKey})
    if (preferences_.isKey(key) && !preferences_.remove(key)) ok = false;
  if (ok && preferences_.isKey(kDraftIdKey) && !preferences_.remove(kDraftIdKey)) ok = false;
  if (ok) confirmation_.reset();
  if (ok) draftConnectivityBoot_ = false;
  return ok;
}

bool ProvisioningManager::startBle(uint32_t setupPin) {
  if (setupPin < 100000UL || setupPin > 999999UL) {
    Serial.println("[SETUP] BLE disabled: setup PIN must be six digits");
    return false;
  }

  const uint64_t chipId = ESP.getEfuseMac();
  char advertisedName[28]{};
  snprintf(
      advertisedName,
      sizeof(advertisedName),
      "CheckIt-Setup-%08lX",
      static_cast<unsigned long>(chipId & 0xFFFFFFFFULL));

  snprintf(setupPop_, sizeof(setupPop_), "%06lu",
      static_cast<unsigned long>(setupPin));
  draftSettings_ = settings_;
  draftOperatingMode_ = operatingMode_;
  configurationTransfer_.reset();
  customConfigReceived_ = false;
  wifiCredentialsReceived_ = false;
  wifiProvisioned_ = false;

  WiFi.mode(WIFI_STA);
  wifi_prov_mgr_config_t managerConfig{};
  managerConfig.scheme = wifi_prov_scheme_ble;
  const wifi_prov_event_handler_t schemeHandler =
      WIFI_PROV_SCHEME_BLE_EVENT_HANDLER_FREE_BTDM;
  memcpy(
      &managerConfig.scheme_event_handler,
      &schemeHandler,
      sizeof(schemeHandler));
  managerConfig.app_event_handler.event_cb = nullptr;
  managerConfig.app_event_handler.user_data = nullptr;

  if (wifi_prov_mgr_init(managerConfig) != ESP_OK) {
    Serial.println("[SETUP] provisioning manager initialization failed");
    return false;
  }
  managerInitialized_ = true;
  activeManager = this;
  eventHandlerId_ = WiFi.onEvent(onArduinoEvent);

  uint8_t serviceUuid[sizeof(kProvisioningServiceUuid)]{};
  memcpy(serviceUuid, kProvisioningServiceUuid, sizeof(serviceUuid));
  if (wifi_prov_scheme_ble_set_service_uuid(serviceUuid) != ESP_OK ||
      wifi_prov_mgr_disable_auto_stop(1000) != ESP_OK ||
      wifi_prov_mgr_endpoint_create(kConfigEndpoint) != ESP_OK ||
      wifi_prov_mgr_endpoint_create(kWifiCheckEndpoint) != ESP_OK ||
      wifi_prov_mgr_start_provisioning(
          WIFI_PROV_SECURITY_1,
          setupPop_,
          advertisedName,
          nullptr) != ESP_OK ||
      wifi_prov_mgr_endpoint_register(
          kConfigEndpoint,
          onConfigEndpoint,
          this) != ESP_OK) {
    Serial.println("[SETUP] secure BLE provisioning startup failed");
    stopBle();
    return false;
  }
  endpointRegistered_ = true;
  if (wifi_prov_mgr_endpoint_register(kWifiCheckEndpoint, onWifiCheckEndpoint, this) != ESP_OK) {
    stopBle();
    return false;
  }
  wifiCheckEndpointRegistered_ = true;

  state_.bleActive = true;
  Serial.println("[SETUP] Field Teams Wi-Fi verification endpoint ready");
  Serial.printf(
      "[SETUP] BLE provisioning active as %s; Security 1 password required\n",
      advertisedName);
  return true;
}

bool ProvisioningManager::begin(
    const ProvisioningSettings &compiledDefaults,
    uint32_t setupPin, bool useEspressifBle) {
  settings_ = compiledDefaults;
  if (!preferences_.begin(kPreferencesNamespace, false)) {
    Serial.println("[SETUP] Preferences initialization failed");
    return false;
  }

  const bool hasDraft = preferences_.isKey(kDraftIdKey);
  const bool forceSetup = preferences_.getBool(kForceSetupKey, false) || hasDraft;
  // A draft takes precedence over any interrupted final write.
  if (loadDraft()) {
    state_.provisioned = false;
    Serial.println("[SETUP] pending installation restored; Bluetooth remains available until explicit confirmation");
    return !useEspressifBle || startBle(setupPin);
  }
  if (!forceSetup && loadStored()) {
    Serial.printf(
        "[SETUP] locked configuration loaded sensor=%s name=%s\n",
        settings_.sensorId,
        settings_.deviceName);
    return true;
  }

  if (forceSetup) {
    // An authenticated reset must not silently reactivate compiled cloud
    // credentials. Retain operating defaults and the local-only recovery
    // token; the installer never receives or transmits that token.
    settings_ = ProvisioningSettings{};
    copyValue(
        settings_.deviceName,
        sizeof(settings_.deviceName),
        String(compiledDefaults.deviceName));
    copyValue(
        settings_.adminResetToken,
        sizeof(settings_.adminResetToken),
        String(compiledDefaults.adminResetToken));
    settings_.speedLimitKmh = compiledDefaults.speedLimitKmh;
    settings_.dangerSpeedKmh = compiledDefaults.dangerSpeedKmh;
    settings_.emergencySpeedKmh = compiledDefaults.emergencySpeedKmh;
    settings_.radarHeadingDeg = compiledDefaults.radarHeadingDeg;
    operatingMode_ = OperatingMode::RADAR_WARNING;
  } else {
    Serial.println(
        "[SETUP] no committed configuration; compiled values loaded as "
        "an editable BLE draft");
  }

  state_.provisioned = false;
  return !useEspressifBle || startBle(setupPin);
}

bool ProvisioningManager::commitSettings(const ProvisioningSettings &candidate) {
  if (state_.provisioned || state_.restartPending) return false;
  String error;
  if (!validate(candidate, error)) return false;
  const auto previous = settings_;
  settings_ = candidate;
  operatingMode_ = OperatingMode::RADAR_WARNING;
  if (!saveStored()) { settings_ = previous; return false; }
  // Give the app time to read OK committed before restarting.
  restartAtMs_ = millis() + 5000;
  state_.restartPending = true;
  return true;
}

const ProvisioningSettings &ProvisioningManager::settings() const {
  return settings_;
}

OperatingMode ProvisioningManager::operatingMode() const {
  return state_.provisioned ? operatingMode_ : OperatingMode::ROADSIDE_OBSERVATION;
}

ProvisioningState ProvisioningManager::state() const {
  return state_;
}

bool ProvisioningManager::provisioned() const {
  return state_.provisioned;
}

bool ProvisioningManager::bleActive() const {
  return state_.bleActive;
}

bool ProvisioningManager::adminTokenMatches(
    const String &candidate) const {
  return state_.provisioned && strlen(settings_.adminResetToken) >= 16 &&
      constantTimeEqual(settings_.adminResetToken, candidate.c_str());
}

bool ProvisioningManager::requestSetupReset(uint32_t nowMs) {
  if (!state_.provisioned || !clearStoredForSetup()) {
    return false;
  }
  restartAtMs_ = nowMs + kRestartDelayMs;
  state_.restartPending = true;
  Serial.println(
      "[SETUP] authenticated reset accepted; restarting into BLE setup mode");
  return true;
}

bool ProvisioningManager::parseConfigPayload(
    const cJSON *root,
    ProvisioningSettings &parsed,
    OperatingMode &parsedOperatingMode) const {
  if (!cJSON_IsObject(root)) {
    return false;
  }

  // Parse into the caller's isolated heap allocation. A second full settings
  // record here overflows the small Bluetooth callback stack.
  ProvisioningSettings &candidate = parsed;
  candidate = draftSettings_;
  double schemaVersion = 0.0;
  double speedLimit = 0.0;
  double dangerSpeed = 0.0;
  double emergencySpeed = 0.0;
  double latitude = 0.0;
  double longitude = 0.0;
  double heading = 0.0;
  char operatingModeValue[32]{};
  bool valid =
      readNumber(root, "schemaVersion", 1.0, 2.0, schemaVersion) &&
      readString(
          root,
          "deviceName",
          candidate.deviceName,
          sizeof(candidate.deviceName)) &&
      readString(
          root,
          "sensorId",
          candidate.sensorId,
          sizeof(candidate.sensorId)) &&
      readString(
          root,
          "supabaseUrl",
          candidate.supabaseUrl,
          sizeof(candidate.supabaseUrl)) &&
      readString(
          root,
          "supabaseKey",
          candidate.supabaseKey,
          sizeof(candidate.supabaseKey)) &&
      readNumber(root, "speedLimitKmh", 1.0, 240.0, speedLimit) &&
      readNumber(root, "dangerSpeedKmh", 1.0, 240.0, dangerSpeed) &&
      readNumber(root, "emergencySpeedKmh", 1.0, 240.0, emergencySpeed) &&
      readNumber(root, "latitude", -90.0, 90.0, latitude) &&
      readNumber(root, "longitude", -180.0, 180.0, longitude) &&
      readNumber(root, "headingDegrees", 0.0, 359.999, heading);

  valid = valid && floor(schemaVersion) == schemaVersion &&
      floor(speedLimit) == speedLimit &&
      floor(dangerSpeed) == dangerSpeed &&
      floor(emergencySpeed) == emergencySpeed;
  OperatingMode candidateMode = draftOperatingMode_;
  if (valid && static_cast<uint8_t>(schemaVersion) == 2U) {
    valid = readString(
        root,
        "operatingMode",
        operatingModeValue,
        sizeof(operatingModeValue)) &&
        parseOperatingMode(operatingModeValue, candidateMode);
  } else if (valid) {
    candidateMode =
        speedLimit == 240.0 && dangerSpeed == 240.0 &&
            emergencySpeed == 240.0
        ? OperatingMode::ROADSIDE_OBSERVATION
        : OperatingMode::LEGACY_DISTANCE_ROUTED_WARNING;
  }
  if (valid) {
    candidate.speedLimitKmh = static_cast<uint8_t>(speedLimit);
    candidate.dangerSpeedKmh = static_cast<uint8_t>(dangerSpeed);
    candidate.emergencySpeedKmh = static_cast<uint8_t>(emergencySpeed);
    candidate.latitude = latitude;
    candidate.longitude = longitude;
    candidate.radarHeadingDeg = static_cast<float>(heading);
    String error;
    // Espressif sends Wi-Fi credentials after this protected custom payload.
    // Validate those credentials only when the complete record is committed.
    valid = validateForStage(candidate, false, error);
    if (!valid) {
      Serial.printf("[SETUP] protected configuration invalid: %s\n", error.c_str());
    }
  }

  if (valid) {
    parsedOperatingMode = candidateMode;
  }
  return valid;
}

bool ProvisioningManager::stageIfReady() {
  if (!customConfigReceived_ || !wifiCredentialsReceived_ ||
      !wifiProvisioned_ || state_.restartPending) {
    return false;
  }
  // The app must explicitly prepare this draft after reading Wi-Fi success.
  // Neither persistence nor restart is authorized by a Wi-Fi event.
  confirmation_.networkResult(true);
  Serial.println("[SETUP] configuration and Wi-Fi ready; awaiting installer confirmation");
  return true;
}

void ProvisioningManager::onArduinoEvent(arduino_event_t *event) {
  if (activeManager != nullptr && event != nullptr) {
    activeManager->handleArduinoEvent(*event);
  }
}

void ProvisioningManager::handleArduinoEvent(
    const arduino_event_t &event) {
  switch (event.event_id) {
    case ARDUINO_EVENT_WIFI_STA_DISCONNECTED: {
      WifiCheckStatus failure = WifiCheckStatus::CONNECTION_FAILED;
      switch (event.event_info.wifi_sta_disconnected.reason) {
        case WIFI_REASON_ASSOC_LEAVE: return; // Our intentional pre-check disconnect.
        case WIFI_REASON_AUTH_FAIL:
        case WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT:
        case WIFI_REASON_HANDSHAKE_TIMEOUT:
        case WIFI_REASON_MIC_FAILURE: failure = WifiCheckStatus::CREDENTIALS_REJECTED; break;
        case WIFI_REASON_NO_AP_FOUND: failure = WifiCheckStatus::NETWORK_NOT_FOUND; break;
        default: break;
      }
      portENTER_CRITICAL(&wifiCheckMux_);
      wifiCheck_.finish(failure);
      portEXIT_CRITICAL(&wifiCheckMux_);
      break;
    }
    case ARDUINO_EVENT_WIFI_SCAN_DONE:
      Serial.printf(
          "[SETUP] Wi-Fi scan channel complete status=%u APs=%u\n",
          static_cast<unsigned int>(event.event_info.wifi_scan_done.status),
          static_cast<unsigned int>(event.event_info.wifi_scan_done.number));
      break;

    case ARDUINO_EVENT_PROV_CRED_RECV:
      copyValue(
          draftSettings_.wifiSsid,
          sizeof(draftSettings_.wifiSsid),
          String(reinterpret_cast<const char *>(
              event.event_info.prov_cred_recv.ssid)));
      copyValue(
          draftSettings_.wifiPassword,
          sizeof(draftSettings_.wifiPassword),
          String(reinterpret_cast<const char *>(
              event.event_info.prov_cred_recv.password)));
      wifiCredentialsReceived_ = true;
      Serial.println("[SETUP] Wi-Fi credentials received");
      break;
    case ARDUINO_EVENT_PROV_CRED_SUCCESS:
      wifiProvisioned_ = true;
      Serial.println("[SETUP] Wi-Fi joined during Bluetooth provisioning");
      stageIfReady();
      break;
    case ARDUINO_EVENT_PROV_CRED_FAIL:
      wifiProvisioned_ = false;
      confirmation_.networkResult(false);
      wifiProvisioningNeedsReset_ = true;
      Serial.println(event.event_info.prov_fail_reason == WIFI_PROV_STA_AUTH_ERROR
          ? "[SETUP] Wi-Fi authentication failed"
          : "[SETUP] Wi-Fi access point not found");
      break;
    case ARDUINO_EVENT_PROV_END:
      state_.bleActive = false;
      break;
    default:
      break;
  }
}

esp_err_t ProvisioningManager::onWifiCheckEndpoint(uint32_t sessionId,
    const uint8_t *input, ssize_t inputLength, uint8_t **output,
    ssize_t *outputLength, void *context) {
  auto *manager = static_cast<ProvisioningManager *>(context);
  if (!manager || !output || !outputLength) return ESP_ERR_INVALID_ARG;
  const size_t length = inputLength > 0 ? static_cast<size_t>(inputLength) : 0;
  const uint32_t id = WifiCredentialCheck::requestId(input, length);
  WifiCheckStatus status = WifiCheckStatus::INVALID_REQUEST;
  if (!manager->state_.provisioned && !manager->state_.restartPending) {
    portENTER_CRITICAL(&manager->wifiCheckMux_);
    status = manager->wifiCheck_.request(sessionId, input, length);
    if (input && length >= 6 && input[1] == 3 && status == WifiCheckStatus::IDLE)
      manager->wifiCheckDisconnectRequested_ = true;
    portEXIT_CRITICAL(&manager->wifiCheckMux_);
    if (input && length >= 8 && input[1] == 1 && status == WifiCheckStatus::PENDING) {
      // A Wi-Fi check must never commit an older deployment draft.
      manager->customConfigReceived_ = false;
      manager->wifiCredentialsReceived_ = false;
      manager->wifiProvisioned_ = false;
      manager->configurationTransfer_.reset();
    }
  }
  auto *response = static_cast<uint8_t *>(malloc(6));
  if (!response) return ESP_ERR_NO_MEM;
  response[0] = 1; response[1] = static_cast<uint8_t>(status);
  for (size_t i = 0; i < 4; ++i) response[2 + i] = static_cast<uint8_t>(id >> (8 * i));
  *output = response; *outputLength = 6;
  return ESP_OK;
}

void ProvisioningManager::updateWifiCheck(uint32_t nowMs) {
  char ssid[33]{}, password[65]{};
  portENTER_CRITICAL(&wifiCheckMux_);
  const bool start = wifiCheck_.takeCredentials(ssid, password, nowMs);
  const WifiCheckStatus before = wifiCheck_.status();
  wifiCheck_.tick(nowMs);
  bool disconnect = wifiCheck_.takeDisconnectRequest() || wifiCheckDisconnectRequested_ ||
      (before == WifiCheckStatus::CONNECTING && wifiCheck_.status() == WifiCheckStatus::TIMEOUT);
  wifiCheckDisconnectRequested_ = false;
  portEXIT_CRITICAL(&wifiCheckMux_);
  if (disconnect) esp_wifi_disconnect();
  if (start) {
    // Verification uses RAM credentials and does not emit provisioning events,
    // save NVS, publish a sensor, stop BLE, or authorize a setup commit.
    WiFi.setAutoReconnect(false);
    esp_wifi_disconnect();
    esp_wifi_set_storage(WIFI_STORAGE_RAM);
    if (wifiProvisioningNeedsReset_ && wifi_prov_mgr_reset_sm_state_on_failure() == ESP_OK)
      wifiProvisioningNeedsReset_ = false;
    wifi_config_t temporary{};
    memcpy(temporary.sta.ssid, ssid, strlen(ssid));
    memcpy(temporary.sta.password, password, strlen(password));
    const bool accepted = esp_wifi_set_config(WIFI_IF_STA, &temporary) == ESP_OK &&
        esp_wifi_connect() == ESP_OK;
    memset(password, 0, sizeof(password));
    memset(&temporary, 0, sizeof(temporary));
    if (!accepted) {
      portENTER_CRITICAL(&wifiCheckMux_);
      wifiCheck_.finish(WifiCheckStatus::CONNECTION_FAILED);
      portEXIT_CRITICAL(&wifiCheckMux_);
    }
    Serial.println("[SETUP] temporary Wi-Fi credential check started");
  }
  // Inspect the driver's current association as well as the IP event status;
  // an old cached WL_CONNECTED value cannot approve a new password.
  wifi_ap_record_t associated{};
  portENTER_CRITICAL(&wifiCheckMux_);
  const bool checking = wifiCheck_.status() == WifiCheckStatus::CONNECTING;
  portEXIT_CRITICAL(&wifiCheckMux_);
  if (checking && WiFi.status() == WL_CONNECTED && esp_wifi_sta_get_ap_info(&associated) == ESP_OK) {
    portENTER_CRITICAL(&wifiCheckMux_);
    wifiCheck_.finish(WifiCheckStatus::CONNECTED);
    portEXIT_CRITICAL(&wifiCheckMux_);
  }
}

esp_err_t ProvisioningManager::onConfigEndpoint(
    uint32_t sessionId,
    const uint8_t *input,
    ssize_t inputLength,
    uint8_t **output,
    ssize_t *outputLength,
    void *context) {
  auto *manager = static_cast<ProvisioningManager *>(context);
  if (manager == nullptr || input == nullptr || inputLength <= 0 ||
      static_cast<size_t>(inputLength) > ConfigurationTransfer::kCapacity) {
    setResponse(
        "{\"ok\":false,\"error\":\"invalid_request\"}",
        output,
        outputLength);
    return ESP_ERR_INVALID_ARG;
  }

  Serial.printf("[SETUP] config packet bytes=%u stack_min=%u\n",
      static_cast<unsigned>(inputLength),
      static_cast<unsigned>(uxTaskGetStackHighWaterMark(nullptr)));
  portENTER_CRITICAL(&manager->wifiCheckMux_);
  const bool checkingWifi = manager->wifiCheck_.running();
  if (!checkingWifi) manager->wifiCheck_.cancel();
  portEXIT_CRITICAL(&manager->wifiCheckMux_);
  if (checkingWifi) {
    return setResponse("{\"ok\":false,\"error\":\"wifi_check_in_progress\"}", output, outputLength)
        ? ESP_OK : ESP_ERR_NO_MEM;
  }
  WiFi.setAutoReconnect(true);

  using Json = std::unique_ptr<cJSON, decltype(&cJSON_Delete)>;
  const size_t length = static_cast<size_t>(inputLength);
  Json root(cJSON_ParseWithLength(reinterpret_cast<const char *>(input), length),
           cJSON_Delete);
  const cJSON *action = jsonItem(root.get(), "setupAction");
  if (cJSON_IsString(action)) {
    char id[25]{};
    const bool recentConfirmation = manager->state_.provisioned && manager->state_.restartPending &&
        manager->lastConfirmedId_[0];
    if (!readString(root.get(), "setupTransactionId", id, sizeof(id)) ||
        (!manager->confirmation_.matches(id) &&
         !(recentConfirmation && strcmp(id, manager->lastConfirmedId_) == 0))) {
      return setResponse("{\"ok\":false,\"error\":\"setup_attempt_mismatch\"}", output, outputLength) ? ESP_OK : ESP_ERR_NO_MEM;
    }
    // Allocate the acknowledgement before any durable decision. Low memory
    // must not turn an accepted deployment into a missing-ACK failure.
    auto *response = static_cast<uint8_t *>(malloc(160));
    if (!response) return ESP_ERR_NO_MEM;
    const char *state = nullptr;
    if (strcmp(action->valuestring, "prepare") == 0 && !manager->state_.provisioned &&
        manager->customConfigReceived_ && manager->wifiCredentialsReceived_ && manager->wifiProvisioned_ &&
        manager->confirmation_.prepare(id) && manager->saveDraft()) {
      state = "pending_confirmation";
      // Wait for the app to read the prepare ACK before the connectivity boot.
      manager->restartAtMs_ = millis() + 5000;
      manager->state_.restartPending = true;
    } else if (strcmp(action->valuestring, "confirm") == 0 && recentConfirmation) {
      state = "confirmed"; // An acknowledgement retry is idempotent.
    } else if (strcmp(action->valuestring, "confirm") == 0 && manager->confirmation_.canConfirm(id, millis())) {
      if (manager->saveStored() && manager->discardDraft()) {
        strcpy(manager->lastConfirmedId_, id);
        state = "confirmed";
        // Retain authenticated BLE briefly for an ACK retry or cancellation.
        manager->restartAtMs_ = millis() + 30000;
        manager->state_.restartPending = true;
      } else {
        manager->state_.provisioned = false;
        manager->preferences_.putBool(kProvisionedKey, false);
      }
    } else if (strcmp(action->valuestring, "abort") == 0 &&
        (!manager->state_.provisioned || (recentConfirmation && manager->clearStoredForSetup())) && manager->discardDraft()) {
      state = "aborted";
      manager->state_.provisioned = false;
      memset(manager->lastConfirmedId_, 0, sizeof(manager->lastConfirmedId_));
      manager->restartAtMs_ = millis() + 1200;
      manager->state_.restartPending = true;
    }
    if (!state) {
      free(response);
      return setResponse("{\"ok\":false,\"error\":\"setup_not_ready\"}", output, outputLength) ? ESP_OK : ESP_ERR_NO_MEM;
    }
    *outputLength = snprintf(reinterpret_cast<char *>(response), 160,
        "{\"ok\":true,\"state\":\"%s\",\"setupTransactionId\":\"%s\"}", state, id);
    *output = response;
    return ESP_OK;
  }
  if (manager->state_.provisioned || manager->state_.restartPending)
    return setResponse("{\"ok\":false,\"error\":\"setup_decision_in_progress\"}", output, outputLength) ? ESP_OK : ESP_ERR_NO_MEM;
  const bool replacePendingConnection = manager->confirmation_.pending();
  manager->confirmation_.reset();
  manager->draftConnectivityBoot_ = false;
  WiFi.setAutoReconnect(false);
  if (replacePendingConnection) esp_wifi_disconnect();
  ConfigurationTransfer &transfer = manager->configurationTransfer_;
  manager->customConfigReceived_ = false;
  const cJSON *transferId = jsonItem(root.get(), "transferId");
  if (transferId != nullptr) {
    const cJSON *data = jsonItem(root.get(), "data");
    double index = 0.0;
    double total = 0.0;
    if (length > kConfigPacketBytes || !cJSON_IsString(transferId) ||
        !cJSON_IsString(data) || data->valuestring == nullptr ||
        !readNumber(root.get(), "index", 0, ConfigurationTransfer::kMaxParts - 1, index) ||
        !readNumber(root.get(), "total", 1, ConfigurationTransfer::kMaxParts, total) ||
        floor(index) != index || floor(total) != total) {
      transfer.reset();
      Serial.println("[SETUP] Invalid configuration packet");
      return setResponse("{\"ok\":false,\"error\":\"invalid_packet\"}", output, outputLength)
          ? ESP_OK : ESP_ERR_NO_MEM;
    }

    const auto result = transfer.append(
        sessionId, transferId->valuestring, static_cast<unsigned>(index),
        static_cast<unsigned>(total), data->valuestring, strlen(data->valuestring), millis());
    if (result == ConfigurationTransfer::Result::Rejected) {
      Serial.println("[SETUP] Configuration transfer rejected");
      return setResponse("{\"ok\":false,\"error\":\"invalid_transfer\"}", output, outputLength)
          ? ESP_OK : ESP_ERR_NO_MEM;
    }
    if (result == ConfigurationTransfer::Result::Receiving) {
      char response[64];
      snprintf(response, sizeof(response),
          "{\"ok\":true,\"state\":\"receiving\",\"nextIndex\":%u}", transfer.nextIndex());
      return setResponse(response, output, outputLength) ? ESP_OK : ESP_ERR_NO_MEM;
    }
    root.reset(cJSON_ParseWithLength(transfer.data(), transfer.size()));
  }
  transfer.reset();

  std::unique_ptr<ProvisioningSettings> parsed(new (std::nothrow) ProvisioningSettings{});
  if (!parsed) {
    return setResponse("{\"ok\":false,\"error\":\"out_of_memory\"}", output, outputLength)
        ? ESP_OK : ESP_ERR_NO_MEM;
  }
  OperatingMode parsedOperatingMode = OperatingMode::RADAR_WARNING;
  if (!manager->parseConfigPayload(root.get(), *parsed, parsedOperatingMode)) {
    Serial.println("[SETUP] Configuration payload rejected");
    return setResponse(
        "{\"ok\":false,\"error\":\"invalid_config\"}",
        output,
        outputLength) ? ESP_OK : ESP_ERR_NO_MEM;
  }

  // ESP-IDF keeps a failed Wi-Fi attempt available for the phone to read.
  // Clear it when the phone starts a new authenticated setup attempt.
  wifi_prov_sta_state_t wifiState;
  if (!manager->state_.provisioned && manager->wifiCredentialsReceived_ &&
      !manager->wifiProvisioned_ &&
      wifi_prov_mgr_get_wifi_state(&wifiState) == ESP_OK &&
      wifiState == WIFI_PROV_STA_DISCONNECTED) {
    const esp_err_t error = wifi_prov_mgr_reset_sm_state_on_failure();
    if (error != ESP_OK) {
      Serial.printf("[SETUP] Could not reset failed Wi-Fi attempt: %s\n", esp_err_to_name(error));
      return setResponse(
          "{\"ok\":false,\"error\":\"wifi_retry_reset_failed\"}", output, outputLength)
          ? ESP_OK : ESP_ERR_NO_MEM;
    }
    manager->wifiCredentialsReceived_ = false;
    memset(parsed->wifiSsid, 0, sizeof(parsed->wifiSsid));
    memset(parsed->wifiPassword, 0, sizeof(parsed->wifiPassword));
    Serial.println("[SETUP] Cleared failed Wi-Fi attempt; ready for new credentials");
  }

  manager->draftSettings_ = *parsed;
  manager->draftOperatingMode_ = parsedOperatingMode;
  char transactionId[25]{};
  if (!readString(root.get(), "setupTransactionId", transactionId, sizeof(transactionId)) ||
      !manager->confirmation_.begin(transactionId, millis())) {
    return setResponse("{\"ok\":false,\"error\":\"confirmation_protocol_required\"}", output, outputLength) ? ESP_OK : ESP_ERR_NO_MEM;
  }
  manager->customConfigReceived_ = true;
  manager->draftConnectivityBoot_ = false;
  Serial.println("[SETUP] Configuration accepted");
  char response[160];
  snprintf(response, sizeof(response), "{\"ok\":true,\"state\":\"awaiting_network_confirmation\",\"setupTransactionId\":\"%s\"}", transactionId);
  if (!setResponse(response, output, outputLength)) {
    return ESP_ERR_NO_MEM;
  }
  return ESP_OK;
}

void ProvisioningManager::stopBle() {
  if (wifiCheckEndpointRegistered_) {
    wifi_prov_mgr_endpoint_unregister(kWifiCheckEndpoint);
    wifiCheckEndpointRegistered_ = false;
  }
  state_.bleActive = false;
  configurationTransfer_.reset();
  if (endpointRegistered_) {
    wifi_prov_mgr_endpoint_unregister(kConfigEndpoint);
    endpointRegistered_ = false;
  }
  if (managerInitialized_) {
    wifi_prov_mgr_stop_provisioning();
    wifi_prov_mgr_deinit();
    managerInitialized_ = false;
  }
  if (eventHandlerId_ != 0) {
    WiFi.removeEvent(eventHandlerId_);
    eventHandlerId_ = 0;
  }
  if (activeManager == this) {
    activeManager = nullptr;
  }
}

void ProvisioningManager::update(uint32_t nowMs) {
  if (!state_.provisioned && confirmation_.expired(nowMs) && !state_.restartPending) {
    if (discardDraft()) {
      restartAtMs_ = nowMs + 1200;
      state_.restartPending = true;
      Serial.println("[SETUP] confirmation expired; returning to editable setup");
    }
  }
  if (state_.bleActive && !state_.provisioned && !state_.restartPending) updateWifiCheck(nowMs);
  if (state_.restartPending &&
      static_cast<int32_t>(nowMs - restartAtMs_) >= 0) {
    if (state_.bleActive) {
      stopBle();
    }
    ESP.restart();
  }
}

}  // namespace CheckIt
