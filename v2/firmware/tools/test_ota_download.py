#!/usr/bin/env python3
"""Run the production download method against controlled HTTP/flash failures."""
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
source = (root/'lib/OtaManager/OtaManager.cpp').read_text()
method = source[source.index('bool OtaManager::download('):source.index('void OtaManager::tick(')]
harness = r'''
#include "OtaProtocol.h"
#include <algorithm>
#include <cassert>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>
using std::min;
uint32_t clockMs=0;
uint32_t millis(){return clockMs;}
void delay(unsigned n){clockMs+=n;}
struct {template<class...T>void printf(const char*,T...) {}} Serial;
struct {int restarts=0;void restart(){++restarts;}} ESP;
const char*supabaseTrustAnchors(){return "verified-root";}
struct WiFiClientSecure {void setCACert(const char*){} void setHandshakeTimeout(int){}void stop(){}};
struct esp_partition_t {uint32_t address;uint32_t size;};
esp_partition_t active{0x10000,1966080},inactive{0x1f0000,1966080};
bool hasSlot=true,sameSlot=false;
const esp_partition_t*esp_ota_get_running_partition(){return &active;}
const esp_partition_t*esp_ota_get_next_update_partition(void*){return !hasSlot?nullptr:sameSlot?&active:&inactive;}
struct esp_image_header_t {uint8_t magic;uint8_t padding[11];uint16_t chip_id;uint8_t reserved[10];};
#define ESP_IMAGE_HEADER_MAGIC 0xe9
#define U_FLASH 0
struct Scenario {
 int status=200,length=2048;
 bool setup=true,end=true,shortWrite=false;
 std::vector<uint8_t> body=std::vector<uint8_t>(2048,42);
 Scenario(){body[0]=0xe9;body[12]=body[13]=0;}
} scenario;
struct Stream {
 size_t offset=0;
 int available(){return scenario.body.size()-offset;}
 size_t readBytes(uint8_t*out,size_t want){size_t n=min(want,scenario.body.size()-offset);memcpy(out,scenario.body.data()+offset,n);offset+=n;return n;}
} stream;
struct HTTPClient {
 bool begin(WiFiClientSecure&,const char*){return scenario.setup;}
 void setConnectTimeout(int){}void setTimeout(int){}void setReuse(bool){}void addHeader(const char*,const char*){}
 int GET(){return scenario.status;}int getSize(){return scenario.length;}
 Stream*getStreamPtr(){return &stream;}
 bool connected(){return stream.available()>0;}
 void end(){}
};
struct {
 int begins=0,ends=0,aborts=0;
 bool running=false;
 size_t written=0,expected=0;
 bool begin(size_t size,int){++begins;running=true;expected=size;return true;}
 size_t write(uint8_t*,size_t size){if(scenario.shortWrite)return size-1;written+=size;return size;}
 bool end(){++ends;running=false;return scenario.end;}
 bool isRunning(){return running;}
 bool isFinished(){return scenario.end&&written==expected;}
 void abort(){++aborts;running=false;}
} Update;
struct mbedtls_sha256_context{};
void mbedtls_sha256_init(mbedtls_sha256_context*){}
void mbedtls_sha256_starts_ret(mbedtls_sha256_context*,int){}
void mbedtls_sha256_update_ret(mbedtls_sha256_context*,const uint8_t*,size_t){}
void mbedtls_sha256_finish_ret(mbedtls_sha256_context*,uint8_t*digest){memset(digest,0,32);}
void mbedtls_sha256_free(mbedtls_sha256_context*){}
namespace CheckIt {
struct OtaManager {
 std::string failure;
 void fail(const char*,const char*error){failure=error;if(Update.isRunning())Update.abort();}
 bool download(const OtaCommand&,const char*);
};
'''
cases = r'''
}
using namespace CheckIt;
void reset(){scenario=Scenario{};stream.offset=0;hasSlot=true;sameSlot=false;Update.begins=Update.ends=Update.aborts=0;Update.written=0;Update.running=false;ESP.restarts=0;}
int main(){
 OtaCommand command{};strcpy(command.firmwareUrl,"https://storage/firmware.bin");
 {reset();OtaManager m;assert(m.download(command,"id"));assert(Update.begins==1&&Update.ends==1&&ESP.restarts==1);assert(Update.written==2048);assert(m.failure.empty());}
 for(int failure=0;failure<10;++failure){
  reset();OtaManager m;
  switch(failure){
   case 0:hasSlot=false;break;
   case 1:sameSlot=true;break;
   case 2:scenario.status=302;break;
   case 3:scenario.length=-1;break;
   case 4:scenario.length=2000000;break;
   case 5:scenario.body.resize(1024);break;
   case 6:scenario.shortWrite=true;break;
   case 7:scenario.body[12]=9;break;
   case 8:scenario.body[0]=0;break;
   case 9:scenario.end=false;break;
  }
  assert(!m.download(command,"id"));assert(ESP.restarts==0);assert(!m.failure.empty());
  if(failure==5||failure==6)assert(Update.aborts==1);
  if(failure<5||failure==7||failure==8)assert(Update.begins==0);
 }
 {reset();OtaManager m;memset(command.sha256,'f',64);command.sha256[64]=0;assert(!m.download(command,"id"));assert(Update.ends==0&&Update.aborts==1&&ESP.restarts==0);}
 {reset();OtaManager m;memset(command.sha256,'0',64);assert(m.download(command,"id"));assert(Update.ends==1&&ESP.restarts==1);}
 std::cout<<"PASS: production OTA download; inactive-slot checks, TLS/HTTP setup, redirects, size bounds, wrong chip/magic, truncated transfers, flash failures, digest rejection before activation and reboot only after successful finalization\n";
}
'''
with tempfile.TemporaryDirectory(prefix='checkit-ota-download-', dir='/private/tmp') as temp:
    folder = Path(temp)
    cpp = folder/'cases.cpp'
    cpp.write_text(harness+method+cases)
    subprocess.run(['c++', '-std=c++17', '-Wall', '-Wextra', '-Werror', '-I', str(root/'lib/OtaProtocol'), str(cpp), '-o', str(folder/'checks')], check=True)
    subprocess.run([str(folder/'checks')], check=True)
