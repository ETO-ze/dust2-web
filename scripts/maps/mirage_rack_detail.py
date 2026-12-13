"""Replace the two inspected Mirage ammunition racks in the render bake."""
from dataclasses import dataclass
from math import cos, pi, sin

import numpy as np


@dataclass(frozen=True)
class Rack:
    name: str
    origin: tuple
    angle: float
    lower: tuple
    upper: tuple
    batches: tuple

    def transform(self):
        c, s = cos(self.angle), sin(self.angle)
        return np.array(((c, -s), (s, c)))


_RACKS = (
    Rack('B', (-54.90, -9.878), 0.,
         (-1.208, -4.061, -1.224), (1.206, -1.010, 1.226),
         (('base_0_-2', 447), ('paint_prop-19a8e21eccf60e17.webp_0_0_-2', 534),
          ('paint_prop-57aea54f6f22dc07.webp_0_0_-2', 24))),
    Rack('A', (-8.207, 53.415), -pi/12,
         (-1.155, -4.557, -1.143), (1.172, -2.690, 1.142),
         (('base_-2_-1', 219), ('paint_prop-19a8e21eccf60e17.webp_0_-2_-1', 282),
          ('paint_prop-f8db4ae7feaf5701.webp_0_-2_-1', 116))),
)

_METAL = 131
_DARK_WOOD = 132
_OLIVE = 133
_LID = 134

# Box faces are shared vertices. Preserve the overall height so a player
# standing on the baked collision surface sees precisely where the top is.
_BOX_FACES = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
              (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))


