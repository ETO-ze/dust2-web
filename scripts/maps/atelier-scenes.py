"""Create self-contained, editable Blender lookdev files from the staged glTFs.

blender -b --factory-startup -t 4 --python-exit-code 1 -P scripts/maps/atelier-scenes.py -- WORK [--proof] [--map de_ancient]

Dust detail atlases use Node.js with @napi-rs/canvas.
WORK contains maps-v1/, relief/ and qa/routes/cameras.json. Geometry is decoded
directly from the compiled triangles. Lighting uses an editable approximation
of the web renderer, so these files are not a pixel reference for gameplay.
"""
import argparse
import hashlib
import json
import math
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from site_marking_source import attribute, world_coords
from atelier_layers import eligible, effective_tags, packed_indices


def read(path):
    return json.loads(path.read_bytes())


def colour(chip):
    c = np.asarray(list(bytes.fromhex(chip)), dtype=float) / 255
    return (*np.where(c <= .04045, c/12.92, ((c+.055)/1.055)**2.4), 1.)


def node(tree, kind, x, y, label=''):
    obj = tree.nodes.new('ShaderNode'+kind)
    obj.location = (x, y)
    obj.label = label
    return obj


def link(tree, value, slot):
    if isinstance(value, bpy.types.NodeSocket):
        tree.links.new(value, slot)
    else:
        slot.default_value = value


def blend(tree, a, b, x, y, mode='MULTIPLY', factor=1., label=''):
    n = node(tree, 'MixRGB', x, y, label)
    n.blend_type = mode
    link(tree, factor, n.inputs[0])
    link(tree, a, n.inputs[1])
    link(tree, b, n.inputs[2])
    return n.outputs[0]


def scalar(tree, op, a, b, x, y, label=''):
    n = node(tree, 'Math', x, y, label)
    n.operation = op
    link(tree, a, n.inputs[0])
    link(tree, b, n.inputs[1])
    return n.outputs[0]


def embedded(name, pixels):
    h, w = pixels.shape[:2]
    image = bpy.data.images.new(name, w, h, alpha=False)
    image.colorspace_settings.name = 'Non-Color'
    rgba = np.ones((h,w,4), dtype='f4')
    rgba[:,:,:pixels.shape[2]] = pixels.astype('f4') / 255.
    image.pixels.foreach_set(rgba.ravel())
    image.update()
    image.pack()
    return image


# Dust uses vertex channels as UV coordinates for four in-project canvases.
# Run the exact drawing functions offscreen. No outside textures are needed.
ATLAS_JS = """
import {createRequire} from 'node:module';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {makeFacadeAtlas} from './client/sandstone-facade.js';
import {makeGateAtlas} from './client/sandstone-doors.js';
import {makeSignAtlas} from './client/sandstone-signs.js';
import {makeCargoAtlas} from './client/sandstone-cargo.js';
const require = createRequire(import.meta.url);
const {createCanvas,Path2D} = require('@napi-rs/canvas');
globalThis.Path2D = Path2D;
globalThis.document = {createElement: () => createCanvas(16,16)};
const atlases = {Glazing:makeFacadeAtlas, Timber:makeGateAtlas, Plaques:makeSignAtlas, Freight:makeCargoAtlas};
for (const [name, draw] of Object.entries(atlases))
  writeFileSync(join(process.argv[1], name+'.png'),draw().image.toBuffer('image/png'));
"""


def dust_atlases(images):
    with TemporaryDirectory() as tmp:
        subprocess.run(['node','--input-type=module','-e',ATLAS_JS,tmp],
                       cwd=Path(__file__).resolve().parents[2],check=True)
        for file in Path(tmp).glob('*.png'):
            image = bpy.data.images.load(str(file))
            image.pack()
            image.filepath_raw = '//'+file.name
            images[file.stem] = image
    y,x = (np.indices((256,256))+0.5)/256.
    inside = np.minimum(np.minimum(x,1.-x),np.minimum(y,1.-y))>.07
    for tag, label in ((60,'Vent'),(61,'Panel')):
        ink = (.245,.205,.15)*(.84+.32*y[:,:,None])
        latch = (np.abs(x-.79)<.03) & (np.abs(y-.5)<.09)
        if tag == 60:
            fill = (.116,.135,.128)*(.85+.43*np.cos(y[:,:,None]*18.*np.pi))
        else:
            fill = (.246,.257,.218)*(.86+.17*y-.67*latch)[:,:,None]
        ink[inside] = fill[inside]
        images[label] = embedded(label,np.rint(ink*255.).astype('u1'))
    rail = np.zeros((512,512,1),dtype='u1')
    v,u = (np.indices((512,512))+.5)/512.
    x,y = u*.713,(1.-v)*.780
    lanes = (((x+y)/.1524+.11)%1.<.104)|(((x-y)/.1524+.26)%1.<.104)
    rail[lanes|(np.minimum(y,.780-y)<.018)] = 255
    images['Rail'] = embedded('Wrought iron',rail)


