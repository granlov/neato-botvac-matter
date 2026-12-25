"""Rita en rumskarta från loop_NN.txt (lidar_loop_scan.py). Ritar väggar som
rena linjer: punkter i vinkelordning binds ihop när avståndet mellan dem är
litet (samma yta). Flera positioner läggs över varandra. Stil som sidan
(mörkt kort, grå väggar, orange laddstation, blå väg). Ingen fri-yta-fyllning
(den strålar vid få positioner).

  python3 lidar_render.py <datakatalog> <ut.png>
"""
import sys,glob,re,math
from PIL import Image,ImageDraw

S=sys.argv[1]; OUT=sys.argv[2]
MAX_RAY=4500.0; GAP=350.0   # mm: större hopp = ny yta, binds ej ihop
BG=(28,28,30); WALL=(150,170,200); DOCK=(255,159,10); PATH=(90,160,250)
scans=[]
for f in sorted(glob.glob(f"{S}/loop_*.txt")):
    t=open(f).read().splitlines()
    m=re.search(r'x=(-?\d+) y=(-?\d+) th=(-?[\d.]+)',t[0])
    x,y,th=float(m.group(1)),float(m.group(2)),math.radians(float(m.group(3)))
    pts=sorted((int(a),int(d)) for a,d in (re.match(r'(\d+),(\d+)',l).groups() for l in t[1:] if re.match(r'(\d+),(\d+)',l)))
    scans.append((x,y,th,pts))
def world(x,y,th,a,d):
    ar=math.radians(a)
    return (x+d*math.cos(ar)*math.sin(th)+d*math.sin(ar)*math.cos(th),
            y+d*math.cos(ar)*math.cos(th)-d*math.sin(ar)*math.sin(th))
segs=[]; dots=[]; path=[]
allw=[]
for x,y,th,pts in scans:
    path.append((x,y))
    prev=None
    for a,d in pts:
        if d>MAX_RAY: prev=None; continue
        w=world(x,y,th,a,d); dots.append(w); allw.append(w)
        if prev and abs(d-prev[2])<GAP and (a-prev[0])<=4:
            segs.append((prev[3],w))
        prev=(a,d,d,w)
if not allw: print("för lite data"); sys.exit()
xs=[p[0] for p in allw]; ys=[p[1] for p in allw]
import statistics
cx=statistics.median(xs); cy=statistics.median(ys)
rads=sorted(math.hypot(p[0]-cx,p[1]-cy) for p in allw)
span=max(2000,min(rads[int(len(rads)*0.93)],4000))
W=H=820; ox=oy=W//2; sc=(W*0.40)/span
SS=2; img=Image.new("RGB",(W*SS,H*SS),BG); dr=ImageDraw.Draw(img)   # supersampla för mjuka linjer
def P(x,y): return ((ox+(x-cx)*sc)*SS,(oy-(y-cy)*sc)*SS)
for a,b in segs:
    dr.line([P(*a),P(*b)],fill=WALL,width=int(2.2*SS))
for w in dots:
    px,py=P(*w); r=1.7*SS; dr.ellipse((px-r,py-r,px+r,py+r),fill=WALL)
pp=[P(x,y) for x,y in path]
for i in range(len(pp)-1): dr.line([pp[i],pp[i+1]],fill=PATH,width=int(2*SS))
for i,(px,py) in enumerate(pp):
    c=DOCK if i==0 else PATH; r=5*SS; dr.ellipse((px-r,py-r,px+r,py+r),fill=c)
img=img.resize((W,H),Image.LANCZOS)
img.save(OUT); print(f"ok: {len(segs)} väggsegment, {len(dots)} punkter, span {int(span)}mm")