def _fixture(rack):
    positions, rgba, faces = [], [], []

    def add(points, tint, tag, quads):
        i = len(positions)
        positions.extend(points)
        if len(tint) == 3 and isinstance(tint[0], int):
            tint = [tint] * len(points)
        rgba.extend((*rgb, tag) for rgb in tint)
        for a, b, c, *d in quads:
            faces.append((i+a, i+b, i+c))
            if d:
                faces.append((i+a, i+c, i+d[0]))

    def box(x0, x1, y0, y1, z0, z1, tag, low, high=None):
        points = [(x, y, z) for y in (y0, y1)
                  for x, z in ((x0, z0), (x0, z1), (x1, z1), (x1, z0))]
        add(points, [low] * 4 + [high or low] * 4, tag, _BOX_FACES)

    def insert_shell(x, y, z, height, radius, phase):
        # An enclosed shoulder and a rounded collar keep the silhouettes
        # legible. Vertex pigment varies over the curved body within each
        # original render batch without adding texture or normal streams.
        rings = ((0., .79), (.10, 1.), (.64, .88), (1., .17))
        points, shades, panels = [], [], []
        sides = 8
        for s, (h, r) in enumerate(rings):
            for n in range(sides):
                yaw = 2*pi*n/sides + phase
                points.append((x+radius*r*cos(yaw), y+height*h, z+radius*r*sin(yaw)))
                light = round(15.*(sin(yaw-.3)+1.)/2.)
                band = 6 if s==1 else 0
                shades.append((111+light+band, 127+light+band, 85+light))
                if s:
                    a, b = (s-1)*sides+n, (s-1)*sides+(n+1)%sides
                    panels.append((a, a+sides, b+sides, b))
        for k in range(1, sides-1):
            last=len(points)-sides
            panels.extend(((0,k,k+1),(last,last+k+1,last+k)))
        add(points, shades, _OLIVE, panels)

    def base(x0, x1, z0, z1, bottom, beam_top, deck_top):
        for start, end in ((z0+.09, z0+.32), (z1-.32, z1-.09)):
            box(x0+.055,x1-.055,bottom,beam_top,start,end,_METAL,(75,95,101),(103,121,124))
        box(x0,x1,beam_top-.025,deck_top,z0,z1,_DARK_WOOD,(107,74,47),(151,111,71))

    def frame(x0, x1, y0, y1, z0, z1):
        for x in (x0, x1-.117):
            for z in (z0, z1-.117):
                box(x,x+.117,y0,y1,z,z+.117,_METAL,(87,106,113),(111,129,132))

    def metal_sheet(a, b, bottom, top, thickness):
        xz=np.asarray((a,b))
        run=xz[1]-xz[0]
        inset=np.array((-run[1],run[0]))*thickness/(2*np.linalg.norm(run))
        xz=(xz[0]-inset,xz[0]+inset,xz[1]+inset,xz[1]-inset)
        points=[(x,y,z) for y in (bottom,top) for x,z in xz]
        add(points,[(75,93,99)]*4+[(102,119,121)]*4,_METAL,_BOX_FACES)

    if rack.name == 'B':
        base(-1.165,1.164,-1.174,1.169,-4.041,-3.845,-3.632)
        frame(-1.113,1.117,-3.643,-1.154,-1.10,1.11)
        box(-1.174,1.171,-2.686,-2.495,-1.180,1.172,_DARK_WOOD,(106,75,47),(150,111,69))
        box(-1.191,1.190,-1.173,-1.032,-1.203,1.208,_LID,(124,87,54),(160,118,72))
        for low, high in ((-3.632,-2.591),(-2.134,-1.067)):
            # Two wood screens and the interior divider match the existing
            # func_brush cover in world space. Keep the lateral apertures.
            box(-1.183,1.154,low,high,1.166,1.191,_DARK_WOOD,(92,63,41),(123,87,57))
        box(-1.183,1.179,-2.565,-2.159,1.140,1.166,_METAL,(79,106,112),(108,127,131))
        box(-.015,.011,-3.632,-1.067,-.866,1.138,_METAL,(68,77,75),(101,111,103))
        for y, h in ((-3.632,.913),(-2.495,1.257)):
            for row, z in enumerate((-.74,-.02,.73)):
                x = .89 if row % 2 else .71
                for side in (-1,1):
                    insert_shell(x*side,y,z,h-(row%2)*.07,.167,row*.88)
    else:
        base(-1.059,1.062,-1.095,1.073,-4.445,-4.216,-4.012)
        for x in (-.73,.00,.73):
            box(x-.074,x+.074,-4.551,-4.412,-.720,.685,_DARK_WOOD,(88,61,40))
        frame(-1.013,1.003,-4.029,-2.953,-.975,1.042)
        box(-1.032,1.027,-3.014,-2.803,-.990,1.058,_LID,(116,79,49),(161,122,81))
        for x,z,phase,radius in ((-.59,-.135,.7,.162),(-.65,-.905,.2,.113),
                                 (-.25,-.795,.4,.139),(.58,-.813,.1,.141),
                                 (.62,-.041,.4,.16),(.61,.74,.2,.155)):
            insert_shell(x,-4.012,z,.945,radius,phase)
        # The weathered slats were single overlapping planes. Match their
        # original endpoints, then give each a level face and a folded edge.
        for a,b,y0,y1,t in (
            ((-.725,-.401),(.654,-.414),-4.013,-3.015,.050),
            ((-.720,.404),(.652,.396),-4.013,-3.015,.050),
            ((-.041,-.707),(-.028,.700),-4.013,-3.015,.047),
            ((.956,-.927),(.955,1.028),-3.990,-3.002,.029),
            ((-.881,-.850),(-.024,-.414),-4.012,-3.015,.049),
            ((-.863,.952),(.931,.925),-2.950,-2.835,.035),
            ((-.897,-.837),(.934,-.834),-2.950,-2.835,.036),
            ((1.014,-.808),(1.111,-.820),-3.023,-2.834,.026),
        ):
            metal_sheet(a,b,y0,y1,t)
        # The opposite diagonal is an opaque brush with no matching visible
        # face. Use the exact four measured plan vertices.
        xz=np.array(((-8.8392,54.40679),(-8.8392,54.45759),
                     (-8.3058,54.07659),(-8.3058,54.02579)))
        xz=(xz-rack.origin)@rack.transform()
        points=[(x,y,z) for y in (-4.03861,-2.99721) for x,z in xz]
        add(points,(90,106,109),_METAL,_BOX_FACES)

    points = np.asarray(positions)
    assert np.all(points >= rack.lower) and np.all(points <= rack.upper)
    points[:,[0,2]] = points[:,[0,2]] @ rack.transform().T + rack.origin
    return points, np.asarray(rgba,dtype=np.uint8), np.asarray(faces,dtype=np.uint16)


def read_rack_stream(doc, data, accessor_id, width, dtype):
    accessor = doc['accessors'][accessor_id]
    view = doc['bufferViews'][accessor['bufferView']]
    scalar = np.dtype(dtype)
    assert not view.get('buffer',0) and not accessor.get('byteOffset')
    assert view['byteLength'] == accessor['count'] * view.get('byteStride',width*scalar.itemsize)
    return np.ndarray((accessor['count'],width),scalar,data,
                      offset=view.get('byteOffset',0),
                      strides=(view.get('byteStride',width*scalar.itemsize),scalar.itemsize))


