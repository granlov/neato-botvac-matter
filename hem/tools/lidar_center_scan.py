"""Stå still mitt i rummet och ta många laservarv, slå ihop per vinkel (median).
Ger den renaste kartan: 360° från en punkt, ingen körning = ingen drift. Bäst
när roboten står på öppet golv.

  python3 lidar_center_scan.py <utdatakatalog> <sekunder>
"""
import urllib.request,urllib.parse,time,re,sys,statistics
ESP="192.168.2.119"; OUT=sys.argv[1]; SECS=float(sys.argv[2])
def send(c): urllib.request.urlopen(urllib.request.Request(f"http://{ESP}/text/Seriekommando%20(test)/set?value="+urllib.parse.quote(c),data=b"",method="POST"),timeout=5).read()
def reply():
    r=urllib.request.urlopen(f"http://{ESP}/text_sensor/Last%20reply",timeout=6).read().decode("utf-8","replace")
    i=r.find('"state":"'); s=r[i+9:]; j=s.rfind('"}'); return (s[:j] if j>0 else s).replace("\\r","\n").replace("\\n","\n")
send("TestMode On"); time.sleep(2); send("SetLDSRotation On"); time.sleep(7)
acc={}; n=0; t0=time.time()
while time.time()-t0<SECS:
    send("GetLDSScan"); time.sleep(1.4)
    for l in reply().split("\n"):
        m=re.match(r'^(\d+),(\d+),(\d+),(\d+)',l)
        if m:
            a,d,inten,e=map(int,m.groups())
            if e==0 and 0<d<6000: acc.setdefault(a,[]).append(d); n+=1
merged={a:int(statistics.median(v)) for a,v in acc.items()}
open(f"{OUT}/center.txt","w").write("\n".join(f"{a},{d}" for a,d in sorted(merged.items())))
print(f"varv-data: {n} rådatapunkter, {len(merged)} unika vinklar")
send("SetLDSRotation Off"); time.sleep(1); send("TestMode Off"); print("klar")
