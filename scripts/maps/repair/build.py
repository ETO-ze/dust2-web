"""Offline map repairs. No change to the authoritative collision or NAV files."""
import gc
import time
from collections import Counter
from pathlib import Path
import numpy as np
from world import World, Tree, read, write, normals, ids, options
from refit import families, restore
from package import Patch
from finishes import Finishes, rgb, coating
from survey import low_scene

def refine(w,patch,refits,palette,details):
    from hardware import finish
    changed=set(refits)
    ids=sorted(changed)
    dropped=0
    for t in w.tiles:
        if t.kind!='base':continue
        which=np.isin(t.mid,ids)
        if not which.any():continue
        patch.drop(t,which)
        dropped+=int(which.sum())
    # Install a complete part before discarding the temporary assembly.
    groups=[]
    for m,parts in refits.items():
        tri=np.concatenate([v for _,v in parts])
        if w.id=='de_mirage':
            from sheets import preserve_storage
            tri=tri[preserve_storage(w,m,tri)]
        if w.id=='de_train' and m==264:
            import garage
            tri=garage.panels(tri)
        if w.id=='de_train' and m==364:
            import passenger
            tri=passenger.pilot(tri)
        if w.id=='de_train' and m==366:
            import passenger
            tri=passenger.bands(tri)
        if w.id=='de_train' and m==468:
            import station
            tri=station.plaque_bodies(tri)
        n,area=normals(tri)
        keep=area>.000003
        tri=tri[keep]
        col=np.broadcast_to(palette.palette[m],(len(tri),4)).copy()
        if w.id=='de_train':
            centres=tri.mean(1)
            if m==162:
                # Glazed bucket seats, alternating enamel on a charcoal frame.
                support=centres[:,1]<-3.945
                col[support]=coating(('384143',98))
                backs=~support&(centres[:,0]<-45)
                col[backs]=coating(('378387',255))
            elif m==177:
                import station
                station.instruments(w,details,parts,keep,col)
            elif m in (163,164):
                x,y,z=centres.T
                wheelheight=np.where(x>25,-8.335,np.where(x<-55,-5.512,-5.427))
                col[x>49.8]=coating(('944535',97))
                col[x<5]=coating(('b1915b',97))
                col[(y-wheelheight)<.37]=coating(('292e30',255))
                # Keep the tyre tread and hubcap distinct from the oxidised body.
                wheels=np.concatenate([np.full(len(t),i in (1597,1598,1602,1605,5679,5680,5681,5682)) for (i,k),t in parts])[keep]
                import garage
                garage.coat(centres,garage.axles(w),col,wheels)
            elif m in (264,270):
                import garage
                if m==264:garage.livery(centres,col)
                else:garage.wheels(w,tri,col)
            elif m in (381,382,380):
                # The paint line ends above the blackened wheelsets.
                floor=np.where(centres[:,2]>17,-8.1,-4.71)
                col[centres[:,1]<floor+.59]=coating(('383433',255))
                if m==380:
                    import passenger
                    passenger.bogie(tri,col)
            elif m==386:
                import goods_yard
                goods_yard.enamel(tri,col)
            elif m==364:
                passenger.steel(tri,col)
            elif m==366:
                passenger.livery(tri,col)
            elif m==124:
                top=np.abs(n[keep,1])>.92
                col[top]=coating(('939088',98))
        if w.id=='de_anubis':
            y=tri.mean(1)[:,1]
            if m==90:
                # Sealed lower hull and a light gunwale on small skiffs.
                col[y<-4.005]=coating(('273b36',255))
                col[(y>-3.61)&(np.abs(n[keep,1])>.78)]=coating(('c8ae83',255))
            elif m==92:
                col[y<-3.89]=coating(('493d2b',255))
                col[n[keep,1]>.84]=coating(('b99269',255))
        if w.id=='de_ancient' and m in (102,118):
            # Variation in the moss line follows the upper surfaces and water.
            up=np.abs(n[keep,1])
            b=tri.mean(1)
            growth=.18*np.sin(5.21*b[:,0]+1.16*b[:,2])+.08*np.sin(8.64*b[:,2])
            col[up+growth>.842]=coating(('53613a' if m==102 else '5e653d',92))
        if w.id=='de_inferno':
            import courtyard
            courtyard.paint(m,tri,col)
        finish(w,m,tri,col,details)
        groups.append((m,tri,col))
    if not groups:return
    patch.meta.update(removed=dropped,refitted=len(groups))
    tri=np.concatenate([t for _,t,c in groups])
    color=np.concatenate([c for _,t,c in groups])
    patch.add(tri,color)
    patch.meta['restored']=len(tri)

def shade(patch):
    # Ambient contact in the grooves and at fastenings. Compute once at the
    # unique positions of the new pieces. No screen-space lighting pass.
    if not patch.layers.get(0):return
    tree,_=low_scene(patch.w,patch)
    directions=np.array([[1,.22,.5],[.43,.93,.23],[-.46,.47,.82],[-.93,.32,-.31],[.14,.51,-.79]],'f')
    directions/=np.linalg.norm(directions,axis=1,keepdims=True)
    for kind in (0,4):
        if kind in patch.layers:
            patch.layers[kind]=shade_layer(patch.layers[kind],tree,directions)

