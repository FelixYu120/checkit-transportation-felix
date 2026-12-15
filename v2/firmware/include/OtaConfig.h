#pragma once

// By default, OTA uses the provisioned Supabase project plus
// /functions/v1/traffic-device-api and its verified Supabase CA bundle.
// Optional custom API URL/CA overrides live in the ignored CheckItSecrets.h.
#if __has_include("CheckItSecrets.h")
#include "CheckItSecrets.h"
#endif
#ifndef CHECKIT_OTA_API_URL
#define CHECKIT_OTA_API_URL ""
#endif
#ifndef CHECKIT_OTA_API_CA_CERT
#define CHECKIT_OTA_API_CA_CERT ""
#endif
#ifndef CHECKIT_OTA_TARGET
#if CHECKIT_CELLULAR
#define CHECKIT_OTA_TARGET "radar_node_cell"
#elif CHECKIT_RADAR_CLOUD_ADDON
#define CHECKIT_OTA_TARGET "radar_connected"
#elif CONFIG_IDF_TARGET_ESP32
#define CHECKIT_OTA_TARGET "radar_node_esp32_ota"
#else
#define CHECKIT_OTA_TARGET "radar_node"
#endif
#endif

#define CHECKIT_OTA_CHECK_INTERVAL_MS 3600000UL
#define CHECKIT_OTA_RETRY_MS 60000UL
#define CHECKIT_OTA_ENROLL_RETRY_MS 300000UL
