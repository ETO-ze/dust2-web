"""Cross-check Blender, browser and navigation reports against a sealed build."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import struct
import numpy as np
from site_marking_source import attribute, world_coords


def read(path):
    return json.loads(path.read_bytes())


def confirm_sky(rows, source):
    """Test new misses directly on the detailed source, without the simplifier."""
    if not rows:
        return
    doc=read(source)
    buf=np.memmap(source.with_name('map.bin'),mode='r',dtype='u1')
    origin=np.array([r['eye'] for r in rows])
    rays=np.array([r['dir'] for r in rows])
    assert np.isfinite(origin).all() and np.isfinite(rays).all() and (rays!=0).all()
    for i in doc['scenes'][doc.get('scene',0)]['nodes']:
        node=doc['nodes'][i]
        assert not node.get('children'), 'Expected a flattened source'
        if 'mesh' not in node:
            continue
        matrix=np.array(node['matrix']).reshape(4,4).T
        for p in doc['meshes'][node['mesh']]['primitives']:
            if p.get('mode',4)!=4:
                continue
            v=attribute(doc,buf,p['attributes']['POSITION'])
            f=attribute(doc,buf,p['indices']).reshape(-1,3)
            if not len(f):
                continue
            used,indices=np.unique(f,return_inverse=True)
            pos=world_coords(v[used]@matrix[:3,:3].T+matrix[:3,3])
            t1=(pos.min(0)-origin)/rays
            t2=(pos.max(0)-origin)/rays
            near=np.maximum(np.minimum(t1,t2).max(1),.045)
            far=np.minimum(np.maximum(t1,t2).min(1),320.)
            for j in np.flatnonzero(near<=far+1.e-7):
                a,b,c=pos[indices.reshape(-1,3)].transpose(1,0,2)
                e1,e2=b-a,c-a
                normal=np.cross(rays[j],e2)
                det=(e1*normal).sum(1)
                r=origin[j]-a
                q=np.cross(r,e1)
                u=(r*normal).sum(1)/(det+1.e-24)
                v=(q*rays[j]).sum(1)/(det+1.e-24)
                dist=(q*e2).sum(1)/(det+1.e-24)
                hit=(abs(det)>1.e-12)&(u>=-1.e-8)&(v>=-1.e-8)&(u+v<=1+1.e-8)&(dist>=.045)&(dist<=320)
                if hit.any():
                    raise ValueError(f"New opening near {rows[j]['area']} crosses source node {i}")


def main():
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('work','qa','library','entry'):
        p.add_argument(name,type=Path)
    p.add_argument('--extra',type=Path,default=Path(__file__).resolve().parents[2]/'artifacts/performance-maps/source-extra')
    args=p.parse_args()
    if not __debug__:
        p.error('Run with assertions enabled')
    work,qa=args.work,args.qa
    catalog=read(work/'maps-v1/catalog.json')['maps']
    check=read(work/'verification.json')
    entries=read(args.entry)
    depth=read(qa/'routes/depth-regression.json')
    routes=read(qa/'routes/route-summary.json')
    assert Path(depth['candidate']).resolve()==(work/'maps-v1').resolve()
    assert len(entries)==len(catalog)==len(check['rows'])==len(routes['rows'])==9
    rooms=work/'geo/rooms'
    repair=read(rooms/'palace-audit.json')
    surface=(rooms/'de_mirage/render/map.bin').read_bytes()
    assert sha256(surface).hexdigest()==repair['geometrySha256']
    feedback=Path(__file__).with_name('atelier-feedback-cameras.json')
    assert sha256(feedback.read_bytes()).hexdigest()==repair['camerasSha256']
    interiors=repair['inspection']['interiors']
    assert set(interiors)=={pose['tag'] for pose in read(feedback)['de_mirage']}
    assert all(view['samples']==1280*720 and not view['missing'] for view in interiors.values())
    assert 9.4 < interiors['7350039f']['probeMetres'] < 9.7
    assert 4.5 < interiors['8a84a0c8']['probeMetres'] < 4.9
    results=[]
    for item,row,game,movement in zip(catalog,check['rows'],entries,routes['rows'],strict=True):
        mid=item['id']
        assert row['map']==game['map']==movement['id']==mid
        folder=work/'maps-v1'/mid/'render'
        scene=read(work/'scenes'/(mid+'.json'))
        assert scene['gltf']==item['renderSha256']==row['renderSha']==sha256((folder/'map.gltf').read_bytes()).hexdigest()
        assert scene['blendSha256']==sha256((work/'scenes'/(mid+'.blend')).read_bytes()).hexdigest()
        assert list(scene['layers'])==[f"{i:02d} / {kind}" for i,kind in enumerate(row['layers'],1)]
        assert all(n>0 for n in scene['layers'].values()), mid+': unassigned finish in runtime pack'
        assert scene['otherFaces']+sum(scene['layers'].values())==scene['triangles']
        binary=(folder/'map.bin').read_bytes()
        assert scene['binary']==sha256(binary).hexdigest()
        assert game['renderSha']==scene['gltf']
        if mid=='de_mirage':
            assert binary.startswith(surface), 'Packed geometry differs from the Blender interior audit'
            before=read(rooms/'de_mirage/render/map.gltf')
            after=read(folder/'map.gltf')
            for field in ('scenes','nodes','meshes','accessors'):
                assert before[field]==after[field]
            assert before['bufferViews']==after['bufferViews'][:len(before['bufferViews'])]
        assert scene['cameras']==6 and scene['bytes']==(work/'scenes'/(mid+'.blend')).stat().st_size
        assert game['connected'] and not game['contextLost'] and game['humans']==1 and game['bots']==9
        assert game['fps']>24 and game['bytes']==row['desktopBytes'] and game['layers']==len(row['layers'])
        assert movement['physicsSha256']==item['gameplayHashes']['physics.f32']
        assert movement['navigationSha256']==item['gameplayHashes']['nav.json'] and movement['routes']==4
        scan=depth['results'][mid]
        assert scan['targetTriangles']==scene['triangles']==item['triangles']==game['triangles']
        assert scan['standPoints']==movement['stands']
        assert scan['binary']==scene['binary'] and scan['scene']==scene['gltf']
        opened=read(qa/'routes'/(mid+'-sky.json'))
        assert len(opened)==scan['newMiss']
        if opened:
            rev=read(folder/'map.gltf')['extras']['reviewedSource']
            sources=[*(args.library/mid).glob('*/raw/map.gltf'),args.extra/mid/'key-colors/map.gltf']
            source=next(path for path in sources if path.exists() and sha256(path.read_bytes()).hexdigest()==rev)
            confirm_sky(opened,source)
        count=0
        for mode in (['desktop','compact','feedback'] if mid=='de_mirage' else ['desktop','compact']):
            batch=read(qa/mode/(mid+'.json'))
            assert batch['hash']==scene['binary'] and batch['triangles']==scene['triangles']
            assert batch['styles']==len(row['layers'])
            assert batch['bytes']==row['compactBytes' if mode=='compact' else 'desktopBytes']
            cameras='atelier-feedback-cameras.json' if mode=='feedback' else 'atelier-cameras.json'
            expected=read(Path(__file__).with_name(cameras))[mid]
            for shot,pose in zip(batch['shots'],expected,strict=True):
                assert all(shot[k]==v for k,v in pose.items())
                assert shot['calls']>0 and shot['triangles']>0
                image=qa/mode/shot['filename']
                with image.open('rb') as stream:
                    header=stream.read(24)
                assert header.startswith(b'\x89PNG') and image.stat().st_size>5000
                assert struct.unpack('>II',header[16:24])==(shot['width'],shot['height'])
                count+=1
        results.append(dict(id=mid,scene=scene['gltf'],binary=scene['binary'],views=count,
                            directions=scan['raysPerVersion'],sourceConfirmedSky=len(opened),
                            layers=len(row['layers']),usedLayers=sum(n>0 for n in scene['layers'].values()),
                            faces=scene['triangles'],desktopBytes=game['bytes'],compactBytes=row['compactBytes']))
    report=dict(maps=results,routes=routes['totals'],viewCount=sum(x['views'] for x in results),
                raysPerVersion=sum(x['directions'] for x in results),
                sourceConfirmedSky=sum(x['sourceConfirmedSky'] for x in results))
    assert report['viewCount']==113
    report['mirageInteriorPixels']=sum(view['samples'] for view in interiors.values())
    report['mirageInteriorMisses']=sum(view['missing'] for view in interiors.values())
    report['runtimeLayers']=sum(x['usedLayers'] for x in results)
    report['libraryLayers']=sum(len(read(work/'relief'/(x['id']+'.json'))) for x in results)
    (work/'audit.json').write_text(json.dumps(report,indent=2),encoding='utf8')
    print('Verified',len(results),'maps,',report['viewCount'],'views,',report['raysPerVersion'],'static rays per version')


if __name__=='__main__':
    main()
