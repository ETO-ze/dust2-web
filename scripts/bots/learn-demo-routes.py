"""Fit route choices only from observed pro movement on reachable, revision-matched NAV.
Usage: learn-demo-routes.py map_pool bot_lab viewer_archives output.json report.json
Every fifth round in each recording is held out of the fit.
"""
import gzip
import json
import math
import struct
import sys
import zipfile
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'demos'))
from viewer_tracks import fields, ints
from replay_reader import point

def viewer_frames(packet, tail):
    row = packet['round']
    if row.get('frames'):
        for f in sorted(row['frames'].values(),key=lambda f:f['tick']):
            yield f['tick'], {s:f[s]['players'] for s in ('ct','t')}, f.get('bomb') or {}
        return
    if packet.get('format_version') != 4: return
    paths, wanted = [], {}
    for parent,key in packet['paths']:
        p = (*(paths[parent] if parent>=0 else ()), packet['strings'][key] if key>=0 else str(-1-key))
        paths.append(p)
        if len(p)==5 and p[1] in ('ct','t') and p[2]=='players' and p[4] in ('x','y','z','health'):
            wanted[len(paths)-1]=(p[1],p[3],p[4])
        if len(p)==3 and p[1]=='bomb' and p[2] in ('x','y','z'):
            wanted[len(paths)-1]=('bomb',0,p[2])
    for chunk in packet['chunks']:
        start=chunk['offset']
        block=gzip.decompress(tail[start:start+chunk['length']])
        # Absolute keyframe at the beginning of every two-second chunk.
        columns=list(fields(block))
        message=next((v for k,v in columns if k==3),None)
        if message is None: continue
        cols=dict(fields(message)); indexes=ints(cols[1]); signed=ints(cols.get(3,b'')); floats=ints(cols.get(4,b'')); strings=ints(cols.get(5,b''))
        result={'ct':defaultdict(dict),'t':defaultdict(dict),'bomb':defaultdict(dict)}
        idx=0; bits=0
        for typ in cols[2]:
            idx+=next(indexes); value=None
            if typ in (3,4,5,8):
                v=next(signed);value=(v>>1)^-(v&1)
                if typ==8:value/=packet['fixed_scale']
            elif typ==6:
                bits^=next(floats);value=struct.unpack('<d',bits.to_bytes(8,'little'))[0]
            elif typ==7:next(strings)
            if idx in wanted and value is not None:
                s,who,k=wanted[idx];result[s][who][k]=value
        # Dynamic paths carry their starting value in their own delta stream,
        # whereas constant paths share the baseline column above.
        for field,message in columns:
            if field!=2:continue
            c=dict(fields(message))
            if c[1] not in wanted or next(ints(c[2]),None)!=0:continue
            typ=c[3][0]
            if typ in (3,4,5,8):
                v=next(ints(c[4]));value=(v>>1)^-(v&1)
                if typ==8:value/=packet['fixed_scale']
            elif typ==6:value=struct.unpack('<d',next(ints(c[5])).to_bytes(8,'little'))[0]
            else:continue
            s,who,k=wanted[c[1]];result[s][who][k]=value
        if chunk['first_sample']==0:
            for side in ('ct','t'):
                for who,actor in result[side].items():
                    original=packet['first_frame'][side]['players'].get(who,{})
                    if any(abs(actor[k]-original[k])>.021 for k in ('x','y','z','health') if k in actor and k in original):
                        raise ValueError('Replay keyframe does not match the recorded player position')
        yield chunk['first_tick'],result,result['bomb'].get(0,{})

def from_viewer(archive):
    with zipfile.ZipFile(archive) as z:
        meta=json.loads(z.read('source.json'))
        for name in sorted(z.namelist()):
            if not name.endswith('.sbr'):continue
            raw=z.read(name)
            if raw[:4]==b'SBRP':
                size=struct.unpack_from('<I',raw,5)[0];packet=json.loads(gzip.decompress(raw[9:9+size]));tail=raw[9+size:]
            else:
                packet={'round':json.loads(gzip.decompress(raw)),'tick_rate':64};tail=b''
            row=packet['round'];side=next((s for s in ('ct','t') if 'vitality' in row[s+'_team'].lower()),None)
            if not side:continue
            tracks=defaultdict(list);plant=None;plant_tick=row.get('bomb_plant_tick')
            for tick,both,bomb in viewer_frames(packet,tail):
                if tick<row['freeze_time_end_tick'] or tick>row['end_tick']:continue
                if plant is None and plant_tick and plant_tick<=tick<=plant_tick+3*packet['tick_rate'] and all(k in bomb for k in 'xyz'):
                    plant=[plant_tick,'plant',None,None,point(*(bomb[k] for k in 'xyz'))]
                for who,actor in both[side].items():
                    if actor.get('health',0)>0 and all(k in actor for k in 'xyz'):
                        tracks[who].append((tick,point(*(actor[k] for k in 'xyz'))))
            yield row['round_number'],row['freeze_time_end_tick'],packet['tick_rate'],plant,[(side.upper(),p) for p in tracks.values()],meta['url']

