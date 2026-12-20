#pragma once

#include <Arduino.h>
#include <Preferences.h>
#include <WiFi.h>
#include <esp_err.h>
#include <stdint.h>
#include <sys/types.h>

#include "ConfigurationTransfer.h"
#include "OperatingMode.h"
#include "WifiCredentialCheck.h"
#include "SetupConfirmation.h"

struct cJSON;

namespace CheckIt {

constexpr size_t kProvisioningDeviceNameLength = 32;
constexpr size_t kProvisioningSensorIdLength = 48;
constexpr size_t kProvisioningWifiSsidLength = 33;
constexpr size_t kProvisioningWifiPasswordLength = 65;
constexpr size_t kProvisioningSupabaseUrlLength = 160;
constexpr size_t kProvisioningSupabaseKeyLength = 320;
constexpr size_t kProvisioningAdminTokenLength = 96;

struct ProvisioningSettings {
  char deviceName[kProvisioningDeviceNameLength];
  char sensorId[kProvisioningSensorIdLength];
  char wifiSsid[kProvisioningWifiSsidLength];
  char wifiPassword[kProvisioningWifiPasswordLength];
  char supabaseUrl[kProvisioningSupabaseUrlLength];
  char supabaseKey[kProvisioningSupabaseKeyLength];
  char adminResetToken[kProvisioningAdminTokenLength];
  uint8_t speedLimitKmh;
  uint8_t dangerSpeedKmh;
  uint8_t emergencySpeedKmh;
  double latitude;
  double longitude;
  float radarHeadingDeg;
};

struct ProvisioningState {
  bool provisioned;
  bool bleActive;
  bool restartPending;
};

// Persistent first-run provisioning over Espressif Security 1. The installer
// supplies the six-digit proof of possession in its own visible UI; BLE is not
// initialized after a committed configuration loads.
class ProvisioningManager {
 public:
  ProvisioningManager();

  bool begin(
      const ProvisioningSettings &compiledDefaults,
      uint32_t setupPin, bool useEspressifBle = true);
  // Called only by the authenticated logistics setup transport.
  bool commitSettings(const ProvisioningSettings &settings);
  void update(uint32_t nowMs);

  const ProvisioningSettings &settings() const;
  OperatingMode operatingMode() const;
  ProvisioningState state() const;
  bool provisioned() const;
  bool bleActive() const;
  bool confirmationPending() const { return confirmation_.pending() && !state_.provisioned; }
  const char *setupTransactionId() const { return confirmation_.id(); }
  bool checkingDraftConnectivity() const { return confirmationPending() && draftConnectivityBoot_; }
  bool wifiCheckOwnsStation() {
    portENTER_CRITICAL(&wifiCheckMux_);
    const bool owns = wifiCheck_.status() != WifiCheckStatus::IDLE;
    portEXIT_CRITICAL(&wifiCheckMux_);
    return owns;
  }
  void confirmCloudConnectivity(bool success) { if (draftConnectivityBoot_) confirmation_.cloudResult(success); }

  bool adminTokenMatches(const String &candidate) const;
  bool requestSetupReset(uint32_t nowMs);

  static bool validate(
      const ProvisioningSettings &settings,
      String &error);

 private:
  bool loadStored();
  bool saveStored();
  bool clearStoredForSetup();
  bool startBle(uint32_t setupPin);
  void stopBle();
  bool parseConfigPayload(
      const cJSON *root,
      ProvisioningSettings &parsed,
      OperatingMode &parsedOperatingMode) const;
  bool stageIfReady();
  bool saveDraft();
  bool loadDraft();
  bool discardDraft();
  void handleArduinoEvent(const arduino_event_t &event);
  static void onArduinoEvent(arduino_event_t *event);
  void updateWifiCheck(uint32_t nowMs);
  static esp_err_t onWifiCheckEndpoint(uint32_t sessionId,
      const uint8_t *input, ssize_t inputLength, uint8_t **output,
      ssize_t *outputLength, void *context);
  static esp_err_t onConfigEndpoint(
      uint32_t sessionId,
      const uint8_t *input,
      ssize_t inputLength,
      uint8_t **output,
      ssize_t *outputLength,
      void *context);
  uint32_t checksum(const ProvisioningSettings &settings) const;
  static bool validateForStage(
      const ProvisioningSettings &settings,
      bool requireWifiCredentials,
      String &error);
  static bool configuredValue(const char *value);
  static bool safeSensorId(const char *value);
  static bool copyValue(
      char *destination,
      size_t capacity,
      const String &value);
  static bool constantTimeEqual(const char *left, const char *right);

  Preferences preferences_;
  ConfigurationTransfer configurationTransfer_;
  ProvisioningSettings settings_;
  ProvisioningSettings draftSettings_;
  OperatingMode operatingMode_;
  OperatingMode draftOperatingMode_;
  ProvisioningState state_;
  wifi_event_id_t eventHandlerId_;
  uint32_t restartAtMs_;
  bool managerInitialized_;
  bool endpointRegistered_;
  bool customConfigReceived_;
  bool wifiCredentialsReceived_;
  bool wifiProvisioned_;
  char setupPop_[7];
  WifiCredentialCheck wifiCheck_;
  SetupConfirmation confirmation_;
  char lastConfirmedId_[25]{};
  bool draftConnectivityBoot_ = false;
  portMUX_TYPE wifiCheckMux_ = portMUX_INITIALIZER_UNLOCKED;
  bool wifiCheckEndpointRegistered_ = false;
  bool wifiCheckDisconnectRequested_ = false;
  bool wifiProvisioningNeedsReset_ = false;
};

}  // namespace CheckIt
