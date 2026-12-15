#include "RegistrationLifecycle.h"
#include <cJSON.h>
#include <string.h>

namespace CheckIt {
bool registrationRemovalConfirmed(int httpStatus, const char *body,
    size_t length, const char *expectedSensorId) {
  if (httpStatus != 200 || !body || length == 0 || length > 512 ||
      !expectedSensorId || !expectedSensorId[0]) return false;
  for (size_t i = 0; i < length; ++i) {
    if (body[i] == '\0' || (i + 6 <= length && memcmp(body + i, "\\u0000", 6) == 0)) return false;
  }
  const char *end = nullptr;
  cJSON *root = cJSON_ParseWithLengthOpts(body, length, &end, false);
  if (!root) return false;
  bool valid = end && end >= body && end <= body + length;
  for (const char *p = end; valid && p < body + length; ++p) {
    if (*p != ' ' && *p != '\n' && *p != '\r' && *p != '\t') valid = false;
  }
  valid = valid && cJSON_IsArray(root) && cJSON_GetArraySize(root) == 1;
  const cJSON *row = valid ? cJSON_GetArrayItem(root, 0) : nullptr;
  const cJSON *id = nullptr, *status = nullptr;
  valid = valid && cJSON_IsObject(row);
  for (const cJSON *field = valid ? row->child : nullptr; field; field = field->next) {
    if (field->string && strcmp(field->string, "sensor_id") == 0 && !id) id = field;
    else if (field->string && strcmp(field->string, "status") == 0 && !status) status = field;
    else valid = false;
  }
  const bool removed = valid && cJSON_IsString(id) && id->valuestring &&
      cJSON_IsString(status) && status->valuestring &&
      strcmp(id->valuestring, expectedSensorId) == 0 &&
      strcmp(status->valuestring, "removed") == 0;
  cJSON_Delete(root);
  return removed;
}
}
