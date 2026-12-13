"""Check the local replay viewer with a fixture or a complete, separately supplied nine-map pool."""
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import sys
import tempfile
from threading import Thread
from types import SimpleNamespace
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts/bots"))
from replay_lab import POOL, viewer


class ReplayTextures(unittest.TestCase):
    def setUp(self):
        self.work = tempfile.TemporaryDirectory()
        self.addCleanup(self.work.cleanup)
        self.workdir = Path(self.work.name)
        self.maps = self.workdir / "maps"

    def start_viewer(self):
        app = viewer(SimpleNamespace(maps=self.maps, out=self.workdir, port=0))
        self.addCleanup(app.server_close)
        worker = Thread(target=app.serve_forever, kwargs={"poll_interval": .02}, daemon=True)
        worker.start()
        self.addCleanup(worker.join)
        self.addCleanup(app.shutdown)
        self.address = app.server_address

    def check_asset(self, path, content_type=None, payload=None):
        conn = HTTPConnection(*self.address, timeout=10)
        try:
            conn.request("GET", path, headers={"Accept-Encoding": "identity"})
            result = conn.getresponse()
            self.assertEqual(result.status, 200 if content_type else 404, path)
            if content_type:
                self.assertEqual(result.getheader("Content-Type"), content_type, path)
                self.assertEqual(result.read(), payload, path)
        finally:
            conn.close()

    def test_read_only_named_images(self):
        folder = self.maps / "de_mirage/render"
        folder.mkdir(parents=True)
        name = "prop-0123456789abcdef.webp"
        for item in [name, "prop-01.webp", "extra.webp", "map.bin", "map.gltf"]:
            (folder / item).write_bytes(b"fixture")
        self.start_viewer()
        prefix = "/map/de_mirage/"
        self.check_asset(prefix + name, "image/webp", b"fixture")
        self.check_asset(prefix + "map.bin", "application/octet-stream", b"fixture")
        self.check_asset(prefix + "map.gltf", "model/gltf+json", b"fixture")
        for path in [prefix + "prop-01.webp", prefix + "extra.webp", prefix + "../map.bin",
                     "/map/de_unknown/" + name]:
            self.check_asset(path)

    @unittest.skipUnless(os.getenv("DUSTII_REPLAY_TEXTURE_POOL"), "Requires a local map pool")
    def test_map_image_references(self):
        self.maps = Path(os.environ["DUSTII_REPLAY_TEXTURE_POOL"])
        self.start_viewer()
        count = 0
        for name in sorted(POOL):
            folder = self.maps / name / "render"
            model = json.loads((folder / "map.gltf").read_bytes())
            for image in model.get("images", []):
                uri = image.get("uri")
                if not uri or uri.startswith("data:"):
                    continue
                self.assertRegex(uri, r"^prop-[a-f0-9]{16}\.webp$")
                self.check_asset(f"/map/{name}/{uri}", "image/webp", (folder / uri).read_bytes())
                count += 1
        self.assertGreater(count, 0)
        print(f"Checked {count} external images across {len(POOL)} maps.")


if __name__ == "__main__":
    unittest.main()
