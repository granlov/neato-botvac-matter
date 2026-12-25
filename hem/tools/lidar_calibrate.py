"""Kalibrera hjulbasen automatiskt: snurra roboten ett halvt varv på stället
och jämför laserbilden före och efter. Uppmätt rotation mot kommenderad ger
rätt hjulbas (WHEELBASE i lidar_loop_scan.py). Mätt 2026-12-25: 267 mm.

  python3 lidar_calibrate.py
"""
import urllib.request,urllib.parse,time,re,sys,math,statistics
ESP="192.168.2.119"; WB=240.0; TURN=180.0
def send(c):
    urllib.request.urlopen(urllib.request.Request(f"http://{ESP}/text/Seriekommando%20(test)/set?value="+urllib.parse.quote(c),data=b"",method="POST"),timeout=5).read()
def reply():
    r=urllib.request.urlopen(f"http://{ESP}/text_sensor/Last%20reply",timeout=6).read().decode("utf-8","replace")
    i=r.find('"state":"'); s=r[i+9:]; j=s.rfind('"}'); return (s[:j] if j>0 else s).replace("\\r","\n").replace("\\n","\n")
def scan_profile():
    prof={}
    for _ in range(4):
        send("GetLDSScan"); time.sleep(3.0)
        for l in reply().split("\n"):
            m=re.match(r'^(\d+),(\d+),(\d+),(\d+)',l)
            if m:
                a,d,inten,e=map(int,m.groups())
                if e==0 and 0<d<5000: prof.setdefault(a,[]).append(d)
    return {a:statistics.median(v) for a,v in prof.items()}
def corr_shift(A,B):
    best=(1e18,0)
    for s in range(360):
        tot=cnt=0
        for a,da in A.items():
            b=B.get((a+s)%360)
            if b is not None: tot+=abs(da-b); cnt+=1
        if cnt>40:
            avg=tot/cnt
            if avg<best[0]: best=(avg,s)
    return best[1]
send("TestMode On"); time.sleep(2); send("SetLDSRotation On"); time.sleep(8)
A=scan_profile(); print("scan A vinklar",len(A))
arc=math.pi*WB*TURN/360.0
send(f"SetMotor LWheelDist {int(arc)} RWheelDist {int(-arc)} Speed 110"); time.sleep(arc/110.0+2)
B=scan_profile(); print("scan B vinklar",len(B))
shift=corr_shift(A,B)
actual = shift if shift<=270 else shift-360
print(f"kommenderat {TURN:.0f}°, uppmätt rotation {actual}° (korr-shift {shift})")
if actual>60:
    wb=WB*TURN/actual
    print(f"KALIBRERAD HJULBAS: {wb:.0f} mm (var {WB:.0f})")
else:
    print("osäker mätning, behåller", WB)
send("SetLDSRotation Off"); time.sleep(1); send("TestMode Off")