def bake_reviewed_racks(doc, data):
    """Edit bounded static meshes; return per-fixture evidence for sealing.

    Rewritten indices can grow in the common solid-colour batch while
    shrinking overall. Keep other render views byte-for-byte when packing.
    """
    nodes = {n['name'].removeprefix('tile_review_'): n for n in doc['nodes']
             if n.get('name','').startswith('tile_review_')}
    streams = {}
    staged = []
    for rack in _RACKS:
        points, rgba, faces = _fixture(rack)
        planned = {}
        for k, count in rack.batches:
            node=nodes[k]
            prim,=doc['meshes'][node['mesh']]['primitives']
            pos_key=prim['attributes']['POSITION']
            pos=read_rack_stream(doc,data,pos_key,3,'<u2')
            color=read_rack_stream(doc,data,prim['attributes']['COLOR_0'],4,'u1')
            indices=read_rack_stream(doc,data,prim['indices'],1,'<u2').reshape(-1,3)
            scale, origin = np.asarray(node['scale']), np.asarray(node['translation'])
            xyz=(pos/65535*scale+origin)[:,[2,1,0]]*(1,1,-1)
            xyz[:,[0,2]]=(xyz[:,[0,2]]-rack.origin)@rack.transform()
            inside=((xyz>rack.lower)&(xyz<rack.upper)).all(axis=1)
            if k.startswith('base_'):
                tags=(105,107,118) if rack.name=='B' else (98,105,107,118,255)
                inside &= np.isin(color[:,3],tags)
            selected = inside[indices].all(axis=1)
            if selected.sum()!=count:
                raise ValueError(f'{rack.name} rack no longer matches {k}: {selected.sum()}, expected {count}')
            keep=indices[~selected]
            if k.startswith('base_'):
                free=np.setdiff1d(indices[selected],keep)
                coordinates=np.rint((points[:,[2,1,0]]*(-1,1,1)-origin)/scale*65535)
                assert coordinates.min()>=0 and coordinates.max()<=65535
                assert len(faces)<sum(n for _,n in rack.batches)
                extra=max(0,len(points)-len(free))
                slots=np.append(free[:len(points)],np.arange(len(pos),len(pos)+extra))
                next_pos=np.zeros((len(pos)+extra,4),dtype='<u2')
                next_color=np.zeros((len(color)+extra,4),dtype='u1')
                next_pos[:len(pos),:3],next_color[:len(color)]=pos,color
                next_pos[slots,:3],next_color[slots]=coordinates,rgba
                planned[pos_key]=next_pos
                planned[prim['attributes']['COLOR_0']]=next_color
                keep=np.vstack((keep,slots[faces]))
            assert prim['indices'] not in streams
            planned[prim['indices']] = keep.astype('<u2',copy=False)
        staged.append((rack, len(faces), planned))
    report = {}
    for rack, faces, plan in staged:
        streams.update(plan)
        report[rack.name] = {'before':sum(n for _,n in rack.batches), 'after':faces}
    return pack_rack_streams(doc,data,streams),report


def pack_rack_streams(doc, data, stream_updates):
    """Compact one-buffer tile data and keep every unrelated view byte-exact."""
    by_view = {}
    for index,rows in stream_updates.items():
        accessor=doc['accessors'][index]
        view=accessor['bufferView']
        assert sum(a['bufferView']==view for a in doc['accessors'])==1
        accessor['count']=rows.size if accessor['type']=='SCALAR' else len(rows)
        if accessor['type']=='VEC3':
            xyz=rows[:,:3]
            accessor.update(min=xyz.min(0).tolist(),max=xyz.max(0).tolist())
        by_view[view]=rows.tobytes()
    packed=bytearray()
    for i,view in enumerate(doc['bufferViews']):
        assert not view.get('buffer',0)
        offset, length=view.get('byteOffset',0),view['byteLength']
        body=by_view[i] if i in by_view else data[offset:offset+length]
        packed.extend(b'\0'*(-len(packed)%4))
        view.update(byteOffset=len(packed),byteLength=len(body))
        packed.extend(body)
    buffer,=doc['buffers']
    buffer['byteLength']=len(packed)
    return packed
