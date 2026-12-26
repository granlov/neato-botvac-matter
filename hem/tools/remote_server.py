"""Fjärrkontroll + live-karta för Neaton, som en liten lokal webbserver.

Öppna http://<din-dators-ip>:8080 i mobilen och styr roboten: kör, scanna
lasern och se rummet ritas upp live medan den rör sig. Servern pratar med
ESP32:n via dess befintliga ESPHome-endpoints (Seriekommando + Last reply),
så ingen ny firmware behövs. Pose räknas ut från hjulräknarna (odometri).

  # Testa helt utan robot (mot mock_esp.py):
  python3 mock_esp.py &                 # startar simulerad robot på :8123
  python3 remote_server.py --esp http://127.0.0.1:8123

  # Mot den riktiga roboten (OBS: detta KÖR roboten):
  python3 remote_server.py --esp http://192.168.2.119 --kor-pa-riktigt

Säkerhet: pekar man på den riktiga ESP:n utan --kor-pa-riktigt vägrar servern
att skicka körkommandon. Då kan man ändå se kartan men inte råka flytta roboten.
"""
import argparse
import json
import math
import os
import re
import time
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

WHEELBASE = 267.0  # mm, kalibrerad
HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "remote")

ESP = ""
ALLOW_DRIVE = False
# Riktig robot behöver tid på sig att svara; mock svarar direkt. REMOTE_FAST=1
# kortar väntetiderna för test mot mock_esp.py.
FAST = os.environ.get("REMOTE_FAST") == "1"
T_SCAN = 0.15 if FAST else 3.3
T_ODO = 0.1 if FAST else 0.9
T_CHG = 0.1 if FAST else 0.5

POSE = {"x": 0.0, "y": 0.0, "th": 0.0}   # mm, mm, radianer (medurs från +y)
LAST_ENC = {"l": None, "r": None}


def esp_send(cmd):
    u = ESP + "/text/" + urllib.parse.quote("Seriekommando (test)") + "/set?value=" + urllib.parse.quote(cmd)
    urllib.request.urlopen(urllib.request.Request(u, data=b"", method="POST"), timeout=5).read()


def _unescape(s):
    return s.replace("\\r", "\n").replace("\\n", "\n").replace('\\"', '"').replace("\\\\", "\\")


def esp_reply():
    u = ESP + "/text_sensor/" + urllib.parse.quote("Last reply")
    raw = urllib.request.urlopen(u, timeout=6).read().decode("utf-8", "replace")
    try:
        o = json.loads(raw)
        return o.get("state") or o.get("value") or ""
    except Exception:
        # ESP:ns webbserver kapar stora svar (~5 kB), så "state" kan saknas och
        # bara "value" (som kommer först) finns kvar — och nyrader kan vara
        # antingen råa eller escapade. Plocka value i första hand, tåla kap.
        for key in ('"value":"', '"state":"'):
            i = raw.find(key)
            if i < 0:
                continue
            frag = raw[i + len(key):]
            e = frag.find('","')
            if e >= 0:
                frag = frag[:e]
            else:
                e = frag.rfind('"}')
                if e >= 0:
                    frag = frag[:e]
            return _unescape(frag)
        return raw


def parse_encoders(text):
    l = r = None
    ml = re.search(r"LeftWheel_PositionInMM\s*[,:=]\s*(-?\d+)", text)
    mr = re.search(r"RightWheel_PositionInMM\s*[,:=]\s*(-?\d+)", text)
    if ml and mr:
        return int(ml.group(1)), int(mr.group(1))
    # fallback: CSV-rad med vänster på fält 2, höger på fält 5 (gamla verktyget)
    for line in text.split("\n"):
        f = line.split(",")
        if len(f) >= 7 and f[0].strip() in ("0", "Revision(0)"):
            try:
                return int(f[2]), int(f[5])
            except Exception:
                pass
    return None


def update_pose():
    esp_send("GetMotors")
    time.sleep(T_ODO)
    enc = parse_encoders(esp_reply())
    if not enc:
        return
    el, er = enc
    if LAST_ENC["l"] is not None:
        dl = el - LAST_ENC["l"]
        dr = er - LAST_ENC["r"]
        dc = (dl + dr) / 2.0
        dth = (dl - dr) / WHEELBASE          # medurs-positiv
        POSE["th"] += dth
        POSE["x"] += dc * math.sin(POSE["th"])
        POSE["y"] += dc * math.cos(POSE["th"])
    LAST_ENC["l"], LAST_ENC["r"] = el, er


def parse_scan(text):
    pts = []
    for line in text.split("\n"):
        m = re.match(r"^\s*(\d+),(\d+),(\d+),([0-9A-Fa-f]+)", line)
        if m:
            a, d, inten, err = m.group(1), m.group(2), m.group(3), m.group(4)
            if int(d) > 0 and err in ("0", "00", "0000"):
                pts.append([int(a), int(d)])
    return pts


def do_scan():
    esp_send("GetLDSScan")
    time.sleep(T_SCAN)
    pts = parse_scan(esp_reply())
    if len(pts) < 20:               # svaret hann inte fram, ge det en chans till
        time.sleep(1.4)
        pts = parse_scan(esp_reply())
    return pts


