"""Rebuild individual damaged mesh families from the local, matching project."""
from collections import Counter,defaultdict
import io
import re
import struct
import subprocess
import numpy as np
from world import HERE,normals,read,write,options,ids,World

def reduce_batch(parts):
    stream=io.BytesIO()
    for _,_,v,f,tolerance,fraction,flags in parts:
        assert v.ndim==2 and v.shape[1]==(5 if flags&4 else 3)
        stream.write(struct.pack('<IIffI',len(v),len(f),tolerance,fraction,flags))
        stream.write(v.astype('<f4',copy=False).tobytes())
        stream.write(f.astype('<u4',copy=False).tobytes())
    raw=subprocess.run(['node',str(HERE/'reduce.mjs')],input=stream.getvalue(),stdout=subprocess.PIPE,check=True).stdout
    at=0
    for key,src,v,*_ in parts:
        n=struct.unpack_from('<I',raw,at)[0]
        at+=4
        f=np.frombuffer(raw,offset=at,count=n*3,dtype='<u4').reshape(-1,3)
        at+=12*n
        yield key,src,v[f]
    assert at==len(raw)

def family(name):
    for key,expr in [
        ('furniture','chair|bench|stool|locker|seat_|sofa|armchair|baggage'),
        ('rails','railings?|handrail|guardrail|chainlink|railing|ironwork|_bars_|balustr|fence|ladder|walkways?|scaffold|balcony|baluster|metal_gate|hand_rail|catwalk|grille|grill_|stairrail|bannister|wrought|banister|safety_net'),
        ('transit','locomotive|railcar|tracks_rail|shunter|passenger|_tanker|freight|train_track|train_wheel'),
        ('door','door|shutter|archway|gate_|entrance|portal|rollup'),
        ('structural','stairs?|staircase|step_|corrugated|roofmetal|floor_plate|sliding_roof|steel_beams|ibeams|joist|constructionsite_stairs|metal2x4|treadplate|roof_panels'),
        ('machines','motor|electr|controls|machinery|crane|truck|pallet|hvac|spool|generator|fusebox|vent_|counter|elevator|handtruck|scissorlift|forklift|car_|pump|trolley|wheelbarrow|rack'),
        ('frame','frame|column|pillar|supports|timber|scaffolding|braces|window|beams_|canopy|awning|metal_panel|pipes?_|gutter|bracket|lattice'),
        ('plane','floor|sand|ground|road|concrete|tile|curb|trim|plaster|wall|ceiling|asphalt|plank|wood|plywood|brick|de_dust|stone|earth|pavement|cladding|stucco|blend|cobble|paving')]:
        if re.search(expr,name): return key
    return 'other'

# Revisited after the below-horizon GL pass. A numerical id is used only
# within the corresponding checked glTF. For a closed shell, prefer the
# complete part to a patchwork of replacement triangles at visible gaps.
CLOSE_UP={
    # Match the window jambs instead of spanning them with a simplified
    # plane. Preserve the continuous sandstone finish along the stairs.
    'de_anubis':{90,92,99,101,140,141,142,144,145,215,216,217,251,271,279,295,297,374},
    'de_vertigo':{38,39,54,55,58,66,85,140,146},
    # A Long's two arches share the inset tile bands with their stonework.
    # Keep both courses so a reduced wedge cannot show through the moulding.
    'de_dust2':{76,77,78,79,216,217,218,274,275,276,277,278,279,280,281,282,557,560,630},
    # Keep openings between separate grille bars and the shutter leaves.
    'de_cache':{112,113,269,305,356,359,369,432,474,601,784,581,583,587,602,608,612,619,625,628,639,642,649,652,743,749,
                783,786,788,796,799,818,821,967},
    'de_mirage':{101,109,133,158,166,167,177,182,211,230,285,327},
    'de_inferno':{37,40,184,186,187,188,195,301,720,721,816,817,818,820,890},
    'de_train':{90,213,247,293,407,444,445,446,447,449,451,461},
    'de_nuke':{57,66,91,92,105,107,119,138,139,149,158,166,177,223,470,548,229,304,333,336,361,366,387,412,458,459,462,475,589,*range(435,446)}
}

