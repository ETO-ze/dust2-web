"""Author periodic relief meshes, bake wear and directional relief into RG8.
Blender background script. All detail comes from mathematical surfaces, never
sampling the project's albedos. The web client only needs the compact bakes.
"""
import sys
import json
from pathlib import Path
from dataclasses import asdict
from zlib import crc32
import numpy as np
import bpy

sys.path.insert(0,str(Path(__file__).resolve().parent))
from atelier_recipes import BOOK
N=384
V,U=(np.indices((N,N),dtype='f4')+.5)/N
TAU=2.*np.pi

def ramp(x,a,b):
    t=np.clip((x-a)/(b-a),0.,1.)
    return t*t*(3.-2.*t)

def grain(rng,w,h=None):
    """Smooth random fields on a torus with separate horizontal and vertical scales."""
    h=h or w
    table=rng.normal(0,1,(h,w)).astype('f4')
    def indices(n):
        x=(np.arange(N,dtype='f4')+.5)*n/N
        i=x.astype(int)
        return i,(i+1)%n,ramp(x-i,0,1).astype('f4')
    i,j,s=indices(w)
    k,l,t=indices(h)
    q=table[:,i]*(1.-s)+table[:,j]*s
    return q[k]*(1.-t[:,None])+q[l]*t[:,None]

