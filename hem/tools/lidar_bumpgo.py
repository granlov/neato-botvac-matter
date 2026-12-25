import urllib.request,urllib.parse,time,re,sys,math
ESP="192.168.2.119"; WB=267.0; OUT=sys.argv[1]
def send(c): urllib.request.urlopen(urllib.request.Request(f"http://{ESP}/text/Seriekommando%20(test)/set?value="+urllib.parse.quote(c),data=b"",method="POST"),timeout=5).read()
def reply():
    r=urllib.request.urlopen(f"http://{ESP}/text_sensor/Last%20reply",timeout=6).read().decode("utf-8","replace")
    i=r.find('"state":"'); s=r[i+9:]; j=s.rfind('"}'); return (s[:j] if j>0 else s).replace("\\r","\n").replace("\\n","\n")
def scan():
    for _ in range(2):
        send("GetLDSScan"); time.sleep(3.0); pts=[]
        for l in reply().split("\n"):
            m=re.match(r'^(\d+),(\d+),(\d+),(\d+)',l)
            if m:
                a,d,inten,e=map(int,m.groups())
                if e==0 and d>0: pts.append((a,d))
        if len(pts)>40: return pts
    return pts
def odo():
    send("GetMotors brief"); time.sleep(1.2)
    for l in reply().split("\n"):
        f=l.split(",")
        if len(f)>=7:
            try: return int(f[2]),int(f[5])
            except: pass
    return None
x=y=th=0.0; base=[None]
def upd():
    global x,y,th
    o=odo()
    if o is None: return 0
    if base[0] is None: base[0]=o; return 0
    dl=o[0]-base[0][0]; dr=o[1]-base[0][1]; base[0]=o
    ds=(dl+dr)/2; dth=(dr-dl)/WB; th+=dth; x+=ds*math.sin(th); y+=ds*math.cos(th); return ds
def turn(deg,sp=110):
    arc=math.pi*WB*deg/360.0; send(f"SetMotor LWheelDist {int(arc)} RWheelDist {int(-arc)} Speed {sp}"); time.sleep(abs(arc)/sp+1.3); upd()
def fwd(dist=300,sp=130):
    send(f"SetMotor LWheelDist {dist} RWheelDist {dist} Speed {sp}"); time.sleep(dist/sp+1.3); return upd()
def clr(pts,ca): ds=[d for a,d in pts if min((a-ca)%360,(ca-a)%360)<=16]; return min(ds) if ds else 9999
log=open(f"{OUT}/bumpgo.log","w"); say=lambda *a:(print(*a,file=log,flush=True),print(*a))
send("TestMode On"); time.sleep(2); send("SetLDSRotation On"); time.sleep(8); upd()
i=0; t0=time.time()
while time.time()-t0 < 180:   # ~3 min
    pts=scan(); upd(); open(f"{OUT}/bg_{i:02d}.txt","w").write(f"# x={x:.0f} y={y:.0f} th={math.degrees(th):.1f}\n"+"\n".join(f"{a},{d}" for a,d in pts)); 
    say(f"{i}: pose=({x:.0f},{y:.0f},{math.degrees(th):.0f}) pkt={len(pts)}"); i+=1
    # välj öppnaste håll (ej dörr >3300), sväng dit
    best=None
    for ca in range(0,360,20):
        c=clr(pts,ca)
        if 700<=c<=3300 and (best is None or c>best[1]): best=(ca,c)
    if best:
        ca=best[0]; deg=ca if ca<=180 else ca-360
        if abs(deg)>12: turn(deg)
    moved=fwd(350)
    if moved<90:   # fastkörd: backa och sväng undan
        say("  fast, backar och vänder"); send("SetMotor LWheelDist -160 RWheelDist -160 Speed 90"); time.sleep(2.5); upd(); turn(55)
send("SetLDSRotation Off"); time.sleep(1); send("TestMode Off"); say(f"klar, {i} scans")
