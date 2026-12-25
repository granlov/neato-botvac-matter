"""Sy ihop scanningar (km_NN.txt eller loop_NN.txt) med scan-matchning och rita
en ren rumskarta. Odometrin ger en startgissning per scan; sedan söks en liten
korrigering (dx,dy,dvinkel) som bäst lägger scanens punkter ovanpå de redan
inlagda. Det rättar kvarvarande drift så väggarna blir skarpa.

  python3 lidar_slam_render.py <datakatalog> <ut.png>
"""
import sys,glob,re,math,statistics
from PIL import Image,ImageDraw

S=sys.argv[1]; OUT=sys.argv[2]; MAX_RAY=4500.0
files=sorted(glob.glob(f"{S}/km_*.txt")) or sorted(glob.glob(f"{S}/loop_*.txt"))
scans=[]
for f in files:
    t=open(f).read().splitlines()
    m=re.search(r'x=(-?\d+) y=(-?\d+) th=(-?[\d.]+)',t[0])
    x,y,th=float(m.group(1)),float(m.group(2)),math.radians(float(m.group(3)))
    pts=[(int(a),int(d)) for a,d in (re.match(r'(\d+),(\d+)',l).groups() for l in t[1:] if re.match(r'(\d+),(\d+)',l)) if int(d)<=MAX_RAY]
    scans.append((x,y,th,pts))

def pts_world(x,y,th,pts):
    out=[]
    for a,d in pts:
        ar=math.radians(a)
        out.append((x+d*math.cos(ar)*math.sin(th)+d*math.sin(ar)*math.cos(th),
                    y+d*math.cos(ar)*math.cos(th)-d*math.sin(ar)*math.sin(th)))
    return out

GRID=50.0
occ=set()
def key(p): return (round(p[0]/GRID),round(p[1]/GRID))
def score(ps): return sum(1 for p in ps if key(p) in occ)

placed=[]; poses=[]
for idx,(x,y,th,pts) in enumerate(scans):
    if idx==0:
        wp=pts_world(x,y,th,pts)
    else:
        best=None
        rng=[a*math.pi/180 for a in range(-9,10)]
        for dth in rng:
            for dx in range(-350,351,50):
                for dy in range(-350,351,50):
                    wp=pts_world(x+dx,y+dy,th+dth,pts)
                    sc=score(wp)
                    if best is None or sc>best[0]: best=(sc,dx,dy,dth)
        _,dx,dy,dth=best; x+=dx; y+=dy; th+=dth
        wp=pts_world(x,y,th,pts)
    for p in wp: occ.add(key(p))
    placed.append((wp,pts,x,y,th)); poses.append((x,y))

# rita väggar som linjer (binder ihop punkter i vinkelordning med litet hopp)
allw=[p for wp,_,_,_,_ in placed for p in wp]
cx=statistics.median([p[0] for p in allw]); cy=statistics.median([p[1] for p in allw])
rads=sorted(math.hypot(p[0]-cx,p[1]-cy) for p in allw)
span=max(1800,min(rads[int(len(rads)*0.94)],4000))
W=H=820; ox=oy=W//2; scpx=(W*0.40)/span; SS=2
img=Image.new("RGB",(W*SS,H*SS),(28,28,30)); dr=ImageDraw.Draw(img)
def P(x,y): return ((ox+(x-cx)*scpx)*SS,(oy-(y-cy)*scpx)*SS)
WALL=(150,170,200); GAP=350.0
for wp,pts,px,py,pth in placed:
    prev=None
    for (a,d),w in zip(pts,wp):
        if prev and abs(d-prev[1])<GAP and (a-prev[0])<=4: dr.line([P(*prev[2]),P(*w)],fill=WALL,width=int(2.0*SS))
        else:
            qx,qy=P(*w); r=1.5*SS; dr.ellipse((qx-r,qy-r,qx+r,qy+r),fill=WALL)
        prev=(a,d,w)
pp=[P(x,y) for x,y in poses]
for i in range(len(pp)-1): dr.line([pp[i],pp[i+1]],fill=(90,160,250),width=int(2*SS))
for i,(qx,qy) in enumerate(pp):
    c=(255,159,10) if i==0 else (90,160,250); r=5*SS; dr.ellipse((qx-r,qy-r,qx+r,qy+r),fill=c)
img=img.resize((W,H),Image.LANCZOS)
M=0; img.save(OUT); print(f"ok: {len(scans)} scans, span {int(span)}mm")