# Second tour, including steep looks under awnings, pipes, trusses and vans.
# These fixtures are visible at eye level or directly overhead. Keep their
# original interfaces but limit the tessellation of rounded parts.
FIXTURES={
    'de_train':{92,93,95,104,110,138,144,145,146,177,204,263,264,265,268,270,273,305,346,349,
                350,351,354,355,395,396,408,428,278,282,312,318,392,397,398,463,465,466,467},
    'de_vertigo':{42,43,63,71,72,81,83,84,86,87,96,105,107,111,119,131,141,142,149,150,162,164,166},
    'de_mirage':{112,178,179,184,195,200,308,316,317,318,355,365},
    'de_nuke':{111,112,283,285,310,331,358,360,*range(367,378),380,381,382,384,386,
               402,403,422,431,463,485,486,488,543,547,555,556,584,585},
    'de_cache':{135,142,164,167,170,171,173,221,222,223,574,576,618,623,869,870,872,873,874,875,878,879,
                884,885,896,929,930,931,932,938,939,940,943,944,945,946,947,948,949,950,956},
    'de_dust2':{141,142,310,321,341,343,587,588,284,289,374,393,397,399,400,402,403,404,405,406,415,419,420,
                425,426,550,586,662,686,688,689,700,701,702,703},
    'de_anubis':{79,80,132,138,156,158,166,211,212,213,214,243,288,316,320,323,324,325,338,373},
    'de_ancient':{32,76,90,119,120,141,152,167,179,181,237,249,254,261},
    'de_inferno':{*range(66,79),181,182,183,*range(291,296),312,*range(314,321),
                  329,375,431,595,648,658,660,703,921,922,*range(846,852),
                  661,677,681,682,696,697,774,799,*range(826,837)},
}

