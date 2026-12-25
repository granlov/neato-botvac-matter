"""Panorama vid flera punkter: stå still och ta många varv (median per vinkel),
hoppa ett kort RAKT steg (konstant riktning), panorama igen, kör tillbaka.
Rak riktning gör att laserns bakkantsoffset tar ut sig, och de rena vyerna
slås ihop utan drift. Parallaxen skiljer stolsben (nära) från väggar (fjärran).

  python3 lidar_panorama_hop.py <utdatakatalog>
"""
import urllib.request,urllib.parse,time,re,sys,math,statistics
ESP="192.168.2.119"; WB=267.0; OUT=sys.argv[1]
def send(c): urllib.request.urlopen(urllib.request.Request(f"http://{ESP}/text/Seriekommando%20(test)/set?value="+urllib.parse.quote(c),data=b"",method="POST"),timeout=5).read()
def reply():
    r=urllib.request.urlopen(f"http://{ESP}/text_sensor/Last%20reply",timeout=6).read().decode("utf-8","replace")
    i=r.find('"state":"'); s=r[i+9:]; j=s.rfind('"}'); return (s[:j] if j>0 else s).replace("\\r","\n").replace("\\n","\n")
def panorama(secs):
    acc={}; t0=time.time()
    while time.time()-t0<secs:
        send("GetLDSScan"); time.sleep(1.4)
        for l in reply().split("\n"):
            m=re.match(r'^(\d+),(\d+),(\d+),(\d+)',l)
            if m:
                a,d,inten,e=map(int,m.groups())
                if e==0 and 0<d<6000: acc.setdefault(a,[]).append(d)
    return {a:int(statistics.median(v)) for a,v in acc.items()}
def odo():
    send("GetMotors brief"); time.sleep(1.2)
    for l in reply().split("\n"):
        f=l.split(",")
        if len(f)>=7:
            try: return int(f[2]),int(f[5])
            except: pass
    return None
def save(name,prof,x,y,th): open(f"{OUT}/{name}","w").write(f"# x={x:.0f} y={y:.0f} th={th:.1f}\n"+"\n".join(f"{a},{d}" for a,d in sorted(prof.items())))
send("TestMode On"); time.sleep(2); send("SetLDSRotation On"); time.sleep(7)
b=odo()
p0=panorama(30); save("pano_0.txt",p0,0,0,0); print("mitt:",len(p0),"vinklar")
# kort rakt hopp framåt 600mm
send("SetMotor LWheelDist 600 RWheelDist 600 Speed 120"); time.sleep(600/120+1.5)
o=odo(); fwd=((o[0]-b[0])+(o[1]-b[1]))//2 if o and b else 600
p1=panorama(30); save("pano_1.txt",p1,0,fwd,0); print("framför:",len(p1),"vinklar, fwd",fwd)
# tillbaka
send("SetMotor LWheelDist -600 RWheelDist -600 Speed 120"); time.sleep(600/120+1.5)
send("SetLDSRotation Off"); time.sleep(1); send("TestMode Off"); print("klar")
