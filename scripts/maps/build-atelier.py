"""Build a new review pool from an immutable, sealed nine-map baseline.

Run with normal Python (NumPy, SciPy, Shapely 2, Pillow, Node and Blender 5).
The original pool and live releases are never opened for writing.
"""
import argparse
from hashlib import sha256
import json
import shutil
from pathlib import Path
import subprocess
import sys

from atelier_recipes import BOOK
from atelier_surfaces import stage_surface
from site_marking_source import placed_markings, paint_ranges, source_file

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def read(p):
    return json.loads(p.read_bytes())


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ('base','work'):
        p.add_argument(name,type=Path)
    for name in ('library','review'):
        p.add_argument('--'+name,type=Path,required=True)
    p.add_argument('--extra',type=Path,default=REPO/'artifacts/performance-maps/source-extra')
    p.add_argument('--blender',default='blender')
    p.add_argument('--resume-geometry',action='store_true',help='Use completed unlit stages in work')
    p.add_argument('--map',action='append',choices=BOOK,help='Re-bake selected maps in a previous build')
    args=p.parse_args()
    base,work=args.base.resolve(),args.work.resolve()
    if not __debug__ or base.is_relative_to(work) or work.is_relative_to(base):
        p.error('Use distinct source and work trees with Python assertions enabled')
    dest=work/'maps-v1'
    if not args.resume_geometry and dest.exists():
        p.error('Use a fresh work directory or resume reviewed geometry')
    if args.map and not (args.resume_geometry and (dest/'catalog.json').is_file()):
        p.error('--map requires a previously completed build')
    old={row['id']:row for row in read(base/'catalog.json')['maps']}
    assert set(old)==set(BOOK)
    for mid,entry in old.items():
        folder=base/mid/'render'
        digest=sha256((folder/'map.gltf').read_bytes()).hexdigest()
        assert digest==entry['renderSha256'] and 'atelier' not in read(folder/'map.gltf')['extras']
    geo=work/'geo'
    openings=geo/'openings'
    traces=args.review/'eight-finishes/traces'
    def raw(mid):
        rev=read(base/mid/'render/map.gltf')['extras']['reviewedSource']
        for path in (args.library/mid).glob('*/raw/map.gltf'):
            if sha256(path.read_bytes()).hexdigest()==rev:
                return path
        raise FileNotFoundError(mid+': matching high detail source missing')
    def blender(name,*params):
        # Blender's BMesh link order affects face anchors. A single worker
        # keeps authored seam and prop decisions reproducible between runs.
        threads='3' if name in ('relief','light') else '1'
        subprocess.run([args.blender,'-b','--factory-startup','-t',threads,'--python-exit-code','1',
                        '-P',HERE/('atelier-'+name+'.py'),'--',*params],check=True)
    def run(name,*params):
        subprocess.run([sys.executable,HERE/(name+'.py'),*params],check=True)
    geo.mkdir(parents=True,exist_ok=True)
    (work/'qa/routes').mkdir(parents=True,exist_ok=True)
    shutil.copyfile(HERE/'atelier-desert-cameras.json',geo/'desert-cameras.json')
    shutil.copyfile(HERE/'atelier-cameras.json',work/'qa/routes/cameras.json')
    if not args.resume_geometry:
        blender('desert',base,geo,args.review,raw('de_dust2'),raw('de_mirage'))
        blender('geometry',base,geo,traces)
        blender('desert-palace',geo,geo/'rooms',raw('de_mirage'),base,'--rooms')
        blender('scaffold',geo,geo/'scaffold',traces,args.extra/'de_vertigo/key-colors/map.gltf')
        run('atelier-openings',base,geo,traces,args.library,openings)
        blender('props',geo,openings,geo/'props',traces,args.library,args.extra)
        blender('relief',work/'relief')
    selected=work/'selected'
    branches={'de_dust2':geo,'de_mirage':geo/'rooms','de_ancient':openings,'de_vertigo':geo/'scaffold'}
    for mid in args.map or BOOK:
        source=branches.get(mid,geo/'props')/mid/'render'
        target=selected/mid/'render'
        target.mkdir(exist_ok=True,parents=True)
        assert read(source/'map.gltf')['extras']['reviewedSource']==read(base/mid/'render/map.gltf')['extras']['reviewedSource']
        stage_surface(mid,source,target,traces)
    flags=[x for mid in args.map or [] for x in ('--map',mid)]
    blender('light',base,selected,work/'light',*(args.map or []))
    run('atelier-pack',base,work,'--source',selected,*flags)
    run('seal-performance-maps',dest,*flags)
    # The reviewed baseline already stripped old red floor decals. A patch
    # table from a published map has different face indices and is unsafe.
    for mid in ('de_dust2','de_mirage','de_cache'):
        meta=read(dest/mid/'compiled/map.json')
        source=source_file(args.library,args.extra,mid,meta['sourceSha256'])
        decals=placed_markings(source,mid,meta['sites'])
        if paint_ranges(base/mid,decals) or paint_ranges(dest/mid,decals):
            raise ValueError(mid+': recheck original floor markings before preview')
    subprocess.run(['node',HERE/'verify-atelier.mjs',base,dest,work/'verification.json'],check=True)


if __name__=='__main__':
    main()
