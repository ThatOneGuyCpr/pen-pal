"""Pen Pal: checking for and installing updates from the GitHub releases page.

Standard library only. Since 2.6.0 Pen Pal ships as a folder (PenPal.exe plus _internal), zipped as
PenPal-windows.zip. A single-file exe unpacks itself every time it starts, and antivirus programs
often mistake that for malware; the folder build doesn't. The flow:
  check()          ask GitHub for the latest release and compare it with this version
  Downloader       fetch PenPal-windows.zip next to the running program as PenPal-update.zip, checking
                   that it comes from this repo's releases, has the published size and sha256
                   fingerprint, and is a zip
  stage_update()   unpack it into _update next to PenPal.exe and check it holds a whole Pen Pal
  relaunch()       start _update\\PenPal.exe --finish-update <install folder> --wait-pid <this process>;
                   this copy then closes
  finish_update()  (run by that staged copy) once the old copy has exited: PenPal.exe -> PenPal.old.exe,
                   _internal -> _internal.old, copy the new ones in, start the new PenPal.exe.
                   If anything fails, the old files are put back.
  cleanup_old()    the new copy deletes the .old files and _update the next time it starts
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile

REPO = "ThatOneGuyCpr/pen-pal"
API_URL = os.environ.get("PENPAL_UPDATE_API") or "https://api.github.com/repos/%s/releases/latest" % REPO
ALLOWED_PREFIX = os.environ.get("PENPAL_UPDATE_PREFIX") or "https://github.com/%s/releases/download/" % REPO
RELEASES_PAGE = "https://github.com/%s/releases" % REPO
ASSET_NAME = "PenPal-windows.zip"
EXE_NAME = "PenPal.exe"
INTERNAL = "_internal"  # PyInstaller --onedir puts everything but the exe here
STAGE = "_update"
USER_AGENT = "PenPal-updater"


def unblock(folder, remove=os.remove):
    """Take Windows' "this came from the internet" mark off the program's own files, and return how many had it.
    Explorer puts the mark (a Zone.Identifier stream) on every file it extracts from a downloaded zip, and .NET
    then refuses to load the marked libraries the window needs: "Failed to resolve Python.Runtime.Loader".
    This is what ticking Unblock on the zip does, only for the files next to PenPal.exe that Pen Pal put there."""
    n = 0
    for root, _dirs, files in os.walk(os.path.join(folder, INTERNAL)):
        for name in files:
            if name.lower().endswith((".dll", ".exe", ".pyd")):
                try:
                    remove(os.path.join(root, name) + ":Zone.Identifier")
                    n += 1
                except OSError:
                    pass  # not marked, or a folder we can't write to
    return n


def parse_version(v):
    """'v2.10.1' -> (2, 10, 1). Anything after a '-' (pre-release) is ignored. Bad input -> ()."""
    v = str(v or "").strip().lstrip("vV").split("-")[0]
    try:
        return tuple(int(p) for p in v.split("."))
    except ValueError:
        return ()


def is_newer(latest, current):
    a, b = parse_version(latest), parse_version(current)
    if not a or not b:
        return False
    n = max(len(a), len(b))
    return a + (0,) * (n - len(a)) > b + (0,) * (n - len(b))


def _get(url, timeout):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/vnd.github+json"})
    return urllib.request.urlopen(req, timeout=timeout)  # noqa: S310  (https GitHub URLs only)


def fetch_latest(timeout=10):
    """The latest release, reduced to what Pen Pal needs. Raises on network or format problems."""
    with _get(API_URL, timeout) as r:
        rel = json.loads(r.read().decode("utf-8"))
    asset = None
    for a in rel.get("assets") or []:
        if a.get("name") == ASSET_NAME:
            digest = str(a.get("digest") or "")
            asset = {
                "url": str(a.get("browser_download_url") or ""),
                "size": int(a.get("size") or 0),
                "sha256": digest[7:].lower() if digest.startswith("sha256:") else "",
            }
            break
    return {
        "version": str(rel.get("tag_name") or "").lstrip("vV"),
        "notes": str(rel.get("body") or "")[:4000],
        "page": str(rel.get("html_url") or RELEASES_PAGE),
        "asset": asset,
    }


def check(current, timeout=10):
    """Never raises. Returns {current, latest, newer, notes, page, size, error}."""
    try:
        rel = fetch_latest(timeout)
    except Exception as e:  # noqa: BLE001
        return {"current": current, "latest": "", "newer": False, "notes": "", "page": RELEASES_PAGE, "size": 0, "error": "Could not reach GitHub: %s" % e}
    return {
        "current": current,
        "latest": rel["version"],
        "newer": is_newer(rel["version"], current),
        "notes": rel["notes"],
        "page": rel["page"],
        "size": rel["asset"]["size"] if rel["asset"] else 0,
        "hasAsset": bool(rel["asset"]),
        "error": "",
        "_asset": rel["asset"],
    }


class Downloader:
    """Downloads one release asset in a background thread. `state` is safe to read at any time."""

    def __init__(self):
        self.lock = threading.Lock()
        self.state = {"state": "idle", "got": 0, "total": 0, "error": "", "version": "", "path": ""}

    def snapshot(self):
        with self.lock:
            return dict(self.state)

    def _set(self, **kw):
        with self.lock:
            self.state.update(kw)

    def start(self, asset, version, dest):
        with self.lock:
            if self.state["state"] == "downloading":
                return False
            self.state = {"state": "downloading", "got": 0, "total": int(asset.get("size") or 0), "error": "", "version": version, "path": dest}
        threading.Thread(target=self._run, args=(asset, dest), daemon=True).start()
        return True

    def _run(self, asset, dest):
        part = dest + ".part"
        try:
            url = asset.get("url") or ""
            if not url.startswith(ALLOWED_PREFIX):
                raise ValueError("The download link does not point at Pen Pal's own releases.")
            h = hashlib.sha256()
            got = 0
            with _get(url, 30) as r, open(part, "wb") as f:
                while True:
                    chunk = r.read(256 * 1024)
                    if not chunk:
                        break
                    if got == 0 and not chunk.startswith(b"PK\x03\x04"):
                        raise ValueError("The downloaded file is not a Pen Pal package.")
                    f.write(chunk)
                    h.update(chunk)
                    got += len(chunk)
                    self._set(got=got)
            if asset.get("size") and got != asset["size"]:
                raise ValueError("The download was incomplete (%d of %d bytes)." % (got, asset["size"]))
            if asset.get("sha256") and h.hexdigest() != asset["sha256"]:
                raise ValueError("The download's fingerprint does not match the release, so it was thrown away.")
            os.replace(part, dest)
            self._set(state="ready")
        except Exception as e:  # noqa: BLE001
            try:
                if os.path.exists(part):
                    os.remove(part)
            except OSError:
                pass
            self._set(state="error", error=str(e))


def paths_for(exe_path):
    """Where everything goes, next to the running PenPal.exe."""
    d = os.path.dirname(os.path.abspath(exe_path))
    return {"dir": d, "new": os.path.join(d, "PenPal-update.zip"), "stage": os.path.join(d, STAGE),
            "exe": os.path.join(d, EXE_NAME), "internal": os.path.join(d, INTERNAL),
            "old": os.path.join(d, "PenPal.old.exe"), "old_internal": os.path.join(d, INTERNAL + ".old")}


def app_dir_of(exe_path):
    return os.path.dirname(os.path.abspath(exe_path))


def _rmtree(path):
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
    elif os.path.lexists(path):
        os.remove(path)


def stage_update(exe_path, zip_path):
    """Unpack the downloaded zip into _update and check it. Returns the staged PenPal.exe.
    The zip may hold PenPal.exe at its top or inside one folder (the release has a "Pen Pal" folder)."""
    stage = paths_for(exe_path)["stage"]
    _rmtree(stage)
    os.makedirs(stage)
    with zipfile.ZipFile(zip_path) as z:
        allnames = [n.replace("\\", "/") for n in z.namelist()]
        for n in allnames:
            if n.startswith("/") or ":" in n or ".." in n.split("/"):
                raise ValueError("The update package has unsafe file names.")
        exes = [n for n in allnames if n.split("/")[-1] == EXE_NAME and n.count("/") <= 1]
        if len(exes) != 1:
            raise ValueError("The update package does not hold Pen Pal.")
        prefix = exes[0][: -len(EXE_NAME)]
        for info, n in zip(z.infolist(), allnames):
            if n.endswith("/") or not n.startswith(prefix):
                continue
            dest = os.path.join(stage, *n[len(prefix):].split("/"))
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with z.open(info) as src, open(dest, "wb") as out:
                shutil.copyfileobj(src, out)
    exe = os.path.join(stage, EXE_NAME)
    with open(exe, "rb") as f:
        if f.read(2) != b"MZ":
            raise ValueError("The update package's PenPal.exe is not a Windows program.")
    if not os.path.isdir(os.path.join(stage, INTERNAL)):
        raise ValueError("The update package is missing Pen Pal's _internal folder.")
    try:
        os.remove(zip_path)
    except OSError:
        pass
    return exe


def wait_for_exit(pid, timeout=120.0):
    """Wait for the old copy to close. True if it did (or was already gone)."""
    if not pid:
        return True
    if sys.platform.startswith("win"):
        import ctypes  # noqa: PLC0415
        k32 = ctypes.windll.kernel32
        h = k32.OpenProcess(0x00100000, False, int(pid))  # SYNCHRONIZE
        if not h:
            return True
        try:
            return k32.WaitForSingleObject(h, int(timeout * 1000)) == 0
        finally:
            k32.CloseHandle(h)
    end = time.time() + timeout
    while time.time() < end:
        try:
            os.kill(int(pid), 0)
        except OSError:
            return True
        time.sleep(0.2)
    return False


def _retry(fn, tries, wait):
    for i in range(tries):
        try:
            return fn()
        except OSError:
            if i == tries - 1:
                raise
            time.sleep(wait)
    return None


def finish_update(stage_dir, target_dir, tries=40, wait=0.5):
    """Run by the staged copy after the old one has exited: swap the new program into target_dir.
    Only PenPal.exe and _internal change; a data folder next to them is never touched.
    Returns the installed PenPal.exe. If anything fails, the old files are put back and the error raised."""
    p = paths_for(os.path.join(target_dir, EXE_NAME))
    for leftover in (p["old"], p["old_internal"]):
        try:
            _rmtree(leftover)
        except OSError:
            pass
    moved = []  # (where the old one went, where it came from)
    try:
        if os.path.lexists(p["internal"]):
            _retry(lambda: os.replace(p["internal"], p["old_internal"]), tries, wait)
            moved.append((p["old_internal"], p["internal"]))
        if os.path.lexists(p["exe"]):
            _retry(lambda: os.replace(p["exe"], p["old"]), tries, wait)
            moved.append((p["old"], p["exe"]))
        shutil.copytree(os.path.join(stage_dir, INTERNAL), p["internal"])
        shutil.copy2(os.path.join(stage_dir, EXE_NAME), p["exe"])
    except Exception:
        for frm, back in reversed(moved):
            try:
                _rmtree(back)  # anything half-copied
                os.replace(frm, back)
            except OSError:
                pass
        raise
    return p["exe"]


def relaunch(exe_path, args=()):
    kw = {"close_fds": True}
    if sys.platform.startswith("win"):
        kw["creationflags"] = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    return subprocess.Popen([exe_path, *args], cwd=os.path.dirname(exe_path), **kw)  # noqa: S603


def cleanup_old(exe_path, tries=5, wait=1.0):
    """Delete what the last update left behind: the old program, the old _internal folder, the _update
    folder and any stray download. The staged copy may still be closing, so keep retrying."""
    p = paths_for(exe_path)
    left = [p["old"], p["old_internal"], p["stage"], p["new"], p["new"] + ".part"]
    for i in range(tries):
        still = []
        for path in left:
            try:
                _rmtree(path)
            except OSError:
                still.append(path)
        if not still:
            return True
        left = still
        if i < tries - 1:
            time.sleep(wait)
    return False
