"""Bundle the self-hosted game with its client source, server and game-local demo lab."""
import argparse
import hashlib
import json
import subprocess
import sys
import tarfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/'scripts/maps'))
from door_visuals import validate_archive
ap = argparse.ArgumentParser()
ap.add_argument("dist", type=Path)
ap.add_argument("output", type=Path)
ap.add_argument("--media",type=Path,required=True,help="Verified shared media.tgz from online-v1.4.0-perf.6")
ap.add_argument("--maps", type=Path, help="Map archive distributed with this program")
args = ap.parse_args()
if args.maps:
    validate_archive(args.maps)
dist, output = args.dist.resolve(), args.output.resolve()
output.mkdir(parents=True, exist_ok=True)
entries = {}

def add(file, name=None):
    if not file.is_file() or file.is_symlink():
        raise ValueError(str(file))
    entries[name or file.relative_to(root).as_posix()] = file

for name in ("Share-Game.cmd","Start-Performance.cmd","Start-Bot-Lab.cmd","LICENSE.md","THIRD-PARTY-NOTICES.md",
             "package.json","package-lock.json","vite.config.js","index.html","private.html","portal-tools.html",
             "scripts/start-performance.ps1","scripts/share-game.mjs","scripts/package-selfhost.py",
             "scripts/maps/navigation-movement.mjs","scripts/maps/load-private-physics.mjs","scripts/maps/transport-schema.mjs","scripts/maps/door_visuals.py",
             "scripts/weapon-assets/list-packaged-skins.mjs","scripts/demos/viewer_tracks.py","scripts/demos/fetch-viewer-rounds.py","scripts/demos/probe-camera-poses.py","scripts/demos/measure-camera-poses.mjs",
             "docs/LOCAL-HOST.md","docs/ASSETS.md","public/sw.js","public/manifest.webmanifest"):
    add(root/name)
for dirname,extensions in [
    ("client",{".js",".css",".svg",".png",".webp",".json",".glb",".mp3",".otf",".html"}),
    ("server",{".js",".json",".onnx"}),("shared",{".js",".json"}),
    ("scripts/maps/mode-ui",{".js",".css",".vue",".html",".json",".svg",".woff2",".png",".ttf",".txt"}),
    ("scripts/maps/mode-previews",{".webp",".png",".json",".avif",".jpg"}),("scripts/bots",{".py",".mjs",".html",".js",".ps1"}),
    ("public/icons",{".png"})]:
    for f in (root/dirname).rglob("*"):
        if f.is_file() and f.suffix in extensions:add(f)
for f in (root/"public/assets").glob("asset-manifest*.json"):add(f)
if not (dist/"scripts/maps/mode-ui/index.html").is_file():raise ValueError("Build the Vue lobby first")
for f in dist.rglob("*"):
    if f.is_file():add(f,"dist/"+f.relative_to(dist).as_posix())
library="assets/weapons/cs2-skins/"
for name in ("library/index.html","library/loadout.csv","library/reference.csv","expansion/manifest.json","stock-guns/manifest.json","popular/manifest.json","knives/manifest.json"):
    add(root/"public"/library/name,"dist/"+library+name)
staged=json.loads(subprocess.check_output(["node","scripts/weapon-assets/list-packaged-skins.mjs"],cwd=root))
with args.media.open("rb") as stream:
    if hashlib.file_digest(stream,"sha256").hexdigest()!="b64df5d70e072d95a44f188b09473b0482d375ded2cef8c8ee0bac5ceaaff9ba":raise ValueError("Unexpected base media.tgz")
required={e["path"]:e["sha256"] for e in staged}
with tarfile.open(args.media,"r|gz") as media:
    for item in media:
        name=item.name.removeprefix("./")
        if item.isfile() and name in required:
            with media.extractfile(item) as stream:
                if hashlib.file_digest(stream,"sha256").hexdigest()==required[name]:del required[name]
for name,digest in required.items():
    f=root/"public"/name
    if hashlib.sha256(f.read_bytes()).hexdigest()!=digest:raise ValueError(name)
    add(f,"dist/"+name)
asset=output/"game.tgz"
with tarfile.open(asset.with_suffix(".part"),"w:gz",compresslevel=4) as tar:
    for name,f in sorted(entries.items()):tar.add(f,name,recursive=False)
asset.with_suffix(".part").replace(asset)
with asset.open("rb") as stream:digest=hashlib.file_digest(stream,"sha256").hexdigest()
maps_hash = "342eb0be0326d723a780e7d5cc6e3360d3989fe32465249a0c54481a862a419a"
maps_filename = "maps-v1-doors.tgz"
if args.maps:
    maps_filename = args.maps.name
    with args.maps.open("rb") as stream:
        maps_hash = hashlib.file_digest(stream, "sha256").hexdigest()
(output/"SHA256SUMS.txt").write_text(digest+"  game.tgz\n"+
    maps_hash+"  "+maps_filename+"\n"+
    "b64df5d70e072d95a44f188b09473b0482d375ded2cef8c8ee0bac5ceaaff9ba  media.tgz\n",encoding="ascii")
print(len(entries),"files",asset.stat().st_size,"bytes",digest)

