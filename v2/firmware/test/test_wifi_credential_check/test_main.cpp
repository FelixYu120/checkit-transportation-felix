#include <unity.h>
#include <vector>
#include <string>
#include <cstring>
#include "WifiCredentialCheck.h"
using namespace CheckIt;
void setUp() {} void tearDown() {}
std::vector<uint8_t> start(uint32_t id, std::string ssid="Cafe", std::string password="wrongpass") {
  std::vector<uint8_t> bytes={1,1,uint8_t(id),uint8_t(id>>8),uint8_t(id>>16),uint8_t(id>>24),uint8_t(ssid.size()),uint8_t(password.size())};
  bytes.insert(bytes.end(),ssid.begin(),ssid.end());bytes.insert(bytes.end(),password.begin(),password.end());return bytes;
}
void checkRequiresActualResultAndAllowsCorrectedPassword() {
  WifiCredentialCheck check; auto request=start(42); char ssid[33]{},password[65]{};
  TEST_ASSERT_EQUAL_UINT8(1,check.request(7,request.data(),request.size()));
  TEST_ASSERT_TRUE(check.takeCredentials(ssid,password,100)); TEST_ASSERT_EQUAL_STRING("Cafe",ssid);
  TEST_ASSERT_EQUAL_STRING("wrongpass",password); TEST_ASSERT_FALSE(check.takeCredentials(ssid,password,101));
  const uint8_t poll[]={1,2,42,0,0,0};
  TEST_ASSERT_EQUAL_UINT8(2,check.request(7,poll,sizeof(poll)));
  check.finish(WifiCheckStatus::CREDENTIALS_REJECTED);
  TEST_ASSERT_EQUAL_UINT8(4,check.request(7,poll,sizeof(poll)));
  request=start(43,"Cafe","correctpass");
  TEST_ASSERT_EQUAL_UINT8(1,check.request(7,request.data(),request.size()));
  TEST_ASSERT_TRUE(check.takeCredentials(ssid,password,200));TEST_ASSERT_EQUAL_STRING("correctpass",password);
  check.finish(WifiCheckStatus::CONNECTED);TEST_ASSERT_EQUAL_UINT8(3,check.status());
}
void staleSessionsAndAttemptsCannotApproveCredentials() {
  WifiCredentialCheck check;auto request=start(42);char ssid[33]{},password[65]{};
  check.request(7,request.data(),request.size());check.takeCredentials(ssid,password,0);
  const uint8_t stale[]={1,2,41,0,0,0},wrongSession[]={1,2,42,0,0,0};
  TEST_ASSERT_EQUAL_UINT8(8,check.request(7,stale,sizeof(stale)));
  TEST_ASSERT_EQUAL_UINT8(8,check.request(8,wrongSession,sizeof(wrongSession)));
  auto concurrent=start(43);TEST_ASSERT_EQUAL_UINT8(8,check.request(7,concurrent.data(),concurrent.size()));
  check.cancel();check.finish(WifiCheckStatus::CONNECTED);TEST_ASSERT_EQUAL_UINT8(0,check.status());
}
void malformedRequestsAndInvalidPassphrasesFailClosed() {
  for(auto request:{start(0),start(42,""),start(42,std::string(33,'a')),start(42,"Cafe",std::string(65,'a'))}) {
    WifiCredentialCheck check;TEST_ASSERT_EQUAL_UINT8(8,check.request(7,request.data(),request.size()));
  }
  WifiCredentialCheck check;TEST_ASSERT_EQUAL_UINT8(8,check.request(7,nullptr,0));
  auto nul=start(42,"Cafe",std::string("pass\0word",9));TEST_ASSERT_EQUAL_UINT8(8,check.request(7,nul.data(),nul.size()));
  for(auto secret:{std::string("short"),std::string(64,'z')}) {
    auto request=start(42,"Cafe",secret);TEST_ASSERT_EQUAL_UINT8(4,check.request(7,request.data(),request.size()));
  }
  auto open=start(43,"Guest","");TEST_ASSERT_EQUAL_UINT8(1,check.request(7,open.data(),open.size()));
}
void pendingConnectionsTimeOutAcrossClockRollover() {
  WifiCredentialCheck check;auto request=start(42);char ssid[33]{},password[65]{};
  check.request(7,request.data(),request.size());check.takeCredentials(ssid,password,UINT32_MAX-1000);
  check.tick(1000);TEST_ASSERT_EQUAL_UINT8(2,check.status());
  check.tick(20000);TEST_ASSERT_EQUAL_UINT8(6,check.status());
  check.finish(WifiCheckStatus::CONNECTED);TEST_ASSERT_EQUAL_UINT8(6,check.status());
}
void successfulCheckReleasesTemporaryWifiBeforeFinalProvisioning() {
  WifiCredentialCheck check; auto request=start(42,"UCSD-GUEST",""); char ssid[33]{},password[65]{};
  check.request(7,request.data(),request.size());check.takeCredentials(ssid,password,100);
  check.finish(WifiCheckStatus::CONNECTED);
  TEST_ASSERT_FALSE(check.takeDisconnectRequest());
  const uint8_t poll[]={1,2,42,0,0,0};
  TEST_ASSERT_EQUAL_UINT8(8,check.request(8,poll,sizeof(poll)));
  TEST_ASSERT_FALSE(check.takeDisconnectRequest());
  TEST_ASSERT_EQUAL_UINT8(3,check.request(7,poll,sizeof(poll)));
  TEST_ASSERT_TRUE(check.takeDisconnectRequest());
  TEST_ASSERT_FALSE(check.takeDisconnectRequest());
  TEST_ASSERT_EQUAL_UINT8(3,check.status());
  request=start(43,"OtherWifi","correctpass");
  TEST_ASSERT_EQUAL_UINT8(1,check.request(7,request.data(),request.size()));
  TEST_ASSERT_FALSE(check.takeDisconnectRequest());
}
int main() { UNITY_BEGIN();RUN_TEST(checkRequiresActualResultAndAllowsCorrectedPassword);RUN_TEST(staleSessionsAndAttemptsCannotApproveCredentials);RUN_TEST(malformedRequestsAndInvalidPassphrasesFailClosed);RUN_TEST(pendingConnectionsTimeOutAcrossClockRollover);RUN_TEST(successfulCheckReleasesTemporaryWifiBeforeFinalProvisioning);return UNITY_END(); }
