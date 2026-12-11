"""Mac-side CheckIt radar setup (same protocol as the Field Teams app).
  scan                      list CheckIt-Setup-* radars advertising setup
  provision --name N --sensor-id S --device-name D [--lat --lon --heading --limit --too-fast --mode]
Secrets (PIN, Wi-Fi, Supabase) are read from the firmware CheckItSecrets.h and never printed."""
import argparse, asyncio, json, os, re, secrets, sys, time
from bleak import BleakClient, BleakScanner
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey, X25519PublicKey
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes

SECRETS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..",
    "checkit-transportation-felix", "v2", "firmware", "include", "CheckItSecrets.h")
SERVICE = "c17a5052-4f56-4953-494f-4e0100000001"
DESC_USER = "00002901-0000-1000-8000-00805f9b34fb"

def load_secrets():
    text = open(SECRETS).read()
    def get(name):
        m = re.search(r'#define\s+' + name + r'\s+(?:"((?:[^"\\]|\\.)*)"|(\d+)\w*)', text)
        if not m: raise SystemExit(f"{name} missing from CheckItSecrets.h")
        return m.group(1) if m.group(1) is not None else m.group(2)
    return {k: get(k) for k in ("CHECKIT_WIFI_SSID", "CHECKIT_WIFI_PASSWORD", "CHECKIT_SUPABASE_URL",
                                "CHECKIT_SUPABASE_PUBLISHABLE_KEY", "CHECKIT_BLE_SETUP_PIN")}

# --- minimal protobuf ---
def varint(n):
    out = b""
    while True:
        b = n & 0x7F; n >>= 7
        out += bytes([b | (0x80 if n else 0)])
        if not n: return out
def fv(num, v): return varint(num << 3) + varint(v)
def fb(num, b): return varint((num << 3) | 2) + varint(len(b)) + b
def parse(buf):
    out, i = {}, 0
    while i < len(buf):
        key, i = _rv(buf, i); num, wt = key >> 3, key & 7
        if wt == 0: v, i = _rv(buf, i)
        elif wt == 2:
            ln, i = _rv(buf, i); v = buf[i:i+ln]; i += ln
        elif wt == 5: v = buf[i:i+4]; i += 4
        elif wt == 1: v = buf[i:i+8]; i += 8
        else: raise ValueError("bad wire type")
        out.setdefault(num, []).append(v)
    return out
def _rv(b, i):
    s = n = 0
    while True:
        c = b[i]; i += 1; n |= (c & 0x7F) << s; s += 7
        if not c & 0x80: return n, i
def g(d, k, default=None): return d.get(k, [default])[0]

class Session:
    def __init__(self, client, chars):
        self.c, self.ch, self.cipher = client, chars, None
    async def xfer(self, ep, data):
        await self.c.write_gatt_char(self.ch[ep], data, response=True)
        return bytes(await self.c.read_gatt_char(self.ch[ep]))
    async def handshake(self, pop):
        priv = X25519PrivateKey.generate()
        pub = priv.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
        r = parse(await self.xfer("prov-session", fv(2, 1) + fb(11, fv(1, 0) + fb(20, fb(1, pub)))))
        sr0 = parse(g(parse(g(r, 11, b"")), 21, b""))
        if g(sr0, 1, 0) != 0: raise RuntimeError(f"session step 0 status {g(sr0,1)}")
        dpub, drand = g(sr0, 2), g(sr0, 3)
        shared = priv.exchange(X25519PublicKey.from_public_bytes(dpub))
        h = hashes.Hash(hashes.SHA256()); h.update(pop.encode()); popd = h.finalize()
        key = bytes(a ^ b for a, b in zip(shared, popd))
        self.cipher = Cipher(algorithms.AES(key), modes.CTR(drand)).encryptor()
        verify = self.cipher.update(dpub)
        r = parse(await self.xfer("prov-session", fv(2, 1) + fb(11, fv(1, 2) + fb(22, fb(2, verify)))))
        sr1 = parse(g(parse(g(r, 11, b"")), 23, b""))
        if g(sr1, 1, 0) != 0: raise RuntimeError(f"session step 1 status {g(sr1,1)} (wrong PIN?)")
        if self.cipher.update(g(sr1, 3, b"")) != pub: raise RuntimeError("device verification failed (wrong PIN?)")
    async def secure(self, ep, data):
        return self.cipher.update(await self.xfer(ep, self.cipher.update(data)))

def packets(config):
    payload, tid, parts, part = json.dumps(config, separators=(",", ":")), secrets.token_hex(6), [], ""
    for ch in payload:
        cand = json.dumps({"transferId": tid, "index": 63, "total": 64, "data": part + ch}, separators=(",", ":"))
        if len(cand.encode()) > 200: parts.append(part); part = ch
        else: part += ch
    if part: parts.append(part)
    return [json.dumps({"transferId": tid, "index": i, "total": len(parts), "data": p}, separators=(",", ":"))
            for i, p in enumerate(parts)]

STA = {0: "connected", 1: "connecting", 2: "disconnected", 3: "connection_failed"}
FAIL = {0: "auth_error (wrong Wi-Fi password)", 1: "network_not_found (hotspot off / not 2.4 GHz)"}