def families(w,stat):
    from sheets import materials
    with_images=materials(w.id)
    base=np.concatenate([t.mid if t.kind=='base' else np.full(len(t.faces),-1,dtype='i') for t in w.tiles])
    available=Counter(base[base>=0])
    uv=set(np.concatenate([t.mid for t in w.tiles if t.kind in ('mask','uv','wire')]+[np.zeros(0,dtype='i')]))
    ray=stat['base']
    ref=stat['ref']
    high=stat['high']
    n=len(w.names)
    lowhits=np.bincount(base+1,weights=ray[0],minlength=n+1)[1:]
    jumps=np.bincount(base+1,weights=ray[1],minlength=n+1)[1:]
    def measure(arr):
        return np.bincount(ref[:,3],weights=np.add.reduceat(arr,ref[:,0]),minlength=n)
    hits,gap,sky=map(measure,high)
    nf=np.bincount(ref[:,3],weights=ref[:,4],minlength=n)
    result={}
    for m in sorted(available):
        name=w.leaves[m]
        group=family(name)
        if not nf[m] or m in uv or m in with_images or w.plan[m].get('image'):continue
        if m in FIXTURES.get(w.id,()):
            result[int(m)]='fixture'
            continue
        if m in CLOSE_UP.get(w.id,()):
            result[int(m)]=group
            continue
        if w.id=='de_ancient' and m in {82,102,118,133,173,177,205,207,210,211}:
            result[int(m)]='plane'
            continue
        if w.id=='de_cache' and (m in {355,357,358} or re.search('blend_gravel_grass|diamondplate_rust_grass',name)):
            result[int(m)]='plane'
            continue
        if w.id=='de_inferno' and m in {119,184,186,187,188,189,356,373,376,566,568,590,593,621,637,639,776,852}:
            result[int(m)]='machines' if 184<=m<=189 else 'plane'
            continue
        if w.id=='de_train' and m in {163,164,165,166,167,169,436}:
            result[int(m)]='machines' if m!=436 else 'plane'
            continue
        if re.search('grass|plant|leaves|leaf|foliage|water_|roof_moss|ivy|bush|branches|flower|fern|_decal|lightshaft|windshield|dirt_debris|mural|debris|poster|_sign|glass|_logo|^tools',name):continue
        # Preserve the previous hand-built, reviewed material ranges.
        if w.id=='de_train' and m in (149,170,171,298,299,300,344,345,64,65): continue
        if w.id=='de_nuke' and 243<=m<=262:continue
        if w.id=='de_cache' and 917<=m<=922:continue
        if w.id=='de_inferno' and m in (65,717,718,719):continue
        if w.id=='de_vertigo' and m in (7,8,9,58,79): continue
        importance=hits[m]+lowhits[m]
        if importance<15 and not sky[m]:continue
        # A current hit in front of the reference is a particularly good
        # signal for a false triangular panel across a doorway.
        take=group in ('rails','furniture') and importance>60
        if w.id=='de_train':
            take|=group in ('transit','door','structural') or m in {
                74,75,78,89,94,98,99,112,115,119,122,123,129,140,152,153,154,157,187,189,191,194,199,200,203,
                159,206,207,222,230,231,235,251,340,431,442,458,
                211,212,215,216,221,223,226,228,234,257,259,267,294,296,303,315,319,339,347,391,
                393,415,416,418,419,422,425,433,441}
            take|=(nf[m]<23000 and (jumps[m]>40 or gap[m]>300 or sky[m]>45))
            if m in {444,445,446,447,449,451}:take=False
        elif w.id=='de_vertigo':
            take|=group in ('door','structural') or m in (26,31,35,37,38,52,55,61,85,170)
            take|=(nf[m]<26000 and (jumps[m]>45 or gap[m]>340 or sky[m]>85))
        else:
            if w.id=='de_dust2' and group not in ('door','rails','furniture'): continue
            take|=group in ('door','structural') and (sky[m]>12 or gap[m]>325 or jumps[m]>260)
            take|=group=='frame' and sky[m]>300 and nf[m]<12000
            take|=group=='machines' and gap[m]>1700 and nf[m]<22000
            if w.id=='de_cache': take|=m in (113,281,357,358,373,618,749)
            if w.id=='de_inferno': take|=m in (38,590,634,566,637,113)
            if w.id=='de_anubis': take|=m in (66,262,131)
            if w.id=='de_nuke': take|=m in (97,316,317,309,147,264,265,266,263,468)
            if w.id=='de_ancient': take|=m in (119,167,127,82) and nf[m]<32000
        if take: result[int(m)]=group
    return result

