// T-SIM7670G-S3 bench: radar (RX16/TX15), Lonely Binary display (38/39/40), SIM7670G modem bring-up.
#include <Arduino.h>
static int RADAR_RX = 16, RADAR_TX = 15;
static const int DISP_DATA = 38, DISP_LATCH = 39, DISP_CLOCK = 40;
static const int MODEM_TX = 11, MODEM_RX = 10, MODEM_PWRKEY = 18, MODEM_RESET = 17, MODEM_DTR = 9;
HardwareSerial radar(2);
HardwareSerial modem(1);
static uint32_t radarBytes = 0, radarHeaders = 0;
static uint8_t hdr[4];
static bool radarLocked = false; static uint32_t radarTryStart = 0;
void radarAutoDetect() {
  if (radarLocked) return;
  if (radarHeaders >= 2) { radarLocked = true; Serial.printf("[RADAR] LOCKED: radar TX wire is on GPIO%d (RX pin), board TX on GPIO%d\n", RADAR_RX, RADAR_TX); return; }
  if (millis() - radarTryStart > 6000) {
    radar.end(); int t = RADAR_RX; RADAR_RX = RADAR_TX; RADAR_TX = t;
    radar.begin(115200, SERIAL_8N1, RADAR_RX, RADAR_TX); radarBytes = 0; radarHeaders = 0; radarTryStart = millis();
    Serial.printf("[RADAR] trying RX=GPIO%d TX=GPIO%d\n", RADAR_RX, RADAR_TX);
  }
}

void sendByte(uint8_t p) { for (int b = 7; b >= 0; --b) { digitalWrite(DISP_CLOCK, LOW); digitalWrite(DISP_DATA, (p >> b) & 1); delayMicroseconds(10); digitalWrite(DISP_CLOCK, HIGH); delayMicroseconds(10); } digitalWrite(DISP_CLOCK, LOW); }
void writeChain(uint8_t far, uint8_t near) { digitalWrite(DISP_LATCH, LOW); sendByte(far); sendByte(near); digitalWrite(DISP_LATCH, HIGH); delayMicroseconds(10); digitalWrite(DISP_LATCH, LOW); }
struct Step { const char *label; uint8_t far, near; uint16_t ms; };
static const Step steps[] = {{"BLANK",0,0,3000},{"#1=8",0,0x7F,3000},{"BLANK",0,0,1000},{"#2=8",0x7F,0,3000},{"88",0x7F,0x7F,3000},
  {"66",0x7D,0x7D,300},{"BLANK",0,0,300},{"66",0x7D,0x7D,300},{"BLANK",0,0,300},{"66",0x7D,0x7D,300},{"BLANK",0,0,300},{"66",0x7D,0x7D,300},{"BLANK",0,0,300},{"66",0x7D,0x7D,300},{"BLANK",0,0,3000}};
static size_t stepIdx = 0; static uint32_t stepStart = 0, lastDispWrite = 0;

void pumpRadar() { while (radar.available()) { uint8_t c = radar.read(); ++radarBytes; hdr[0]=hdr[1]; hdr[1]=hdr[2]; hdr[2]=hdr[3]; hdr[3]=c; if (hdr[0]==0xF4&&hdr[1]==0xF3&&hdr[2]==0xF2&&hdr[3]==0xF1) ++radarHeaders; } }

String modemCmd(const String &cmd, uint32_t timeoutMs = 3000, const char *until = "OK") {
  while (modem.available()) modem.read();
  modem.print(cmd); modem.print("\r\n");
  String resp; uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs) { pumpRadar(); while (modem.available()) resp += (char)modem.read();
    if (resp.indexOf(until) >= 0 || resp.indexOf("ERROR") >= 0) { delay(30); while (modem.available()) resp += (char)modem.read(); break; } delay(5); }
  resp.trim(); resp.replace("\r", ""); resp.replace("\n", " | ");
  Serial.printf("[MODEM] %s -> %s\n", cmd.c_str(), resp.length() ? resp.c_str() : "(no reply)");
  return resp;
}