def dust_uv(tags, raw, rail):
    # (image, UV region in pixels, atlas width). Exported V points upwards.
    slots = {11:('Glazing',10,10,236,236,512),12:('Glazing',266,10,236,236,512),
             13:('Glazing',10,266,236,236,512),19:('Timber',.005,.005,.49,.99,1),
             47:('Plaques',16,16,480,224,512),48:('Plaques',16,266,480,108,512),
             49:('Plaques',16,394,480,108,512),59:('Freight',840,8,176,240,1024),
             60:('Vent',0,0,1,1,1),61:('Panel',0,0,1,1,1)}
    for k in range(51,58):
        slots[k]=('Freight',520 if k in (52,55,57) else 8,8 if k in (51,52) else 264 if k==57 else 520,
                  304 if k==52 else 496,240 if k in (52,57) else 496,1024)
    if rail:
        slots = {7:('Rail',0,0,1,1,1)}
    uv = np.zeros((len(tags),2),dtype='f4')
    for tag,(_,x,y,w,h,side) in slots.items():
        mask = tags==tag
        u,v = raw[mask,:2].T
        if tag==19:
            x = x+.5*raw[mask,2]
        if tag in (7,47,48,49):
            v = 1.-v
        uv[mask,0] = (x+w*u)/side
        uv[mask,1] = 1.-(y+h*(1.-v))/side
    return uv, slots


