#include "ModemLink.h"

#include <sys/time.h>
#include <time.h>

#ifndef CHECKIT_MODEM_TX_PIN
#define CHECKIT_MODEM_TX_PIN 11
#endif
#ifndef CHECKIT_MODEM_RX_PIN
#define CHECKIT_MODEM_RX_PIN 10
#endif
#ifndef CHECKIT_MODEM_PWRKEY_PIN
#define CHECKIT_MODEM_PWRKEY_PIN 18
#endif
#ifndef CHECKIT_MODEM_RESET_PIN
#define CHECKIT_MODEM_RESET_PIN 17
#endif
#ifndef CHECKIT_MODEM_DTR_PIN
#define CHECKIT_MODEM_DTR_PIN 9
#endif

namespace CheckIt {

namespace {
HardwareSerial modemSerial(1);
const char kCaFile[] = "checkit_ca.pem";

// Escape a header block for AT+HTTPPARA="USERDATA": real CR/LF become the
// literal \r\n sequence SIMCom expects; quotes are not allowed.
String escapeUserData(const String &headers) {
  String out;
  out.reserve(headers.length() + 16);
  for (size_t i = 0; i < headers.length(); ++i) {
    const char c = headers[i];
    if (c == '\r') {
      out += "\\r";
    } else if (c == '\n') {
      out += "\\n";
    } else if (c != '"') {
      out += c;
    }
  }
  return out;
}

int daysFromCivil(int y, unsigned m, unsigned d) {
  y -= m <= 2;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + static_cast<int>(doe) - 719468;
}
}  // namespace

ModemLink &modemLink() {
  static ModemLink link;
  return link;
}

String ModemLink::cmd(const String &c, uint32_t timeoutMs,
                      const char *until) {
  while (modemSerial.available()) modemSerial.read();
  modemSerial.print(c);
  modemSerial.print("\r\n");
  String resp;
  const uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs) {
    while (modemSerial.available()) resp += static_cast<char>(modemSerial.read());
    if (resp.indexOf(until) >= 0 || resp.indexOf("ERROR") >= 0) {
      delay(20);
      while (modemSerial.available()) resp += static_cast<char>(modemSerial.read());
      break;
    }
    delay(5);
  }
  return resp;
}

bool ModemLink::waitFor(const char *token, uint32_t timeoutMs,
                        String *captured) {
  String buf;
  const uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs) {
    while (modemSerial.available()) buf += static_cast<char>(modemSerial.read());
    const int at = buf.indexOf(token);
    if (at >= 0) {
      // Capture through end of that line.
      const uint32_t t1 = millis();
      while (buf.indexOf('\n', at) < 0 && millis() - t1 < 500) {
        while (modemSerial.available()) buf += static_cast<char>(modemSerial.read());
        delay(2);
      }
      if (captured) *captured = buf.substring(at);
      return true;
    }
    delay(10);
  }
  if (captured) *captured = buf;
  return false;
}

bool ModemLink::ensureReady() {
  if (!begun_) {
    pinMode(CHECKIT_MODEM_RESET_PIN, OUTPUT);
    digitalWrite(CHECKIT_MODEM_RESET_PIN, HIGH);
    pinMode(CHECKIT_MODEM_DTR_PIN, OUTPUT);
    digitalWrite(CHECKIT_MODEM_DTR_PIN, LOW);
    pinMode(CHECKIT_MODEM_PWRKEY_PIN, OUTPUT);
    digitalWrite(CHECKIT_MODEM_PWRKEY_PIN, LOW);
    modemSerial.setRxBufferSize(4096);
    modemSerial.begin(115200, SERIAL_8N1, CHECKIT_MODEM_RX_PIN,
                      CHECKIT_MODEM_TX_PIN);
    begun_ = true;
  }
  if (configured_) return true;

  bool alive = false;
  for (int i = 0; i < 3 && !alive; ++i) alive = cmd("AT", 1000).indexOf("OK") >= 0;
  if (!alive) {
    Serial.println("[MODEM] no reply; pressing power key");
    digitalWrite(CHECKIT_MODEM_PWRKEY_PIN, HIGH);
    delay(100);
    digitalWrite(CHECKIT_MODEM_PWRKEY_PIN, LOW);
    for (int i = 0; i < 25 && !alive; ++i) {
      delay(1000);
      alive = cmd("AT", 1000).indexOf("OK") >= 0;
    }
  }
  if (!alive) {
    Serial.println("[MODEM] not responding");
    return false;
  }
  cmd("ATE0");
  cmd("AT+CMEE=2");
  cmd("AT+CTZU=0");  // network time zones are unreliable; use NTP in UTC
  Serial.println("[MODEM] ready");
  configured_ = true;
  return true;
}