def sculpt(recipe,seed):
    rng=np.random.default_rng(seed)
    kind=recipe.kind
    nx,ny=recipe.cells
    w,h=recipe.period
    slow=grain(rng,4)
    medium=grain(rng,15)
    chips=grain(rng,47)
    powder=grain(rng,117)
    grit=rng.normal(0,1,(N,N)).astype('f4')
    cloud=slow*.58+medium*.39+chips*.235+powder*.127+grit*.065
    wear=ramp(cloud, .32,1.25)
    rough=powder*.55+grit*.45
    # Heights in millimetres. Finite differences are evaluated across the
    # wrap boundary, including occlusion along each side of a grout channel.
    z=cloud*1.32+rough*.49
    tone=1.+cloud*.082+rough*.052
    stain=wear*.30
    if kind in ('canvas','linen'):
        warp=grain(rng,110,3)
        weft=grain(rng,4,107)
        fold=grain(rng,16,4)
        weave=.5*(np.cos(U*TAU*96.)+np.cos(V*TAU*96.))
        selvedge=np.minimum(U,1.-U)
        gap=1.-ramp(selvedge,.004,.009)
        seam=1.-ramp(abs(selvedge-.016),.001,.004)
        stitch=seam*ramp(np.sin(V*TAU*64.),-.08,.08)
        z=1.32*fold+.32*(warp+weft)+.19*weave-3.4*gap+1.2*stitch
        tone=1.+.071*cloud+.07*fold+.037*weave+.029*(warp+weft)-.33*gap+.2*stitch
        if kind=='linen':
            stain=.22*((U*nx%1.<.5)*1.+(V*ny%1.<.5)*1.)+.19*seam
        else:
            stain=.33*wear+.48*gap
    elif kind=='lagoon':
        swell=grain(rng,7,13)+.46*grain(rng,13,31)+.19*grain(rng,22,56)
        curl=np.abs(swell+.36*medium)
        fleck=1.-ramp(curl,.005,.095)
        z=1.74*swell
        tone=.99+.107*slow+.058*medium+.066*swell+.18*fleck
        stain=ramp(.38*slow+.23*medium,-.12,.81)+.61*fleck
    elif kind=='frieze':
        a,b=np.abs(U*nx%1.-.5),np.abs(V*ny%1.-.5)
        step=(np.floor(a*8.)+np.floor(b*8.))
        band=(step==3).astype('f4')
        seam=ramp(np.maximum(a,b),.472,.49)
        z+=3.2*band-4.*seam
        tone+=.115*band-.28*seam-.16*ramp(step,3.,4.)
        stain=wear*.84+.13*seam
    elif kind in ('fresco','tadelakt','mineral'):
        trowel=grain(rng,5,29)*.32+grain(rng,14,54)*.17
        flake=cloud+rough*.14+.17*trowel
        slip=ramp(flake,.61,.78)
        shell=ramp(flake,.51,.63)-slip
        pits=ramp(grit+.7*chips,1.9,2.75)
        z+=trowel*.78-1.6*slip-1.3*pits
        tone+=trowel*.064-.125*pits+.09*shell-.058*slip
        stain=slip*.63+wear*.31
        if kind=='tadelakt':
            tone=1.+(tone-1.)*.84
            z*=.76
    elif kind in ('tar','sand','ballast'):
        pebble=grain(rng,136)+.36*grit
        if kind=='ballast':
            # Distances to the two closest jittered stones, wrapped at the tile edge.
            cells=35
            i,j=np.floor(U*cells).astype(int),np.floor(V*cells).astype(int)
            dx,dy,shade=rng.random((3,cells,cells)).astype('f4')
            first=second=np.full(U.shape,10.)
            stone=np.zeros_like(U)
            for a in (-1,0,1):
                for b in (-1,0,1):
                    key=((j+b)%cells,(i+a)%cells)
                    d=np.hypot(U*cells-i-a-dx[key],V*cells-j-b-dy[key])
                    stone=np.where(d<first,shade[key],stone)
                    second=np.minimum(second,np.maximum(d,first))
                    first=np.minimum(first,d)
            edge=ramp(second-first,.02,.36)
            z+=4.*edge
            tone+=.34*(stone-.5)-.25*(1.-edge)
        elif kind=='sand':
            dust=grain(rng,6,34)
            z+=.62*dust
            tone+=.034*dust-.086*ramp(pebble,1.5,2.3)
        else:
            tone+=.16*pebble+.15*ramp(pebble,1.1,1.8)
            z+=.51*pebble
            stain+=.37*ramp(pebble,.97,1.47)
    elif kind in ('teak','walnut','cedar','ply'):
        across,along=(V,U) if kind!='ply' else (U,V)
        num=ny if kind!='ply' else nx
        scale=across*num
        row=np.floor(scale).astype(int)
        gap=np.abs((scale+.5)%1.-.5)
        seam=1.-ramp(gap,.004*num,.010*num)
        knotX,knotY,tint=rng.uniform(.20,.80,(3,num))
        x,y=along-knotX[row],scale%1.-knotY[row]
        rad=np.hypot(x*11.,y*2.7)
        knot=np.maximum(0.,1.-rad)
        bend=grain(rng,8,52) if kind!='ply' else grain(rng,52,8)
        path=across*33.+.38*grain(rng,4)+.14*bend+.54*knot
        resin=np.sin(TAU*path)+.36*np.sin(TAU*path*2.)
        fibres=grain(rng,6,190) if kind!='ply' else grain(rng,190,6)
        core=np.cos(rad*32.)*knot
        z=.45*resin+.58*fibres+rough*.25-3.6*seam-1.5*knot
        tone+=.075*resin+.078*fibres+.32*(tint[row]-.5)-.43*seam-.34*knot+.27*core
        stain+=.42*knot+.12*ramp(resin,.04,.95)
    elif kind in ('zinc','deck','oxidized','boxcar','brushed','enamel','cast','epoxy','gypsum'):
        q=(U*nx)%1.
        s=(V*ny)%1.
        ex=np.minimum(q,1.-q)*w/nx
        ey=np.minimum(s,1.-s)*h/ny
        line=1.-ramp(np.minimum(ex,ey),.003,.012)
        if kind=='brushed':
            patina=grain(rng,5,197)
            tone=1.+.065*patina+.057*cloud+.025*grit
            z=.22*patina+.26*powder
            stain=.19*ramp(chips+.7*cloud,.87,1.74)
        elif kind=='cast':
            form=grain(rng,6,66)
            pore=ramp(grit+.6*powder,1.73,2.40)
            socket=np.hypot((U*4.)%1.-.5,(V*4.)%1.-.5)
            hole=1.-ramp(socket,.026,.044)
            sleeve=1.-ramp(socket,.057,.073)
            tone+=.042*form-.31*line-.21*pore-.33*hole-.08*sleeve
            z+=.37*form-3.2*line-1.25*pore-4.8*hole-2.*sleeve
            stain=wear*.48+.36*ramp(cloud+form*.26,.61,1.26)
        elif kind in ('gypsum','epoxy'):
            dots=1.-ramp(np.hypot(ex-.032,((V*8+.5)%1.-.5)*h/8),.005,.013)
            pigment=(1.-ramp(ex,.023,.057)) if kind=='gypsum' else 0
            tone=1.+.45*(tone-1.)-.32*line+.067*pigment-.4*dots
            z=z*.26-2.6*line-.86*dots
            stain=wear*.23+.52*line
        else:
            folded=kind in ('zinc','deck','oxidized')
            if folded:
                crown=(ramp(q,.13,.30)-ramp(q,.65,.83))
                if kind=='oxidized': crown=.5-.5*np.cos(q*TAU)
                if kind=='deck': crown=ramp(q,.08,.19)-ramp(q,.28,.41)
                fix=np.hypot((q-.5)*w/nx,ey-.076)
                join=1.-ramp(ey,.005,.018)
                rolled=8.9*crown
                if kind=='deck': rolled*=1.3
            else:
                rolled=3.2*ramp(np.minimum(ex,ey),.032,.057)
                fix=np.hypot(ex-.051,ey-.066)
                join=line
                if kind=='boxcar':
                    rolled+=6.*(ramp((q*6)%1.,.14,.26)-ramp((q*6)%1.,.77,.9))*ramp(ey,.15,.21)
                    fix=np.minimum(fix,np.hypot(((q*12+.5)%1.-.5)*w,ey-.049))
            head=1.-ramp(fix,.006,.013)
            bezel=1.-ramp(fix,.014,.021)
            drips=grain(rng,68,4)*.61+grain(rng,135,7)*.36
            streak=ramp(.57*chips+.38*cloud+.48*drips+.47*bezel+.35*join,.59,1.32)
            if kind in ('zinc','enamel'): streak*=.32
            if kind in ('boxcar','oxidized'): streak*=.28+.72*np.maximum(join,ramp(drips,.30,1.12))
            tone=1.+.032*drips+.042*cloud-.38*join-.47*bezel+.59*head-.22*streak
            z=z*.21+rolled-2.5*join+3.7*head+bezel-.48*streak
            stain=streak
    elif kind=='pantile':
        roll=np.sin(np.pi*((U*nx)%1.))
        edge=(V*ny)%1.
        z=z*.72+12.*roll+5.*(1.-edge)
        tone+=.17*roll-.083-.32*(1.-ramp(edge,.0,.077))
    else:
        # Mortar lines are laid in metres. Fracture and chipped lips are wider
        # on jungle stone than on dressed ashlar or glazed ceramic.
        roughness={'jungle':1.,'rubble':.75,'flagstone':.64,'setts':.48,
                   'adobe':.47,'travertine':.4,'clinker':.26,'flags':.23,
                   'ashlar':.15,'courtyard':.07,'zellige':.045,'glaze':.045}[kind]
        mosaic=kind in ('glaze','zellige','courtyard')
        y=V*ny+roughness*(cloud*.028+rough*.012)
        row=np.floor(y).astype(int)
        x=U*nx+roughness*(grain(rng,17)*.019+rough*.011)
        if not mosaic:
            x+=.5*(row%2)+roughness*rng.uniform(-.25,.25,ny)[row%ny]
        col=np.floor(x).astype(int)
        tint=rng.uniform(-1.,1.,(ny,nx))[row%ny,col%nx]
        ex=np.minimum(x%1.,1.-x%1.)*w/nx
        ey=np.minimum(y%1.,1.-y%1.)*h/ny
        radius=.001+.029*roughness
        dist=np.minimum(np.minimum(ex,ey), np.maximum(ex,ey)-radius*.27)
        chip=ramp(powder+chips*.76+medium*.51,.6,1.95)*roughness
        gap=.003+.009*roughness+chip*.016
        mortar=1.-ramp(dist,gap*.52,gap+.004)
        rolled=ramp(dist,gap*.66,gap+.007+.026*roughness)
        pocket=1.-ramp(dist,gap+.002,.044+.046*roughness)
        z=z*(.31+roughness)+rolled*(3.2+5.8*roughness)-.9*chip
        tone=1.+(tone-1.)*(.61+roughness*.71)+tint*(.073+roughness*.067)
        tone-=.37*mortar+.105*pocket+.13*chip*pocket
        if kind in ('jungle','flagstone'):
            stain=ramp(.7*slow+.62*medium+.35*chips+.22*powder+.83*pocket,.35,1.35)
            tone-=.12*stain
        elif kind=='travertine':
            bands=grain(rng,6,68)+.48*grain(rng,8,158)
            z+=.59*bands
            tone+=.063*bands
            stain+=.22*ramp(bands,.34,1.42)
        elif kind=='clinker':
            tone+=.27*mortar+.1*tint
            stain=.78*mortar+.21*wear
        elif kind=='zellige':
            # Eight-pointed turquoise corner inlays. A continuous outline
            # encircles each one where four terracotta tiles meet.
            a,b=np.maximum(ex,ey),np.minimum(ex,ey)
            star=np.minimum(a,(a+b)*.7071)
            inlay=1.-ramp(star,.044,.05)
            ring=ramp(star,.052,.057)*(1.-ramp(star,.065,.07))
            stain=inlay+ring*.65
            tone+=.09*ring-.12*inlay
        else:
            stain+=.21*pocket
    sx=(np.roll(z,1,1)-np.roll(z,-1,1))*(N*.0005/w)
    sy=(np.roll(z,1,0)-np.roll(z,-1,0))*(N*.0005/h)
    bevel=(-.62*sx+.83*sy+1.)/np.sqrt(1.+sx*sx+sy*sy)
    baked=np.clip(tone*(1.+.76*(bevel-1.)),.25,1.75)
    return z,np.round(np.stack((baked*.5,np.clip(stain,0.,1.)),axis=2)*255).astype('u1')

