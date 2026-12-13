"""Blender prop refits. Keep the original transform and the gameplay envelope.

Use the revision-checked source nodes only for clusters which have survived
the playable area cut. Remove their previous render triangles by provenance.
"""
from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
import json
import runpy
import sys

import numpy as np

stage = runpy.run_path(str(Path(__file__).with_name('atelier-scaffold.py')))
tools = stage['tools']
read = tools['read']

# ratio, new finish, linear RGB. Neutral source metal gets a local paint chip.
GROUPS = {
    'de_train': {
        298:(.068,98,(64,96,108)), 299:(.068,98,(149,68,32)), 300:(.068,98,(65,94,103)),
        170:(.080,98,(67,80,85)), 171:(.056,255,(192,191,161)),
    },
    'de_cache': {i:(.24,98,c) for i,c in enumerate([
        (182,75,29),(124,119,88),(118,96,64),(139,36,25),(69,102,99),(181,88,38)],917)},
    'de_nuke': {i:(.12,104,None) for i in range(243,263)},
    'de_inferno': {i:(.16,255,c) for i,c in zip([65,717,718,719],
        [(145,59,32),(126,57,35),(159,88,57),(138,47,26)],strict=True)},
}
# Other details keep their shape. Retag only when the original is uncoated.
FINISH = {'de_anubis':dict.fromkeys(range(319,327),103),'de_train':{149:98,344:93,345:93,346:93},
          'de_cache':{982:96,308:93},'de_nuke':{138:93,348:97,454:98}}

from atelier_italy import GROUPS as COURTYARD, FINISH as PAVEMENT, finish as finish_courtyard
GROUPS['de_inferno'].update(COURTYARD)
FINISH['de_inferno']=PAVEMENT


def drum_profile(pos, faces, stats):
    # Compress the local axial coordinate and cap mask into a normalized
    # attribute. A fallen drum keeps the same rolled seams as an upright one.
    profile=np.zeros((len(pos),4),'u1')
    for island in stage['components'](pos,faces):
        ids=np.unique(island)
        xyz=pos[ids]
        if len(ids)<12 or np.linalg.norm(np.ptp(xyz,axis=0))<1.:
            continue
        v=xyz-xyz.mean(0)
        axis=np.linalg.eigh(v.T@v)[1][:,-1]
        if abs(axis[1])>.91:
            axis=np.array([0.,1.,0.])
        elif abs(axis[1])<.16:
            axis[1]=0.
            axis/=np.linalg.norm(axis)
        extent=v@axis
        height=np.ptp(extent)
        if not .85<height<1.46:
            continue
        profile[ids,0]=np.rint((extent-extent.min())*255./height)
        profile[ids,1]=255
        stats['profiled']+=1
    return profile


def yard_palette(pigment, points):
    # Linear colour, then finish. Keep warm rust and cold iron separate.
    k=int(pigment)
    if k==64:
        leaf=np.cos(points[:,1]*.0012)*.5+.5
        return np.stack((11+24*leaf,25+24*leaf,9+6*leaf),axis=1),255
    if k==65:
        return (46,30,18),255
    if k in (52,53,56,58,109,130,447,448,449,450,452,453,454,455,456):
        return (34,50,57),255
    if k in (304,305,399):
        return (50,64,57),90
    if k in (321,323,324,325,326,327,328):
        return ((105,41,26) if k==328 else (38,68,81)),97
    if k in (119,438,439,440):
        return (101,55,41),91
    if 444<=k<=462:
        return (51,60,60),98
    if k in (85,191,208,209,232,235,344,345,346):
        return (102,101,95),93
    if k==149:
        return (27,63,83),97
    if k==222:
        return (68,56,48),94
    if k==140:
        return (93,90,80),93
    return None


