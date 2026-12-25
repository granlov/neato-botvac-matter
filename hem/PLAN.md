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

6. [ ] **Kartor**: STOPP 2026-12-25. DNS-omdirigeringen fungerar (static-host-mapping beehive/nucleo.neatocloud.com → .119), och roboten försöker ansluta till ESP32:n var tredje sekund. Men handskakningen avbryts med `MBEDTLS_ERR_SSL_BAD_PROTOCOL_VERSION`: roboten (2.2.0) använder TLS 1.0/1.1, och mbedTLS i ESP-IDF 6 kan bara TLS 1.2/1.3. Certifikatfrågan nås inte ens. Vägar: wolfSSL med gammal TLS på ESP32 (stort, osäkert), en liten TLS-proxy med OpenSSL legacy (kräver server), eller Vacuula (som måste lösa samma sak för gen2). Robotens wifi är avstängt igen.
7. [ ] **Högtalare**: byte (8 Ω, 1–2 W).
8. [ ] **Riktig "docka"**: prova `SetButton IRhome` (fjärrkontrollens hem-knapp) när roboten städar.
9. [ ] **PR till Vacuula** (gen2 via ESP32 som moln): när kartorna fungerar.
10. [ ] **Rum och zoner i Hem**: framtid.
12. [ ] **ESP32:n som robotens wifi-router** (en enhet i nätet i stället för två): ESPHome saknar AP+STA, så det kräver egen kod. Testa först på C3:an, flytta till S3:an först när det är stabilt (S3:an sitter inlödd).
11. [ ] **Issue till espressif/esp-matter**: `cluster_dir.cmake` lägger bara till `data_model_provider/clusters/operational_state` för den generiska flaggan, inte för RVC/oven.

## Klart

- [x] Apple Hem via Matter: start, paus, Tyst/Turbo, återvänd, batteri och laddning (snabbt), fel, "Spela ljud" blinkar.
- [x] ESP32-S3 inlödd, wifi −33 dBm inne i roboten.
- [x] Kartmoln (Worker + D1 + ntfy) och lokal molnmottagare på ESP32:n, testade med låtsasrobot.
- [x] Automationer i Hem (egna).