class Palette:
    def __init__(self, folder, doc, layers, data):
        self.folder = folder
        self.doc = doc
        self.name = folder.parent.name
        self.layers = layers
        self.images = {}
        if self.name=='de_dust2':
            dust_atlases(self.images)
        self.swatches = {}
        self.lut = np.zeros(256, dtype='i4')
        self.periods = np.ones((len(layers)+1,2))
        self.faces = np.zeros(len(layers)+1, dtype='i4')
        self.tiles = {}
        for i, r in enumerate(layers,1):
            self.periods[i] = r['period']
            self.lut[r['tags']] = i
            self.tiles[i] = embedded(f"Relief / {i:02d} / {r['kind']}", data[i-1])
            # Retain the unmodified swatch next to its per-object variants.
            self.material({},i).use_fake_user = True

    def image(self, uri):
        if uri not in self.images:
            asset = bpy.data.images.load(str(self.folder/uri))
            if not asset.size[0]:
                raise ValueError(uri)
            asset.pack()
            self.images[uri] = asset
        return self.images[uri]

    def fence(self):
        if 'Wire' not in self.images:
            u, v = np.indices((256,256)) + .5
            ink = np.minimum(np.abs((u+v+128)%256-128), np.abs((u-v+128)%256-128)) < 7
            self.images['Wire'] = embedded('Chain link', (255*ink[:,:,None]).astype('u1'))
        return self.images['Wire']

    def finish(self, tree, base, i):
        r = self.layers[i-1]
        # One packed tile per finish. Red is bevel-weighted luminance,
        # green is a separate stain mask, blue is unused.
        uv = node(tree, 'UVMap', -1060, -150)
        uv.uv_map = 'Relief'
        tile = node(tree, 'TexImage', -865, -150, 'R • relief     G • wear')
        tile.image = self.tiles[i]
        link(tree, uv.outputs[0], tile.inputs[0])
        rg = node(tree, 'SeparateColor', -560, -140)
        link(tree, tile.outputs[0], rg.inputs[0])
        lum = node(tree, 'RGBToBW', -585, 400)
        link(tree, base, lum.inputs[0])
        lit = scalar(tree, 'MULTIPLY', lum.outputs[0], .88, -385, 500)
        lit = scalar(tree, 'ADD', lit, .6, -180, 500)
        lit = scalar(tree, 'MINIMUM', lit, 1.19, 20, 500)
        mask = scalar(tree, 'MULTIPLY', rg.outputs['Green'], r['worn'], -300, -310, 'Wear amount')
        tone = scalar(tree, 'MULTIPLY', rg.outputs['Red'], 2., -300, -100, 'Relief gain')
        chip = blend(tree, colour(r['chip']), lit, 220, 400, label='Pigment')
        oxide = blend(tree, colour(r['stain']), lit, 220, -35, label='Patina')
        paint = blend(tree, base, chip, 445, 300, 'MIX', r['mix'], 'Pigment mix')
        paint = blend(tree, paint, oxide, 660, 265, 'MIX', mask, 'Stain')
        return blend(tree, paint, tone, 885, 265, label='Baked relief')

    def material(self, source, i, atlas=None):
        pbr = source.get('pbrMetallicRoughness', {})
        factor = tuple(pbr.get('baseColorFactor', (1.,)*4))
        wire = source.get('extras',{}).get('performanceFence',False)
        tex = pbr.get('baseColorTexture')
        uri = self.doc['images'][self.doc['textures'][tex['index']]['source']]['uri'] if tex else None
        alpha = source.get('alphaMode','OPAQUE')
        cutoff = source.get('alphaCutoff',.5)
        key = (i, uri, alpha, cutoff, factor, wire, atlas)
        if key in self.swatches:
            return self.swatches[key]
        label = 'Vertex pigment'
        if i:
            r = self.layers[i-1]
            label = f"{i:02d} / "+r['kind'].title()
        if uri:
            label = ('Prop / ' if not i else label+' / ')+Path(uri).stem
        if wire:
            label = 'Iron / Chain link'
        if atlas:
            label = 'Detail / '+atlas
        mat = bpy.data.materials.new(label)
        self.swatches[key] = mat
        mat.use_nodes = True
        mat.diffuse_color = colour(r['chip']) if i else factor
        mat['layer_id'] = int(i)
        if i:
            mat['surface_classes'] = r['tags']
            mat['repeat_metres'] = r['period']
        tree = mat.node_tree
        tree.nodes.clear()
        rgb = node(tree,'VertexColor',-1430,280,'Linear vertex colour')
        rgb.layer_name = 'Pigment'
        base = rgb.outputs['Color']
        opacity = factor[3]
        if factor[:3] != (1.,)*3:
            base = blend(tree,base,factor,-1230,300,label='Authored tint')
        if atlas:
            uv = node(tree,'UVMap',-1490,-100)
            uv.uv_map = 'Detail'
            image = node(tree,'TexImage',-1280,-100,'Decoded detail')
            image.image = self.images[atlas]
            link(tree,uv.outputs[0],image.inputs[0])
            if atlas=='Rail':
                opacity = image.outputs[0]
                base = (.185,.104,.066,1.)
            else:
                base = blend(tree,base,image.outputs[0],-900,285)
        elif wire or uri:
            uv = node(tree,'UVMap',-1490,-100)
            uv.uv_map = 'Relief' if wire else 'Source'
            image = node(tree,'TexImage',-1280,-100,'Cutout' if wire else 'Original UVs')
            image.image = self.fence() if wire else self.image(uri)
            link(tree,uv.outputs[0],image.inputs[0])
            if wire:
                opacity = image.outputs['Color']
                base = colour('52616a')
            else:
                base = blend(tree,base,image.outputs[0],-900,285)
                if alpha == 'MASK':
                    opacity = scalar(tree,'GREATER_THAN',image.outputs[1],cutoff,-700,-675,'Cutout threshold')
                elif alpha == 'BLEND':
                    opacity = scalar(tree,'MULTIPLY',image.outputs[1],opacity,-700,-675)
        if i:
            base = self.finish(tree,base,i)
        x = 1120 if i else -380
        bsdf = node(tree,'BsdfPrincipled',x,315,'Diffuse and ambient fill')
        link(tree,base,bsdf.inputs['Base Color'])
        link(tree,base,bsdf.inputs['Emission Color'])
        link(tree,opacity,bsdf.inputs['Alpha'])
        bsdf.inputs['Roughness'].default_value = .81
        bsdf.inputs['Specular IOR Level'].default_value = .15
        bsdf.inputs['Emission Strength'].default_value = .45
        output = node(tree,'OutputMaterial',x+325,310)
        link(tree,bsdf.outputs[0],output.inputs['Surface'])
        return mat

    def apply(self, mesh, source, world, triangles, tags, uv, color, pigment):
        tex = source.get('pbrMetallicRoughness',{}).get('baseColorTexture')
        extras = source.get('extras',{})
        wire = extras.get('performanceFence')
        if uv is not None:
            transform = (tex or {}).get('extensions',{}).get('KHR_texture_transform',{})
            if transform.get('rotation'):
                raise ValueError('Unsupported rotated texture')
            st = uv*transform.get('scale',(1,1)) + transform.get('offset',(0,0))
            st[:,1] = 1.-st[:,1]
            mesh.uv_layers.new(name='Source').uv.foreach_set('vector',st[triangles].astype('f4').ravel())
        paint = eligible(source, self.name)
        layer = np.zeros(len(triangles),dtype='i4')
        if paint:
            labels = self.lut[effective_tags(tags, source)][triangles]
            layer = np.where(labels.min(1)==labels.max(1),labels[:,0],0)
        if paint or wire:
            p = world[triangles]
            n = np.abs(np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0]))
            floor = n[:,1] > .72*np.linalg.norm(n,axis=1)
            if self.name == 'de_dust2':
                layer[((layer==1)&floor)|((layer==3)&(p[:,:,1].mean(1)>4.))] = 0
            st = p[:,:,[0,1]].copy()
            wall = ~floor & (n[:,0]>n[:,2])
            st[wall,:,0] = p[wall,:,2]
            st[floor,:,1] = p[floor,:,2]
            st /= .16 if wire else self.periods[layer,None,:]
            mesh.uv_layers.new(name='Relief').uv.foreach_set('vector',st.astype('f4').ravel())
        details = {}
        if self.name=='de_dust2' and (extras.get('sandstoneStudy') or extras.get('sandstoneRail')):
            rail = extras.get('sandstoneRail')
            detail_uv,lookup = dust_uv(tags,uv if rail else color,rail)
            mesh.uv_layers.new(name='Detail').uv.foreach_set('vector',detail_uv[triangles].ravel())
            tagged = tags[triangles]
            unique = np.where(tagged.min(1)==tagged.max(1),tagged[:,0],255)
            if not rail:
                # Store packed UV payload separately so Pigment remains paintable.
                mesh.attributes.new(name='EncodedRGB',type='FLOAT_VECTOR',domain='POINT').data.foreach_set(
                    'vector',color[:,:3].astype('f4').ravel())
                pigment[np.isin(tags,list(lookup)),:3] = 1.
                pigment[tags==58,:3] = (.424,.293,.177)
                adobe = self.lut[34]
                layer[unique==58] = adobe
                mesh.color_attributes['Pigment'].data.foreach_set('color',pigment.ravel())
            for tag, info in lookup.items():
                if np.any(unique==tag):
                    id_ = 256+tag
                    details[id_] = info[0]
                    layer[unique==tag] = id_
        self.faces += np.bincount(np.where(layer < 256, layer, 0), minlength=len(self.faces)).astype('i4')
        choice, slots = np.unique(layer,return_inverse=True)
        for index in choice:
            if index in details:
                mesh.materials.append(self.material(source,0,details[index]))
            else:
                mesh.materials.append(self.material(source,int(index)))
        mesh.polygons.foreach_set('material_index',slots.astype('i4').ravel())


