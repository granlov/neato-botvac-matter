"""Rita en rumskarta och skilj VÄGGAR från STOLSBEN. Ben är korta, isolerade
närträffar mot en fjärran bakgrund (ett "hack" inåt i avståndsprofilen över
några få grader); väggar är långa, jämnt varierande linjer. Väggar ritas som
linjer, ben som små runda prickar i egen färg.

Indata: en panorama-fil (center.txt eller pano_0.txt) med rader "vinkel,avstånd".
  python3 lidar_legfilter_render.py <panorama.txt> <ut.png>
"""
import sys,re,math,statistics
from PIL import Image,ImageDraw

prof={}
for l in open(sys.argv[1]):
    m=re.match(r'(\d+),(\d+)',l)
    if m: prof[int(m.group(1))]=int(m.group(2))
ang=sorted(prof)
if not ang: print("ingen data"); sys.exit()

# fyll till 360 (närmaste kända) för grannanalys
full={a:prof[a] for a in ang}
def near(a):
    for off in range(0,20):
        for s in (a-off,a+off):
            if s%360 in full: return full[s%360]
    return None

# 1) klassa varje vinkel: ben om avståndet är klart mindre än bakgrunden runt om
is_leg={}
W=12  # grader åt vardera håll för "bakgrund"
for a in ang:
    d=prof[a]
    bg=[prof[b] for b in ang if 3<min((a-b)%360,(b-a)%360)<=W]
    if not bg: is_leg[a]=False; continue
    bgmed=statistics.median(bg)
    is_leg[a]= d < bgmed-220 and d < 2500   # tydligt närmare + rimligt nära
# 2) ben ska vara SMÅ kluster (<=10°). Stora närområden är väggar (t.ex. nisch).
legs=set(a for a in ang if is_leg[a])
clusters=[]; cur=[]
for a in ang:
    if a in legs: cur.append(a)
    else:
        if cur: clusters.append(cur); cur=[]
if cur: clusters.append(cur)
leg_pts=[]; wall_angles=set(ang)
for cl in clusters:
    width=(cl[-1]-cl[0])
    if width<=10:   # smalt = ben
        am=cl[len(cl)//2]; leg_pts.append((am,prof[am]))
        for a in cl: wall_angles.discard(a)
    # brett kluster -> behåll som vägg

# rendera
def world(a,d): ar=math.radians(a); return (d*math.sin(ar), d*math.cos(ar))
wall=[(a,prof[a]) for a in sorted(wall_angles)]
allw=[world(a,d) for a,d in wall]+[world(a,d) for a,d in leg_pts]
rads=sorted(math.hypot(x,y) for x,y in allw); span=max(1500,min(rads[int(len(rads)*0.96)],5500))
W0=820;o=W0//2;sp=(W0*0.42)/span;SS=2
img=Image.new("RGB",(W0*SS,W0*SS),(28,28,30));dr=ImageDraw.Draw(img)
def P(x,y):return((o+x*sp)*SS,(o-y*sp)*SS)
for m_ in range(1,int(span/1000)+1):
    r=m_*1000*sp*SS;dr.ellipse((o*SS-r,o*SS-r,o*SS+r,o*SS+r),outline=(44,44,48))
# väggar som linjer
prev=None
for a,d in wall:
    w=world(a,d)
    if prev and abs(d-prev[1])<350 and (a-prev[0])<=6: dr.line([P(*prev[2]),P(*w)],fill=(170,195,230),width=int(2.4*SS))
    else:
        qx,qy=P(*w);r=1.5*SS;dr.ellipse((qx-r,qy-r,qx+r,qy+r),fill=(170,195,230))
    prev=(a,d,w)
# ben som prickar
for a,d in leg_pts:
    qx,qy=P(*world(a,d));r=3.5*SS;dr.ellipse((qx-r,qy-r,qx+r,qy+r),fill=(120,120,128))
qx,qy=P(0,0);r=6*SS;dr.ellipse((qx-r,qy-r,qx+r,qy+r),fill=(255,159,10))
img=img.resize((W0,W0),Image.LANCZOS);img.save(sys.argv[2])
print(f"väggvinklar {len(wall)}, ben {len(leg_pts)}")