def relief_panel(group,recipe,z,pixels,index):
    # Actual editable relief in metres. The extra row joins the repeating edge.
    w,h=recipe.period
    side=N//3+1
    height=np.pad(z[::3,::3],((0,1),(0,1)),mode='wrap')
    col,row=np.meshgrid(np.linspace(0,w,side),np.linspace(0,h,side))
    xyz=np.stack((col,row,height*.001),axis=-1).astype('f4')
    n=np.arange(side*side,dtype='i4').reshape(side,side)[:-1,:-1].ravel()
    quads=np.stack((n,n+1,n+1+side,n+side),axis=-1)
    mesh=bpy.data.meshes.new(recipe.kind)
    mesh.vertices.add(side*side)
    mesh.vertices.foreach_set('co',xyz.ravel())
    mesh.loops.add(quads.size)
    mesh.polygons.add(len(n))
    mesh.loops.foreach_set('vertex_index',quads.ravel())
    mesh.polygons.foreach_set('loop_start',np.arange(0,quads.size,4,dtype='i4'))
    mesh.update()
    obj=bpy.data.objects.new(group.name+' / '+recipe.kind,mesh)
    group.objects.link(obj)
    obj.location=(index*3.64,0,0)
    obj['surface_classes']=list(recipe.tags)
    mat=bpy.data.materials.new(obj.name)
    mat.use_nodes=True
    mat.diffuse_color=tuple((c/255.)**2.2 for c in bytes.fromhex(recipe.chip))+(1.,)
    nodes=mat.node_tree.nodes
    geo=nodes.new('ShaderNodeTexCoord')
    geo.location=(-780,210)
    tex=nodes.new('ShaderNodeTexImage')
    tex.location=(-515,210)
    tex.image=bpy.data.images.new(obj.name,N,N,alpha=False)
    tex.image.colorspace_settings.name='Non-Color'
    tint=np.array(mat.diffuse_color[:3],dtype='f4')
    oxide=(np.array(list(bytes.fromhex(recipe.stain)),dtype='f4')/255.)**2.2
    patina=pixels[:,:,1:2].astype('f4')*(recipe.worn/255.)
    rgba=np.ones((N,N,4),dtype='f4')
    rgba[:,:,:3]=(tint*(1.-patina)+oxide*patina)*pixels[:,:,0:1]*(2./255.)
    tex.image.pixels.foreach_set(rgba.ravel())
    tex.image.pack()
    bsdf=nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value=.67
    mat.node_tree.links.new(geo.outputs['Generated'],tex.inputs['Vector'])
    mat.node_tree.links.new(tex.outputs['Color'],bsdf.inputs['Base Color'])
    mesh.materials.append(mat)

def build(out):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    out.mkdir(exist_ok=True,parents=True)
    for k,(name,recipes) in enumerate(BOOK.items()):
        group=bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(group)
        layers=[]
        for i,recipe in enumerate(recipes):
            z,rg=sculpt(recipe,crc32((name+recipe.kind).encode()))
            layers.append(rg)
            relief_panel(group,recipe,z,rg,i)
            group.objects[-1].location.y=-3.4*k
        np.save(out/(name+'.npy'),np.stack(layers))
        (out/(name+'.json')).write_text(json.dumps([asdict(r) for r in recipes]))
        print(name,len(layers),'reliefs',flush=True)
    bpy.context.scene.unit_settings.system='METRIC'
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(out/'Material studies.blend'),compress=True)

if __name__=='__main__':
    build(Path(sys.argv[sys.argv.index('--')+1]))
