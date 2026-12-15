#!/usr/bin/env python3
"""Verify the production H606 heartbeat touches only the PMU LED register."""
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[1]
arduino = r'''
#pragma once
#include <cstdint>
#include <cstdio>
#include <string>
inline uint32_t clockMs=0;
inline uint32_t millis(){return clockMs;}
struct SerialMock {
 std::string log;
 void println(const char*s){log+=s;log+='\n';}
 template<class...T> void printf(const char*format,T...args){char b[256];snprintf(b,sizeof(b),format,args...);log+=b;}
};
inline SerialMock Serial;
'''
wire = r'''
#pragma once
#include <cstdint>
#include <vector>
#include <cassert>
struct State {
 uint8_t registers[256]{};
 bool busFailure=false,readFailure=false,writeFailure=false,readbackFailure=false;
 std::vector<uint8_t> tx;
 std::vector<std::pair<uint8_t,uint8_t>> writes;
 uint8_t selected=0;
 State(){registers[0]=0x20;registers[3]=0x4a;registers[0x69]=0xc8;}
};
inline State wireState;
struct TwoWire {
 explicit TwoWire(int bus){assert(bus==1);}
 bool begin(int sda,int scl,int freq){assert(sda==15&&scl==7&&freq==100000);return !wireState.busFailure;}
 void end(){}
 void setTimeOut(int n){assert(n==20);}
 void beginTransmission(uint8_t address){assert(address==0x34);wireState.tx.clear();}
 void write(uint8_t b){wireState.tx.push_back(b);}
 int endTransmission(bool=true){
  if(wireState.writeFailure)return 4;
  assert(wireState.tx.size()==1||wireState.tx.size()==2);
  wireState.selected=wireState.tx[0];
  if(wireState.tx.size()==2){
   wireState.writes.emplace_back(wireState.selected,wireState.tx[1]);
   wireState.registers[wireState.selected]=wireState.tx[1]^(wireState.readbackFailure?1:0);
  }
  return 0;
 }
 int requestFrom(uint8_t address,uint8_t count){assert(address==0x34&&count==1);return wireState.readFailure?0:1;}
 uint8_t read(){return wireState.registers[wireState.selected];}
};
'''
cases = r'''
#include "BoardStatusLed.h"
#include "Wire.h"
#include <cassert>
#include <iostream>
using namespace CheckIt;
void reset(){wireState=State{};Serial.log.clear();clockMs=0;}
int main(){
 reset();BoardStatusLed led;assert(led.begin());
 assert(wireState.writes.size()==1&&wireState.registers[0x69]==0xfd);
 led.update(99);assert(wireState.writes.size()==1);
 led.update(100);assert(wireState.writes.size()==2&&wireState.registers[0x69]==0xcd);
 led.update(4999);assert(wireState.writes.size()==2);
 led.update(5000);assert(wireState.writes.size()==3&&wireState.registers[0x69]==0xfd);
 led.update(5099);assert(wireState.writes.size()==3);
 led.update(5100);assert(wireState.writes.size()==4&&wireState.registers[0x69]==0xcd);
 led.update(9999);assert(wireState.writes.size()==4);
 led.update(10000);assert(wireState.writes.size()==5&&wireState.registers[0x69]==0xfd);
 assert(Serial.log.find("heartbeat verified")!=std::string::npos);
 for(uint32_t t=10001;t<=20000;++t){clockMs=t;led.update(t);}
 for(const auto&write:wireState.writes){assert(write.first==0x69);assert((write.second&0xc8)==0xc8);}
 wireState.writeFailure=true;led.update(20100);assert(Serial.log.find("retrying in 2 seconds")!=std::string::npos);
 auto count=wireState.writes.size();led.update(21000);assert(count==wireState.writes.size());
 wireState.writeFailure=false;clockMs=22099;led.update(clockMs);assert(count==wireState.writes.size());
 clockMs=22100;led.update(clockMs);assert(wireState.writes.size()==count+1);
 assert(wireState.registers[0x69]==0xfd);
 assert(Serial.log.find("heartbeat restored after PMU retry")!=std::string::npos);
 led.update(22199);assert(wireState.registers[0x69]==0xfd);
 led.update(22200);assert(wireState.registers[0x69]==0xcd);
 for(int failure=0;failure<4;++failure){
  reset();BoardStatusLed broken;
  if(failure==0)wireState.registers[3]=0;
  if(failure==1)wireState.busFailure=true;
  if(failure==2)wireState.readFailure=true;
  if(failure==3)wireState.readbackFailure=true;
  assert(!broken.begin());auto writes=wireState.writes.size();broken.update(1000);assert(writes==wireState.writes.size());
  if(failure<3)assert(writes==0);
  wireState.busFailure=wireState.readFailure=wireState.readbackFailure=false;wireState.registers[3]=0x4a;
  clockMs=2000;broken.update(clockMs);assert(wireState.registers[0x69]==0xfd);
  assert(Serial.log.find("heartbeat restored after PMU retry")!=std::string::npos);
 }
 reset();clockMs=UINT32_MAX-49;BoardStatusLed wrapped;assert(wrapped.begin());
 wrapped.update(49);assert(wireState.writes.size()==1);
 wrapped.update(50);assert(wireState.writes.size()==2);
 wrapped.update(4949);assert(wireState.writes.size()==2);
 wrapped.update(4950);assert(wireState.writes.size()==3);
 reset();BoardStatusLed duty;assert(duty.begin());unsigned litMs=0;
 for(uint32_t t=0;t<50000;++t){clockMs=t;duty.update(t);if(wireState.registers[0x69]&0x30)++litMs;}
 assert(litMs==1000); // 100 ms in each 5000 ms period: nominal 2% duty cycle.
 std::cout<<"PASS: H606 LED identity/register preservation, 100 ms pulses every 5 seconds, 2% nominal duty, timer rollover and I2C recovery\n";
}
'''
with tempfile.TemporaryDirectory(prefix='checkit-board-led-test-', dir='/private/tmp') as temp:
    folder = Path(temp)
    (folder/'Arduino.h').write_text(arduino)
    (folder/'Wire.h').write_text(wire)
    (folder/'cases.cpp').write_text(cases)
    library = root/'lib/BoardStatusLed'
    command = ['c++', '-std=c++17', '-Wall', '-Wextra', '-Werror', '-DCHECKIT_BOARD_AXP2101_LED=1', '-I', str(folder), '-I', str(library), '-I', str(root/'lib/CheckItConfig'), str(library/'BoardStatusLed.cpp'), str(folder/'cases.cpp'), '-o', str(folder/'checks')]
    subprocess.run(command, check=True)
    subprocess.run([str(folder/'checks')], check=True)
    (folder/'disabled.cpp').write_text('''
#include "BoardStatusLed.h"
#include <cassert>
int main(){CheckIt::BoardStatusLed led;assert(!led.begin());led.update(1000);assert(Serial.log.empty());}
''')
    disabled = [item.replace('-DCHECKIT_BOARD_AXP2101_LED=1', '-DCHECKIT_BOARD_AXP2101_LED=0')
                .replace(str(folder/'cases.cpp'), str(folder/'disabled.cpp')) for item in command]
    subprocess.run(disabled, check=True)
    subprocess.run([str(folder/'checks')], check=True)
    print('PASS: other board targets leave the PMU LED and I2C bus untouched')
