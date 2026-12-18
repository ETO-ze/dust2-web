"""Whole structural groups omitted when the original tiles were reduced.

IDs refer to the checked source glTF, never to runtime material array slots.
Do not infer missing props solely from a gap in the palette. A cutout or a
trigger can have a very similar name. This list follows the omission survey.
"""
from collections import defaultdict
import numpy as np
from world import normals
from finishes import coating
from refit import reduce_batch

# Each palette specifies colour, existing atlas layer and maximum positional
# simplification error in millimetres. A zero keeps every source triangle.
RETAIN={
    'de_train':[
        ([224], 'b9aa95',90,0), ([261,443],'957454',95,8),
        ([387],'627456',255,14), ([341,420],'57676b',98,4), ([394],'b8803e',96,8),
        ([337,477],'49595b',98,8),([179],'b25430',97,9),
        ([62,63,66],'2d4851',137,0),([168],'f7d79c',255,0),
        ([51],'c0b390',255,3),([55],'f2dfb4',255,3),([352],'4c6a60',98,4),
        ([266],'debd79',255,2),([269],'a53b29',255,2),([409],'6e655d',98,4),
    ],
    'de_vertigo':[
        ([159],'e2a336',97,0),([121],'8d6c51',98,8),([57],'c89032',97,8),
        ([160],'477284',255,2),
    ],
    'de_cache':[
        ([686,731,709],'798181',97,0),([671,670,653,734,733],'4e676b',97,0),([676,659,624,777,672,721],'527478',97,7),
        # Preserve the narrow return edges of the sliding gates. Even
        # a 7 mm budget collapses the sheet metal at the yard entrance.
        ([745,752,597,613,615,756,764,770],'527478',97,0),
        ([594,716,717],'677776',98,0),([338,343,453],'8a8981',93,0),
        ([974,968,970,969],'4b6769',97,7),([984,148,149,174],'785742',96,7),
        ([385,396],'778588',97,0),([130],'a99e89',97,0),
        ([471,472],'b2ac92',90,0),([166,893,895],'778686',97,9),([239],'718980',97,0),
    ],
    'de_nuke':[
        ([311,313,314,315,318,532],'d8a13d',97,5),
        ([487],'3e484c',255,9),([544],'cbd1c7',255,4),([353],'b04632',255,4),
    ],
    'de_mirage':[
        ([217],'a56f42',95,0),([234,361],'928e80',255,0),([103],'96704c',95,0),
        ([220],'625846',255,5),([246],'ba986f',95,7),([274],'9e8870',90,10),
        ([280],'795e4b',255,4),([273],'877267',90,3),
    ],
    'de_dust2':[
        ([146,149],'765f4d',255,4),([696],'6b6256',255,4),
        ([86,94],'a2845d',2,8),([105],'ab7952',255,5),
        ([708],'b4966a',2,13),([335],'60594f',255,11),
    ],
    'de_anubis':[
        ([68],'efe4c4',255,0),([102],'9f8155',255,0),
        ([386],'b29974',255,8),([287],'a48861',255,0),([190],'79603d',255,0),
        # The crane jib and the lifter use separate shaders. Restore both
        # with the suspended stone, including the braces above the courtyard.
        ([182],'805835',95,0),
        ([112],'a8734b',255,12),([221,246,329],'594d3b',255,9),
        ([164],'94734e',255,7),
    ],
    'de_ancient':[([42],'587066',100,6)],
    'de_inferno':[
        ([34],'324952',255,0),([185],'7a3630',255,6),([739],'463f36',255,0),
        ([638,644,133],'906447',95,6),([676,277],'aa844f',95,7),
        ([325,686,688],'55615a',255,7),([79],'666962',255,15),
        ([802],'6a5240',95,6),([588],'444f4d',255,0),
        ([692],'87544b',255,3),([698],'c5b69a',255,3),
        ([679,683],'4e524a',255,3),([680,685],'c6b493',255,0),([684],'ebd7a0',255,0),
        # Planters, mailboxes, litter bins and plaques from the old shared
        # courtyard prop tile. Keep the vessel lip, feet and iron supports.
        ([65],'bc6842',255,3),([717],'a7593c',255,3),([718],'bd7755',255,3),
        ([719],'af5734',255,3),([694],'526452',255,4),([837],'344849',255,4),
        ([856],'ae8256',255,4),([819],'f0e6d6',255,0),([749],'805130',95,3),
    ],
}

def install(w,patch):
    groups={}
    for materials,tint,tag,error in RETAIN[w.id]:
        for m in materials:groups[m]=(coating((tint,tag)),error*.001)
    parts=[]
    for i,k,p,m in w.raw_primitives():
        if m not in groups: continue
        v,f=w.geometry(i,p)
        c,err=groups[m]
        parts.append((m,(i,k),v,f,err,.072 if err and len(f)>120 else 1.,0))
    if not parts: return
    if w.id=='de_inferno':
        courtyard,=[t for t in w.tiles if t.name=='de_inferno-refitted-props']
        assert {65,694,717,718,719,837,856} <= {row[0] for row in parts}
        patch.drop(courtyard,np.arange(len(courtyard.faces)))
    t0=[];c0=[]
    for m,(i,k),tri in reduce_batch(parts):
        n,area=normals(tri)
        keep=area>.000001
        if not keep.any():continue
        tri=tri[keep]
        col=np.broadcast_to(groups[m][0],(len(tri),4)).copy()
        if w.id=='de_vertigo' and m==159:
            v=tri.mean(1)
            bottom=np.where(v[:,0]>0,299.53,298.715)
            col[(v[:,1]-bottom)<.122]=coating(('475664',98))
        if w.id=='de_inferno':
            import courtyard
            if m==34:
                gl,colors=zip(*courtyard.lenses(tri))
                tri=np.asarray(gl,dtype='f')
                col=np.asarray(colors)
            else: courtyard.paint(m,tri,col)
        if w.id=='de_anubis' and m==190:
            from hardware import courtyard_tables
            tri,col=courtyard_tables(tri,col)
        if w.id=='de_mirage' and m==217:
            col[np.abs(n[keep,1])>.92]=coating(('c49862',95))
        t0.append(tri)
        c0.append(col)
    if t0:
        patch.meta['recovered']=sum(map(len,t0))
        patch.add(np.concatenate(t0),np.concatenate(c0))
