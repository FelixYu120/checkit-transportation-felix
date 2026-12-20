#include <unity.h>
#include <initializer_list>
#include "SetupConfirmation.h"
using CheckIt::SetupConfirmation;
void setUp() {} void tearDown() {}
void wifiAloneNeverConfirmsDeployment() {
  SetupConfirmation setup;
  TEST_ASSERT_TRUE(setup.begin("attempt-1", 10));
  setup.networkResult(true);
  TEST_ASSERT_FALSE(setup.canConfirm("attempt-1", 20));
  TEST_ASSERT_TRUE(setup.prepare("attempt-1"));
  TEST_ASSERT_FALSE(setup.canConfirm("attempt-1", 20));
  setup.cloudResult(true);
  TEST_ASSERT_TRUE(setup.canConfirm("attempt-1", 20));
}
void failedAndStaleAttemptsCannotConfirm() {
  SetupConfirmation setup;
  setup.begin("attempt-1", 0);
  TEST_ASSERT_FALSE(setup.prepare("attempt-1"));
  setup.networkResult(true);
  TEST_ASSERT_FALSE(setup.prepare("other"));
  setup.prepare("attempt-1"); setup.cloudResult(true);
  TEST_ASSERT_FALSE(setup.canConfirm("other", 1));
  setup.networkResult(false);
  TEST_ASSERT_FALSE(setup.canConfirm("attempt-1", 1));
  setup.begin("attempt-2", 2);
  TEST_ASSERT_FALSE(setup.canConfirm("attempt-1", 3));
  TEST_ASSERT_FALSE(setup.canConfirm("attempt-2", 3));
}
void rebootedDraftRequiresFreshCloudProof() {
  SetupConfirmation setup;
  TEST_ASSERT_TRUE(setup.restore("pending-1", 1));
  TEST_ASSERT_TRUE(setup.pending());
  TEST_ASSERT_FALSE(setup.canConfirm("pending-1", 2));
  setup.cloudResult(true);
  TEST_ASSERT_TRUE(setup.canConfirm("pending-1", 2));
  setup.reset();
  TEST_ASSERT_FALSE(setup.canConfirm("pending-1", 3));
}
void abandonmentExpiresAcrossClockWrap() {
  SetupConfirmation setup;
  setup.restore("pending-1", UINT32_MAX - 1000); setup.cloudResult(true);
  TEST_ASSERT_TRUE(setup.canConfirm("pending-1", 1000));
  TEST_ASSERT_FALSE(setup.canConfirm("pending-1", SetupConfirmation::kTimeoutMs));
  for (const char *id : {"", "bad id", "1234567890123456789012345"})
    TEST_ASSERT_FALSE(setup.begin(id, 0));
}
int main() {
  UNITY_BEGIN();
  RUN_TEST(wifiAloneNeverConfirmsDeployment);
  RUN_TEST(failedAndStaleAttemptsCannotConfirm);
  RUN_TEST(rebootedDraftRequiresFreshCloudProof);
  RUN_TEST(abandonmentExpiresAcrossClockWrap);
  return UNITY_END();
}
