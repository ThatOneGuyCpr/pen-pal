"""2.9: the Obsidian vault. Notes are listed by name, opened only to be counted, and never written or saved."""
import http.client
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import server  # noqa: E402
import vault  # noqa: E402

POEM = "---\ntags: [poem]\n---\n# Salt Line\n\nThe tide comes in\nwith nothing in its hands\n"


class VaultCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = os.path.join(self.tmp.name, "My Vault")
        for p, text in {".obsidian/app.json": "{}", ".trash/Old.md": "x", "Poems/Salt Line.md": POEM, "Poems/New/Porch.md": "a\nb\n", "Poems/pic.png": "", "Work/Budget.md": "secret plan",
                        "Loose.md": "", "Poems/.Cloud.md.icloud": ""}.items():
            f = os.path.join(self.root, *p.split("/"))
            os.makedirs(os.path.dirname(f), exist_ok=True)
            with open(f, "w", encoding="utf-8", newline="") as fh:
                fh.write(text)
        self.data = os.path.join(self.tmp.name, "data")
        os.makedirs(self.data)
        server.set_data_dir(self.data)

    def tearDown(self):
        self.tmp.cleanup()


class VaultTests(VaultCase):
    def test_finds_the_vault_from_a_folder_inside_it(self):
        self.assertEqual(vault.check(self.root), (self.root, "", None))
        self.assertEqual(vault.check('"%s"' % os.path.join(self.root, "Poems", "New")), (self.root, "Poems/New", None))
        self.assertEqual(vault.check(""), ("", "", None))
        self.assertIn("not an Obsidian vault", vault.check(self.data)[2])
        self.assertIn("does not exist", vault.check(os.path.join(self.root, "nope"))[2])
        self.assertIn("full path", vault.check("Poems")[2])

    def test_lists_names_without_opening_anything(self):
        real = open
        with mock.patch("builtins.open", side_effect=AssertionError("opened a note")):
            res = vault.list_notes(self.root)
        self.assertIs(open, real)
        self.assertEqual([n["path"] for n in res["notes"]], ["Loose.md", "Poems/Cloud.md", "Poems/Salt Line.md", "Poems/New/Porch.md", "Work/Budget.md"])
        self.assertEqual(res["notes"][2]["title"], "Salt Line")
        self.assertEqual(res["folders"], [{"path": "Poems", "count": 3}, {"path": "Poems/New", "count": 1}, {"path": "Work", "count": 1}])
        self.assertFalse(res["truncated"])
        with mock.patch.object(vault, "MAX_NOTES", 2):
            self.assertTrue(vault.list_notes(self.root)["truncated"])

    def test_reads_only_notes_inside_the_vault(self):
        self.assertEqual(vault.read_note(self.root, "Poems/Salt Line.md"), (POEM, None))
        outside = os.path.join(self.tmp.name, "private.md")
        with open(outside, "w") as f:
            f.write("no")
        for bad in ("../private.md", "Poems/../../private.md", outside, "/etc/passwd", "Poems/pic.png", ".trash/Old.md", ".obsidian/app.json", "C:/x.md", "", None):
            text, err = vault.read_note(self.root, bad)
            self.assertIsNone(text, bad)
            self.assertIn("not a note in your vault", err)
        if hasattr(os, "symlink") and not sys.platform.startswith("win"):
            os.symlink(outside, os.path.join(self.root, "Poems", "link.md"))
            self.assertIsNone(vault.read_note(self.root, "Poems/link.md")[0], "a link leading out of the vault")
        self.assertIn("moved or renamed", vault.read_note(self.root, "Poems/Gone.md")[1])
        with mock.patch.object(vault, "MAX_BYTES", 5):
            self.assertIn("too long", vault.read_note(self.root, "Poems/Salt Line.md")[1])

    def test_a_note_still_downloading_does_not_hang(self):
        with mock.patch.object(vault.os.path, "getsize", side_effect=lambda p: time.sleep(5)):
            started = time.time()
            text, err = vault.read_note(self.root, "Poems/Salt Line.md", timeout=0.2)
        self.assertIsNone(text)
        self.assertIn("still downloading", err)
        self.assertLess(time.time() - started, 2)

    def test_the_vaults_obsidian_knows_about(self):
        cfg = os.path.join(self.tmp.name, "obsidian.json")
        with mock.patch.dict(os.environ, {"PENPAL_OBSIDIAN_CONFIG": cfg}):
            self.assertEqual(vault.known_vaults(), [])
            for junk in ("not json", "[]", '{"vaults": 3}', '{"vaults": {"a": 1, "b": {"path": 5}}}'):
                with open(cfg, "w") as f:
                    f.write(junk)
                self.assertEqual(vault.known_vaults(), [])
            other = os.path.join(self.tmp.name, "Second")
            os.makedirs(other)
            with open(cfg, "w") as f:
                json.dump({"vaults": {"a": {"path": other, "ts": 1}, "b": {"path": self.root, "ts": 5, "open": True}, "c": {"path": "/not/here", "ts": 9}}}, f)
            self.assertEqual([v["name"] for v in vault.known_vaults()], ["My Vault", "Second"])


