#!/usr/bin/env python3
"""Compile and exercise the production OTA parser/policy with SDK cJSON."""
from pathlib import Path
import os
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
core = Path(os.environ.get('PLATFORMIO_CORE_DIR', str(Path.home() / '.platformio')))
cjson = core / 'packages/framework-espidf/components/json/cJSON'
cases = r'''
#include "OtaProtocol.h"
#include <cassert>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>
using namespace CheckIt;
const char *project = "https://traffic.supabase.co";
const char *target = "radar_node_esp32_ota";
const char *url = "https://traffic.supabase.co/storage/v1/object/public/firmware/traffic/radar/radar_node_esp32_ota/3.1.1-ota/firmware.bin";
std::string command() {
 return std::string(R"({"found":true,"ota_enabled":true,"ota_pending":true,"assignment_id":"00000000-0000-0000-0000-000000000001","desired_version":"3.1.1-ota","firmware_version":"3.1.1-ota","firmware_target":"radar_node_esp32_ota","firmware_url":")") + url + R"(","ota_window_start":"2026-12-14T10:00:00Z","ota_window_end":"2026-12-14T11:00:00+00:00"})";
}
bool parse(const std::string &body, OtaCommand &out) {return parseOtaCommand(body.data(), body.size(), out);}
std::string replace(std::string text, const char *from, const char *to) {
 const auto at = text.find(from); assert(at != std::string::npos); text.replace(at, strlen(from), to); return text;
}
int main() {
 OtaCommand c;
 assert(parse(command(), c));
 int64_t start=0,end=0;
 assert(parseOtaTimestamp("2026-12-14T10:00:00Z",start));
 assert(parseOtaTimestamp("2026-12-14T11:00:00Z",end));
 assert(start==1797242400 && end-start==3600);
 assert(evaluateOtaCommand(c,"3.1.0-lean",target,project,start-1)==OtaAction::Wait);
 assert(evaluateOtaCommand(c,"3.1.0-lean",target,project,start)==OtaAction::Download);
 assert(evaluateOtaCommand(c,"3.1.0-lean",target,project,end)==OtaAction::Download);
 assert(evaluateOtaCommand(c,"3.1.0-lean",target,project,end+1)==OtaAction::Expired);
 assert(evaluateOtaCommand(c,"3.1.1-ota",target,project,end+1)==OtaAction::Confirm);
 assert(evaluateOtaCommand(c,"3.1.0-lean",target,project,0)==OtaAction::Wait);
 assert(evaluateOtaCommand(c,"3.1.0-lean","radar_node_cell",project,start)==OtaAction::Invalid);
 assert(otaRecheckDelayMs(c,start-1)==1000);
 assert(otaRecheckDelayMs(c,start-864000)==3600000);
 assert(otaRecheckDelayMs(c,0)==60000);
 for(const char* timestamp:{"2026-12-14T02:00:00-08:00", "2026-12-14T10:00:00.123456+00:00", "2026-12-14T11:00:00+01:00"}) {
   int64_t value=0;assert(parseOtaTimestamp(timestamp,value));assert(value==start);
 }
 int64_t value=0;
 assert(parseOtaTimestamp("2028-02-29T00:00:00Z",value));
 for(const char* timestamp:{"", "2026-12-14", "2026-12-14T10:00:00", "2026-02-29T00:00:00Z", "2026-02-30T00:00:00Z", "2026-13-01T00:00:00Z", "2026-12-14T24:00:00Z", "2026-12-14T10:00:60Z", "2026-12-14T10:00:00+14:01", "2026-12-14T10:00:00.Z", "2026-12-14T10:00:00Zjunk"}) assert(!parseOtaTimestamp(timestamp,value));
 assert(validOtaStorageUrl(url,project,target));
 const char *signedUrl="https://traffic.supabase.co/storage/v1/object/sign/traffic-firmware/traffic/radar/radar_node_esp32_ota/3.2.0/firmware.bin?token=eyJhbGciOiJIUzI1NiJ9.eyJleHAiOjF9.signature";
 assert(validOtaStorageUrl(signedUrl,project,target));
 assert(!validOtaStorageUrl(signedUrl,"https://other.supabase.co",target));
 assert(!validOtaStorageUrl(signedUrl,project,"radar_node_cell"));
 assert(!validOtaStorageUrl("https://traffic.supabase.co/storage/v1/object/sign/traffic-firmware/traffic/radar/radar_node_esp32_ota/3.2.0/firmware.bin?token=short",project,target));
 assert(!validOtaStorageUrl("https://traffic.supabase.co/storage/v1/object/sign/traffic-firmware/traffic/radar/radar_node_esp32_ota/3.2.0/firmware.bin?token=aaaaaaaaaaaaaaaaaaaa&redirect=evil",project,target));
 assert(validOtaStorageUrl(url,"https://traffic.supabase.co/",target));
 for(const char* bad:{
  "http://traffic.supabase.co/storage/v1/object/public/firmware/traffic/radar/radar_node_esp32_ota/firmware.bin",
  "https://traffic.supabase.co.evil.test/storage/v1/object/public/firmware/traffic/radar/radar_node_esp32_ota/firmware.bin",
  "https://traffic.supabase.co@evil.test/storage/v1/object/public/firmware/traffic/radar/radar_node_esp32_ota/firmware.bin",
  "https://traffic.supabase.co/storage/v1/object/public/firmware/occupancy/radar/firmware.bin",
  "https://traffic.supabase.co/storage/v1/object/public/firmware/traffic/radar/radar_node_cell/firmware.bin",
  "https://traffic.supabase.co/storage/v1/object/public/firmware/traffic/radar/radar_node_esp32_ota/../firmware.bin",
  "https://traffic.supabase.co/storage/v1/object/public/firmware/traffic/radar/radar_node_esp32_ota/%2e%2e/firmware.bin",
  "https://traffic.supabase.co/storage/v1/object/public/firmware/traffic/radar/radar_node_esp32_ota/firmware.bin?x=1",
  "https://traffic.supabase.co/storage/v1/object/public/firmware/traffic/radar/radar_node_esp32_ota/firmware.bin\r\n"}) assert(!validOtaStorageUrl(bad,project,target));
 for(const char *idle:{R"({"found":false})", R"({"found":true,"ota_enabled":false,"ota_pending":true})", R"({"found":true,"ota_enabled":true,"ota_pending":false})"}) {
   assert(parse(idle,c));assert(evaluateOtaCommand(c,"3.1.0",target,project,start)==OtaAction::Idle);
 }
 for(const std::string &body:std::vector<std::string>{"", "null", "[]", "{}", R"({"found":1})", R"({"found":true})", command()+"junk", command()+std::string(4096,' '),
  replace(command(),"\"ota_pending\":true","\"ota_pending\":\"true\""),
  replace(command(),"\"ota_pending\":true","\"ota_pending\":true,\"ota_pending\":false"),
  replace(command(),"2026-12-14T10:00:00Z","invalid"),
  replace(command(),"2026-12-14T10:00:00Z","2026-12-14T12:00:00Z"),
  replace(command(),"3.1.1-ota","3.1.1\\u0000evil"),
  replace(command(),"\"firmware_target\":","\"wrong_field\":"),
  replace(command(),"\"firmware_target\":","\"firmware_sha256\":\"abc\",\"firmware_target\":")}) assert(!parse(body,c));
 const auto withHash=replace(command(),"\"firmware_target\":","\"firmware_sha256\":\"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\",\"firmware_target\":");
 assert(parse(withHash,c));assert(strlen(c.sha256)==64);
 assert(parse(replace(command(),"3.1.1-ota","3.1.2-ota"),c));
 assert(evaluateOtaCommand(c,"3.1.0",target,project,start)==OtaAction::Invalid);
 std::cout<<"PASS: OTA commands, target isolation, release/version checks, UTC windows, clock gating, post-reboot confirmation, hashes, malformed/ambiguous payloads and Storage URL restrictions\n";
}
'''
with tempfile.TemporaryDirectory(prefix='checkit-ota-tests-', dir='/private/tmp') as temp:
    folder = Path(temp)
    (folder/'cases.cpp').write_text(cases)
    subprocess.run(['cc', '-I', str(cjson), '-c', str(cjson/'cJSON.c'), '-o', str(folder/'cjson.o')], check=True)
    library = root/'lib/OtaProtocol'
    subprocess.run(['c++', '-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', str(cjson), '-I', str(library), str(library/'OtaProtocol.cpp'), str(folder/'cases.cpp'), str(folder/'cjson.o'), '-o', str(folder/'checks')], check=True)
    subprocess.run([str(folder/'checks')], check=True)
