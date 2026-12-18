"""Recover the original local colour and UVs on a small set of rigid props.

One filtered texture array per map. The first two coordinates use a 1/4096
UV grid. Wrapping happens in the sampler, never between unrelated images.
"""
from io import BytesIO
import numpy as np
from PIL import Image
from world import attribute,normals
from refit import reduce_batch

# Original decal UVs on the electrical cabinets, clocks, road paint and
# warning plates. Only audited static signs have a separate alpha batch.
CACHE_LABELS={2,3,4,5,6,7,8,9,10,11,13,14,16,17,19,20,24,26,33,34,35,37,39,40,41,42,
              43,46,48,50,51,52,54,59,61,63,67,74,76,77}
# The blend rock below the wooden ladder and the bank vegetation are
# physical scenery despite the "skybox" directory on the source export.
BANK_FOLIAGE={62,63}
CACHE_PANES=set(range(493,531))  # Solid parallax windows, no breakables.

# Four small prints share one layer with replicated gutters. The fifth
# picture is the large landscape. The low export reuses the wood material
# for some two-triangle picture inserts which still have their original UVs.
PRINTS={715:0,919:1,62:2,889:2,63:3}
# Put small lamps, the bracket and camera into one array slice to give
# three wall finishes full-width layers without growing the atlas.
SMALL_PROPS={
    'de_inferno':PRINTS,
    'de_anubis':{65:0,315:1,17:2,342:4,376:5},
    # Share the interior of the wreck, shelves, satellite dishes and
    # lamp heads. Preserve full layers for the long covers and arches.
    'de_dust2':{140:0,385:1,383:2,699:3},
}
GUTTER=8

