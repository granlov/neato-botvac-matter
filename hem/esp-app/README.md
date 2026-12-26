# Neaton – robot-hostad "Kör manuellt"-sida

En ren webbsida (index.html) som pratar DIREKT med ESP:ns befintliga
ESPHome-endpoints, utan någon extra server:
- körning: POST /text/Seriekommando (test)/set?value=SetMotor ...
- svar: GET /text_sensor/Last reply (tål ESP:ns ~5 kB-kap + escapade/råa nyrader)
- batteri/dock: GET /sensor/Fuel Percent, /binary_sensor/Ext Power Present
All pose-beräkning och kartritning sker i webbläsaren.

KLART (steg 2): ESP:n serverar denna sida själv på port 80 via komponenten
`components/neato_page` (inkopplad i `config/hem/neato-s3-matter.yaml`), så den
öppnas samma-ursprung på http://192.168.2.119/manuell utan CORS/mixed-content.
Ingen dator eller molntjänst behövs. index.html bakas in i firmware vid bygget;
ändra sidan här och kompilera om + OTA-flasha för att uppdatera roboten.

Testa lokalt mot en enhet (annat ursprung, kräver att enheten skickar
Access-Control-Allow-Origin: *):
  index.html?esp=http://192.168.2.119   (riktiga roboten, på samma nät)
  index.html?esp=http://127.0.0.1:8123  (mot mock_esp.py)
Utan ?esp= används samma ursprung (när sidan serveras från ESP:n).

Status: inbakad i firmware och OTA-flashad 2026-12-26. ESP:n svarar på
http://192.168.2.119/manuell (HTTP 200, text/html). Webbläsar-logiken
verifierad mot mock och mot riktiga robotens endpoints (~135 laserpunkter/
scan, batteri 99 %, dockad).