async def scan(seconds=8):
    found = {}
    def cb(d, adv):
        name = adv.local_name or d.name or ""
        if name.lower().startswith("checkit-setup"): found[d.address] = (name, adv.rssi)
    async with BleakScanner(cb): await asyncio.sleep(seconds)
    for addr, (name, rssi) in sorted(found.items(), key=lambda x: -x[1][1]):
        print(f"FOUND {name} rssi={rssi} id={addr}")
    if not found: print("FOUND none - no radar is advertising setup")
    return found

async def provision(a):
    s = load_secrets()
    print(f"[setup] looking for {a.name} ...")
    dev = await BleakScanner.find_device_by_filter(
        lambda d, adv: (adv.local_name or d.name or "").lower() == a.name.lower(), timeout=20)
    if not dev: raise SystemExit(f"[setup] {a.name} not found - is it advertising setup?")
    async with BleakClient(dev, timeout=30) as c:
        chars = {}
        for svc in c.services:
            for ch in svc.characteristics:
                for d in ch.descriptors:
                    if d.uuid.lower() == DESC_USER:
                        try: chars[bytes(await c.read_gatt_descriptor(d.handle)).decode().strip("\x00")] = ch
                        except Exception as e: print(f"[setup] descriptor read failed: {e}")
        print(f"[setup] endpoints: {sorted(chars)}")
        for need in ("prov-session", "prov-config", "checkit-config"):
            if need not in chars: raise SystemExit(f"[setup] endpoint {need} missing - firmware is not the radar_node setup build")
        if "proto-ver" in chars:
            try:
                await c.write_gatt_char(chars["proto-ver"], b"---", response=True)
                print("[setup] proto-ver " + bytes(await c.read_gatt_char(chars["proto-ver"])).decode(errors="replace"))
            except Exception as e: print(f"[setup] proto-ver unreadable ({e})")
        sess = Session(c, chars)
        await sess.handshake(s["CHECKIT_BLE_SETUP_PIN"])
        print("[setup] secure session established (PIN accepted)")
        config = {"schemaVersion": 2, "operatingMode": a.mode, "deviceName": a.device_name, "sensorId": a.sensor_id,
                  "supabaseUrl": s["CHECKIT_SUPABASE_URL"], "supabaseKey": s["CHECKIT_SUPABASE_PUBLISHABLE_KEY"],
                  "speedLimitKmh": a.limit, "dangerSpeedKmh": a.limit, "emergencySpeedKmh": a.too_fast,
                  "latitude": a.lat, "longitude": a.lon, "headingDegrees": a.heading}
        pk = packets(config)
        for i, p in enumerate(pk):
            resp = (await sess.secure("checkit-config", p.encode())).decode(errors="replace")
            print(f"[setup] config packet {i+1}/{len(pk)} -> {resp}")
            if '"ok":true' not in resp: raise SystemExit("[setup] radar rejected configuration")
        ssid = a.ssid or s["CHECKIT_WIFI_SSID"]
        if a.open_network: password = ""
        elif a.ssid and a.ssid != s["CHECKIT_WIFI_SSID"]: password = os.environ.get("RADAR_WIFI_PASSWORD", "")
        else: password = s["CHECKIT_WIFI_PASSWORD"]
        r = parse(await sess.secure("prov-config", fv(1, 2) + fb(12, fb(1, ssid.encode()) + (fb(2, password.encode()) if password else b""))))
        print(f"[setup] Wi-Fi credentials for '{ssid}' sent, status={g(parse(g(r,13,b'')),1,0)}")
        r = parse(await sess.secure("prov-config", fv(1, 4) + fb(14, b"")))
        print(f"[setup] apply requested, status={g(parse(g(r,15,b'')),1,0)}")
        for _ in range(45):
            await asyncio.sleep(1)
            try: r = parse(await sess.secure("prov-config", fv(1, 0) + fb(10, b"")))
            except Exception as e:
                print(f"[setup] radar closed Bluetooth ({e.__class__.__name__}) - expected after commit/restart"); break
            st = parse(g(r, 11, b"")); state = g(st, 2, 0)
            print(f"[setup] wifi state: {STA.get(state, state)}" + (f" reason={FAIL.get(g(st,10,0), g(st,10,0))}" if state == 3 else ""))
            if state == 0: print("[setup] RESULT ok: Wi-Fi joined; radar commits and restarts in a few seconds"); return
            if state == 3: raise SystemExit("[setup] RESULT failed: Wi-Fi connection failed")
        print("[setup] RESULT unknown: check serial log for '[SETUP] secure configuration committed'")

def main():
    ap = argparse.ArgumentParser(); sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("scan")
    p = sub.add_parser("provision")
    p.add_argument("--name", required=True); p.add_argument("--sensor-id", required=True)
    p.add_argument("--device-name", required=True); p.add_argument("--ssid")
    p.add_argument("--open-network", action="store_true", help="join an open network (e.g. UCSD-GUEST) with no password")
    p.add_argument("--mode", default="radar_warning", choices=["radar_warning", "roadside_observation", "flashing_warning"])
    p.add_argument("--lat", type=float, default=32.8707829); p.add_argument("--lon", type=float, default=-117.2177438)
    p.add_argument("--heading", type=float, default=0.0)
    p.add_argument("--limit", type=int, default=15); p.add_argument("--too-fast", type=int, default=25)
    a = ap.parse_args()
    asyncio.run(scan() if a.cmd == "scan" else provision(a))
if __name__ == "__main__": main()
