# PR till vacuula/fang (utkast, inte postad)

Gren: `granlov/neato-botvac-matter:fang-xiao-s3` → `vacuula/fang:main`
Diff: https://github.com/vacuula/fang/compare/main...granlov:neato-botvac-matter:fang-xiao-s3

**Titel:** gen2: XIAO ESP32S3 board config and TX/RX tip

**Text:**

Tested on a Botvac Connected 905-0249 (fw 2.2.0) with a Seeed XIAO ESP32S3.

- `boards/xiao-esp32s3.yaml`: GPIO16/17 aren't broken out on the XIAO, so TX = D1 (GPIO2), RX = D0 (GPIO1).
- A tip in the gen2 guide: swap TX/RX if no robot data shows up. On my robot the pad marked TX had to go to the ESP's TX.

Thanks for fang, it brought our robot back to life.
