"""Resolve authored surface tags before packing, independent of material names."""
import numpy as np
from site_marking_source import attribute


def eligible(material, mid):
    extra = material.get('extras', {})
    if material.get('alphaMode', 'OPAQUE') != 'OPAQUE' or extra.get('performanceFence'):
        return False
    texture = material.get('pbrMetallicRoughness', {}).get('baseColorTexture')
    if texture is not None:
        # Only Mirage combines original albedo with a second architectural finish.
        return mid == 'de_mirage' and extra.get('architecturalFinish') == 1
    return extra.get('architecturalFinish') == 1 or bool(extra.get('sandstoneStudy'))


def effective_tags(tags, material):
    # The projected pavement material retains its depth codes in COLOR_0.a.
    extra = material.get('extras', {})
    if extra.get('projectedDepthFinish') == 99 and extra.get('flatSurfaceDepth') == 1:
        return np.where((tags >= 251) & (tags <= 254), 99, tags)
    return tags


def packed_indices(mid, doc, buf, layers):
    # These two shaders have special first-layer and height rules by index.
    if mid in ('de_mirage', 'de_dust2'):
        return list(range(len(layers)))
    referenced = set()
    for mesh in doc['meshes']:
        for primitive in mesh['primitives']:
            material = doc['materials'][primitive['material']]
            color = primitive['attributes'].get('COLOR_0')
            if color is None or not eligible(material, mid):
                continue
            rgba = attribute(doc, buf, color)
            if rgba.shape[1] == 4:
                tags = np.rint(rgba[:, 3] * 255).astype('i4')
                referenced.update(np.unique(effective_tags(tags, material)).tolist())
    selected = [i for i, layer in enumerate(layers) if referenced.intersection(layer['tags'])]
    if not selected:
        raise ValueError(mid + ': no tagged surfaces for the material atlas')
    return selected
