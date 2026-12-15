#!/usr/bin/env python3
"""Exercise the actual recovery-response parser against the SDK's cJSON."""
from pathlib import Path
import os
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
core = Path(os.environ.get("PLATFORMIO_CORE_DIR", str(Path.home() / ".platformio")))
cjson = core / "packages/framework-espidf/components/json/cJSON"
if not (cjson / "cJSON.c").exists():
    raise SystemExit("The local ESP-IDF cJSON source is required for this host check.")
cases = r'''
#include "RegistrationLifecycle.h"
#include <cassert>
#include <cstring>
#include <string>
#include <iostream>
using CheckIt::registrationRemovalConfirmed;
int main() {
 const char* id="TEST_15D9B4DC";
 const std::string removed=R"([{"sensor_id":"TEST_15D9B4DC","status":"removed"}])";
 assert(registrationRemovalConfirmed(200,removed.data(),removed.size(),id));
 const std::string reversed=" \n[{\"status\":\"removed\",\"sensor_id\":\"TEST_15D9B4DC\"}]\r\n";
 assert(registrationRemovalConfirmed(200,reversed.data(),reversed.size(),id));
 for (int code: {-1,204,301,401,403,404,500}) assert(!registrationRemovalConfirmed(code,removed.data(),removed.size(),id));
 for (const std::string body: {
   "[]", "{}", "null", "[{}]", "{\"error\":\"unavailable\"}",
   "[{\"sensor_id\":\"OTHER\",\"status\":\"removed\"}]",
   "[{\"sensor_id\":\"TEST_15D9B4DC\",\"status\":\"active\"}]",
   "[{\"sensor_id\":\"TEST_15D9B4DC\",\"status\":\"inactive\"}]",
   "[{\"sensor_id\":\"TEST_15D9B4DC\",\"status\":\"commissioning\"}]",
   "[{\"sensor_id\":\"TEST_15D9B4DC\",\"status\":true}]",
   "[{\"sensor_id\":\"TEST_15D9B4DC\"}]",
   "[{\"sensor_id\":\"TEST_15D9B4DC\",\"status\":\"removed\",\"status\":\"active\"}]",
   "[{\"sensor_id\":\"TEST_15D9B4DC\",\"status\":\"removed\"},{}]",
   "[{\"sensor_id\":\"TEST_15D9B4DC\\u0000EVIL\",\"status\":\"removed\"}]"
 }) assert(!registrationRemovalConfirmed(200,body.data(),body.size(),id));
 const auto garbage=removed+"garbage";
 assert(!registrationRemovalConfirmed(200,garbage.data(),garbage.size(),id));
 const auto oversized=removed+std::string(513,' ');
 assert(!registrationRemovalConfirmed(200,oversized.data(),oversized.size(),id));
 assert(!registrationRemovalConfirmed(200,removed.data(),removed.size()-2,id));
 assert(!registrationRemovalConfirmed(200,removed.data(),removed.size(),""));
 assert(!registrationRemovalConfirmed(200,nullptr,1,id));
 std::cout<<"Recovery parser checks passed: exact removed identity, HTTP status, unknown/active/inactive registrations, malformed and ambiguous responses, bounds and truncation.\n";
}
'''
with tempfile.TemporaryDirectory(prefix="checkit-recovery-", dir="/private/tmp") as temp:
    folder = Path(temp)
    (folder / "cases.cpp").write_text(cases)
    subprocess.run(["cc", "-I", str(cjson), "-c", str(cjson / "cJSON.c"), "-o", str(folder / "cjson.o")], check=True)
    library = root / "lib/RegistrationLifecycle"
    subprocess.run(["c++", "-std=c++17", "-I", str(cjson), "-I", str(library), str(library / "RegistrationLifecycle.cpp"), str(folder / "cases.cpp"), str(folder / "cjson.o"), "-o", str(folder / "checks")], check=True)
    subprocess.run([str(folder / "checks")], check=True)
