"""Kör roboten rakt ut i korta steg och scanna lasern vid varje, backa sedan
tillbaka till laddstationen. Sparar scan_NN.txt (vinkel,avstånd) med fwd-position.
Kollisionskoll: stannar om något är inom 0,75 m framåt. Endast hjulen körs,
sug och borste är av. Kräver ESP32:ns testfält "Seriekommando (test)".

  python3 lidar_drive_scan.py <utdatakatalog>
"""
import urllib.request, urllib.parse, json, time, re, sys
ESP="192.168.2.119"
def send(cmd):
    u=f"http://{ESP}/text/Seriekommando%20(test)/set?value="+urllib.parse.quote(cmd)
    urllib.request.urlopen(urllib.request.Request(u,data=b"",method="POST"),timeout=5).read()
def reply():
    r=urllib.request.urlopen(f"http://{ESP}/text_sensor/Last%20reply",timeout=6).read().decode("utf-8","replace")
    i=r.find('"state":"')
    s=r[i+9:] if i>=0 else r
    j=s.rfind('"}')
    if j>0: s=s[:j]
    return s.replace("\\r","\n").replace("\\n","\n").replace("\\t"," ")
def scan():
    send("GetLDSScan"); time.sleep(3)
    pts=[]
    for l in reply().split("\n"):
        m=re.match(r'^(\d+),(\d+),(\d+),(\d+)',l)
        if m:
            a,d,inten,e=map(int,m.groups())
            if e==0 and d>0: pts.append((a,d))
    return pts
def front_min(pts):
    fs=[d for a,d in pts if a<=15 or a>=345]
    return min(fs) if fs else 0
def odo():
    send("GetMotors brief"); time.sleep(1.5)
    for l in reply().split("\n"):
        f=l.split(",")
        if len(f)>=7 and f[0].strip() in ("0","Revision(0)"):
            try: return (int(f[2]),int(f[5]))   # left pos mm, right pos mm
            except: pass
    # fallback: any line with >=7 numeric
    for l in reply().split("\n"):
        f=[x for x in l.split(",")]
        if len(f)>=7 and all(re.match(r'-?\d+$',x.strip()) for x in [f[2],f[5]]):
            return (int(f[2]),int(f[5]))
    return None

log=open(f"{sys.argv[1]}/drive.log","w")
def say(*a): print(*a,file=log,flush=True); print(*a)

send("TestMode On"); time.sleep(2)
send("SetLDSRotation On"); time.sleep(9)
base=odo(); say("odo bas",base)
traveled=0; step=300; cap=1200; i=0
positions=[]
while traveled<cap:
    pts=scan(); fm=front_min(pts); o=odo()
    dl = (o[0]-base[0]) if o and base else traveled
    dr = (o[1]-base[1]) if o and base else traveled
    fwd=(dl+dr)//2
    say(f"steg {i}: punkter={len(pts)} front={fm}mm odo_fwd={fwd}mm")
    open(f"{sys.argv[1]}/scan_{i:02d}.txt","w").write(f"# fwd={fwd}\n"+"\n".join(f"{a},{d}" for a,d in pts))
    positions.append(fwd)
    if fm and fm<750:
        say("  stopp: hinder inom 0,75 m"); break
    send(f"SetMotor LWheelDist {step} RWheelDist {step} Speed 120"); time.sleep(step/120.0+1.5)
    traveled+=step; i+=1
# sista scan vid vändpunkt
pts=scan(); o=odo(); fwd=((o[0]-base[0])+(o[1]-base[1]))//2 if o and base else traveled
open(f"{sys.argv[1]}/scan_{i:02d}.txt","w").write(f"# fwd={fwd}\n"+"\n".join(f"{a},{d}" for a,d in pts))
say(f"vändpunkt: fwd={fwd}mm, kör tillbaka")
# backa tillbaka
back=fwd
while back>0:
    s=min(300,back); send(f"SetMotor LWheelDist {-s} RWheelDist {-s} Speed 120"); time.sleep(s/120.0+1.5); back-=s
o=odo(); say("odo efter retur",o, "fwd kvar", (((o[0]-base[0])+(o[1]-base[1]))//2) if o and base else "?")
send("SetLDSRotation Off"); time.sleep(1); send("TestMode Off"); time.sleep(2)
send("GetCharger"); time.sleep(2)
ch=reply(); say("laddning:", "ExtPwrPresent" in ch and [l for l in ch.split("\n") if "ExtPwr" in l or "Charging" in l])
