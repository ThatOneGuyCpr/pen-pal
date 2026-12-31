"""The real thing: the last released Pen Pal updates itself to this build. Runs on the Windows build machine.

Usage: python tests/update_from_release.py <folder with the old release unpacked> <new PenPal-windows.zip>
A stand-in for GitHub serves the new zip. The old PenPal.exe is opened normally and told, through its own
page's address, to download and install. Then the updated copy has to answer with the new version and the same data."""
import hashlib
import http.server
import json
import os
import subprocess
import sys
import threading
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
import server  # noqa: E402


def ask(port, path, body=None, timeout=20):
    req = urllib.request.Request("http://127.0.0.1:%d%s" % (port, path), method="PUT" if body is not None else "GET",
                                 data=None if body is None else json.dumps(body).encode(), headers={"Content-Type": "application/json", "X-Pen-Pal": "1"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def wait_for(version, seconds):
    """The port where a Pen Pal of this version answers."""
    end = time.time() + seconds
    while time.time() < end:
        for port in range(8765, 8785):
            try:
                if ask(port, "/api/info", timeout=2).get("version") == version:
                    return port
            except Exception:  # noqa: BLE001
                continue
        time.sleep(1)
    return 0


def main(old_dir, new_zip):
    old_dir = os.path.abspath(old_dir)
    blob = open(new_zip, "rb").read()

    class GitHub(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):  # noqa: N802
            if self.path == "/latest":
                body = json.dumps({"tag_name": "v" + server.APP_VERSION, "body": "test", "html_url": "https://github.com/", "assets": [
                    {"name": "PenPal-windows.zip", "size": len(blob), "digest": "sha256:" + hashlib.sha256(blob).hexdigest(), "browser_download_url": base + "/dl/PenPal-windows.zip"}]}).encode()
            else:
                body = blob
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    gh = http.server.ThreadingHTTPServer(("127.0.0.1", 0), GitHub)
    base = "http://127.0.0.1:%d" % gh.server_address[1]
    threading.Thread(target=gh.serve_forever, daemon=True).start()

    data = os.path.join(old_dir, "data")
    os.makedirs(data, exist_ok=True)
    with open(os.path.join(data, "tracker.json"), "w", encoding="utf-8") as f:
        json.dump({"rev": 3, "poems": [{"id": "p1", "title": "Kept Through The Update", "status": "ready"}], "journals": [], "submissions": []}, f)

    env = dict(os.environ, PENPAL_UPDATE_API=base + "/latest", PENPAL_UPDATE_PREFIX=base + "/dl/")
    env.pop("PENPAL_AFTER_UPDATE_ARGS", None)
    subprocess.Popen([os.path.join(old_dir, "PenPal.exe")], cwd=old_dir, env=env)
    with open(os.path.join(old_dir, "_internal", "public", "index.html"), encoding="utf-8"):
        pass
    old_version = os.environ.get("OLD_VERSION", "2.10.0")
    port = wait_for(old_version, 90)
    if not port:
        return "the old version (%s) never answered" % old_version
    print("ok   Pen Pal %s is open on port %d" % (old_version, port))
    r = ask(port, "/api/update?force=1")
    if not (r.get("newer") and r.get("canInstall")):
        return "it does not offer the update: %s" % r
    print("ok   it offers %s" % r["latest"])
    ask(port, "/api/update/download", {})
    for _ in range(120):
        st = ask(port, "/api/update/status")
        if st["state"] != "downloading":
            break
        time.sleep(1)
    if st["state"] != "ready":
        return "the download failed: %s" % st
    print("ok   downloaded and checked")
    ask(port, "/api/update/apply", {}, timeout=120)
    port = wait_for(server.APP_VERSION, 180)
    if not port:
        return "the updated copy never answered"
    print("ok   it closed, swapped itself and opened again as %s" % server.APP_VERSION)
    d = ask(port, "/api/data")
    if [p["title"] for p in d["poems"]] != ["Kept Through The Update"]:
        return "the data changed: %s" % d
    print("ok   the data is the same")
    return ""


if __name__ == "__main__":
    problem = main(sys.argv[1], sys.argv[2])
    subprocess.run(["taskkill", "/F", "/IM", "PenPal.exe"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    if problem:
        print("FAIL " + problem)
        sys.exit(1)