def build_mesh(doc, buf, obj, prim, palette, name):
    attr = prim['attributes']
    def decode(k):
        return attribute(doc,buf,attr[k]) if k in attr else None
    pos = decode('POSITION')*obj.get('scale',(1,)*3)+obj.get('translation',(0,)*3)
    world = world_coords(pos)
    # Y-up gameplay space to right-handed Z-up modelling space.
    xyz = (world[:,[0,2,1]]*(1.,-1.,1.)).astype('f4')
    triangles = attribute(doc,buf,prim['indices']).astype('i4').reshape(-1,3)
    if prim.get('mode',4)!=4 or not np.isfinite(xyz).all() or triangles.max() >= len(xyz):
        raise ValueError(name)
    origin = (xyz.min(0)+xyz.max(0))*.5
    mesh = bpy.data.meshes.new(name)
    mesh.vertices.add(len(xyz))
    mesh.vertices.foreach_set('co',(xyz-origin).ravel())
    mesh.loops.add(triangles.size)
    mesh.polygons.add(len(triangles))
    mesh.loops.foreach_set('vertex_index',triangles.ravel())
    mesh.polygons.foreach_set('loop_start',np.arange(0,triangles.size,3,dtype='i4'))
    mesh.update()
    color = decode('COLOR_0')
    pigment = np.ones((len(world),4),dtype='f4')
    tags = np.full(len(world),255,dtype='i4')
    if color is not None:
        pigment[:,:3] = color[:,:3]
        if color.shape[1]==4:
            tags = np.rint(color[:,3]*255).astype('i4')
    mesh.color_attributes.new(name='Pigment',type='FLOAT_COLOR',domain='POINT').data.foreach_set('color',pigment.ravel())
    mesh.attributes.new(name='SurfaceClass',type='INT',domain='POINT').data.foreach_set('value',tags)
    palette.apply(mesh,doc['materials'][prim['material']],world,triangles,tags,decode('TEXCOORD_0'),color,pigment)
    mesh.update()
    result = bpy.data.objects.new(name,mesh)
    result.location = origin
    result['model_node'] = obj['name']
    result['source_material'] = int(prim['material'])
    return result


