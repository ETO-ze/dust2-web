"""Refit the church and courtyard from measured source components."""
import numpy as np

GROUPS = {
    694: (.20,255,(61,71,54)),
    837: (.24,255,(36,49,49)),
    856: (.16,255,(124,98,62)),
}
FINISH = {586:99,587:99}


def finish(doc,data,tools,stats):
    edits={}
    for node in doc['nodes']:
        key=node['name'].removeprefix('tile_review_base_')
        if key==node['name']:
            continue
        p,=doc['meshes'][node['mesh']]['primitives']
        current,faces=tools['attrs'](doc,data,p)
        scale,offset=np.array(node['scale']),np.array(node['translation'])
        pos=current['POSITION'][:,:3]/65535*scale+offset
        xyz=pos[:,[2,1,0]]*[1,1,-1]
        colors=current['COLOR_0'].copy()
        # The old ochre trail bled through the street and alley. Match its
        # entire substrate to the stony pavement before world projection.
        soil=(colors[:,3]==99)&(colors[:,2]<46)&(colors[:,0]<94)
        if soil.any():
            colors[soil,:3]=(118,109,94)
            stats['setts']+=int(soil.sum())
            edits[p['attributes']['COLOR_0']]=colors
        if key not in ('0_0','2_1'):
            continue
        triangles=[]
        chips=[]
        def add(a,b,c,chip):
            triangles.extend([a,b,c])
            chips.extend([chip]*3)
        if key=='2_1':
            # The church pilaster lost one triangle at its base.
            targets=np.array([[33.773,3.251,-76.403],[33.814,4.470,-76.485],[33.973,3.251,-76.570]])
            d=np.linalg.norm(xyz[:,None]-targets,axis=2)
            assert d.min(0).max()<.002
            add(*xyz[d.argmin(0)],(90,80,62,92))
        else:
            # Keep the recessed work area open. The border follows the two
            # broken stone edges at the entrance and along the storefront.
            def coping(x0,x1,z0,z1,y):
                a,b,c,d=[(x,y,z) for x,z in ((x0,z0),(x1,z0),(x1,z1),(x0,z1))]
                add(a,b,c,(107,96,81,93))
                add(a,c,d,(107,96,81,93))
                for u,v in ((a,b),(b,c),(c,d),(d,a)):
                    r,s=[(x,h-.44,z) for x,h,z in (u,v)]
                    add(u,v,r,(90,79,65,92))
                    add(r,v,s,(90,79,65,92))
            coping(4.12,6.21,-17.445,-16.965,2.064)
            coping(4.156,4.807,-18.975,-17.446,1.978)
            coping(4.59,8.90,-19.192,-18.923,2.068)
            coping(.239,.728,-18.934,-16.79,2.338)
        pts=np.array(triangles)[:,[2,1,0]]*[-1,1,1]
        normalized=(pts-offset)/scale
        assert normalized.min()>=0 and normalized.max()<=1
        packed=np.zeros((len(pts),4),dtype='<u2')
        packed[:,:3]=np.rint(normalized*65535)
        updated=dict(POSITION=np.vstack((current['POSITION'],packed)),
                     COLOR_0=np.vstack((colors,np.array(chips,'u1'))))
        extra=np.arange(len(pos),len(pos)+len(pts)).reshape(-1,3)
        updated,indices=tools['compact'](updated,np.vstack((faces,extra)))
        assert len(updated['POSITION'])<65536
        edits.update({v:updated[k] for k,v in p['attributes'].items()})
        edits[p['indices']]=indices.astype(faces.dtype)
        stats['alleyReturns']+=len(extra)
        doc['extras']['outputTriangles']+=len(extra)
    assert stats['alleyReturns']==41 and stats['setts']>0
    return bytearray(tools['pack_rack_streams'](doc,data,edits))