int ModemLink::signalQuality() {
  const String r = cmd("AT+CSQ");
  const int at = r.indexOf("+CSQ:");
  if (at < 0) return 99;
  return r.substring(at + 5).toInt();
}

bool ModemLink::linkUp() {
  if (!ensureReady()) return false;
  const uint32_t now = millis();
  if (lastLinkCheckMs_ != 0 && now - lastLinkCheckMs_ < 15000) return lastLink_;
  lastLinkCheckMs_ = now;
  const String reg = cmd("AT+CEREG?");
  const bool registered =
      reg.indexOf(",1") >= 0 || reg.indexOf(",5") >= 0;
  bool hasIp = false;
  if (registered) {
    const String ip = cmd("AT+CGPADDR=1");
    const int at = ip.indexOf("+CGPADDR: 1,");
    hasIp = at >= 0 && ip.substring(at + 12).indexOf('.') > 0;
    if (!hasIp) cmd("AT+CGACT=1,1", 15000);
  }
  if (registered && hasIp != lastLink_) {
    Serial.printf("[MODEM] LTE link %s (CSQ %d)\n",
                  hasIp ? "up" : "waiting for data", signalQuality());
  }
  lastLink_ = registered && hasIp;
  return lastLink_;
}

bool ModemLink::syncTime() {
  // Take UTC from the Date header of a certificate-verified HTTPS reply.
  if (!linkUp() || !configureTls()) return false;
  cmd("AT+HTTPTERM", 2000);
  if (cmd("AT+HTTPINIT", 5000).indexOf("OK") < 0) return false;
  bool ok = false;
  do {
    if (timeUrl_.length() == 0) break;
    cmd("AT+HTTPPARA=\"URL\",\"" + timeUrl_ + "\"");
    cmd("AT+HTTPPARA=\"SSLCFG\",0");
    while (modemSerial.available()) modemSerial.read();
    modemSerial.print("AT+HTTPACTION=2\r\n");  // HEAD
    String line;
    if (!waitFor("+HTTPACTION:", 60000, &line)) break;
    const String head = cmd("AT+HTTPHEAD", 5000, "\r\n\r\nOK");
    const int d = head.indexOf("Date: ");
    if (d < 0) { Serial.println("[MODEM] no Date header"); break; }
    // Date: Thu, 10 Dec 2026 08:54:59 GMT
    const String v = head.substring(d + 6, d + 6 + 29);
    static const char *kMon = "JanFebMarAprMayJunJulAugSepOctNovDec";
    const int day = v.substring(5, 7).toInt();
    const char *mp = strstr(kMon, v.substring(8, 11).c_str());
    const int year = v.substring(12, 16).toInt();
    const int hh = v.substring(17, 19).toInt();
    const int mi = v.substring(20, 22).toInt();
    const int ss = v.substring(23, 25).toInt();
    if (mp == nullptr || year < 2024 || day < 1) break;
    const int mon = static_cast<int>((mp - kMon) / 3) + 1;
    struct timeval tv {};
    tv.tv_sec = static_cast<time_t>(static_cast<int64_t>(daysFromCivil(year, mon, day)) * 86400 +
                                    hh * 3600 + mi * 60 + ss);
    settimeofday(&tv, nullptr);
    if (!timeSynced_) {
      struct tm t {};
      time_t u = tv.tv_sec;
      gmtime_r(&u, &t);
      char buf[25];
      strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &t);
      Serial.printf("[MODEM] UTC synchronized from server: %s\n", buf);
    }
    timeSynced_ = true;
    ok = true;
  } while (false);
  cmd("AT+HTTPTERM", 2000);
  return ok;
}

