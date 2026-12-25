"""Sy ihop scanningar (km_NN.txt/loop_NN.txt) med riktig ICP-scanmatchning och
rita en ren rumskarta. Varje scan passas mot föregående: para ihop närmaste
punkter, lös ut styv transform (vrid+flytt) med minsta kvadrat, iterera.
Odometrin ger startgissning. Rättar svängdrift långt bättre än rutnätssök.

  python3 lidar_icp_render.py <datakatalog> <ut.png>
"""
import sys,glob,re,math,statistics
from PIL import Image,ImageDraw

S=sys.argv[1]; OUT=sys.argv[2]; MAX_RAY=4500.0
files=sorted(glob.glob(f"{S}/km_*.txt")) or sorted(glob.glob(f"{S}/loop_*.txt"))
raw=[]
for f in files:
    t=open(f).read().splitlines()
    m=re.search(r'x=(-?\d+) y=(-?\d+) th=(-?[\d.]+)',t[0])
    od=(float(m.group(1)),float(m.group(2)),math.radians(float(m.group(3))))
    pts=[(int(a),int(d)) for a,d in (re.match(r'(\d+),(\d+)',l).groups() for l in t[1:] if re.match(r'(\d+),(\d+)',l)) if int(d)<=MAX_RAY]
    # lokala punkter (robotram): framåt=+y
    loc=[(d*math.sin(math.radians(a)), d*math.cos(math.radians(a))) for a,d in pts]
    raw.append((od,loc,pts))

def tf(p,x,y,th):
    c,s=math.cos(th),math.sin(th)
    return (x+p[0]*c+p[1]*s, y-p[0]*s+p[1]*c)   # robotram->värld (th=0: +y framåt)

def icp(src_loc, ref_world, seed):
    x,y,th=seed
    for it in range(14):
        sw=[tf(p,x,y,th) for p in src_loc]
        # närmaste grannar (brute force), tröskel krymper
        thr=600 if it<4 else 300 if it<9 else 150
        P=[];Q=[]
        for i,s in enumerate(sw):
            best=None
            for r in ref_world:
                dd=(s[0]-r[0])**2+(s[1]-r[1])**2
                if best is None or dd<best[0]: best=(dd,r)
            if best and best[0]<thr*thr: P.append(src_loc[i]); Q.append(best[1])
        if len(P)<20: break
        # lös styv transform P(robotram) -> Q(värld), givet nuvarande (x,y,th) som ram:
        # enklare: iterera i världen. Transformera P till värld med nuvarande, jämför mot Q.
        Pw=[tf(p,x,y,th) for p in P]
        cpx=sum(p[0] for p in Pw)/len(Pw); cpy=sum(p[1] for p in Pw)/len(Pw)
        cqx=sum(q[0] for q in Q)/len(Q);   cqy=sum(q[1] for q in Q)/len(Q)
        Sxx=Sxy=0.0
        for (px,py),(qx,qy) in zip(Pw,Q):
            ax,ay=px-cpx,py-cpy; bx,by=qx-cqx,qy-cqy
            Sxx+=ax*bx+ay*by; Sxy+=ax*by-ay*bx
        dth=math.atan2(Sxy,Sxx)
        c,s=math.cos(dth),math.sin(dth)
        tx=cqx-(c*cpx - s*cpy); ty=cqy-(s*cpx + c*cpy)
        # komponera: nuvarande världspose uppdateras med (dth, tx, ty)
        nx=c*x - s*y + tx; ny=s*x + c*y + ty; nth=th+dth
        if abs(nx-x)<2 and abs(ny-y)<2 and abs(nth-th)<0.003: x,y,th=nx,ny,nth; break
        x,y,th=nx,ny,nth
    return x,y,th

poses=[]; worlds=[]; refacc=[]
for idx,(od,loc,pts) in enumerate(raw):
    if idx==0:
        x,y,th=od
    else:
        px,py,pth=poses[-1]; ox,oy,oth=raw[idx-1][0]
        # odometri-delta i föregående ram -> startgissning
        dx,dy,dth=od[0]-ox,od[1]-oy,od[2]-oth
        seed=(px+dx,py+dy,pth+dth)
        ref=worlds[-1] if len(worlds[-1])>30 else refacc
        x,y,th=icp(loc,ref,seed)
    poses.append((x,y,th))
    w=[tf(p,x,y,th) for p in loc]; worlds.append(w); refacc=(refacc+w)[-1200:]

allw=[p for w in worlds for p in w]
cx=statistics.median([p[0] for p in allw]); cy=statistics.median([p[1] for p in allw])
rads=sorted(math.hypot(p[0]-cx,p[1]-cy) for p in allw)
span=max(1800,min(rads[int(len(rads)*0.94)],4200))
W=H=820; o=W//2; sp=(W*0.40)/span; SS=2
img=Image.new("RGB",(W*SS,H*SS),(28,28,30)); dr=ImageDraw.Draw(img)
def P(p): return ((o+(p[0]-cx)*sp)*SS,(o-(p[1]-cy)*sp)*SS)
WALL=(150,170,200); GAP=350.0
for (w,(_,_,pts)) in zip(worlds,[(a,b,c) for a,b,c in raw]):
    prev=None
    for (a,d),wp in zip(pts,w):
        if prev and abs(d-prev[0])<GAP and (a-prev[1])<=4: dr.line([P(prev[2]),P(wp)],fill=WALL,width=int(1.8*SS))
        else: 
            qx,qy=P(wp); r=1.4*SS; dr.ellipse((qx-r,qy-r,qx+r,qy+r),fill=WALL)
        prev=(d,a,wp)
pp=[P((x,y)) for x,y,_ in poses]
for i in range(len(pp)-1): dr.line([pp[i],pp[i+1]],fill=(90,160,250),width=int(2*SS))
for i,(qx,qy) in enumerate(pp):
    c=(255,159,10) if i==0 else (90,160,250); r=5*SS; dr.ellipse((qx-r,qy-r,qx+r,qy+r),fill=c)
img=img.resize((W,H),Image.LANCZOS); img.save(OUT); print(f"ok: {len(raw)} scans ICP, span {int(span)}mm")
