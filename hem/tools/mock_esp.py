"""Låtsas-ESP: svarar som ESPHome-webbservern på roboten, men helt i mjukvara.

Härmar de två endpoints som fjärrkontrollen använder:
  POST /text/Seriekommando (test)/set?value=<kommando>   -> kör ett serie-kommando
  GET  /text_sensor/Last reply                            -> senaste robotsvar (JSON)

Inuti finns ett simulerat rum (L-format kök med ett par möbelben) och en robot
med pose + hjulräknare. GetLDSScan strålkastar mot väggarna, SetMotor flyttar
roboten, GetMotors ger hjulpositioner, GetCharger ger dock/batteri. Det gör att
hela fjärrkontrollen + live-kartan kan köras och testas utan den riktiga roboten.

  python3 mock_esp.py [--port 8123]
"""
import argparse
import json
import math
import re
import time
import urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

WHEELBASE = 267.0  # mm, kalibrerad

# Rummet som väggsegment (mm). Ett L-format kök, ca 3,2 x 3,8 m, med ett bord-
# och ett stolsben som sticker ut (små hinder att testa benfiltret mot).
ROOM = [
    (0, 0, 3200, 0),
    (3200, 0, 3200, 2200),
    (3200, 2200, 2000, 2200),
    (2000, 2200, 2000, 3800),
    (2000, 3800, 0, 3800),
    (0, 3800, 0, 0),
]
# Möbelben: korta segment (fyrkanter) ute på golvet.
def _box(cx, cy, r):
    return [(cx - r, cy - r, cx + r, cy - r), (cx + r, cy - r, cx + r, cy + r),
            (cx + r, cy + r, cx - r, cy + r), (cx - r, cy + r, cx - r, cy - r)]
LEGS = _box(1200, 1500, 25) + _box(1600, 1500, 25) + _box(1200, 1100, 25) + _box(1600, 1100, 25)
SEGMENTS = ROOM + LEGS

DOCK = (150, 1900)  # laddstationens läge


class Robot:
    def __init__(self):
        self.x = 900.0    # startar på öppet golv
        self.y = 800.0
        self.th = math.radians(0)
        self.enc_l = 0.0
        self.enc_r = 0.0
        self.lds_on = False
        self.test_mode = False
        self.docked = False
        self.battery = 92

    def step_motor(self, left_mm, right_mm):
        # Samma konvention som renderarna: th medurs från +y (robotens front).
        self.enc_l += left_mm
        self.enc_r += right_mm
        dc = (left_mm + right_mm) / 2.0
        dth = (left_mm - right_mm) / WHEELBASE  # medurs-positiv
        self.th += dth
        self.x += dc * math.sin(self.th)
        self.y += dc * math.cos(self.th)
        # lämnar dockan så fort den rör sig
        if abs(left_mm) > 1 or abs(right_mm) > 1:
            self.docked = False


ROBOT = Robot()


def ray_hit(x, y, ux, uy):
    """Närmaste träff från (x,y) i riktning (ux,uy) mot alla segment. mm."""
    best = 6000.0
    for x1, y1, x2, y2 in SEGMENTS:
        sx, sy = x2 - x1, y2 - y1
        denom = ux * sy - uy * sx
        if abs(denom) < 1e-9:
            continue
        t = ((x1 - x) * sy - (y1 - y) * sx) / denom      # längs strålen
        u = ((x1 - x) * uy - (y1 - y) * ux) / denom      # längs segmentet
        if t > 0 and -0.001 <= u <= 1.001 and t < best:
            best = t
    return best


def lds_scan():
    """Returnerar GetLDSScan-text: 'vinkel,avstånd,intensitet,fel' per rad."""
    r = ROBOT
    lines = ["AngleInDegrees,DistInMM,Intensity,ErrorCodeHEX"]
    import random
    for a in range(360):
        phi = math.radians((r.th * 180 / math.pi) + a)  # medurs från +y
        ux, uy = math.sin(phi), math.cos(phi)
        d = ray_hit(r.x, r.y, ux, uy)
        if d >= 5999:
            lines.append(f"{a},0,0,8000")  # utanför räckvidd = fel
            continue
        d += random.gauss(0, 6)            # lite brus
        if random.random() < 0.04:
            lines.append(f"{a},0,0,8000")  # enstaka bortfall
        else:
            lines.append(f"{a},{int(d)},{random.randint(80, 400)},0")
    lines.append("ROTATION_SPEED,5.0")
    return "\n".join(lines)


def handle_command(cmd):
    c = cmd.strip()
    low = c.lower()
    if low.startswith("getldsscan"):
        return lds_scan()
    if low.startswith("getmotors"):
        return ("Parameter,Value\n"
                f"LeftWheel_PositionInMM,{int(ROBOT.enc_l)}\n"
                f"RightWheel_PositionInMM,{int(ROBOT.enc_r)}\n"
                "LeftWheel_RPM,0\nRightWheel_RPM,0\n"
                "LDS_RPM,5.0" if ROBOT.lds_on else
                "Parameter,Value\n"
                f"LeftWheel_PositionInMM,{int(ROBOT.enc_l)}\n"
                f"RightWheel_PositionInMM,{int(ROBOT.enc_r)}\n"
                "LeftWheel_RPM,0\nRightWheel_RPM,0\nLDS_RPM,0")
    if low.startswith("getcharger"):
        ext = 1 if ROBOT.docked else 0
        return ("Label,Value\n"
                f"FuelPercent,{ROBOT.battery}\n"
                f"ExtPwrPresent,{ext}\n"
                f"ChargingActive,{ext}\n"
                "VExtV,24.0")
    m = re.search(r"setmotor.*?lwheeldist\s+(-?\d+).*?rwheeldist\s+(-?\d+)", low)
    if m:
        ROBOT.step_motor(float(m.group(1)), float(m.group(2)))
        return "OK"
    if low.startswith("setldsrotation on"):
        ROBOT.lds_on = True
        return "OK"
    if low.startswith("setldsrotation off"):
        ROBOT.lds_on = False
        return "OK"
    if low.startswith("testmode on"):
        ROBOT.test_mode = True
        return "OK"
    if low.startswith("testmode off"):
        ROBOT.test_mode = False
        return "OK"
    if low.startswith("clean") or "setbutton start" in low:
        # "städa" = teleportera tillbaka till dockan (simulerar robotens egen retur)
        ROBOT.x, ROBOT.y = DOCK[0] + 120, DOCK[1]
        ROBOT.th = math.radians(90)
        ROBOT.docked = True
        return "OK cleaning"
    return "OK"


LAST_REPLY = {"v": "Starting..."}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, body, ctype="application/json"):
        b = body.encode() if isinstance(body, str) else body
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_POST(self):
        p = urllib.parse.urlparse(self.path)
        if p.path.startswith("/text/") and p.path.endswith("/set"):
            q = urllib.parse.parse_qs(p.query)
            cmd = q.get("value", [""])[0]
            LAST_REPLY["v"] = handle_command(cmd)
            self._send("{}")
            return
        self._send("{}")

    def do_GET(self):
        p = urllib.parse.urlparse(self.path)
        if p.path == "/text_sensor/Last%20reply" or p.path == "/text_sensor/Last reply":
            self._send(json.dumps({"id": "text_sensor-last_reply", "state": LAST_REPLY["v"]}))
            return
        self._send("{}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8123)
    a = ap.parse_args()
    print(f"Mock-ESP lyssnar på http://127.0.0.1:{a.port}  (simulerat L-kök)")
    ThreadingHTTPServer(("127.0.0.1", a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
