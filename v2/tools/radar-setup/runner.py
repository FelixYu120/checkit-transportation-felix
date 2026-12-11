"""CheckIt radar bench runner (leave this window open).
- Logs every /dev/cu.usbmodem* serial port to logs/serial.log (+ one file per port).
- Runs queued jobs: jobs/NN_name.sh -> output in jobs/NN_name.sh.log, exit code in .done.
- hold.txt containing 1 releases all serial ports (used while flashing).
- cmd.txt lines: "<port-suffix>|<text>" or "<text>" (all ports); "!reset" pulses RTS."""
import glob, os, subprocess, threading, time, datetime
import serial
BASE = os.path.dirname(os.path.abspath(__file__))
J, L = os.path.join(BASE, "jobs"), os.path.join(BASE, "logs")
HOLD, CMD = os.path.join(BASE, "hold.txt"), os.path.join(BASE, "cmd.txt")
lock = threading.Lock()
def log(name, s, echo=True):
    line = f"{datetime.datetime.now():%m-%d %H:%M:%S} {s}"
    with lock:
        if echo: print(line, flush=True)
        for fn in ("serial.log", name):
            with open(os.path.join(L, fn), "a") as f: f.write(line + "\n")
def read(p):
    try:
        with open(p) as f: return f.read()
    except FileNotFoundError: return ""
def serial_loop():
    ports = {}
    bufs = {}
    while True:
        held = read(HOLD).strip() == "1"
        if held and ports:
            for p, s in ports.items():
                s.close(); log("runner.log", f"-- released {p} (hold)")
            ports.clear()
        if not held:
            for p in sorted(set(glob.glob("/dev/cu.usbmodem*") + glob.glob("/dev/cu.usbserial*") + glob.glob("/dev/cu.SLAB_USBtoUART*") + glob.glob("/dev/cu.wchusbserial*"))):
                if p in ports: continue
                try:
                    ports[p] = serial.Serial(p, 115200, timeout=0); bufs[p] = b""
                    log("runner.log", f"-- connected {p}")
                except Exception as e:
                    pass
        cmds = [c for c in read(CMD).splitlines() if c.strip()]
        if cmds: open(CMD, "w").close()
        for c in cmds:
            target, _, text = c.rpartition("|")
            for p, s in ports.items():
                if target and not p.endswith(target): continue
                tag = os.path.basename(p)
                try:
                    if text == "!reset":
                        s.setDTR(False); s.setRTS(True); time.sleep(0.2); s.setRTS(False)
                    else:
                        s.write(text.encode() + b"\n")
                    log(f"serial_{tag}.log", f"[{tag}] >> {text}")
                except Exception as e:
                    log("runner.log", f"[{tag}] write failed {e}")
        for p in list(ports):
            tag = os.path.basename(p)
            try:
                chunk = ports[p].read(4096)
            except Exception as e:
                log("runner.log", f"-- {p} closed ({e.__class__.__name__})")
                try: ports[p].close()
                except Exception: pass
                del ports[p]; continue
            if chunk:
                bufs[p] += chunk
                while b"\n" in bufs[p]:
                    line, bufs[p] = bufs[p].split(b"\n", 1)
                    log(f"serial_{tag}.log", f"[{tag}] " + line.decode("utf-8", "replace").rstrip("\r"), echo=False)
        time.sleep(0.05)
def job_loop():
    while True:
        for job in sorted(glob.glob(os.path.join(J, "*.sh"))):
            if os.path.exists(job + ".done"): continue
            name = os.path.basename(job)
            log("runner.log", f"== job start {name}")
            with open(job + ".log", "w") as out:
                rc = subprocess.call(["/bin/bash", job], cwd=BASE, stdout=out, stderr=subprocess.STDOUT)
            with open(job + ".done", "w") as f: f.write(str(rc))
            log("runner.log", f"== job end {name} rc={rc}")
        time.sleep(1)
log("runner.log", "== runner started")
threading.Thread(target=serial_loop, daemon=True).start()
job_loop()
