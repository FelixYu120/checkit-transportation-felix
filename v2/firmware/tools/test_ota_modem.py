#!/usr/bin/env python3
"""Exercise the production modem reader with arbitrary binary OTA payloads."""
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
source = (root/'lib/ModemLink/ModemLink.cpp').read_text()
method = source[source.index('bool ModemLink::readHttpBytes('):source.index('int ModemLink::httpsGet(')]
harness = r'''
#include <algorithm>
#include <cassert>
#include <cstdarg>
#include <cstdio>
#include <cstring>
#include <iostream>
#include <string>
#include <vector>
using std::min;
uint32_t clockMs=0;
uint32_t millis(){return clockMs;}
void delay(unsigned n){clockMs+=n;}
struct String : std::string {
 using std::string::string;using std::string::operator=;using std::string::operator+=;
 bool reserve(size_t n){std::string::reserve(n);return true;}
 bool concat(const char*s,size_t n){append(s,n);return true;}
 void trim(){auto a=find_first_not_of(" \r\n\t");if(a==npos){clear();return;}auto b=find_last_not_of(" \r\n\t");*this=substr(a,b-a+1);}
 bool startsWith(const char*p){return rfind(p,0)==0;}
 int indexOf(const char*p){auto i=find(p);return i==npos?-1:static_cast<int>(i);}
 String substring(size_t start){return String(c_str()+start);}
 int toInt(){return atoi(c_str());}
};
struct {
 std::string payload,queued;
 std::vector<size_t> offsets;
 bool badLength=false,truncated=false,missingTrailer=false;
 int available(){return queued.size();}
 char read(){char c=queued[0];queued.erase(0,1);return c;}
 size_t readBytes(uint8_t*out,size_t n){n=min(n,queued.size());memcpy(out,queued.data(),n);queued.erase(0,n);return n;}
 void printf(const char*,unsigned long offset,unsigned want){
   offsets.push_back(offset);
   const size_t available=min(static_cast<size_t>(want),payload.size()-min(payload.size(),static_cast<size_t>(offset)));
   queued="OK\r\n\r\n+HTTPREAD: "+std::to_string(badLength?available-1:available)+"\r\n";
   queued+=payload.substr(offset,truncated?available/2:available);
   if(!missingTrailer&&!truncated)queued+="\r\n+HTTPREAD: 0\r\n";
 }
} modemSerial;
namespace CheckIt {
struct ModemLink {
 bool readHttpBytes(uint32_t,size_t,String&);
 bool waitFor(const char*token,uint32_t timeout,void*){
   const bool found=modemSerial.queued.find(token)!=std::string::npos;
   modemSerial.queued.clear();if(!found)delay(timeout);return found;
 }
};
'''
cases = r'''
}
using namespace CheckIt;
void reset(){modemSerial.queued.clear();modemSerial.offsets.clear();modemSerial.badLength=modemSerial.truncated=modemSerial.missingTrailer=false;clockMs=0;}
int main(){
 ModemLink modem;String out;
 // Every possible byte, including NUL and complete AT response tokens.
 for(int i=0;i<4096;++i)modemSerial.payload+=static_cast<char>(i%256);
 modemSerial.payload.replace(100,24,"\r\nOK\r\nERROR\r\n+HTTPREAD: 0");
 const auto expected=modemSerial.payload;
 assert(modem.readHttpBytes(0,expected.size(),out));
 assert(out==expected);assert(modemSerial.offsets.size()==(expected.size()+1023)/1024);
 reset();assert(modem.readHttpBytes(1024,2048,out));assert(out==expected.substr(1024,2048));
 for(int failure=0;failure<3;++failure){
   reset();
   if(failure==0)modemSerial.badLength=true;
   if(failure==1)modemSerial.truncated=true;
   if(failure==2)modemSerial.missingTrailer=true;
   assert(!modem.readHttpBytes(0,1024,out));
 }
 std::cout<<"PASS: production LTE binary reader; exact ranges, chunk boundaries, NUL/AT-like payloads, malformed lengths, truncated reads and missing trailers\n";
}
'''
with tempfile.TemporaryDirectory(prefix='checkit-ota-modem-', dir='/private/tmp') as temp:
    folder = Path(temp)
    cpp = folder/'cases.cpp'
    cpp.write_text(harness+method+cases)
    subprocess.run(['c++', '-std=c++17', '-Wall', '-Wextra', '-Werror', str(cpp), '-o', str(folder/'checks')], check=True)
    subprocess.run([str(folder/'checks')], check=True)
