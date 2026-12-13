"""Read smoke origins and the first ground-fire cell in public SBRP v4 tracks."""
import collections
import gzip
import struct

def ints(data):
    value=shift=0
    for b in data:
        value|=(b&127)<<shift
        if b&128:shift+=7
        else:
            yield value
            value=shift=0
    if shift:raise ValueError("Truncated track integer")

def fields(data):
    i=0
    def integer():
        nonlocal i
        value=shift=0
        while True:
            b=data[i];i+=1;value|=(b&127)<<shift
            if b<128:return value
            shift+=7
    while i<len(data):
        tag=integer();wire=tag&7
        if wire==0:yield tag>>3,integer()
        elif wire==2:
            n=integer();end=i+n
            if end>len(data):raise ValueError("Truncated track field")
            yield tag>>3,data[i:end];i=end
        else:raise ValueError("Unknown track field")

def round_samples(packet, payload, stride=8):
    """Decode the numeric player tracks at actual sample indices, restarting each chunk at its keyframe."""
    if packet['round'].get('frames'):
        for f in sorted(packet['round']['frames'].values(),key=lambda f:f['tick']):
            yield f['tick'],{s:f[s]['players'] for s in ('ct','t')},f.get('bomb') or {}
        return
    if packet.get('format_version')!=4:raise ValueError('Unsupported viewer recording')
    paths=[];wanted={}
    for parent,key in packet['paths']:
        p=(*(paths[parent] if parent>=0 else ()),packet['strings'][key] if key>=0 else str(-1-key))
        paths.append(p)
        if len(p)==5 and p[1] in ('ct','t') and p[2]=='players' and p[4] in ('x','y','z','health','view_direction_x','view_direction_y','is_ducking'):
            wanted[len(paths)-1]=(p[1],p[3],p[4])
        if len(p)==3 and p[1]=='bomb' and p[2] in ('x','y','z'):wanted[len(paths)-1]=('bomb',0,p[2])
    for chunk in packet['chunks']:
        at=chunk['offset'];columns=list(fields(gzip.decompress(payload[at:at+chunk['length']])))
        result={s:collections.defaultdict(dict) for s in ('ct','t','bomb')};updates=collections.defaultdict(list)
        for field,message in columns:
            if field not in (2,3):continue
            c=dict(fields(message));base=field==3
            if not base and c[1] not in wanted:continue
            indices=ints(c[1 if base else 2]);signed=ints(c.get(3 if base else 4,b''))
            floats=ints(c.get(4 if base else 5,b''));strings=ints(c.get(5 if base else 6,b''))
            index=acc=bits=0
            for typ in c[2 if base else 3]:
                index+=next(indices);v=None
                if typ in (1,2):v=typ==2
                elif typ in (3,4,5,8):
                    u=next(signed);n=(u>>1)^-(u&1);acc=n if base else acc+n
                    v=acc/packet['fixed_scale'] if typ==8 else acc
                elif typ==6:
                    bits^=next(floats);v=struct.unpack('<d',bits.to_bytes(8,'little'))[0]
                elif typ==7:next(strings)
                key=wanted.get(index if base else c[1])
                if key and v is not None:
                    if base:result[key[0]][key[1]][key[2]]=v
                    else:updates[index].append((*key,v))
        for i in range(chunk['sample_count']):
            for side,who,name,v in updates.get(i,()):result[side][who][name]=v
            sample=chunk['first_sample']+i
            if sample==0:
                for side in ('ct','t'):
                    for who,r in result[side].items():
                        original=packet['first_frame'][side]['players'].get(who,{})
                        if any(abs(v-original[k])>.025 for k,v in r.items() if k in original):
                            raise ValueError('Decoded player keyframe differs from the original')
            if sample%stride==0:
                yield packet['first_tick']+round(sample*packet['tick_rate']/packet['sample_rate']),result,result['bomb'].get(0,{})

def effect_tracks(packet,payload):
    strings=packet["strings"];paths=[];wanted={}
    for parent,key in packet["paths"]:
        p=(*(paths[parent] if parent>=0 else ()),strings[key] if key>=0 else str(-1-key))
        paths.append(p)
        if len(p)<4:continue
        root=p[1];name=p[-1]
        if root=="smokes" and len(p)==4 and name in ("start_tick","x","y","z","thrower_steam_id") or root=="infernos" and (
            len(p)==4 and name=="thrower_steam_id" or p[3:5]==("fires","0") and name in ("x","y","z")):
            wanted[len(paths)-1]=(root,p[2],name)
    objects=collections.defaultdict(dict)
    def set_value(path,sample,kind,value):
        if path not in wanted or kind<3:return
        root,key,name=wanted[path];item=objects[root,key]
        if name not in item:item[name]=strings[int(value)] if kind==7 else value
        tick=packet["first_tick"]+round(sample*packet["tick_rate"]/packet["sample_rate"])
        item["seen"]=min(tick,item.get("seen",tick))
    for c in packet["chunks"]:
        pos=c["offset"];data=gzip.decompress(payload[pos:pos+c["length"]]);offset=c["first_sample"]
        for field,message in fields(data):
            if field not in (2,3):continue
            cols=dict(fields(message));base=field==3
            if not base and cols[1] not in wanted:continue
            indices=ints(cols.get(1 if base else 2,b""));kinds=cols.get(2 if base else 3,b"")
            signed=ints(cols.get(3 if base else 4,b""));floating=ints(cols.get(4 if base else 5,b""));texts=ints(cols.get(5 if base else 6,b""))
            index=delta=bits=0
            for kind in kinds:
                index+=next(indices);value=0
                if kind in (3,4,5,8):
                    raw=next(signed);v=(raw>>1)^-(raw&1);delta=v if base else delta+v
                    value=delta/packet["fixed_scale"] if kind==8 else delta
                elif kind==6:
                    bits^=next(floating);value=struct.unpack("<d",bits.to_bytes(8,"little"))[0]
                elif kind==7:value=next(texts)
                set_value(index if base else cols[1],offset if base else offset+index,kind,value)
    effects=[]
    for (group,_),item in objects.items():
        if all(k in item for k in ("x","y","z","thrower_steam_id")):
            effects.append(dict(type="smoke" if group=="smokes" else "fire",tick=int(item.get("start_tick",item["seen"])),
                thrower_steam_id=str(item["thrower_steam_id"]),**{k:item[k] for k in "xyz"}))
    return effects