def quality(group,nf,vis,holes,mid,m):
    if group=='fixture':
        if mid=='de_inferno' and m in (312,846,847,848,849,850,851):return .00001,1.,0
        if mid=='de_inferno' and m==183:return .015,.038,2
        if mid=='de_ancient' and m in (119,141,152,167,181,237,261):
            # Retain the visible stone relief. The high-detail export also
            # has millions of triangles on the buried backs of the blocks.
            return (.028,.044,2) if vis or holes else (.089,.014,2)
        if mid=='de_inferno' and m in (595,658):return .019,.057,2
        if mid=='de_anubis' and m==243:return .005,.048,2
        if mid=='de_anubis' and m in (79,138,338):return .00001,1.,0
        if mid=='de_cache' and m in (574,618,623):return .00001,1.,0
        if mid=='de_cache' and 938<=m<=950:return .015,.064,2
        if mid=='de_inferno' and m==774:
            # Preserve the pierced masonry at full edge quality. A 4 mm
            # relaxation on closed stone blocks frees space for shopfronts.
            return (.011,.068,0) if holes else (.015,.061,0)
        if mid=='de_inferno' and m in (677,681):return .011,.072,2
        if mid=='de_inferno' and 314<=m<=329:return .014,.062,2
        if mid=='de_dust2' and m in (321,310,343,587,588):return .005,.091,0
        if mid=='de_dust2' and m in (341,425,426):return .00001,1.,0
        if mid=='de_train' and m in (264,270,273):return .004,.15,0
        if mid=='de_train' and m==346:return .023,.045,2
        if mid=='de_train' and m==104:return .015,.049,2
        if mid=='de_train' and m==138:return .010,.089,2
        if mid=='de_train' and m==177:return .006,.08,0
        if mid=='de_train' and m in (354,355):return .012,.052,2
        if mid=='de_train' and m in (92,144,145,146,349,350):return .017,.054,2
        if mid=='de_train' and m in (395,396,408):return .011,.068,2
        if mid=='de_vertigo' and m in (141,142,164):return .00001,1.,0
        if mid=='de_vertigo' and m in (72,83,84,105,111):return .015,.068,2
        if mid=='de_nuke' and m in (283,285,358):return .012,.06,0
        if mid=='de_nuke' and m in (485,488):return .013,.044,0
        return (.006,.09,0) if vis or holes else (.016,.038,2)
    if m in CLOSE_UP.get(mid,()):
        if mid=='de_train' and m in (444,446,451):
            return (.013,.067,2) if vis or holes else (.021,.038,2)
        # The concrete trim and the wall behind it share vertices in the
        # legacy tiles. Both pieces matter when removing a collapsed face.
        if mid=='de_nuke' and m in (105,107,149,166,548):return .00001,1.,0
        if mid=='de_nuke' and m in (57,91):return .006,.084,0
        if mid=='de_vertigo' and m in (38,54,55):return .003,.142,0
        if mid=='de_cache' and m==269:return .005,.182,0
        if mid=='de_inferno' and m==816:return .009,.074,0
        if mid=='de_inferno' and m in (721,890): return .004,.105,0
        return .00001,1.,0
    error,ratio={
        'furniture':(.008,.08),'rails':(.009,.045),'transit':(.013,.05),
        'structural':(.013,.04),'door':(.009,.055),'plane':(.012,.065),
        'frame':(.017,.04),'machines':(.021,.043),'other':(.019,.052)
    }[group]
    flags=0
    if mid=='de_train' and m in (330,162,382,366):
        error*=.62
    if nf>10000 and group not in ('furniture','door'):
        error*=1.12
    if vis<4 and holes==0:
        error*=2.5
        ratio*=.45
        if nf>600: flags|=2
    elif nf>1400 and vis/nf<.018 and group not in ('door','rails'):
        error*=1.7
        flags|=2
    # The backstop at B has two coplanar plaster courses. Retain their
    # shared border even where an older pass had no visible sky behind it.
    if mid=='de_dust2' and m in (557,560):return 0.,1.,0
    if mid=='de_anubis' and m==215:return .00001,1.,0
    if mid=='de_ancient' and m in (102,118,133,207,210):return .00001,1.,0
    if mid=='de_ancient' and m in (82,173,177,205,211):return .0085,.072,0
    if mid=='de_cache' and (m in (113,355,357,358) or 308<=m<=313 or 401<=m<=405):return .00001,1.,0
    if mid=='de_inferno' and m in (568,590,621,776,373,566):return .00001,1.,0
    if mid=='de_inferno' and m in (119,184,186,187,188,189,356,852):return .006,.104,0
    if mid=='de_inferno' and m in (376,593,637,639):
        # Weathered stone edges and door reveals around constrained passages.
        return (.004,.12,0) if holes>0 else (.011,.045,2)
    if mid=='de_train' and m in (159,165,167,169,206,207,222,231,367,442,458): return .00001,1.,0
    if mid=='de_train' and m==369: return .004,.085,0
    if mid=='de_train' and m in (163,164,166): return .009,.14,0
    if mid=='de_train' and m==436:
        # Repeated sculpted mouldings. Weld identical untextured corners,
        # keeping the higher precision at observed openings.
        return (max(.016,error),.044,2) if holes else (max(.024,error),.044,2)
    if nf<=96 and group in ('structural','plane','door','rails','frame'):
        ratio=1.
    # The catalogue includes the reverse sides of entire buildings and many
    # tiny bolts. Keep furniture, rungs and jambs at close-up resolution.
    if nf>220 and group not in ('furniture','door'):
        flags|=2
        error*=1.4
        ratio*=.56
    if nf>1200 and group in ('door','furniture') and not (mid=='de_train' and m==162):
        error*=1.36
        ratio*=.58
        flags|=2
    if group=='rails' and 'de_train'==mid and m in (158,422,421,478): error=min(error,.009)
    if mid=='de_train' and m in (74,75,77,98,99,119,123,191,194,199,200,212,215,216,223,235,330,416,419,431):
        if nf<1800: return .00001,1.,0
    return error,ratio,flags

