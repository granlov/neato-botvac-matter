# Plan

En sak i taget, i den här ordningen. Bocka av när det är klart och testat.

## Nu

1. [x] **Felnotiser i ntfy** (svenska): fastnat, töm dammbehållaren, låg batterinivå, klar. ESP32 → Worker → ntfy. Testas med simuleringsknapparna, utan att roboten kör.
2. [x] **PR till fang** (https://github.com/vacuula/fang/pull/193) (förbered, posta först efter ja): konfiguration för XIAO ESP32-S3 och en varning om att TX/RX kan vara spegelvända mot `pinout.png` på 905-0249. Kort text.
3. [x] **Issue till esphome-matter** (https://github.com/DavidvtWout/esphome-matter/issues/127) (posta först efter ja): kort issue som visar att en Matter-dammsugare (RVC) fungerar i Apple Hem, med de tre fynden:
   - `CONFIG_SUPPORT_OPERATIONAL_STATE_CLUSTER` stängs av, och då länkas inte RVC-limmet.
   - Ingen identification-callback, så "Spela ljud" når inte appen.
   - RVC-klustren behöver delegates.

## Sedan

4. [x] **Städhistorik utan karta**: start, slut och längd från ESP32:n på kartsidan.
5. [x] **Underhållspåminnelser**: rensa borsten (10 h städning), byt filter (2 mån), byt borste (6 mån). Notis efter städning, högst en gång i veckan, och Klart på sidan.

## Väntar på hårdvara eller test

- [ ] **Notisbilden i samma mjuka stil som sidan**: när kartorna fungerar. Måste rymmas i Workers gratis-CPU (kantutjämning tog cirka 50 ms i ett första försök, för mycket).

6. [ ] **Kartor**: STOPP 2026-12-25, avgjort med test. DNS-omdirigeringen fungerar, och roboten ringer ESP32:n. Roboten kör TLS 1.0 (mbedTLS i IDF 6 kan inte svara), och när det kringgicks via en testserver med TLS 1.0 svarade roboten `TLSV1_ALERT_UNKNOWN_CA`: den litar bara på Neatos egen utfärdare. Ett eget certifikat godtas alltså aldrig utan att man ändrar i roboten, och det är det Vacuula gör för gen2. Följ Vacuulas gen2-arbete. `neato_cloud` och molnet ligger kvar och kan användas om roboten senare litar på vårt certifikat. Robotens wifi är avstängt. DNS-raderna i EdgeRouter är ofarliga men kan tas bort.
7. [ ] **Högtalare**: byte (8 Ω, 1–2 W).
8. [ ] **Riktig "docka" (Spot-dockningstest)**: gen2 dockar bara via sin egen navigering under en körning, inte från stillastående (IRhome gav inget 2026-12-25). Testa med en spot-städning när hushållet är friskt: roboten kör ut, städar liten ruta, dockar själv. Koppla Apple Hems "återvänd" till den riktiga hemnavigeringen om det funkar. Suget låter, så inte med sjuk familj.: prova `SetButton IRhome` (fjärrkontrollens hem-knapp) när roboten städar.
9. [ ] **PR till Vacuula** (gen2 via ESP32 som moln): när kartorna fungerar.
10. [ ] **Rum och zoner i Hem**: framtid.
13. [~] **Egen täckningskarta från lidar + odometri**: BEVISAT 2026-12-25. Körde 1,2 m ut och tillbaka, 5 laservarv, 1017 punkter ihopsydda med odometri (hem/demo/karta-lidar.png). Verktyg: hem/tools/lidar_drive_scan.py. Varv med svängar klart (hem/tools/lidar_loop_scan.py, hem/demo/karta-varv.png): position och riktning spåras från hjulen, scan vid varje hörn. Hjulbasen kalibrerad till 267 mm (lidar_calibrate.py). Kvar: hela rundor, rendera i sidans stil och spara i historiken. Bekräftat 2026-12-25: Apple Hems EGNA felnotiser funkar (fick 'Flytta dammsugare, sitter fast' under manuell körning). (helt utan moln, cert eller rooting): bygg kartan själva av GetLDSScan + GetRobotPos/GetMotors medan roboten städar. Sämre än robotens SLAM-karta men helt vår. Oprövat på gen2: kolla först (läsning, kräver att roboten rör sig) om GetRobotPos/GetMotors ger position.
12. [ ] **ESP32:n som robotens wifi-router** (en enhet i nätet i stället för två): ESPHome saknar AP+STA, så det kräver egen kod. Testa först på C3:an, flytta till S3:an först när det är stabilt (S3:an sitter inlödd).
11. [ ] **Issue till espressif/esp-matter**: `cluster_dir.cmake` lägger bara till `data_model_provider/clusters/operational_state` för den generiska flaggan, inte för RVC/oven.


## Idéer från 2026-12-25 (kväll), i prioritet efter kartorna
14. [ ] **Dockning genom att backa mot basen**: roboten ser basen; backa långsamt och läs laddkontakten (Ext Power Present), stanna när den laddar. Koppla Apple Hems "återvänd" till detta. Löser re-dockningen utan en hel städning. (Användaren bekräftade metoden.) TESTAT 2026-12-25: fungerar bara om roboten redan står rakt framför dockan. Blind backning utan inriktning hittar inte kontakterna. Verklig lösning: robotens egen IR-dockning (via Vacuula-rooting eller slutet-av-städning-retur). Tills dess: ställ roboten på dockan för hand.
15. [~] **Fjärrstyrnings-app + live-karta**: BYGGD (offline) natten 2026-12-25. Liten lokal webbserver (hem/tools/remote_server.py) + mobilvänlig sida (hem/tools/remote/index.html) i Apple-stil: kör roboten med knappar, scanna lasern och se rummet ritas upp live medan den rör sig. Går helt via ESP:ns BEFINTLIGA endpoints (Seriekommando + Last reply) -> ingen ny firmware att flasha. Pose räknas från hjulräknarna. Testat helt utan roboten mot en simulerad robot (hem/tools/mock_esp.py, L-kök med möbelben) -> live-kartan funkar (hem/demo/fjarrkontroll-live.png). Säkerhet: servern vägrar skicka körkommandon till den riktiga ESP:n utan flaggan --kor-pa-riktigt. KVAR (kräver roboten, med Patrik vaken): prova mot riktiga roboten, kalibrera svängriktningens tecken, finputsa.

16. [ ] **Framtidsvision app/webb** (inspiration från moderna dammsug-appar): rum med namn; starta städning av enstaka rum; no-go-zoner; live-position på kartan; karta över hela huset och flera våningar; "hur smutsigt" ett rum är (tid sedan senaste städning); m.m.


### Kart-slutsats 2026-12-25 (kväll)
Rak körning (inga svängar) -> ren karta (hem/demo/karta-rak.png). Tilltrasslad utforskning med många svängar -> rörig karta oavsett ihopsyning (odometri, rutnätssök OCH ICP testade). Lärdom: kvaliteten sitter i KÖRNINGEN, inte renderaren. Bygg ordentligt nästa gång:
- Väggföljning ett varv (följ väggen ~15-20 cm med sidosensor/laser) -> jämn bana, fastnar ej i hörn, ritar rumskonturen.
- Loop-closure vid varvets slut -> fördela felet, tar bort drift.
- ICP som finjustering MED odometri som stark prior (lita inte blint på ICP: den drog ihop alla scan i ett litet symmetriskt rum).
- Säkerhet: verifiera att klippsensorer är aktiva i TestMode före väggföljning nära trappor.
Verktyg klara: lidar_drive_scan.py, lidar_loop_scan.py, lidar_calibrate.py (hjulbas 267mm), lidar_render.py, lidar_slam_render.py, lidar_icp_render.py.


### NÄSTA FOKUS: fjärrkontroll + live-karta (beslut 2026-12-25)
Blind satsvis körning är ineffektiv och ger rörig karta i möblerade/snedvinklade rum (bump-and-go med 13 scan testad, fortfarande ghosting). Bygg i stället en webb-fjärrkontroll:
- ESP: drive-endpoints (SetMotor via knappar/joystick) + ström av GetLDSScan.
- Webb: joystick + live-canvas som ritar lasern i realtid, och bygger kartan medan man kör.
- Då styr man med återkoppling (löser fastkörning) och ser kartan växa. Grund för hela app-visionen (#16).
- Väggföljning kan sedan köras automatiskt OVANPÅ samma drive-lager.

### Renaste kartan: stillastaende i mitten (2026-12-25)
Stå still mitt i rummet och ta många varv (lidar_center_scan.py) -> ingen drift -> ren 360°-karta (hem/demo/karta-mitt.png, 291/360 grader). Slår all körning. För hela huset: flera panorama-punkter per rum (lidar_panorama_hop.py, raka hopp), hopsydda. Bästa kökskartan: karta-mitt.png (två vyer 60 cm isär). Driva behövs bara för att nå varje rums mitt.

### Geometri att komma ihåg
Lasern (LDS) sitter i bakkant på roboten, inte i centrum. Vid svängar svänger laserns position ut kring robotens svängcentrum -> måste läggas in i posen (laseroffset bakåt ca en robotradie) vid ihopsyning av scan från olika riktningar. Vid rak körning med konstant riktning tar offseten ut sig själv.

## Klart

- [x] Apple Hem via Matter: start, paus, Tyst/Turbo, återvänd, batteri och laddning (snabbt), fel, "Spela ljud" blinkar.
- [x] ESP32-S3 inlödd, wifi −33 dBm inne i roboten.
- [x] Kartmoln (Worker + D1 + ntfy) och lokal molnmottagare på ESP32:n, testade med låtsasrobot.
- [x] Automationer i Hem (egna).