def read_entity(kind, name):
    """Läs en ESPHome-entitet direkt (JSON), t.ex. kind='sensor', name='Fuel Percent'."""
    try:
        url = ESP + "/" + kind + "/" + urllib.parse.quote(name)
        raw = urllib.request.urlopen(url, timeout=4).read().decode("utf-8", "replace")
        return json.loads(raw)
    except Exception:
        return None


def read_status():
    """Batteri/dock/fel från ESP:ns egna entiteter (GetCharger filtreras bort från Last reply)."""
    out = {"battery": None, "docked": None, "error": None}
    f = read_entity("sensor", "Fuel Percent")
    if f and isinstance(f.get("value"), (int, float)):
        out["battery"] = round(f["value"])
    e = read_entity("binary_sensor", "Ext Power Present")
    if e is not None and "value" in e:
        out["docked"] = bool(e["value"])
    er = read_entity("text_sensor", "Robot Error")
    if er:
        out["error"] = er.get("value")
    return out


def front_min(pts):
    fs = [d for a, d in pts if (a <= 20 or a >= 340) and d > 0]
    return min(fs) if fs else 0


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _file(self, path, ctype):
        try:
            with open(path, "rb") as f:
                b = f.read()
        except FileNotFoundError:
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _body(self):
        n = int(self.headers.get("Content-Length", 0))
        if not n:
            return {}
        try:
            return json.loads(self.rfile.read(n))
        except Exception:
            return {}

    def do_GET(self):
        p = urllib.parse.urlparse(self.path).path
        if p in ("/", "/index.html"):
            self._file(os.path.join(HERE, "index.html"), "text/html; charset=utf-8")
        elif p == "/api/config":
            self._json({"allow_drive": ALLOW_DRIVE, "esp": ESP, "wheelbase": WHEELBASE})
        elif p == "/api/state":
            try:
                update_pose()
                pts = do_scan()
                ch = read_status()
                self._json({"ok": True, "pose": {"x": POSE["x"], "y": POSE["y"],
                            "th_deg": math.degrees(POSE["th"])},
                            "points": pts, "front_min": front_min(pts),
                            "battery": ch["battery"], "docked": ch["docked"],
                            "error": ch["error"]})
            except Exception as e:
                self._json({"ok": False, "error": str(e)}, 502)
        else:
            self.send_response(404)
            self.end_headers()

    def do_POST(self):
        p = urllib.parse.urlparse(self.path).path
        body = self._body()
        try:
            if p == "/api/drive":
                if not ALLOW_DRIVE:
                    self._json({"ok": False, "error": "körning avstängd (saknar --kor-pa-riktigt)"}, 403)
                    return
                left = int(body.get("left", 0))
                right = int(body.get("right", 0))
                speed = int(body.get("speed", 120))
                esp_send(f"SetMotor LWheelDist {left} RWheelDist {right} Speed {speed}")
                self._json({"ok": True})
            elif p == "/api/cmd":
                cmd = str(body.get("cmd", ""))
                drives = re.search(r"\b(setmotor|clean|setbutton)\b", cmd.lower())
                if drives and not ALLOW_DRIVE:
                    self._json({"ok": False, "error": "körkommando blockerat (saknar --kor-pa-riktigt)"}, 403)
                    return
                esp_send(cmd)
                time.sleep(0.4)
                self._json({"ok": True, "reply": esp_reply()[:4000]})
            elif p == "/api/reset":
                POSE.update(x=0.0, y=0.0, th=0.0)
                LAST_ENC.update(l=None, r=None)
                self._json({"ok": True})
            elif p == "/api/lds":
                on = bool(body.get("on", True))
                if on:
                    esp_send("TestMode On")
                    time.sleep(0.3)
                    esp_send("SetLDSRotation On")
                else:
                    esp_send("SetLDSRotation Off")
                    time.sleep(0.3)
                    esp_send("TestMode Off")   # tillbaka till normalt läge (Matter/laddning)
                self._json({"ok": True})
            else:
                self.send_response(404)
                self.end_headers()
        except Exception as e:
            self._json({"ok": False, "error": str(e)}, 502)


def _charger_text():
    esp_send("GetCharger")
    time.sleep(T_CHG)
    return esp_reply()


def main():
    global ESP, ALLOW_DRIVE
    ap = argparse.ArgumentParser()
    ap.add_argument("--esp", default="http://127.0.0.1:8123",
                    help="ESP:ns bas-URL (default: mock på 127.0.0.1:8123)")
    ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--kor-pa-riktigt", action="store_true",
                    help="tillåt körkommandon (flyttar den riktiga roboten!)")
    a = ap.parse_args()
    ESP = a.esp.rstrip("/")
    real = "127.0.0.1" not in ESP and "localhost" not in ESP
    ALLOW_DRIVE = a.kor_pa_riktigt
    if real and not ALLOW_DRIVE:
        print("OBS: pekar på riktig ESP men körning är AVSTÄNGD (ingen --kor-pa-riktigt).")
        print("     Kartan funkar, men drive-knapparna är spärrade.")
    print(f"Fjärrkontroll: http://0.0.0.0:{a.port}   ESP={ESP}   kör={'JA' if ALLOW_DRIVE else 'nej'}")
    ThreadingHTTPServer(("0.0.0.0", a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
