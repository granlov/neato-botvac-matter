"""Låtsasrobot: gör samma uppladdning som en Neato efter en städning.

Pratar HTTPS med ESP32:n som om den vore Neatos moln, i den ordning gen3-robotar
gör (vacuula gen3/handlers): länka, be om uppladdningsjobb, POST:a tar.gz:en
som S3-formulär, och markera jobbet som klart.

  python3 mock_robot.py 192.168.2.119 karta.tar.gz [--serial OPS00000-000000000000]
"""

import argparse
import http.client
import json
import ssl
import uuid

ACCEPT = "application/vnd.neato.beehive.v1+json"
HOST = "beehive.neatocloud.com"


def request(conn, method, path, body=b"", headers=None, serial="OPS00000-000000000000"):
    h = {"Host": HOST, "Accept": ACCEPT, "Authorization": f"NEATOBOT {serial}:mock-signature"}
    h.update(headers or {})
    conn.request(method, path, body=body, headers=h)
    res = conn.getresponse()
    data = res.read()
    print(f"{method} {path} -> {res.status} {data[:200]!r}")
    return res.status, data


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("ip")
    ap.add_argument("archive")
    ap.add_argument("--serial", default="OPS00000-000000000000")
    ap.add_argument("--port", type=int, default=443)
    a = ap.parse_args()

    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE  # roboten litar på ESP32:ns egna certifikat
    conn = lambda: http.client.HTTPSConnection(a.ip, a.port, context=ctx, timeout=30)
    s = a.serial

    request(conn(), "POST", "/links", json.dumps({"secret_key": "mock", "name": "Dammsugaren"}).encode(),
            {"Content-Type": "application/json"}, s)
    job = str(uuid.uuid4())
    status, data = request(conn(), "POST", "/maps/upload_jobs", json.dumps({"group_id": job}).encode(),
                           {"Content-Type": "application/json"}, s)
    assert status == 201, "inget uppladdningsjobb"
    params = json.loads(data)["params"]

    boundary = "----mock" + uuid.uuid4().hex
    parts = []
    for k, v in params.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    with open(a.archive, "rb") as f:
        file = f.read()
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{job}.tar.gz"\r\n'
                 f'Content-Type: application/octet-stream\r\n\r\n'.encode() + file + b"\r\n")
    parts.append(f"--{boundary}--\r\n".encode())
    status, _ = request(conn(), "POST", "/", b"".join(parts),
                        {"Content-Type": f"multipart/form-data; boundary={boundary}"}, s)
    assert status == 201, "uppladdningen nekades"
    request(conn(), "PUT", f"/maps/upload_jobs/{job}", json.dumps({"success": True}).encode(),
            {"Content-Type": "application/json"}, s)
    print("Klart. ESP32:n skickar nu kartan vidare till molnet.")


if __name__ == "__main__":
    main()
