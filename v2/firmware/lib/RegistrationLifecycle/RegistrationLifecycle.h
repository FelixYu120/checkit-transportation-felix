#pragma once
#include <stddef.h>

namespace CheckIt {
// Only a successful, exact registration response can request setup recovery.
// Missing rows, unavailable cloud service and inactive devices are not resets.
bool registrationRemovalConfirmed(int httpStatus, const char *body,
    size_t length, const char *expectedSensorId);
}
