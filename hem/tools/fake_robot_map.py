"""Skapa en påhittad robotkarta (FloorMap.png, RunMap.png, manifest.json) som tar.gz.

Formatet följer det Neato gen3-robotar laddar upp efter en städning (se vacuula
gen3/map_utils.py): FloorMap är gråskala där < 60 är golv, > 220 är vägg och
annat är okänt. RunMap har 128 som bakgrund, 100/200 som laddstationsmarkör och
allt annat som körd väg.

Användning: python3 fake_robot_map.py UT.tar.gz [--serial OPS00000-000000000000] [--seed 1]
"""

import argparse
import io
import json
import random
import tarfile
import time
import uuid

from PIL import Image, ImageDraw

W, H = 420, 320
UNKNOWN, FREE, WALL = 128, 0, 255


def floor_plan(draw: ImageDraw.ImageDraw) -> list[tuple[int, int, int, int]]:
    """Ritar en liten lägenhet. Returnerar rummen (x0, y0, x1, y1)."""
    rooms = [
        (30, 30, 210, 170),   # vardagsrum
        (210, 30, 390, 140),  # kök
        (210, 140, 300, 290), # hall
        (300, 140, 390, 290), # sovrum
        (30, 170, 210, 290),  # sovrum 2
    ]
    for r in rooms:
        draw.rectangle(r, fill=FREE)
    # Väggar runt varje rum, med dörröppningar.
    for x0, y0, x1, y1 in rooms:
        draw.rectangle((x0, y0, x1, y1), outline=WALL, width=3)
    for door in [(205, 80, 215, 115), (250, 135, 285, 145), (295, 200, 305, 235),
                 (120, 165, 160, 175), (205, 220, 215, 255)]:
        draw.rectangle(door, fill=FREE)
    # Möbler (hinder) syns som väggar.
    draw.rectangle((70, 60, 140, 95), fill=WALL)   # soffa
    draw.rectangle((330, 200, 385, 285), fill=WALL)  # säng
    return rooms


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--serial", default="OPS00000-000000000000")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--hours-ago", type=float, default=0, help="när städningen slutade")
    ap.add_argument("--noisy", action="store_true", help="brus som i en riktig SLAM-karta")
    args = ap.parse_args()
    rnd = random.Random(args.seed)

    floor = Image.new("L", (W, H), UNKNOWN)
    rooms = floor_plan(ImageDraw.Draw(floor))

    if args.noisy:
        # Riktiga kartor är ojämna: brusiga väggkanter, stolsben, okända fläckar.
        fp = floor.load()
        for _ in range(2500):
            x, y = rnd.randrange(1, W - 1), rnd.randrange(1, H - 1)
            if fp[x, y] == WALL and any(fp[x + dx, y + dy] == FREE for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                fp[x + rnd.choice((-1, 1)), y] = WALL if rnd.random() < 0.6 else FREE
        fd = ImageDraw.Draw(floor)
        for _ in range(14):
            x, y = rnd.randrange(40, W - 40), rnd.randrange(40, H - 40)
            if fp[x, y] == FREE:
                fd.ellipse((x, y, x + 3, y + 3), fill=WALL)
        for _ in range(6):
            x, y = rnd.randrange(40, W - 40), rnd.randrange(40, H - 40)
            if fp[x, y] == FREE:
                fd.ellipse((x, y, x + rnd.randrange(6, 16), y + rnd.randrange(6, 16)), fill=UNKNOWN)

    run = Image.new("L", (W, H), 128)
    rd = ImageDraw.Draw(run)
    fl = floor.load()
    # Körd väg: rader fram och tillbaka i de flesta rummen, olika "pass"-värden.
    skip = rnd.randrange(len(rooms))
    for n, (x0, y0, x1, y1) in enumerate(rooms):
        if n == skip:
            continue
        value = 20 + 10 * n
        y = y0 + 8
        while y < y1 - 6:
            rd.line((x0 + 6, y, x1 - 6, y), fill=value, width=9)
            y += 9
    # Ta bort väg som hamnar på väggar.
    rp = run.load()
    for yy in range(H):
        for xx in range(W):
            if fl[xx, yy] != FREE:
                rp[xx, yy] = 128
    # Laddstation vid vardagsrummets vänstra vägg.
    rd.rectangle((36, 120, 39, 123), fill=100)
    rd.rectangle((36, 124, 39, 127), fill=200)

    run_id = str(uuid.UUID(int=rnd.getrandbits(128)))
    manifest = {
        "robot_serial": args.serial,
        "run": {"id": run_id, "valid_as_persistent_map": True, "started_at": int(time.time() - args.hours_ago * 3600) - rnd.randint(1500, 3300),
                "ended_at": int(time.time() - args.hours_ago * 3600)},
    }

    def png_bytes(img: Image.Image) -> bytes:
        b = io.BytesIO()
        img.save(b, "PNG")
        return b.getvalue()

    with tarfile.open(args.out, "w:gz") as tar:
        for name, data in [("FloorMap.png", png_bytes(floor)), ("RunMap.png", png_bytes(run)),
                           ("manifest.json", json.dumps(manifest).encode())]:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    print(run_id)


if __name__ == "__main__":
    main()
