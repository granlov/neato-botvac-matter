"""Kör ett litet fyrkantsvarv i rummet (utan sug) och scanna lasern vid varje
hörn, med position och riktning spårad från hjulen. Sparar loop_NN.txt
(x,y,th + vinkel,avstånd) att sy ihop till en rumskarta. Kollisionskoll via
lasern (kör ej närmare vägg än 0,65 m). Kräver ESP32:ns "Seriekommando (test)".
Hjulbasen (WHEELBASE) kan finjusteras för rakare svängar.

  python3 lidar_loop_scan.py <utdatakatalog>
"""
import urllib.request,urllib.parse,json,time,re,sys,math
ESP="192.168.2.119"; OUT=sys.argv[1]
WHEELBASE=240.0  # mm, Botvac ca 24 cm (kan finjusteras)
def send(c):
    urllib.request.urlopen(urllib.request.Request(f"http://{ESP}/text/Seriekommando%20(test)/set?value="+urllib.parse.quote(c),data=b"",method="POST"),timeout=5).read()
def reply():
    r=urllib.request.urlopen(f"http://{ESP}/text_sensor/Last%20reply",timeout=6).read().decode("utf-8","replace")
    i=r.find('"state":"'); s=r[i+9:]; j=s.rfind('"}')
    return (s[:j] if j>0 else s).replace("\\r","\n").replace("\\n","\n")
def scan():
    for attempt in range(3):
        send("GetLDSScan"); time.sleep(3.0); pts=[]
        for l in reply().split("\n"):
            m=re.match(r'^(\d+),(\d+),(\d+),(\d+)',l)
            if m:
                a,d,inten,e=map(int,m.groups())
                if e==0 and d>0: pts.append((a,d))
        if len(pts)>30: return pts
    return pts
def odo():
    send("GetMotors brief"); time.sleep(1.2)
    for l in reply().split("\n"):
        f=l.split(",")
        if len(f)>=7:
            try: return int(f[2]),int(f[5])
            except: pass
    return None
def front(pts): 
    fs=[d for a,d in pts if a<=18 or a>=342]; return min(fs) if fs else 9999
log=open(f"{OUT}/loop.log","w")
def say(*a): print(*a,file=log,flush=True); print(*a)
# pose
x=y=0.0; th=0.0  # th=0 pekar framåt (+y)
base=None; idx=0
def update_pose():
    global x,y,th,base
    o=odo()
    if o is None: return
    if base is None: base=o; return
    dl=o[0]-base[0]; dr=o[1]-base[1]; base=o
    ds=(dl+dr)/2.0; dth=(dr-dl)/WHEELBASE
    th+=dth; x+=ds*math.sin(th); y+=ds*math.cos(th)
def save(pts):
    global idx
    open(f"{OUT}/loop_{idx:02d}.txt","w").write(f"# x={x:.0f} y={y:.0f} th={math.degrees(th):.1f}\n"+"\n".join(f"{a},{d}" for a,d in pts))
    idx+=1
def drive(dist,speed=120):
    send(f"SetMotor LWheelDist {int(dist)} RWheelDist {int(dist)} Speed {speed}"); time.sleep(abs(dist)/speed+1.3); update_pose()
def turn_right(deg=90,speed=110):
    arc=math.pi*WHEELBASE*deg/360.0   # per hjul
    send(f"SetMotor LWheelDist {int(arc)} RWheelDist {int(-arc)} Speed {speed}"); time.sleep(arc/speed+1.3); update_pose()

send("TestMode On"); time.sleep(2); send("SetLDSRotation On"); time.sleep(8)
update_pose()  # sätt base
for leg in range(4):
    pts=scan(); update_pose(); save(pts)
    f=front(pts); say(f"ben {leg}: pose=({x:.0f},{y:.0f},{math.degrees(th):.0f}°) front={f}mm punkter={len(pts)}")
    step=min(800, max(0, f-650))   # kör inte närmare vägg än 0,65 m
    if step<200: say("  för nära vägg, hoppar framåt"); 
    else: drive(step)
    turn_right(90)
# sista scan
pts=scan(); update_pose(); save(pts); say(f"slut: pose=({x:.0f},{y:.0f},{math.degrees(th):.0f}°)")
send("SetLDSRotation Off"); time.sleep(1); send("TestMode Off"); time.sleep(2)
say("klar")