def from_lab(record):
    step=record['step'];rate=record['rate'];first=record['first'];tracks=[]
    for who,track in record['players'].items():
        if not record['roster'][int(who)]['pro']:continue
        points=[(first+i*step,f[:3]) for i in range(0,len(track['frames']),max(1,round(rate*2/step)))
                if (f:=track['frames'][i]) and f[5]>0]
        tracks.append((track['side'],points))
    plant=next((e for e in record['events'] if e[1]=='plant' and len(e)>4),None)
    return record['number'],first,rate,plant,tracks

def nav_index(rows):
    cells=defaultdict(list)
    for n in rows:cells[(math.floor(n['x']/4),math.floor(n['z']/4))].append(n)
    @lru_cache(maxsize=65000)
    def nearest(q):
        x,y,z=(v/4 for v in q); gx,gz=math.floor(x/4),math.floor(z/4)
        best=10;found=None
        for a in range(gx-1,gx+2):
            for b in range(gz-1,gz+2):
                for n in cells.get((a,b),()):
                    dx,dy,dz=n['x']-x,n['y']-y,n['z']-z
                    d=dx*dx+dz*dz+2.5*dy*dy
                    if abs(dy)<1.45 and d<best:best=d;found=n['id']
        return found
    return lambda p:nearest(tuple(round(v*4) for v in p))

def main(pool, lab, archives, output, report):
    catalog=json.loads((lab/'catalog.json').read_bytes())
    maps={};stats={}
    for entry in json.loads((pool/'catalog.json').read_bytes())['maps']:
        key=entry['id']; folder=pool/key
        meta=json.loads((folder/'compiled/map.json').read_bytes());audit=json.loads((folder/'navigation-audit.json').read_bytes())
        nav=nav_index(audit['standPoints']);sites={k:[v[a] for a in 'xyz'] for k,v in meta['sites'].items()}
        train=defaultdict(Counter);held=defaultdict(Counter);sources=set();rounds=Counter()
        def fit(number,first,rate,plant,tracks,src):
            counter=held if number%5==0 else train
            rounds['heldOut' if number%5==0 else 'fit']+=1;sources.add(src)
            visited=defaultdict(set)
            closest=lambda p:min(sites,key=lambda k:math.dist(sites[k],p))
            for side,track in tracks:
                def visit(phase,site,pts):
                    if len(pts)<2 or max(math.dist(p,pts[0]) for p in pts)<4:return
                    k=side+'/'+phase+'/'+site
                    visited[k].update(n for p in pts if (n:=nav(p)) is not None)
                opening=[p for t,p in track if 0<=t-first<=30*rate]
                if opening:visit('opening',closest(opening[-1]),opening)
                if side=='CT' and plant:
                    site=plant[3] if plant[3] in sites else closest(plant[4])
                    if plant[3] not in sites and math.dist(plant[4],sites[site])>meta['sites'][site].get('radius',6)+3:continue
                    visit('retake',site,[p for t,p in track if 0<=t-plant[0]<=26*rate])
            for k,ns in visited.items():counter[k].update(ns)
        best={}
        for row in catalog:
            if row['map']!=key:continue
            rid=(row['sha256'],row['number'])
            if rid not in best or row['step']<best[rid]['step']:best[rid]=row
        for row in best.values():
            with gzip.open(lab/'rounds'/(row['key']+'.json.gz'),'rt') as fp:
                fit(*from_lab(json.load(fp)),row['source'])
        if not best:
            for archive in sorted(archives.glob(key.removeprefix('de_')+'-*.sbr.zip')):
                for number,first,rate,plant,tracks,src in from_viewer(archive):fit(number,first,rate,plant,tracks,src)
        if not train:raise ValueError('No registered route samples for '+key)
        # Store bounded round counts once per navigable polygon, independent of replay sample rate.
        profiles={k:{str(n):min(15,v) for n,v in sorted(c.items())} for k,c in train.items()}
        total=sum(sum(c.values()) for c in held.values())
        matched=sum(count for k,c in held.items() for n,count in c.items() if n in train[k])
        stats[key]=dict(rounds=rounds,sources=sorted(sources),coveredPolygons=len(set().union(*[set(c) for c in train.values()])),
                        heldVisits=total,matchedHeldVisits=matched,profiles={k:len(v) for k,v in profiles.items()})
        maps[key]=dict(source=meta['sourceSha256'],nav=audit['navigationSha256'],profiles=profiles)
        print(key,dict(rounds),'held-out observations',matched,'/',total,flush=True)
    for file,data in [(output,dict(version=1,maps=maps)),(report,stats)]:
        temp=file.with_suffix('.tmp');temp.write_text(json.dumps(data,separators=(',',':')),encoding='utf8');temp.replace(file)
if __name__=='__main__': main(*map(Path,sys.argv[1:]))