def studio(scene, collection, slope, shots):
    scene.unit_settings.system = 'METRIC'
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 2
    scene.cycles.transparent_max_bounces = 12
    scene.view_settings.view_transform = 'Standard'
    scene.render.resolution_x,scene.render.resolution_y = 1600,900
    scene.render.resolution_percentage = 100
    scene.world = bpy.data.worlds.new('Cool skylight')
    scene.world.use_nodes = True
    sky = scene.world.node_tree
    light_path = node(sky,'LightPath',-585,100)
    ambient = blend(sky,(.35,.39,.46,1.),(.54,.77,.95,1.),-355,215,'MIX',
                    light_path.outputs['Is Camera Ray'],'Skylight / background')
    link(sky,ambient,sky.nodes.get('Background').inputs[0])
    light = bpy.data.lights.new('Warm afternoon','SUN')
    light.energy,light.angle = 1.44,.072
    light.color = (1.,.89,.73)
    sun = bpy.data.objects.new(light.name,light)
    sun.location = (0,0,36)
    sun.rotation_euler = Vector((slope[0],-slope[1],1.)).to_track_quat('Z','Y').to_euler()
    collection.objects.link(sun)
    scene.frame_start = 1
    scene.frame_end = len(shots)
    def point(a):
        return Vector((a[0],-a[2],a[1]))
    for i, shot in enumerate(shots,1):
        label = f"{i:02d} / "+shot['tag']
        lens = bpy.data.cameras.new(label)
        lens.clip_start, lens.clip_end = .025,1200.
        lens.sensor_fit = 'VERTICAL'
        lens.angle_y = math.radians(shot['fov'])
        lens.display_size = .4
        c = bpy.data.objects.new(label,lens)
        c.location = point(shot['eye'])
        c.rotation_euler = (point(shot['target'])-c.location).to_track_quat('-Z','Y').to_euler()
        collection.objects.link(c)
        scene.timeline_markers.new(label,frame=i).camera = c
        if i==1:
            scene.camera = c
    scene.frame_set(1)
    # A lightweight startup even on laptops. Material Preview or F12 shows
    # packed textures and lighting. Use the timeline to switch cameras.
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.clip_start, space.clip_end = .02,1800.
            space.overlay.show_overlays = False
            space.shading.type = 'SOLID'
            space.shading.color_type = 'VERTEX'
            space.region_3d.view_perspective = 'CAMERA'
            space.region_3d.view_camera_zoom = 10.