bool modemAlive() { for (int i = 0; i < 3; ++i) if (modemCmd("AT", 1000).indexOf("OK") >= 0) return true; return false; }

void modemBringUp() {
  pinMode(MODEM_RESET, OUTPUT); digitalWrite(MODEM_RESET, HIGH);
  pinMode(MODEM_DTR, OUTPUT); digitalWrite(MODEM_DTR, LOW);
  pinMode(MODEM_PWRKEY, OUTPUT); digitalWrite(MODEM_PWRKEY, LOW);
  modem.begin(115200, SERIAL_8N1, MODEM_RX, MODEM_TX);
  if (!modemAlive()) {
    Serial.println("[MODEM] no AT reply; pulsing PWRKEY");
    digitalWrite(MODEM_PWRKEY, HIGH); delay(100); digitalWrite(MODEM_PWRKEY, LOW);
    for (int i = 0; i < 20 && !modemAlive(); ++i) delay(1000);
  }
  modemCmd("ATE0"); modemCmd("ATI"); modemCmd("AT+CPIN?"); modemCmd("AT+CICCID");
  modemCmd("AT+CSQ"); modemCmd("AT+CEREG?"); modemCmd("AT+COPS?", 10000); modemCmd("AT+CGDCONT?"); modemCmd("AT+CGPADDR");
}

void modemHttpsTest() {
  modemCmd("AT+HTTPTERM", 2000);
  modemCmd("AT+HTTPINIT", 5000);
  modemCmd("AT+HTTPPARA=\"URL\",\"https://tosyjcgpvmjlwubdarxl.supabase.co/rest/v1/\"");
  String r = modemCmd("AT+HTTPACTION=0", 30000, "+HTTPACTION:");
  if (r.indexOf("+HTTPACTION:") < 0) { delay(15000); while (modem.available()) Serial.write(modem.read()); }
  modemCmd("AT+HTTPTERM", 2000);
}

void setup() {
  Serial.begin(115200); delay(1500);
  Serial.println("[BENCH] T-SIM7670G-S3 bench: radar RX16/TX15, display D38/L39/C40, modem TX11/RX10/PWRKEY18/RST17");
  pinMode(DISP_DATA, OUTPUT); pinMode(DISP_LATCH, OUTPUT); pinMode(DISP_CLOCK, OUTPUT); writeChain(0, 0);
  radar.begin(115200, SERIAL_8N1, RADAR_RX, RADAR_TX);
  modemBringUp();
  modemHttpsTest();
  stepStart = millis();
}

void loop() {
  pumpRadar(); radarAutoDetect();
  static uint32_t lastReport = 0, lastModem = 0;
  uint32_t now = millis();
  if (now - lastDispWrite >= 100) { lastDispWrite = now; writeChain(steps[stepIdx].far, steps[stepIdx].near); }
  if (now - stepStart >= steps[stepIdx].ms) { stepIdx = (stepIdx + 1) % (sizeof(steps)/sizeof(steps[0])); stepStart = now; Serial.printf("[DISPLAY] %s\n", steps[stepIdx].label); }
  if (now - lastReport >= 5000) { lastReport = now; Serial.printf("[RADAR] bytes=%lu frame_headers=%lu\n", (unsigned long)radarBytes, (unsigned long)radarHeaders); }
  if (now - lastModem >= 30000) { lastModem = now; modemCmd("AT+CSQ"); modemCmd("AT+CEREG?"); }
  // Raw AT passthrough: lines typed on USB serial starting with AT go to the modem.
  static String line;
  while (Serial.available()) { char c = Serial.read(); if (c == '\n' || c == '\r') { line.trim(); if (line.startsWith("AT")) modemCmd(line, 15000); else if (line == "HTTPS") modemHttpsTest(); line = ""; } else line += c; }
}
