"""Pen Pal: the Obsidian vault your poems live in.

Pen Pal lists notes by name. It opens a note only to count its lines: the text goes to the page, is counted
there (countLines in logic.js) and is dropped. Nothing here writes to the vault, and no poem is ever saved.

Which folder the vault is in belongs to this PC (settings.json). The vault's name and the notes' places
inside it travel with your data, because the vault itself is the same one on every device.
Python standard library only.
"""
import json
import os
import sys
import threading

MAX_NOTES = 20000
MAX_BYTES = 1024 * 1024  # a poem is a few kilobytes; anything this big is not one
READ_TIMEOUT = 25  # an iCloud file that lives only online is downloaded when it is opened


def config_file():
    """Obsidian's own list of vaults on this computer."""
    env = os.environ.get("PENPAL_OBSIDIAN_CONFIG")
    if env:
        return env
    home = os.path.expanduser("~")
    if sys.platform.startswith("win"):
        return os.path.join(os.environ.get("APPDATA") or os.path.join(home, "AppData", "Roaming"), "obsidian", "obsidian.json")
    if sys.platform == "darwin":
        return os.path.join(home, "Library", "Application Support", "obsidian", "obsidian.json")
    return os.path.join(home, ".config", "obsidian", "obsidian.json")


def known_vaults():
    """[{name, path}] for the vaults Obsidian has open on this PC, most recent first."""
    try:
        with open(config_file(), "r", encoding="utf-8") as f:
            vaults = json.load(f).get("vaults")
    except (OSError, ValueError, AttributeError):
        return []
    rows = []
    for v in (vaults.values() if isinstance(vaults, dict) else []):
        path = v.get("path") if isinstance(v, dict) else None
        if isinstance(path, str) and os.path.isdir(path):
            ts = v.get("ts")
            rows.append((-(ts if isinstance(ts, (int, float)) else 0), {"name": os.path.basename(os.path.normpath(path)), "path": os.path.normpath(path)}))
    rows.sort(key=lambda r: (r[0], r[1]["name"].lower()))
    return [r[1] for r in rows]


def find_root(folder):
    """The vault a folder belongs to: itself or a parent holding .obsidian. Returns (root, inside) or (None, "")."""
    here = os.path.abspath(folder)
    inside = []
    while True:
        if os.path.isdir(os.path.join(here, ".obsidian")):
            return here, "/".join(reversed(inside))
        up = os.path.dirname(here)
        if up == here:
            return None, ""
        inside.append(os.path.basename(here))
        here = up


def check(folder):
    """(root, inside, error). `inside` is set when a folder within the vault was picked, like Poems."""
    folder = str(folder or "").strip().strip('"').strip()
    if not folder:
        return "", "", None
    if not os.path.isabs(folder):
        return None, "", "Please give the full path, for example C:\\Users\\you\\iCloudDrive\\iCloud~md~obsidian\\Notes."
    if not os.path.isdir(folder):
        return None, "", "That folder does not exist on this PC."
    root, inside = find_root(folder)
    if not root:
        return None, "", "That folder is not an Obsidian vault. Pick the folder Obsidian opens, the one your notes are in."
    return root, inside, None


def list_notes(root):
    """Every note's place in the vault, and the folders that hold any. Names only; no note is opened."""
    notes, counts, more = [], {}, False
    for base, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if not d.startswith("."))  # .obsidian, .trash, .git
        rel = os.path.relpath(base, root).replace(os.sep, "/")
        rel = "" if rel == "." else rel
        for name in sorted(files):
            if name.startswith(".") and name.lower().endswith(".md.icloud"):
                name = name[1:-7]  # how a Mac shows a note that has not been downloaded yet
            if name.startswith(".") or not name.lower().endswith(".md"):
                continue
            if len(notes) >= MAX_NOTES:
                more = True
                break
            notes.append({"path": (rel + "/" if rel else "") + name, "title": name[:-3]})
            up = rel
            while up:
                counts[up] = counts.get(up, 0) + 1
                up = up.rpartition("/")[0]
        if more:
            break
    folders = [{"path": p, "count": counts[p]} for p in sorted(counts, key=str.lower)]
    return {"notes": notes, "folders": folders, "truncated": more}


def note_path(root, rel):
    """The file for a place in the vault, or None if it is not a note inside it."""
    rel = str(rel or "").replace("\\", "/")
    parts = rel.split("/")
    if not rel.lower().endswith(".md") or rel.startswith("/") or ":" in parts[0] or any(p in ("", ".", "..") or p.startswith(".") for p in parts):
        return None
    path = os.path.realpath(os.path.join(root, *parts))
    base = os.path.realpath(root)
    return path if os.path.normcase(path).startswith(os.path.normcase(base) + os.sep) else None


def read_note(root, rel, timeout=READ_TIMEOUT):
    """(text, error). Waits for a cloud download, but not forever."""
    path = note_path(root, rel)
    if not path:
        return None, "That is not a note in your vault."
    out = {}

    def work():
        try:
            if os.path.getsize(path) > MAX_BYTES:
                out["error"] = "That note is too long to be a poem."
                return
            with open(path, "rb") as f:
                out["text"] = f.read(MAX_BYTES).decode("utf-8-sig", errors="replace")
        except FileNotFoundError:
            out["error"] = "The note is not there any more. It may have been moved or renamed."
        except OSError as e:
            out["error"] = "Could not open the note: %s" % (e.strerror or e)

    t = threading.Thread(target=work, daemon=True)
    t.start()
    t.join(timeout)
    if t.is_alive():
        return None, "The note is still downloading. Try again in a moment."
    return out.get("text"), out.get("error")