def yard_details(parts):
    # Measured in the room frame. Return pieces in the packed glTF basis.
    def quad(x0,y0,x1,y1,z,rgb,finish,flat=False):
        v=np.array([[x0,y0,z],[x1,y0,z],[x1,y1,z],[x0,y1,z]])
        if flat:
            v=v[:,[0,2,1]]
        v=v[:,[2,1,0]]
        v[:,0]*=-1
        faces=np.array([[0,1,2],[0,2,3]])
        paint=np.tile(np.array([*rgb,finish,0,0,0,0],'u1'),(4,1))
        parts.append((v,faces,paint))
    # Back only the narrow open edges inside the precast column, above
    # the sill and beneath the foot. No overlap with the walkable floor.
    for box in [(1.34,-5.33,1.56,-3.23,7.399),(.78,-5.48,2.63,-5.19,7.404)]:
        quad(*box,(80,79,70),103)
    quad(-.19,6.71,.19,7.81,-5.514,(95,93,82),93,True)

    # Return on the inner jamb and backing under the ramp in the goods hall.
    quad(-16.86,-5.51,-16.44,-3.41,-22.013,(88,85,73),103)
    quad(-16.27,-23.87,-15.85,-22.60,-5.552,(94,94,87),93,True)
    quad(-19.34,-23.87,-19.19,-22.60,-5.552,(94,94,87),93,True)

    # Caution mark on the recessed enamel diamond in the goods hall.
    quad(-15.95,-2.65,-15.87,-2.29,-22.081,(6,11,15),255)
    quad(-15.95,-2.79,-15.87,-2.70,-22.081,(6,11,15),255)

    # The original plaque had two overlapping front surfaces with
    # opposite diagonals. Tile a single enamel panel with a bay number.
    blue,ivory,gold=(13,34,45),(219,206,160),(215,108,25)
    def row(y0,y1,runs):
        x=0.
        for end,c in runs:
            quad(24.15+x,-6.91+y0,24.15+end,-6.91+y1,19.838,c,98 if c==blue else 255)
            x=end
        assert abs(x-1.2)<.00001
    row(0,.066,[(1.2,blue)])
    row(.066,.118,[(1.2,gold)])
    row(.118,.215,[(1.2,blue)])
    for i,line in enumerate(['1110111','1010100','1010111','1010001','1110111']):
        runs=[(.26,blue)]
        for j,mark in enumerate(line):
            shade=ivory if mark=='1' else blue
            if runs[-1][1]==shade:
                runs.pop()
            runs.append((.26+(j+1)*.097,shade))
        runs.append((1.2,blue))
        row(.615-.10*i,.715-.10*i,runs)
    row(.715,.82,[(1.2,blue)])
    row(.82,.85,[(1.2,ivory)])
    row(.85,.90,[(1.2,blue)])