class VaultRoutes(VaultCase):
    def setUp(self):
        super().setUp()
        self.httpd, self.port = server.make_server(18890)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        super().tearDown()

    def call(self, method, path, obj=None, header=True):
        c = http.client.HTTPConnection("127.0.0.1", self.port)
        h = {"Content-Type": "application/json"}
        if header:
            h["X-Pen-Pal"] = "1"
        c.request(method, path, body=None if obj is None else json.dumps(obj), headers=h)
        r = c.getresponse()
        out = (r.status, json.loads(r.read() or b"null"))
        c.close()
        return out

    def test_choose_list_and_read(self):
        s, v = self.call("GET", "/api/obsidian")
        self.assertEqual((s, v["vault"], v["name"]), (200, "", ""))
        self.assertEqual(self.call("GET", "/api/obsidian/notes")[0], 400)
        self.assertEqual(self.call("PUT", "/api/obsidian/read", {"paths": []})[0], 400)
        s, v = self.call("PUT", "/api/obsidian", {"vault": self.data})
        self.assertEqual(s, 400)
        s, v = self.call("PUT", "/api/obsidian", {"vault": os.path.join(self.root, "Poems")})
        self.assertEqual((s, v["vault"], v["name"], v["inside"]), (200, self.root, "My Vault", "Poems"))
        self.assertEqual(len(self.call("GET", "/api/obsidian/notes")[1]["notes"]), 5)
        s, v = self.call("PUT", "/api/obsidian/read", {"paths": ["Poems/Salt Line.md", "Poems/Gone.md", "../data/settings.json"]})
        self.assertEqual(v["notes"]["Poems/Salt Line.md"]["text"], POEM)
        self.assertIn("moved", v["notes"]["Poems/Gone.md"]["error"])
        self.assertIn("not a note", v["notes"]["../data/settings.json"]["error"])
        # another web page cannot ask: it cannot send the header
        self.assertEqual(self.call("PUT", "/api/obsidian/read", {"paths": ["Poems/Salt Line.md"]}, header=False)[0], 403)
        self.assertEqual(self.call("PUT", "/api/obsidian/read", {"paths": ["x.md"] * 41})[0], 400)
        # the other settings on this PC stay as they were
        self.call("PUT", "/api/settings", {"titleBar": "windows"})
        self.assertEqual(self.call("GET", "/api/obsidian")[1]["name"], "My Vault")
        self.assertEqual(server.load_settings()["titleBar"], "windows")
        # and the poem is nowhere in Pen Pal's own folder
        for base, _dirs, files in os.walk(self.data):
            for f in files:
                with open(os.path.join(base, f), "rb") as fh:
                    self.assertNotIn(b"tide", fh.read(), f)
        self.assertEqual(self.call("PUT", "/api/obsidian", {"vault": ""})[1]["vault"], "")

    def test_a_vault_that_is_gone_is_said_not_forgotten(self):
        self.call("PUT", "/api/obsidian", {"vault": self.root})
        os.rename(self.root, self.root + " moved")
        s, v = self.call("GET", "/api/obsidian")
        self.assertIn("not there right now", v["error"])
        self.assertEqual(v["vault"], self.root)


class OpenNote(unittest.TestCase):
    def test_only_obsidian_links(self):
        import penpal
        api = penpal.Api()
        with mock.patch.object(penpal.subprocess, "Popen") as run, mock.patch.object(penpal.os, "startfile", create=True) as start:
            for bad in ("https://example.com", "file:///C:/x.exe", "obsidian://new?file=x&content=y", "C:\\x.exe", "", None, "obsidian://open?vault=a\ncalc"):
                self.assertIn("not an Obsidian link", api.open_note(bad))
            self.assertFalse(run.called or start.called)
            self.assertEqual(api.open_note("obsidian://open?vault=a&file=b"), "")
            self.assertTrue(run.called or start.called)


if __name__ == "__main__":
    unittest.main()