def compile_scene(work, mid, shots, proof):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.name = mid
    folder = work/'maps-v1'/mid/'render'
    dest = work/'scenes'
    dest.mkdir(exist_ok=True,parents=True)
    manifest = (folder/'map.gltf').read_bytes()
    doc = json.loads(manifest)
    buf = np.memmap(folder/'map.bin',mode='r',dtype='u1')
    pack = doc['extras']['atelier']
    layers = read(work/'relief'/(mid+'.json'))
    pixels = np.load(work/'relief'/(mid+'.npy'),allow_pickle=False)
    selected = packed_indices(mid, doc, buf, layers)
    layers = [layers[i] for i in selected]
    pixels = pixels[selected]
    if (len(buf)!=doc['buffers'][0]['byteLength'] or pack['id']!=mid or layers!=pack['layers']
        or pixels.shape!=(len(layers),pack['side'],pack['side'],2)):
        raise ValueError('Mismatched staged assets for '+mid)
    palette = Palette(folder,doc,layers,pixels)
    collections = {}
    def group(label):
        if label not in collections:
            collections[label] = bpy.data.collections.new(label)
            scene.collection.children.link(collections[label])
        return collections[label]
    for num in doc['scenes'][doc.get('scene',0)]['nodes']:
        obj = doc['nodes'][num]
        if any(k in obj for k in ('matrix','rotation','children')):
            raise ValueError('Expected flat compiled nodes')
        if 'mesh' not in obj:
            continue
        for j, prim in enumerate(doc['meshes'][obj['mesh']]['primitives']):
            name = f"{num:04d}.{j:02d}  "+obj['name']
            item = build_mesh(doc,buf,obj,prim,palette,name)
            mat = doc['materials'][prim['material']]
            if obj['name'].startswith(('door-','cache-vent-','nuke-vent-')):
                label = '04  Interactive fixtures'
            elif mat.get('alphaMode','OPAQUE')!='OPAQUE' or mat.get('extras',{}).get('performanceFence'):
                label = '03  Wire, leaves and cutouts'
            elif 'baseColorTexture' in mat.get('pbrMetallicRoughness',{}):
                label = '02  Authored surfaces'
            else:
                label = '01  Architecture'
            group(label).objects.link(item)
    studio(scene,group('05  Light and cameras'),pack['slope'],shots)
    scene['render_gltf_sha256'] = hashlib.sha256(manifest).hexdigest()
    scene['render_bin_sha256'] = hashlib.sha256(buf).hexdigest()
    scene['relief_sha256'] = hashlib.sha256(pixels).hexdigest()
    guide = bpy.data.texts.new('01 • 使用说明')
    guide.write('默认显示可编辑顶点色。切换材质预览，或按 F12 查看贴图和光照。\n'
                '时间轴每帧对应一个巡查机位。Pigment 为线性顶点色，SurfaceClass 保存游戏材质编号。\n'
                'Source 保留道具 UV。Relief 是按实景尺寸投影的平铺 UV。\n'
                '浮雕贴图的红色通道控制明暗，绿色通道控制磨损。可直接修改节点中的底色、磨损色和强度。\n'
                '场景使用 Blender 灯光预览，游戏内的实时光照、标记和交互由客户端单独处理。\n')
    path = dest/(mid+'.blend')
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(path),compress=True)
    bpy.ops.wm.open_mainfile(filepath=str(path),load_ui=False)
    restored = bpy.context.scene
    meshes = [o.data for o in restored.objects if o.type=='MESH']
    faces = sum(len(m.polygons) for m in meshes)
    vertices = sum(len(m.vertices) for m in meshes)
    images = [img for img in bpy.data.images if img.type=='IMAGE']
    # Verify the actual material slots, including different recipes with the same name.
    reopened = np.zeros_like(palette.faces)
    for mesh in meshes:
        indices = np.empty(len(mesh.polygons), dtype='i4')
        mesh.polygons.foreach_get('material_index', indices)
        ids = np.array([m['layer_id'] for m in mesh.materials])
        reopened += np.bincount(ids[indices], minlength=len(reopened)).astype('i4')
    if (not np.array_equal(reopened, palette.faces)
        or faces!=palette.faces.sum() or len(restored.timeline_markers)!=len(shots)
        or any(not img.packed_file or not img.size[0] for img in images)
        or any('Pigment' not in m.color_attributes or 'SurfaceClass' not in m.attributes for m in meshes)
        or any(f"Relief / {i:02d} / {r['kind']}" not in bpy.data.images for i,r in enumerate(layers,1))):
        raise RuntimeError('Failed re-open audit for '+mid)
    report = dict(id=mid,meshes=len(meshes),vertices=vertices,triangles=faces,materials=len(bpy.data.materials),
                  packedImages=len(images),cameras=len(restored.timeline_markers),bytes=path.stat().st_size,
                  layers={f"{i:02d} / {r['kind']}":int(reopened[i]) for i,r in enumerate(layers,1)},
                  otherFaces=int(reopened[0]),blendSha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                  gltf=restored['render_gltf_sha256'],binary=restored['render_bin_sha256'])
    if proof:
        restored.render.resolution_percentage = 40
        restored.cycles.samples = 8
        restored.render.filepath = str(dest/(mid+'.png'))
        bpy.ops.render.render(write_still=True)
    (dest/(mid+'.json')).write_text(json.dumps(report,indent=2),encoding='utf-8')
    print('REOPENED',json.dumps(report),flush=True)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('work',type=Path)
    p.add_argument('--map',action='append')
    p.add_argument('--proof',action='store_true')
    args = p.parse_args(sys.argv[sys.argv.index('--')+1:])
    work = args.work.resolve()
    cameras = read(work/'qa/routes/cameras.json')
    for mid in args.map or cameras:
        compile_scene(work,mid,cameras[mid],args.proof)


if __name__=='__main__':
    main()