def components(w,survey,selected):
    parts=survey['ref']
    shown,_,missing=survey['high']
    vis=np.add.reduceat(shown,parts[:,0])
    holes=np.add.reduceat(missing,parts[:,0])
    old=defaultdict(list)
    for t in w.tiles:
        if t.kind!='base':continue
        for m in np.intersect1d(np.unique(t.mid),list(selected)):
            old[m].append(t.xyz[t.faces[t.mid==m]].reshape(-1,3))
        mixed=defaultdict(list)
        for face,labels in w.shared_faces.get(t.i,{}).items():
            for m in labels:
                if m in selected:mixed[m].append(face)
        for m,picks in mixed.items():
            old[m].append(t.xyz[t.faces[picks]].reshape(-1,3))
    clouds={m:np.concatenate(v) for m,v in old.items()}
    for j,(off,i,k,m,count) in enumerate(parts):
        if m not in selected: continue
        p=w.raw['meshes'][w.raw['nodes'][i]['mesh']]['primitives'][k]
        v,f=w.geometry(i,p)
        assert len(f)==count and m==p['material']
        if not vis[j] and (i,k) not in w.repaired_materials:
            lo,hi=v[f].reshape(-1,3).min(0),v[f].reshape(-1,3).max(0)
            if not np.any(((clouds[m]>=lo-.13)&(clouds[m]<=hi+.13)).all(1)):continue
        q=quality(selected[m],count,vis[j],holes[j],w.id,m)
        if w.id=='de_inferno' and i==6004 and m==801:q=(.001,.85,0)
        if w.id=='de_train' and i in (1602,1605,4940,4949):q=(0.,1.,0)
        if w.id=='de_train' and i in (3887,3891,4017):q=(.0025,.176,0)
        # Welding UV splits *only* for untextured refits lets meshoptimizer
        # spend triangles on outlines instead of coincident internal seams.
        if q[1]<1 and (selected[m]=='fixture' or
                         w.id=='de_train' and m in (123,294,380,436,444,446,451) or
                         w.id=='de_inferno' and m in (113,816)):
            _,use,weld=np.unique(np.rint(v*1000).astype('i').view('V12'),
                                 return_index=True,return_inverse=True)
            v=v[use]
            f=weld.ravel()[f]
        yield int(m),(int(i),int(k)),v,f,*q

def restore(w,survey,selected):
    out=defaultdict(list)
    batch=[]
    size=0
    def run():
        for m,src,tri in reduce_batch(batch):
            out[m].append((src,tri))
    for row in components(w,survey,selected):
        batch.append(row)
        size+=len(row[3])
        if size>=1150000:
            run()
            batch.clear()
            size=0
    if batch: run()
    return out

if __name__=='__main__':
    args=options().parse_args()
    for mid in ids(args):
        w=World(args,mid)
        s=dict(np.load(args.output/'baseline'/(mid+'.npz')))
        selected=families(w,s)
        out=restore(w,s,selected)
        rows=[[m,w.leaves[m],selected[m],sum(int((t.mid==m).sum()) for t in w.tiles if t.kind=='base'),sum(len(t) for k,t in out[m])] for m in selected]
        rows.sort(key=lambda r:-r[-1])
        print(mid,len(rows),sum(r[3] for r in rows),'->',sum(r[4] for r in rows),rows[:3],flush=True)
        write(args.output/'cost'/(mid+'.json'),rows)
