# Dammsugaren

Vår Neato Botvac Connected (905-0249, gen2) efter att Neatos moln stängdes. Den är en riktig robotdammsugare i Apple Hem, den skickar en notis med karta när den städat klart, och den behöver ingen server hemma.

![Kartsidan](demo/kartsida-ljus.png)

## Så hänger det ihop

```
Roboten ──serieport──▶ ESP32-S3 ──Matter──▶ Apple Hem (via Apple TV)
   │                      │
   └─wifi: karta─────────▶│  (ESP32:n låtsas vara Neatos moln)
                          └──HTTPS──▶ Cloudflare Worker ──▶ ntfy-notis med karta
                                          └─ kartsida + historik (D1, bakom Cloudflare Access)
```

| Del | Var | Status |
|---|---|---|
| Styrning från Apple Hem (start, paus, hem, ljud, batteri, fel) | `components/neato_matter`, `config/hem/neato-s3-matter.yaml` | ✅ Fungerar i Hem. Väntar på inkoppling i roboten. |
| Robotens egen karta tas emot av ESP32:n | `components/neato_cloud` | ✅ Testad med låtsasrobot. ❓ Gen2 ej provad. |
| Karta, historik och notis | `cloud/` (https://dammsugaren.granlov.workers.dev) | ✅ Driftsatt och testad. |

## För familjen

- **Starta, pausa, skicka hem:** Hem-appen eller "Hej Siri, starta dammsugaren".
- **Hitta roboten:** öppna dammsugaren i Hem och tryck *Spela ljud*.
- **Notiser i ntfy:** när den är klar (med karta när kartorna fungerar), har fastnat, behöver tömmas, inte hittar hem eller har låg batterinivå. Samma notis skickas högst en gång per halvtimme.
- **Underhåll:** sidan visar när borsten ska rensas och filter och borste bytas. Tryck *Klart* när det är gjort. En notis kommer efter en städning när något är dags.
- **Alla kartor:** https://dammsugaren.granlov.workers.dev (logga in med din e-post). Lägg den på hemskärmen via *Dela → Lägg till på hemskärmen*.

### Ställa in ntfy (en gång per telefon)

1. Öppna ntfy och tryck **+**.
2. Skriv kanalnamnet du fått privat (står i `~/.config/dammsugaren/secrets.env` på Mini:n, `NTFY_TOPIC`). Låt servern vara `ntfy.sh`.
3. Tryck **Prenumerera** och tillåt notiser.

Kanalnamnet är långt och slumpat, så ingen annan kan gissa det. Dela det bara med familjen.

## Testa med den riktiga roboten

Roboten laddar upp sin karta till Neatos moln efter varje städning. Vi pekar om molnets adress till ESP32:n i routern. Det fungerar bara om gen2 inte kontrollerar molnets certifikat, och det är det vi testar.

1. **Roboten på wifi:** se till att dess MAC finns i UniFi-vitlistan för g-76f2d324.
2. **Fast adress till ESP32:n** (DHCP-reservation för `d8:3b:da:75:10:80` → `192.168.2.119`).
3. **Peka om Neatos moln** i EdgeRouter (CLI):
   ```
   configure
   set service dns forwarding options address=/neatocloud.com/192.168.2.119
   commit ; save ; exit
   ```
   Ta bort det igen med `delete service dns forwarding options address=/neatocloud.com/192.168.2.119`.
4. **Låt roboten städa.** Följ sensorn *Robotens senaste molnanrop* på ESP32:ns sida (http://192.168.2.119).
   - Syns `POST /maps/upload_jobs` och sedan *Kartor: Karta skickad* → klart.
   - Syns anrop men inga kartor → gen2 pratar annorlunda. Okända uppladdningar sparas i D1-tabellen `raw_uploads` så att vi kan läsa formatet.
   - Syns inga anrop alls → roboten kontrollerar certifikatet, eller frågar en egen DNS-server. Då går vi vidare med Vacuulas väg.

## Utveckling

- Bygga firmware: `cd config/hem && IDF_PY_BUILD_JOBS=2 esphome compile neato-s3-matter.yaml` (fler jobb kraschar kompilatorn på Mini:n).
- Certifikat för ESP32:n: `hem/tools/make_cert.sh` (nyckeln checkas aldrig in).
- Uppdatera ESP32:n trådlöst: `curl -F "update=@.esphome/build/neato-vacuum/build/firmware.ota.bin" http://192.168.2.119/update`.
- Låtsasrobot (moln-uppladdning): `python3 hem/tools/fake_robot_map.py /tmp/k.tar.gz && python3 hem/tools/mock_robot.py 192.168.2.119 /tmp/k.tar.gz`.
- Fjärrkontroll + live-karta, test utan robot: `python3 hem/tools/mock_esp.py &` och `python3 hem/tools/remote_server.py --esp http://127.0.0.1:8123 --kor-pa-riktigt`, öppna sedan `http://127.0.0.1:8080`. Mot riktiga roboten: `python3 hem/tools/remote_server.py --esp http://192.168.2.119 --kor-pa-riktigt` (utan flaggan går bara kartan, körning är spärrad).
- Molnet: `cd cloud && npm test && npx wrangler deploy` (hemligheter: `DEVICE_TOKEN`, `NTFY_TOPIC`).
- Ändras Matter-funktionerna måste dammsugaren tas bort och läggas till i Hem igen (knappen *Matter: fabriksåterställ*, kod 1138-960-2750).

## Koppling

![Koppling](koppling.svg)

Foton av serviceporten finns i [../pics/installs/gen2](../pics/installs/gen2) och guiden i [../install-esp-device-gen2.md](../install-esp-device-gen2.md).