def print_rect(slot,side):
    half=side//2
    if slot in (4,5):
        # Split the last cell between the small bracket and security camera.
        return half+(slot-4)*(half//2),half,half//2,half
    assert slot in range(4)
    return (slot%2)*half,(slot//2)*half,half,half

def print_sheet(side,files,with_alpha=False):
    assert set(files) in ({0,1,2,3},{0,1,2,4,5})
    tile=Image.new('RGBA' if with_alpha else 'RGB',(side,side))
    for slot,path in files.items():
        x,y,w,h=print_rect(slot,side)
        with Image.open(path) as img:
            region=(w-2*GUTTER,h-2*GUTTER)
            small=np.asarray(img.convert(tile.mode).resize(region,Image.Resampling.LANCZOS))
            edge=np.pad(small,((GUTTER,GUTTER),(GUTTER,GUTTER),(0,0)),mode='edge')
            tile.paste(Image.fromarray(edge),(x,y))
    return tile

def print_uv(uv,slot,side):
    assert uv.min()>=-.001 and uv.max()<=1.001
    x,y,w,h=print_rect(slot,side)
    shift=np.array([x,y])+GUTTER
    return (np.clip(uv,0,1)*(np.array([w,h])-2*GUTTER)+shift)/side

# A long sign sampled as a square uses the height to choose the mip level:
# most of the lettering was lost even close to the doorway. Keep the top
# 68 pixels for the original frame UVs. Split only the text into two strips
# with overlapping gutters, using the existing texture-array allocation.
SIGN_TOP=68
SIGN_PAD=12
SIGN_V=(.18665,.98242)

def shop_sheet(img,side):
    assert side==352 and img.size==(2048,512)
    span=side-2*SIGN_PAD
    row=(side-SIGN_TOP)//2
    base=img.resize((side,side),Image.Resampling.LANCZOS)
    face=img.resize((span*2,row-2*SIGN_PAD),Image.Resampling.LANCZOS,
                    box=(0.,SIGN_V[0]*img.height,img.width,SIGN_V[1]*img.height))
    edge=np.pad(np.asarray(face),((SIGN_PAD,SIGN_PAD),(SIGN_PAD,SIGN_PAD),(0,0)),mode='edge')
    for k in range(2):
        base.paste(Image.fromarray(edge[:,k*span:k*span+side]),(0,SIGN_TOP+k*row))
    return base

def shop_panels(tri,uv,side):
    mask=uv[:,:,1].min(1)>.18
    assert mask.sum() in (2,4) and uv[~mask,:,1].max()<.169
    geom=[tri[~mask]]
    coords=[uv[~mask]]
    row=(side-SIGN_TOP)//2
    for face,st in zip(tri[mask].reshape(-1,6,3),uv[mask].reshape(-1,6,2)):
        assert ((st>.5)@[1,2]).tolist()==[2,3,1,2,1,0]
        a,b,c,d=face[[0,1,2,5]]
        u0,u1=st[0,0],st[1,0]
        mid=(.5-u0)/(u1-u0)
        e=a+(b-a)*mid
        f=d+(c-d)*mid
        for k,(ll,lr,ur,ul) in enumerate(((a,e,f,d),(e,b,c,f))):
            l=SIGN_PAD+(u0*2*(side-2*SIGN_PAD) if k==0 else 0.)
            r=side-SIGN_PAD-((1-u1)*2*(side-2*SIGN_PAD) if k==1 else 0.)
            top=SIGN_TOP+k*row+SIGN_PAD
            bottom=top+row-2*SIGN_PAD
            geom.append(np.array([[ll,lr,ur],[ll,ur,ul]]))
            coords.append(np.array([[[l,bottom],[r,bottom],[r,top]],
                                    [[l,bottom],[r,top],[l,top]]],dtype='f')/side)
    return np.concatenate(geom),np.concatenate(coords)

def picture_material(name):
    group,_,variant=name.split('.')
    assert variant in ('_01','_02','_03')
    choices={'picture_01':(715,63,919),'picture_02':(911,919,911),
             'picture_03':(63,715,889),'picture_04':(63,889,919)}
    return choices[group][int(variant[1:])-1]

SHEETS={
    'de_train':(512,{307,308,309,310,311}),
    'de_dust2':(352,{150,151,586,587,588,589,601,676,88,91,291,385,694,695,697,698,294,383,407,66,67,68,70,71,139,140,285,371,372,82,317,319,338,339,*range(156,163),287,288,699,
                     *range(221,232),233,234,235,*range(236,261)}),
    'de_cache':(336,{127,180,181,182,183,184,185,188,212,213,214,*range(955,960),
                     *CACHE_LABELS,*CACHE_PANES,145,384,890,983,404,400,220,965,993,994,995,996,997,998,999,1000,1001,1002,1003,1004,1005,1006,
                     897,898,899,903,906,987,916,179,189,215}),
    # These surfaces can share high-resolution layers across multiple sites.
    'de_nuke':(352,{340,379,392,394,395,396,397,398,420,*range(560,572),
                    123,124,269,270,352,461,516,328,329,405,406,407,408,409,423,432,433,545,546,383,385,
                    339,498,533,534,110,114,115,490,503,504,505,421,502,557,462,463}),
    'de_mirage':(288,{205,334,338,341,344,98,99,282,283,83,171,172,173,174,175,248,272,328,84,137,314,240,192,193,194,196,197,198,199,
                      97,106,107,117,258,268,275,276,277,278,279,319,320,325,367,369}),
    'de_vertigo':(512,{48,79,125,126,140,167,169}),
    'de_inferno':(352,{430,*PRINTS,911,53,58,353,393,572,716,888,576,577,578,579,580,582,583,584,757,759,760,
                       585,762,878,196,879,880,881,882,690,773,288,289,61,695,699,700,701,702,
                       691,693,821,822,823,80,*range(838,846),906}),
    # Retain both the stone jambs and the dark recesses behind each grille.
    'de_anubis':(320,{17,254,257,274,338,358,182,*range(235,242),62,65,75,91,369,161,342,376,45,193,159,315,371,77,81,357,379,198,199,204,205,207,208,367,
                      222,370,98,383,384,404,*range(175,182),363,*range(146,156),157,*range(118,135)}),
    'de_ancient':(384,{107,*BANK_FOLIAGE,33,57,208,209,44,45,74,48,276,277,278,280,281,*range(283,296),299}),
}

def materials(mid):
    return SHEETS[mid][1] if mid in SHEETS else set()

def read_sheet(w,m):
    mat=w.raw['materials'][m]
    leaves=w.id=='de_ancient' and m in BANK_FOLIAGE
    assert mat.get('alphaMode','OPAQUE')==('MASK' if leaves else 'OPAQUE')
    pbr=mat['pbrMetallicRoughness']
    tex=pbr['baseColorTexture']
    assert tex.get('texCoord',0)==0 and not tex.get('extensions')
    image=w.raw['images'][w.raw['textures'][tex['index']]['source']]
    file=(w.src.parent/image['uri']).resolve()
    if not file.is_relative_to(w.src.parent.resolve()):raise ValueError(file)
    tint=np.array(pbr.get('baseColorFactor',[1]*4)[:3])
    return file,tint

def relief_detail(albedo,normal,side,*,carved=False):
    """Preserve small tangent-space ridges without a second in-game texture."""
    assert normal.width*albedo.height==normal.height*albedo.width
    shape=(side,side)
    rgb=np.asarray(albedo.convert('RGB').resize(shape,Image.Resampling.LANCZOS),dtype='f')
    slope=np.asarray(normal.convert('RGB').resize(shape,Image.Resampling.LANCZOS),dtype='f')[:,:,:2]
    # Remove any source bias. Retain long gradients from the weathered
    # base and the pits that would be lost at 320 px. No directional
    # cast shadow or change of the wall's colour at the adjacent trims.
    x,y=np.moveaxis(slope-slope.mean((0,1)),2,0)
    # The cartouches are entirely in the original normal texture. They
    # share their base colour with uncarved stone, but not their relief.
    ridge=(np.clip(.82*y-.52*x,-39,39) if carved else np.clip(1.6*y-.95*x,-18,18))
    value=rgb.mean(2)
    variation=value-value.mean()
    detail=ridge+.40*np.clip(variation,-29,29)
    result=rgb+(detail-detail.mean())[:,:,None]
    return Image.fromarray(np.clip(np.rint(result),0,255).astype('u1'))

def preserve_storage(w,m,tri):
    # Mirage already contains a separate textured replacement at each
    # bomb site. Keep those meshes intact. Only restore other locations.
    keep=np.ones(len(tri),bool)
    if w.id=='de_mirage' and m in (84,240):
        centre=tri.mean(1)
        for t in w.tiles:
            if t.name not in ('mirage-hq-a-storage','mirage-hq-b-storage'):continue
            if t.material.get('name')!=w.leaves[m]:continue
            keep&=((centre<t.xyz.min(0)-.014)|(centre>t.xyz.max(0)+.014)).any(1)
    return keep

def primitives(w,labels):
    yield from w.raw_primitives()
    if not labels:return
    for i in w.overlays:
        node=w.raw['nodes'][i]
        for k,p in enumerate(w.raw['meshes'][node['mesh']]['primitives']):
            if p.get('material') in labels:
                assert p.get('mode',4)==4 and 'indices' in p
                yield i,k,p,p['material']

def install(w,patch):
    if w.id not in SHEETS:return
    side,items=SHEETS[w.id]
    labels={'de_cache':CACHE_LABELS,'de_ancient':BANK_FOLIAGE,'de_anubis':{17}}.get(w.id,set())
    panes=CACHE_PANES if w.id=='de_cache' else set()
    prints={}
    slots=SMALL_PROPS.get(w.id,{})
    alpha=set()
    directions=set()
    relief={}
    shop=None
    sources={}
    tiles={}
    boards={}
    if w.id=='de_vertigo':
        from site_plates import board,drop_retired_tarps
        drop_retired_tarps(w,patch)
        for node in (1549,1550):
            boards[node]=len(tiles)
            tiles[node]=len(tiles)
    for m in sorted(items):
        if m==140 and boards:continue
        file,tint=read_sheet(w,m)
        if w.id=='de_anubis' and m in (254,257,358,363):
            texture=w.raw['materials'][m]['normalTexture']
            assert texture.get('texCoord',0)==0 and not texture.get('extensions')
            normal=w.raw['images'][w.raw['textures'][texture['index']]['source']]['uri']
            local=(w.src.parent/normal).resolve()
            if not local.is_relative_to(w.src.parent.resolve()):raise ValueError(local)
            file=(file,local)
            relief[file]=m==254
        if m in slots:
            slot=slots[m]
            assert prints.setdefault(slot,file)==file
            file='prints'
        layer=tiles.setdefault(file,len(tiles))
        if m in labels:
            leaf=w.id=='de_ancient'
            shader='csgo_foliage.vfx' if leaf else 'csgo_static_overlay.vfx'
            assert w.raw['materials'][m]['extras']['vmat']['ShaderName']==shader
            if leaf:tint=np.array([.76,.87,.84])
            alpha.add(file)
        if m in panes:
            assert w.raw['materials'][m]['extras']['vmat']['ShaderName']=='csgo_simple_3layer_parallax.vfx'
            tint=.25*tint+np.array([.045,.076,.102])
        # Uniform base colour in glTF is a linear multiplier. Preserve
        # local metal, rubber, ceramic and painted detail in the albedo.
        if w.id=='de_nuke' and m in (123,124,516):
            directions.add(file)
            tint=np.sqrt(tint)*.35+.65
        if w.id=='de_vertigo' and m==79:tint=np.array([1.,.577,.139])
        if w.id=='de_dust2' and m==319:
            # Keep the green silhouette of B cover on the recovered folds.
            tint=np.array([.27,.58,.47])
        if w.id=='de_cache' and m in (212,213,214,955,956,957,958,959):
            tint=np.sqrt(tint)*.74+.104
        if w.id=='de_cache' and m==384:tint=np.array([.47,.62,.68])
        if w.id=='de_nuke' and m in (340,379,392,394,395,397,398,570,571):
            tint=np.sqrt(tint)*.76+.12
        if w.id=='de_mirage' and m==205:tint=np.array([.52,.62,.66])
        if w.id=='de_anubis' and 235<=m<=241:tint=.82*tint+.11
        if w.id=='de_nuke' and m in (269,270):
            tint=.84*tint+.026
        if w.id=='de_nuke' and m==462:
            # This paint used a second tint mask in the original shader.
            # The shared albedo already contains dark wheel rubber.
            tint=np.sqrt(tint)*.76+.14
        if w.id=='de_inferno' and m in (879,880,881):
            tint={879:[.56,.72,.61],880:[.95,.58,.38],881:[.56,.74,.81]}[m]
        if w.id=='de_inferno':
            if m==583:shop=file
            if 838<=m<=845 or m in (61,691,693,695,699,700,701,702):
                tint=.73*np.sqrt(tint)+.135
            if m==80:tint=np.array([.44,.56,.54])
            if m==572:tint=np.array([.456,.128,.062])
            if m in PRINTS or m==911:tint=np.array([.82,.765,.663])
            if m in (716,888):tint=np.array([.29,.223,.161])
            if m in (577,578,579,580):tint=np.sqrt(tint)*.8+.09
        sources[m]=(layer,np.rint(255*np.clip(tint,.033,1)).astype('u1'))
    # Preserve the 16 MiB decoded budget. Short strips use one column.
    # A second column keeps smaller layers below 8192 px without scaling
    # the individual images further down. See decodeSheets on the client.
    count=len(tiles)
    cols=2 if count*side>8192 else 1
    rows=(count+cols-1)//cols
    assert side*rows<=8192 and side*side*rows*cols<=2048**2
    canvas=Image.new('RGBA' if alpha else 'RGB',(side*cols,side*rows))
    for file,k in tiles.items():
        if file=='prints':
            canvas.paste(print_sheet(side,prints,with_alpha=file in alpha),(side*(k%cols),side*(k//cols)))
            continue
        if file in boards:
            canvas.paste(board(side,file==1549),(side*(k%cols),side*(k//cols)))
            continue
        with Image.open(file[0] if file in relief else file) as src:
            full=src.convert('RGBA' if file in alpha else 'RGB')
            if file in relief:
                with Image.open(file[1]) as normal:
                    shrink=relief_detail(full,normal,side,carved=relief[file])
            elif file==shop:
                shrink=shop_sheet(full,side)
            else:
                shrink=full.resize((side,side),Image.Resampling.LANCZOS)
            if file in directions:
                # The wayfinding albedo stores the white lettering within
                # the top 14% of the red channel. Recover its paint mask.
                value=np.asarray(shrink)[:,:,0:1].astype('f')
                coverage=np.clip((value-220)/33,0,1)
                rgb=[34,68,88]+coverage*[217,183,151]
                shrink=Image.fromarray(np.rint(rgb).astype('u1'))
            canvas.paste(shrink,(side*(k%cols),side*(k//cols)))
    data=BytesIO()
    canvas.save(data,'WEBP',quality=92,method=5)
    patch.sheets=(side,len(tiles),data.getvalue())
    count=0
    seen=set()
    batches=[]
    wheels=[]
    for i,k,p,m in primitives(w,labels):
        if m not in items:continue
        seen.add(m)
        v,f=w.geometry(i,p)
        if w.id=='de_inferno' and m==888 and k==1:
            assert len(f)==2
            m=picture_material(w.raw['nodes'][i]['name'])
        tri=v[f]
        _,area=normals(tri)
        keep=(area>1.e-6)&preserve_storage(w,m,tri)
        if not keep.any():continue
        tri=tri[keep]
        index=attribute(w.raw,w.data,p['indices']).reshape(-1,3).astype('i')[keep]
        uv=attribute(w.raw,w.data,p['attributes']['TEXCOORD_0'])[index]
        if w.id=='de_inferno' and m==583:
            tri,uv=shop_panels(tri,uv,side)
        # Preserve UV splits, and include texel stretch in the collapse cost.
        # A canopy seam or a painted tyre can be tiny but very conspicuous.
        corners=np.concatenate([tri,uv],axis=2).astype('f').reshape(-1,5)
        _,use,index=np.unique(corners.view('V20'),return_index=True,return_inverse=True)
        tolerance=.008 if w.id in ('de_nuke','de_anubis','de_ancient') else .005
        if w.id=='de_train':tolerance=.022
        if w.id=='de_anubis' and m in (254,257,274,338,358):tolerance=0
        if w.id=='de_anubis' and (118<=m<=134 or 146<=m<=157 or 175<=m<=180 or m==363):tolerance=0
        if w.id=='de_nuke' and m in (123,124,269,270,329,352,461,516):tolerance=0
        if w.id=='de_nuke' and m==462:tolerance=.004
        if w.id=='de_inferno' and m==196:tolerance=.016
        if w.id=='de_inferno' and m in (716,888):tolerance=.017
        if w.id=='de_inferno' and m==572:tolerance=0
        if w.id=='de_inferno' and 838<=m<=845:tolerance=.012
        if w.id=='de_dust2' and (156<=m<=162 or 221<=m<=236 or m in (150,151,317,319,338,339,586,587,588,589,601,676)):tolerance=0
        if w.id=='de_anubis' and m in (161,182,342):tolerance=0
        if w.id=='de_ancient' and m==107:tolerance=0
        if w.id=='de_anubis' and 235<=m<=241:tolerance=.002
        if w.id=='de_nuke' and m in (420,394,395,396,397,398,570,571):tolerance=.002
        if w.id=='de_nuke' and m in (340,379,392):tolerance=.005
        if w.id=='de_cache' and m==127:tolerance=0
        if w.id=='de_cache' and m in (179,180,181,182,183,184,185,188,189,212,213,214,215):tolerance=.003
        if w.id=='de_vertigo':tolerance=.012 if m==48 else .005 if m in (125,126,167) else 0
        if m in labels or m in panes or w.id=='de_mirage' or len(index)<1400:tolerance=0
        batches.append((m,(i,k),corners[use],index.reshape(-1,3),tolerance,.102 if tolerance else 1.,4))
    for m,(node,_),corners in reduce_batch(batches):
        if boards and m==140:layer,tint=boards[node],[255]*3
        else:layer,tint=sources[m]
        tri,uv=corners[:,:,:3],corners[:,:,3:]
        # Translate by whole tile periods, preserving repeated and negative UVs.
        if m in slots:uv=print_uv(uv,slots[m],side)
        uv=uv-np.floor(uv.min(axis=(0,1)))
        if uv.max()>=15.99:uv-=np.floor(uv.min(axis=1,keepdims=True))
        assert np.isfinite(uv).all() and uv.min()>=0 and uv.max()<15.999,(w.id,m)
        coord=np.empty(tri.shape,dtype='<u2')
        coord[:,:,:2]=np.rint(uv*4096)
        coord[:,:,2]=layer
        color=[*tint,137 if m in panes else 255]
        if w.id=='de_cache':
            import service_trucks
            color=service_trucks.tint(m,tri,uv,color)
        patch.add(tri,color,5 if m in labels else 4,coord)
        count+=len(tri)
        if w.id=='de_dust2' and m in (70,71):wheels.append(tri)
    assert seen==items and count
    if wheels:
        from scipy.spatial import cKDTree
        tyres=cKDTree(np.concatenate(wheels).reshape(-1,3))
    for t in w.tiles:
        if t.kind!='base':continue
        mask=np.isin(t.mid,list(items))
        if wheels:
            # Legacy wheel triangles have a finish but no material link.
            # Exclude other rubber parts, including the picker truck.
            rubber=(t.mid==-1)&(t.rgba[t.faces[:,0],3]==6)
            mask[rubber]=tyres.query(t.tri[rubber].mean(1))[0]<.258
        patch.drop(t,mask)
    patch.meta.update(sheets=len(tiles),coloured=count)
