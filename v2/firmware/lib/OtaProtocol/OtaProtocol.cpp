#include "OtaProtocol.h"

#include <cJSON.h>
#include <ctype.h>
#include <stdio.h>
#include <string.h>

namespace CheckIt {
namespace {
bool stringField(const cJSON *root, const char *name, char *out, size_t capacity,
                 bool optional = false) {
  const cJSON *value = cJSON_GetObjectItemCaseSensitive(root, name);
  if (optional && (!value || cJSON_IsNull(value))) return true;
  if (!cJSON_IsString(value) || !value->valuestring) return false;
  const size_t length = strlen(value->valuestring);
  if (length == 0 || length >= capacity) return false;
  memcpy(out, value->valuestring, length + 1);
  return true;
}

bool timestampField(const cJSON *root, const char *name, int64_t &out) {
  const cJSON *value = cJSON_GetObjectItemCaseSensitive(root, name);
  if (!value || cJSON_IsNull(value)) return true;
  return cJSON_IsString(value) && value->valuestring &&
      (!value->valuestring[0] || parseOtaTimestamp(value->valuestring, out));
}

bool digits(const char *text, size_t offset, size_t count) {
  for (size_t i = offset; i < offset + count; ++i)
    if (text[i] < '0' || text[i] > '9') return false;
  return true;
}
}  // namespace

bool parseOtaTimestamp(const char *text, int64_t &epoch) {
  if (!text || strlen(text) < 20) return false;
  if (!digits(text, 0, 4) || !digits(text, 5, 2) || !digits(text, 8, 2) ||
      !digits(text, 11, 2) || !digits(text, 14, 2) || !digits(text, 17, 2) ||
      text[4] != '-' || text[7] != '-' || text[10] != 'T' ||
      text[13] != ':' || text[16] != ':') return false;
  int year, month, day, hour, minute, second;
  if (sscanf(text, "%4d-%2d-%2dT%2d:%2d:%2d", &year, &month, &day,
             &hour, &minute, &second) != 6) return false;
  const bool leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
  const int monthDays[] = {31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (year < 2024 || year > 2199 || month < 1 || month > 12 || day < 1 ||
      day > monthDays[month - 1] || hour > 23 || minute > 59 || second > 59) return false;
  const char *zone = text + 19;
  if (*zone == '.') {
    ++zone;
    const char *start = zone;
    while (*zone >= '0' && *zone <= '9') ++zone;
    if (zone == start) return false;
  }
  int offset = 0;
  if (strcmp(zone, "Z") != 0) {
    if (strlen(zone) != 6 || (*zone != '+' && *zone != '-') ||
        zone[3] != ':' || !digits(zone, 1, 2) || !digits(zone, 4, 2)) return false;
    const int h = (zone[1] - '0') * 10 + zone[2] - '0';
    const int m = (zone[4] - '0') * 10 + zone[5] - '0';
    if (h > 14 || m > 59 || (h == 14 && m != 0)) return false;
    offset = (h * 60 + m) * 60 * (*zone == '-' ? -1 : 1);
  }
  year -= month <= 2;
  const int era = year / 400;
  const int yoe = year - era * 400;
  const int doy = (153 * (month + (month > 2 ? -3 : 9)) + 2) / 5 + day - 1;
  const int days = era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468;
  epoch = static_cast<int64_t>(days) * 86400 + hour * 3600 + minute * 60 + second - offset;
  return true;
}

bool parseOtaCommand(const char *json, size_t length, OtaCommand &command) {
  command = OtaCommand{};
  if (!json || length == 0 || length > 4096) return false;
  // cJSON strings truncate embedded NULs. Refuse ambiguous identities/URLs.
  for (size_t i = 0; i < length; ++i)
    if (!json[i] || (i + 6 <= length && memcmp(json + i, "\\u0000", 6) == 0)) return false;
  const char *end = nullptr;
  cJSON *root = cJSON_ParseWithLengthOpts(json, length, &end, false);
  if (!root) return false;
  bool valid = cJSON_IsObject(root) && end && end <= json + length;
  for (const char *p = end; valid && p < json + length; ++p)
    if (*p != ' ' && *p != '\r' && *p != '\n' && *p != '\t') valid = false;
  for (const cJSON *a = root->child; valid && a; a = a->next) {
    for (const cJSON *b = a->next; b; b = b->next)
      if (a->string && b->string && strcmp(a->string, b->string) == 0) valid = false;
  }
  const cJSON *found = cJSON_GetObjectItemCaseSensitive(root, "found");
  valid = valid && cJSON_IsBool(found);
  command.found = cJSON_IsTrue(found);
  if (valid && command.found) {
    const cJSON *enabled = cJSON_GetObjectItemCaseSensitive(root, "ota_enabled");
    const cJSON *pending = cJSON_GetObjectItemCaseSensitive(root, "ota_pending");
    valid = cJSON_IsBool(enabled) && cJSON_IsBool(pending);
    command.enabled = cJSON_IsTrue(enabled);
    command.pending = cJSON_IsTrue(pending);
    if (valid && command.enabled && command.pending) {
      valid = stringField(root, "assignment_id", command.assignmentId, sizeof(command.assignmentId)) &&
          stringField(root, "desired_version", command.desiredVersion, sizeof(command.desiredVersion)) &&
          stringField(root, "firmware_version", command.firmwareVersion, sizeof(command.firmwareVersion)) &&
          stringField(root, "firmware_target", command.firmwareTarget, sizeof(command.firmwareTarget)) &&
          stringField(root, "firmware_url", command.firmwareUrl, sizeof(command.firmwareUrl)) &&
          stringField(root, "firmware_sha256", command.sha256, sizeof(command.sha256), true) &&
          timestampField(root, "ota_window_start", command.windowStart) &&
          timestampField(root, "ota_window_end", command.windowEnd);
      valid = valid && strlen(command.assignmentId) == 36;
      for (size_t i = 0; valid && i < 36; ++i) {
        const bool dash = i == 8 || i == 13 || i == 18 || i == 23;
        valid = dash ? command.assignmentId[i] == '-' : isxdigit(static_cast<unsigned char>(command.assignmentId[i]));
      }
      if (command.sha256[0]) {
        valid = valid && strlen(command.sha256) == 64;
        for (const char *p = command.sha256; *p; ++p)
          valid = valid && isxdigit(static_cast<unsigned char>(*p));
      }
      valid = valid && !(command.windowStart && command.windowEnd && command.windowStart > command.windowEnd);
    }
  }
  cJSON_Delete(root);
  if (!valid) command = OtaCommand{};
  return valid;
}

bool validOtaStorageUrl(const char *url, const char *projectUrl, const char *target) {
  if (!url || !projectUrl || !target || !target[0] || strncmp(projectUrl, "https://", 8) != 0) return false;
  char prefix[384];
  size_t projectLength = strlen(projectUrl);
  while (projectLength && projectUrl[projectLength - 1] == '/') --projectLength;
  // Keep legacy public firmware URLs compatible; new releases are private.
  const char *routes[] = {"public/firmware", "sign/traffic-firmware"};
  for (size_t route = 0; route < 2; ++route) {
    const int size = snprintf(prefix, sizeof(prefix), "%.*s/storage/v1/object/%s/traffic/radar/%s/",
        static_cast<int>(projectLength), projectUrl, routes[route], target);
    if (size <= 0 || static_cast<size_t>(size) >= sizeof(prefix) || strncmp(url, prefix, size) != 0) continue;
    const char *path = url + size;
    const char *query = strchr(path, '?');
    const size_t length = query ? static_cast<size_t>(query - path) : strlen(path);
    if (length <= 4 || strncmp(path + length - 4, ".bin", 4) != 0 || strstr(path, "..")) return false;
    for (size_t i = 0; i < length; ++i)
      if (!isalnum(static_cast<unsigned char>(path[i])) && path[i] != '/' && path[i] != '.' && path[i] != '-' && path[i] != '_') return false;
    if (route == 0) return query == nullptr;
    if (!query || strncmp(query, "?token=", 7) != 0 || strlen(query + 7) < 20) return false;
    for (const char *p = query + 7; *p; ++p)
      if (!isalnum(static_cast<unsigned char>(*p)) && *p != '.' && *p != '-' && *p != '_') return false;
    return true;
  }
  return false;
}

OtaAction evaluateOtaCommand(const OtaCommand &c, const char *currentVersion,
    const char *target, const char *projectUrl, int64_t now) {
  if (!c.found || !c.enabled || !c.pending) return OtaAction::Idle;
  if (!c.desiredVersion[0] || strcmp(c.desiredVersion, c.firmwareVersion) != 0 ||
      strcmp(c.firmwareTarget, target) != 0 || !validOtaStorageUrl(c.firmwareUrl, projectUrl, target)) return OtaAction::Invalid;
  if (strstr(c.firmwareUrl, "/storage/v1/object/sign/") && strlen(c.sha256) != 64) return OtaAction::Invalid;
  if (strcmp(c.desiredVersion, currentVersion) == 0) return OtaAction::Confirm;
  if (now < 1704067200) return OtaAction::Wait;
  if (c.windowEnd && now > c.windowEnd) return OtaAction::Expired;
  if (c.windowStart && now < c.windowStart) return OtaAction::Wait;
  return OtaAction::Download;
}

uint32_t otaRecheckDelayMs(const OtaCommand &c, int64_t now) {
  if (now < 1704067200 || c.windowStart <= now) return 60000;
  const int64_t seconds = c.windowStart - now;
  // Stay inside signed millis arithmetic and continue polling long waits hourly.
  return seconds >= 3600 ? 3600000 : static_cast<uint32_t>(seconds * 1000);
}
}  // namespace CheckIt