def shade_layer(layer,tree,directions):
    result=[]
    for tri,col in layer:
        for start in range(0,len(tri),90000):
            end=start+90000
            chunk=tri[start:end]
            q=np.rint(chunk.reshape(-1,3)*1000).astype('i')
            _,key,inv=np.unique(q.view('V12'),return_index=True,return_inverse=True)
            inv=inv.ravel()
            pos=chunk.reshape(-1,3)[key]
            occl=np.zeros(len(pos),dtype='f')
            for a in directions:
                d=np.broadcast_to(a,pos.shape)
                _,dist=tree.cast(pos+.024*a,d)
                occl+=np.maximum(1.-dist/.64,0)
            # The live daylight shader already supplies directional response.
            # Bake one value per shared corner, independent of face orientation.
            strength=(.935-.061*occl)[inv].reshape(-1,3)
            rgba=col[start:end].copy()
            # Quantised shading reduces duplicate corner storage without
            # introducing visible bands on broad facets.
            rgba[:,:,:3]=np.rint(rgba[:,:,:3]*np.round(strength[:,:,None]*32)/32).clip(1,255)
            result.append((chunk,rgba))
    return result

def clear_duplicates(w,patch,replaced):
    # Discard a mixed triangle only when every one of its possible source
    # materials has just been restored. A single unknown corner vetoes it.
    removed=0
    for tile in w.tiles:
        shared=w.shared_faces.get(tile.i)
        if not shared:continue
        matched=np.array([i for i,labels in shared.items() if labels and labels<=replaced],dtype='i')
        patch.drop(tile,matched)
        removed+=len(matched)
    patch.meta['overlap']=removed

def build(w,stat,quick):
    assert str(stat['rev'])==w.rev and str(stat['render'])==w.bin_hash
    patch=Patch(w)
    selected=families(w,stat)
    palette=Finishes(w)
    refits=restore(w,stat,selected)
    from joinery import Model
    details=Model()
    refine(w,patch,refits,palette,details)
    for (i,k),m in w.repaired_materials.items():
        if m in refits:continue
        p=w.raw['meshes'][w.raw['nodes'][i]['mesh']]['primitives'][k]
        v,f=w.geometry(i,p)
        patch.add(v[f],palette.palette[m])
    patch.meta['materialLinks']=len(w.repaired_materials)
    import fixtures
    from salvage import RETAIN
    import sheets
    replaced=set(refits)|sheets.materials(w.id)|set(fixtures.FLEXIBLE.get(w.id,{}))
    replaced.update(m for group,*_ in RETAIN[w.id] for m in group)
    clear_duplicates(w,patch,replaced)
    del refits
    fixtures.fit(w,patch)
    palette.renovate(patch)
    from salvage import install as recover_omissions
    recover_omissions(w,patch)
    from reweave import install as renew_painted_tiles
    renew_painted_tiles(w,patch)
    if not quick:
        from prune import trim
        trim(w,patch)
    sheets.install(w,patch)
    if w.id=='de_dust2':
        from sandstone import reconcile
        reconcile(w,patch,replaced)
    if not quick:shade(patch)
    if w.id=='de_dust2':
        from sandstone import finish_archways
        finish_archways(w,patch,palette)
    import ladders
    ladders.install(details,w)
    if w.id=='de_train':
        import station
        station.install(details,w)
        import passenger
        passenger.details(details)
        import garage
        garage.install(details,w)
        import goods_yard
        goods_yard.wagon(details)
        goods_yard.verge(w,patch,details)
    if w.id=='de_inferno':
        import courtyard
        courtyard.install(w,details)
    if w.id=='de_cache':
        import service_trucks
        service_trucks.install(w,patch,details)
    details.flush(patch)
    fixtures.windows(w,patch)
    import backlot
    backlot.install(w,patch)
    if w.args.seams:
        from seams import install
        install(w,patch,palette,w.args.output/w.args.seams)
        import returns
        returns.install(w,patch)
    return patch

if __name__=='__main__':
    p=options()
    p.add_argument('--quick',action='store_true')
    p.add_argument('--visibility',action='store_true')
    p.add_argument('--seams')
    p.add_argument('--extra-survey',action='append',help='follow-up ray surveys of repaired geometry')
    p.add_argument('--sky-evidence',action='append',help='one or more independently checked GL passes')
    p.add_argument('--track-evidence',action='append',help='checked GL passes from continuous movement')
    p.add_argument('--dest',type=Path)
    args=p.parse_args()
    if (args.sky_evidence or args.track_evidence or args.extra_survey) and not args.seams:
        p.error('additional evidence requires --seams')
    for mid in ids(args):
        start=time.perf_counter()
        w=World(args,mid)
        s=dict(np.load(args.output/'baseline'/(mid+'.npz')))
        patch=build(w,s,args.quick)
        dest=(args.dest or args.output/'data')/(mid+'.bin')
        patch.visibility=args.visibility
        patch.save(dest)
        verify=Patch.read(dest,w)
        assert set(patch.colors)==set(verify.colors)
        patch.meta.update(bytes=patch.size,seconds=round(time.perf_counter()-start,1),
                          triangles={k:sum(len(t) for t,c in v) for k,v in patch.layers.items()})
        print(mid,patch.meta,flush=True)
        write(args.output/'work'/(mid+'.json'),patch.meta)
        del w,patch,s,verify
        gc.collect()