bool ModemLink::configureTls() {
  if (tlsReady_) return true;
  cmd("AT+CSSLCFG=\"sslversion\",0,4");
  cmd("AT+CSSLCFG=\"enableSNI\",0,1");
  bool verify = false;
  if (caPem_ != nullptr) {
    const size_t len = strlen(caPem_);
    const String list = cmd("AT+CCERTLIST", 3000);
    bool present = list.indexOf(kCaFile) >= 0;
    if (!present) {
      modemSerial.printf("AT+CCERTDOWN=\"%s\",%u\r\n", kCaFile,
                         static_cast<unsigned>(len));
      if (waitFor(">", 5000, nullptr)) {
        modemSerial.write(reinterpret_cast<const uint8_t *>(caPem_), len);
        String r;
        present = waitFor("OK", 10000, &r);
      }
      Serial.printf("[MODEM] CA bundle upload %s\n", present ? "ok" : "FAILED");
    }
    if (present &&
        cmd(String("AT+CSSLCFG=\"cacert\",0,\"") + kCaFile + "\"").indexOf("OK") >= 0) {
      verify = cmd("AT+CSSLCFG=\"authmode\",0,1").indexOf("OK") >= 0;
    }
  }
  if (!verify) {
    // Never silently drop verification.
    Serial.println("[MODEM] TLS certificate verification unavailable; not uploading");
    return false;
  }
  Serial.println("[MODEM] TLS verifies the Supabase certificate");
  tlsReady_ = true;
  return true;
}

int ModemLink::httpsPost(const String &url, const String &headers,
                         const String &body, String *response) {
  if (!linkUp()) return -1;
  if (!configureTls()) return -2;
  cmd("AT+HTTPTERM", 2000);
  if (cmd("AT+HTTPINIT", 5000).indexOf("OK") < 0) return -3;
  int status = -4;
  do {
    if (cmd("AT+HTTPPARA=\"URL\",\"" + url + "\"").indexOf("OK") < 0) break;
    cmd("AT+HTTPPARA=\"CONTENT\",\"application/json\"");
    if (cmd("AT+HTTPPARA=\"USERDATA\",\"" + escapeUserData(headers) + "\"")
            .indexOf("OK") < 0) {
      Serial.println("[MODEM] header block rejected");
      status = -5;
      break;
    }
    cmd("AT+HTTPPARA=\"SSLCFG\",0");
    modemSerial.printf("AT+HTTPDATA=%u,20\r\n", static_cast<unsigned>(body.length()));
    if (!waitFor("DOWNLOAD", 5000, nullptr)) { status = -6; break; }
    modemSerial.write(reinterpret_cast<const uint8_t *>(body.c_str()), body.length());
    if (!waitFor("OK", 20000, nullptr)) { status = -7; break; }
    while (modemSerial.available()) modemSerial.read();
    modemSerial.print("AT+HTTPACTION=1\r\n");
    String line;
    if (!waitFor("+HTTPACTION:", 60000, &line)) { status = -8; break; }
    // +HTTPACTION: 1,<status>,<len>
    const int c1 = line.indexOf(',');
    const int c2 = line.indexOf(',', c1 + 1);
    status = line.substring(c1 + 1, c2).toInt();
    const int len = line.substring(c2 + 1).toInt();
    if (response && len > 0 && (status < 200 || status >= 300)) {
      const int want = len > 240 ? 240 : len;
      String r = cmd("AT+HTTPREAD=0," + String(want), 5000, "+HTTPREAD: 0");
      const int nl = r.indexOf('\n', r.indexOf("+HTTPREAD:"));
      *response = nl >= 0 ? r.substring(nl + 1, nl + 1 + want) : r;
    }
  } while (false);
  cmd("AT+HTTPTERM", 2000);
  return status;
}

}  // namespace CheckIt