def restore(mid, geo, extra, out, traces, library, sources):
    folder = (extra if mid in ('de_anubis','de_inferno') else geo)/mid/'render'
    dest = out/mid/'render'
    if folder.resolve()==dest.resolve():
        raise ValueError('Write to a separate directory')
    doc = read(folder/'map.gltf')
    data = (folder/'map.bin').read_bytes()
    trace = traces/mid
    rev = doc['extras']['reviewedSource']
    assert read(trace/'trace-plan.json')['hash']==rev and 'atelier' not in doc['extras']
    witness = read(trace/'map.gltf')
    buf = (trace/'map.bin').read_bytes()
    maps = {n['name']:n for n in witness['nodes']}
    pig = read(trace/'source-pigments.json')
    groups = GROUPS.get(mid,{})
    finish = dict(FINISH.get(mid,{}))
    if mid=='de_train':
        for k in range(463):
            rule=yard_palette(k,np.zeros((1,3)))
            if rule: finish[k]=rule[1]
    details = defaultdict(list)
    rgb = defaultdict(list)
    edits, stats = {},Counter()
    materials = set()
    for n in doc['nodes']:
        name = n['name']
        key = name.removeprefix('tile_review_')
        if not name.startswith('tile_review_base_') or key not in pig:
            continue
        code = np.asarray(pig[key])
        if not np.isin(code,[*groups,*finish]).any():
            continue
        ref = maps[name]
        assert (ref['scale'],ref['translation'])==(n['scale'],n['translation'])
        p, = doc['meshes'][n['mesh']]['primitives']
        mat = doc['materials'][p['material']]
        assert mat.get('alphaMode','OPAQUE')=='OPAQUE' and mat['extras']['architecturalFinish']==1
        rp, = witness['meshes'][ref['mesh']]['primitives']
        orig,_ = tools['attrs'](witness,buf,rp)
        current,f = tools['attrs'](doc,data,p)
        assert set(current)=={'POSITION','COLOR_0'}
        a,b = stage['keys'](orig),stage['keys'](current)
        drop = np.zeros(len(f),dtype=bool)
        color = current['COLOR_0']
        # Keep per-corner finishes until welding. A shared boundary vertex
        # must not erase an entire connected floor or paint the adjacent wall.
        painted = color[f].copy()
        for m in np.intersect1d(code, [*groups,*finish]):
            member = np.isin(b,a[code==m])
            member &= ~np.isin(b,a[code!=m])
            valid = member[f].all(1)
            if m in groups:
                assert not (member[f].any(1)&~valid).any(), (mid,key,m)
                if not valid.any():
                    continue
                materials.add(p['material'])
                ids = np.unique(f[valid])
                details[m].append(current['POSITION'][ids,:3]/65535*n['scale']+n['translation'])
                rgb[m].append(color[ids,:3])
                drop |= valid
            else:
                if mid=='de_train':
                    valid = member[f].sum(1)>=2
                valid &= (color[f,3]==255).all(1)
                if mid=='de_train' and valid.any():
                    ids=f[valid].ravel()
                    rule=yard_palette(m,current['POSITION'][ids,:3])
                    if rule:
                        painted[valid,:,:3]=np.broadcast_to(rule[0],(len(ids),3)).reshape(-1,3,3)
                painted[valid,:,3] = finish[m]
                stats['recoated'] += int(valid.sum())
        if mid=='de_train' and key=='base_0_-1':
            # Mixed black undercoat and concrete corners in the shallow ramp.
            xyz=current['POSITION'][:,:3]/65535*n['scale']+n['translation']
            apron=((np.abs(xyz[:,1]+5.461)<.005)&(np.abs(xyz[:,2]+17.4)<4.2)&
                   (np.abs(xyz[:,0]-24.23)<.43))
            mask=apron[f].all(1)&(color[f,3]==255).all(1)
            painted[mask]=[93,90,80,93]
            sign=((np.abs(xyz[:,0]-22.11)<.07)&(np.abs(xyz[:,1]+2.54)<.57)&
                  (np.abs(xyz[:,2]+15.91)<.57))[f].all(1)
            symbol=sign&(color[f,3]==98).all(1)
            diamond=sign&(color[f,3]==254).all(1)
            assert symbol.sum()==13 and diamond.sum()==2
            drop |= symbol
            painted[diamond]=[214,129,18,254]
            painted[sign&~symbol&~diamond]=[20,29,32,255]
        if mid=='de_train' and key=='base_-1_0':
            xyz=current['POSITION'][:,:3]/65535*n['scale']+n['translation']
            plaque=((np.abs(xyz[:,0]+19.838)<.002)&(np.abs(xyz[:,1]+6.46)<.47)&
                    (np.abs(xyz[:,2]-24.75)<.62))
            mask=plaque[f].all(1)
            assert mask.sum()==4 and mat['doubleSided']
            drop |= mask
            stats['enamelPanels']+=1
        if not drop.any() and np.array_equal(painted,color[f]):
            continue
        stats['removed'] += int(drop.sum())
        expanded = dict(POSITION=current['POSITION'][f[~drop].ravel()],
                        COLOR_0=painted[~drop].reshape(-1,4))
        corners = np.arange(len(expanded['POSITION']),dtype='<u4').reshape(-1,3)
        updated,idx = tools['compact'](expanded,corners)
        assert len(updated['POSITION'])<=np.iinfo(f.dtype).max
        idx = idx.astype(f.dtype)
        edits.update({i:updated[k] for k,i in p['attributes'].items()})
        edits[p['indices']] = idx
    blob = bytearray(tools['pack_rack_streams'](doc,data,edits))
    if groups:
        assert len(materials)==1 and set(groups)==set(details), (mid, set(groups)-details.keys())
        path = sources/mid/'key-colors/map.gltf' if mid=='de_train' else next(p for p in (library/mid).glob('*/raw/map.gltf') if sha256(p.read_bytes()).hexdigest()==rev)
        fetch = stage['local_source'](path,rev)
        raw = read(path)
        parts = []
        for m,(ratio,tag,tint) in groups.items():
            cloud = np.vstack(details[m])
            base = np.asarray(tint) if tint else np.median(np.vstack(rgb[m]),axis=0)
            for i in raw['scenes'][0]['nodes']:
                n=raw['nodes'][i]
                if 'mesh' not in n:
                    continue
                if not any(p.get('material')==m for p in raw['meshes'][n['mesh']]['primitives']):
                    continue
                high,tri,_ = fetch(i,m)
                if not ((cloud>=high.min(0)-.06)&(cloud<=high.max(0)+.06)).all(1).any():
                    stats['outside']+=1
                    continue
                # Fit each region independently to keep small outlying pieces.
                # Preserve small bevels. A collapse of the welded, open
                # 134-face slat at node 2055 also stalls Blender 5.0.
                # Restore the measured panel corners and overhanging planter lips.
                keep = {'de_nuke':{2003:.20,2004:.25,2008:.20,2012:.20,4425:.28},
                        'de_inferno':{4860:.20,4861:.20}}
                if len(tri)<160:
                    pos,faces=high,tri
                else:
                    pos,faces=stage['simplify'](fetch,[i],m,keep.get(mid,{}).get(i,ratio),mid+'-'+str(i))
                    assert len(faces), (mid,i)
                stats['clusters']+=1
                stats['source']+=len(tri)
                pts=pos[faces]
                normals=np.cross(pts[:,1]-pts[:,0],pts[:,2]-pts[:,0])
                length=np.linalg.norm(normals,axis=1)
                faces=faces[length>1.e-8]
                # Darken inward seams and rolled edges; retain highlight along
                # the shoulder. No extra normal or tangent buffer is needed.
                norms=normals[length>1.e-8]/length[length>1.e-8,None]
                accum=np.zeros_like(pos)
                for j in range(3):
                    np.add.at(accum,faces[:,j],norms)
                count=np.bincount(faces.ravel(),minlength=len(pos))
                woven=np.linalg.norm(accum,axis=1)/np.maximum(count,1)
                shade=.61+.44*woven
                if mid in ('de_train','de_cache') and m not in (170,171):
                    shade*=1.-.23*(np.abs(accum[:,1])>count*.54)
                colors=np.zeros((len(pos),4),dtype='u1')
                colors[:,:3]=np.clip(np.rint(base*shade[:,None]),0,255)
                colors[:,3]=tag
                if mid in ('de_train','de_cache'):
                    profile=drum_profile(pos,faces,stats) if m not in (170,171) else np.zeros((len(pos),4),'u1')
                    colors=np.hstack((colors,profile))
                parts.append((pos,faces,colors))
        if mid=='de_train':
            assert stats['enamelPanels']==1
            yard_details(parts)
        vertices,faces,colors=stage['join'](parts)
        lo=vertices.min(0)
        span=np.ptp(vertices,axis=0)
        q=np.zeros((len(vertices),4),'<u2')
        q[:,:3]=np.rint((vertices-lo)/span*65535)
        assert len(q)<65536
        inputs=dict(POSITION=q,COLOR_0=colors[:,:4].copy())
        if colors.shape[1]>4:
            inputs['_ATPROFILE']=colors[:,4:].copy()
        streams,ix=tools['compact'](inputs,faces.astype('<u2'))
        ix=tools['clean'](streams,ix,doc['materials'][next(iter(materials))],stats)
        streams,ix=tools['compact'](streams,ix)
        stats['added']=len(ix)
        def append(values,kind,component,vertex=True):
            blob.extend(b'\0'*(-len(blob)%4))
            view=len(doc['bufferViews'])
            doc['bufferViews'].append(dict(buffer=0,byteOffset=len(blob),byteLength=values.nbytes,
                                          target=34962 if vertex else 34963,**({'byteStride':8} if kind=='VEC3' else {})))
            blob.extend(values.tobytes())
            field=dict(bufferView=view,componentType=component,count=len(values),type=kind)
            if vertex:
                field.update(normalized=True)
            if kind=='VEC3':
                field.update(min=values[:,:3].min(0).tolist(),max=values[:,:3].max(0).tolist())
            doc['accessors'].append(field)
            return len(doc['accessors'])-1
        attr=dict(POSITION=append(streams['POSITION'],'VEC3',5123),COLOR_0=append(streams['COLOR_0'],'VEC4',5121))
        name=mid+'-refitted-props'
        material=materials.pop()
        if '_ATPROFILE' in streams:
            attr['_ATPROFILE']=append(streams['_ATPROFILE'],'VEC4',5121)
            base=doc['materials'][material]
            material=len(doc['materials'])
            doc['materials'].append(dict(base,name=name,extras=dict(base['extras'],drumProfile=True)))
        doc['meshes'].append(dict(name=name,primitives=[dict(material=material,attributes=attr,
                             indices=append(ix.ravel(),'SCALAR',5123,False))]))
        doc['scenes'][doc.get('scene',0)]['nodes'].append(len(doc['nodes']))
        doc['nodes'].append(dict(name=name,mesh=len(doc['meshes'])-1,translation=lo.tolist(),scale=span.tolist()))
    doc['buffers'][0]['byteLength']=len(blob)
    doc['extras']['outputTriangles']+=stats['added']-stats['removed']
    if mid=='de_inferno':
        blob=finish_courtyard(doc,blob,tools,stats)
    tools['verify'](doc,blob)
    dest.mkdir(parents=True,exist_ok=True)
    (dest/'map.gltf').write_text(json.dumps(doc,ensure_ascii=False,separators=(',',':')),encoding='utf8')
    (dest/'map.bin').write_bytes(blob)
    (out/(mid+'-props.json')).write_text(json.dumps(stats,indent=2))
    print(mid,stats,flush=True)


if __name__=='__main__':
    args=sys.argv[sys.argv.index('--')+1:]
    for mid in args[6:] or [*GROUPS,'de_anubis']:
        restore(mid,*map(Path,args[:6]))
