"""Minimal Improv Serial-klient: state, info, scan, connect."""
import sys, time, serial

def pkt(typ, data):
    b = b"IMPROV" + bytes([1, typ, len(data)]) + data
    return b + bytes([sum(b) & 0xFF])

def rpc(cmd, payload=b""):
    return pkt(0x03, bytes([cmd, len(payload)]) + payload)

def read_packets(s, timeout):
    buf, out, end = b"", [], time.time() + timeout
    while time.time() < end:
        buf += s.read(256)
        while True:
            i = buf.find(b"IMPROV")
            if i < 0 or len(buf) < i + 9:
                break
            ln = buf[i + 8]
            if len(buf) < i + 10 + ln:
                break
            typ, data = buf[i + 7], buf[i + 9:i + 9 + ln]
            out.append((typ, data))
            buf = buf[i + 10 + ln:]
    return out

def strings(data):
    # RPC-resultat: [cmd, len, (strlen, str)...]
    res, i = [], 2
    while i < len(data):
        n = data[i]; res.append(data[i + 1:i + 1 + n].decode(errors="replace")); i += 1 + n
    return res

STATES = {1: "väntar på auktorisering", 2: "redo (inget wifi inställt)", 3: "ansluter", 4: "ansluten"}
port, cmd = sys.argv[1], sys.argv[2]
s = serial.Serial(port, 115200, timeout=0.2)
if cmd == "state":
    s.write(rpc(0x02))
elif cmd == "info":
    s.write(rpc(0x03))
elif cmd == "scan":
    s.write(rpc(0x04))
elif cmd == "connect":
    ssid, pw = sys.argv[3].encode(), sys.argv[4].encode()
    s.write(rpc(0x01, bytes([len(ssid)]) + ssid + bytes([len(pw)]) + pw))
for typ, data in read_packets(s, 20 if cmd in ("scan", "connect") else 4):
    if typ == 0x01:
        print("Läge:", STATES.get(data[0], data[0]))
    elif typ == 0x02:
        print("Fel:", data[0])
    elif typ == 0x04:
        r = strings(data)
        if r: print(" | ".join(r))
