# Neaton – robot-hostad "Kör manuellt"-sida

En ren webbsida (index.html) som pratar DIREKT med ESP:ns befintliga
ESPHome-endpoints, utan någon extra server:
- körning: POST /text/Seriekommando (test)/set?value=SetMotor ...
- svar: GET /text_sensor/Last reply (tål ESP:ns ~5 kB-kap + escapade/råa nyrader)
- batteri/dock: GET /sensor/Fuel Percent, /binary_sensor/Ext Power Present
All pose-beräkning och kartritning sker i webbläsaren.

Målet (steg 2): ESP:n serverar denna sida själv på port 80, så den öppnas
samma-ursprung på http://192.168.2.119 utan CORS/mixed-content. Då behövs
ingen dator eller molntjänst.

Testa lokalt mot en enhet (annat ursprung, kräver att enheten skickar
Access-Control-Allow-Origin: *):
  index.html?esp=http://192.168.2.119   (riktiga roboten, på samma nät)
  index.html?esp=http://127.0.0.1:8123  (mot mock_esp.py)
Utan ?esp= används samma ursprung (när sidan serveras från ESP:n).

Status: webbläsar-logiken verifierad mot mock och mot riktiga robotens
endpoints (curl: ~135 laserpunkter/scan, batteri 99 %, dockad). Själva
in-bakningen i firmware återstår.
