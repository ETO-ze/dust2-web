"""Extract synchronized five-player Vitality round timelines and per-player rifle habits."""
import argparse
import bisect
import gzip
import hashlib
import importlib
import json
import math
import struct
import zipfile
from collections import defaultdict
from pathlib import Path
from gunfight_context import native_impacts, viewer_impacts, sample_round, fit

routes = importlib.import_module("learn-demo-routes")
from viewer_tracks import round_samples
RIFLES = {"ak47","m4a1","m4a1s","m4a1silencer","m4a4","galilar","famas","aug","sg556","sg553"}
PISTOLS = {"usp","usps","uspsilencer","hkp2000","p2000","glock","glock18","p250","deagle","deserteagle","tec9","fiveseven","cz75a","elite","dualberettas"}
SCOPED = {"awp","ssg08","scar20","g3sg1"}
NADES = {"smokegrenade":"smokegrenade","flashbang":"flashbang","hegrenade":"hegrenade",
         "incgrenade":"incgrenade","incendiarygrenade":"incgrenade","molotov":"molotov",
         "smoke":"smokegrenade","decoygrenade":"decoy","decoy":"decoy"}
NAMES = {n.lower():n for n in ["flameZ","apEX","ZywOo","ropz","mezii","Spinx"]}

def weapon(name):
    return str(name).lower().removeprefix("weapon_").replace(" ","").replace("-","").replace("_","")

def actor_name(name):
    return NAMES.get(str(name).lower())

def fight_band(gun):
    if gun in RIFLES:return 'rifle'
    if gun in PISTOLS:return 'pistol'
    if gun in SCOPED:return 'scope'

def gather_gunplay(stats,players,events,first,rate):
    times={n:[v[0] for v in t] for n,t in players.items()};bursts={}
    def close(name,group):
        band,_,_,size=group
        stats[name][band+'Burst'].append(size)
    for tick,kind,name,gun,*rest in events:
        band=fight_band(gun)
        if kind!='shot' or not band or name not in players:continue
        sec=(tick-first)/rate;old=bursts.get(name)
        if old and old[0]==band and old[1]==gun and tick-old[2]<=rate*.27:
            bursts[name]=(band,gun,tick,old[3]+1);continue
        if old:
            close(name,old)
            gap=(tick-old[2])/rate
            if old[1]==gun and .27<gap<=1.25:stats[name][band+'Pause'].append(gap*1000)
        bursts[name]=(band,gun,tick,1)
        track=players[name];i=bisect.bisect_right(times[name],sec+.006)-1
        if i<1 or sec-track[i][0]>.30:continue
        curr,prev=track[i],track[i-1]
        if curr[7] is not None:stats[name][band+'Crouch'].append(curr[7])
        dt=curr[0]-prev[0]
        if 0<dt<.32:
            speed=math.hypot(curr[1]-prev[1],curr[3]-prev[3])/dt
            if speed<8:stats[name][band+'Speed'].append(speed)
            turn=abs((curr[4]-prev[4]+180)%360-180)/dt
            if 3<turn<900:stats[name]['shotTurn'].append(turn)
        # Duration the logged view stayed within 1.5 degrees of the first shot.
        # This observable is a settling time, distinct from private reaction time.
        j=i
        while j>0 and sec-track[j-1][0]<.68:
            candidate=track[j-1]
            if math.hypot((candidate[4]-curr[4]+180)%360-180,candidate[5]-curr[5])>1.5:break
            j-=1
        if j>0:stats[name][band+'Settle'].append((sec-track[j][0])*1000)
    for name,g in bursts.items():close(name,g)

def trades_from_kills(kills,names,rate):
    # A trade must eliminate the opponent who just eliminated this teammate.
    lost={};pairs=[]
    for tick,killer,victim in sorted(kills):
        if killer in names and victim not in names and victim in lost:
            previous,fallen=lost.pop(victim)
            if 0<tick-previous<=5*rate:
                pairs.append((fallen,names[killer],round((tick-previous)/rate,3)))
        elif victim in names and killer not in names and killer not in ('-1','','0'):
            lost[killer]=(tick,names[victim])
    return pairs

def packed_frame(t, xyz, yaw, pitch, hp, duck, nav):
    if hp<=0 or not all(math.isfinite(n) for n in (*xyz,yaw,pitch)): return None
    return [round(t,2),*(round(k,2) for k in xyz),round((yaw-90+180)%360-180,1),
            round(-pitch,1),int(hp),None if duck is None else int(duck>.5),nav(xyz)]

def native_round(row, info, nav):
    start,rate=row['first'],row['rate']
    names={str(i):actor_name(r['name']) for i,r in enumerate(row['roster']) if r['pro'] and actor_name(r['name'])}
    players={};side=None;motion=defaultdict(list)
    for who,name in names.items():
        if who not in row['players']:continue
        source=row['players'][who];side=source['side'];frames=source['frames'][:1+(row['last']-start)//row['step']]
        out=[];hop=max(1,round(rate/8/row['step']))
        for i in range(0,len(frames),hop):
            v=frames[i]
            if v:
                f=packed_frame(i*row['step']/rate,v[:3],v[3],v[4],v[5],v[6] if len(v)>6 else None,nav)
                if f:out.append(f)
        players[name]=out
        stride=max(1,round(rate*.125/row['step']))
        for i in range(stride,len(frames),stride):
            a,b=frames[i-stride],frames[i]
            if not a or not b or min(a[5],b[5])<=0 or (len(b)>7 and weapon(b[7]) not in RIFLES): continue
            speed=abs((b[3]-a[3]+180)%360-180)/(stride*row['step']/rate)
            if 3<speed<900:motion[name].append(speed)
    if len(players)!=5:return
    events=[]
    for tick,kind,who,detail,*extra in row['events']:
        if not start<=tick<=row['last']:continue
        name=names.get(str(who))
        if kind=='plant':
            if extra:events.append([tick,'plant',name or '',detail,extra[0]])
            continue
        if not name or kind not in ('throw','shot','kill','effect'):continue
        gun=weapon(detail)
        if kind=='shot' and (gun.startswith('knife') or gun in NADES):continue
        events.append([tick,kind,name,NADES.get(gun,gun),*(extra if kind=='effect' else [])])
    pairs=trades_from_kills(((e[0],str(e[2]),str(e[4])) for e in row['events'] if start<=e[0]<=row['last'] and e[1]=='kill' and len(e)>4),names,rate)
    return players,side,start,rate,row['last'],events,motion,pairs,native_impacts(row,names,weapon)

def parse_sbr(raw):
    if raw[:4]==b'SBRP':
        n=struct.unpack_from('<I',raw,5)[0];packet=json.loads(gzip.decompress(raw[9:9+n]));return packet,raw[9+n:]
    return {'round':json.loads(gzip.decompress(raw)),'tick_rate':64},b''

def viewer_round(packet,tail,nav):
    r=packet['round'];side=next((s for s in ('t','ct') if 'vitality' in r[s+'_team'].lower()),None)
    if not side:return
    rate=packet['tick_rate'];start=r['freeze_time_end_tick'];end=r['end_tick']
    events=[];names={};players=defaultdict(list);motion=defaultdict(list)
    for row in [*r['weapon_fires'],*r['kills']]:
        for prefix in ('shooter','attacker','victim'):
            name=actor_name(row.get(prefix+'_name'))
            if name and 'vitality' in str(row.get(prefix+'_team')).lower():names[str(row[prefix+'_steam_id'])]=name
    if len(names)!=5:return
    plant=r.get('bomb_plant_tick');planted=False
    for tick,both,bomb in round_samples(packet,tail):
        if not start<=tick<=end:continue
        if plant and not planted and plant<=tick<plant+3*rate and all(k in bomb for k in 'xyz'):
            events.append([plant,'plant','','',routes.point(*(bomb[k] for k in 'xyz'))]);planted=True
        for who,actor in both[side].items():
            name=names.get(str(who))
            if not name or not all(k in actor for k in ('x','y','z','health','view_direction_x','view_direction_y')):continue
            xyz=routes.point(*(actor[k] for k in 'xyz'))
            f=packed_frame((tick-start)/rate,xyz,actor['view_direction_x'],actor['view_direction_y'],actor['health'],actor.get('is_ducking'),nav)
            if f:
                track=players[name]
                if track and weapon(actor.get('active_weapon','')) in RIFLES:
                    delta=f[0]-track[-1][0]
                    if delta>0:
                        speed=abs((f[4]-track[-1][4]+180)%360-180)/delta
                        if 3<speed<900:motion[name].append(speed)
                track.append(f)
    for row in r['weapon_fires']:
        if not start<=row['tick']<=end:continue
        name=names.get(str(row['shooter_steam_id']));gun=weapon(row['weapon'])
        if not name or gun.startswith('knife'):continue
        events.append([row['tick'],'throw' if gun in NADES else 'shot',name,NADES.get(gun,gun)])
    for row in r['kills']:
        if not start<=row['tick']<=end:continue
        name=names.get(str(row['attacker_steam_id']))
        if name:events.append([row['tick'],'kill',name,weapon(row['weapon'])])
    pairs=trades_from_kills(((k['tick'],str(k['attacker_steam_id']),str(k['victim_steam_id'])) for k in r['kills'] if start<=k['tick']<=end and not k.get('is_team_kill')),names,rate)
    return players,side.upper(),start,rate,end,events,motion,pairs,viewer_impacts(r,names,weapon)

def quantiles(items):
    if not items:return []
    a=sorted(items)
    def at(p):
        k=(len(a)-1)*p;i=int(k)
        return round(a[i]+(a[math.ceil(k)]-a[i])*(k-i),2)
    return [at(p) for p in (.25,.5,.75)]

def build(pool,lab,archives,out):
    catalog=json.loads((lab/'catalog.json').read_bytes())
    source_index=archives/'sources.json'
    sources={i['sha256']:i for i in json.loads(source_index.read_bytes())} if source_index.exists() else {}
    evidence=json.loads(Path('server/data/vitality-plays.json').read_bytes())['maps']
    out.mkdir(parents=True,exist_ok=True)
    for entry in json.loads((pool/'catalog.json').read_bytes())['maps']:
        key=entry['id'];folder=pool/key
        meta=json.loads((folder/'compiled/map.json').read_bytes());audit=json.loads((folder/'navigation-audit.json').read_bytes())
        nav=routes.nav_index(audit['standPoints']);sites={k:[v[c] for c in 'xyz'] for k,v in meta['sites'].items()}
        tactical=evidence[key];candidates=[];stats=defaultdict(lambda:defaultdict(list));trade_delays=defaultdict(list)
        training=[];evaluation=[];gun_sources=defaultdict(lambda:{'train':0,'holdout':0})
        def collect(data,number,src,digest,url=None,buy_hint=None):
            if not data:return
            players,side,start,rate,end,events,motion,pairs,impacts=data
            if len(players)!=5 or any(len(t)<2 for t in players.values()):return
            series=next((i for i,v in enumerate(tactical['sources']) if v['sha256']==digest),None)
            if series is None:raise ValueError('Unverified recording for '+key+': '+src)
            sorted_shots=sorted(events,key=lambda r:r[0])
            samples=list(sample_round(players,sorted_shots,impacts,start,end,rate,fight_band))
            part='train' if number%5 else 'holdout'
            gun_sources[digest][part]+=len(samples)
            if part=='holdout':
                evaluation.extend(samples)
                return
            training.extend(samples)
            lineups=[l for l in tactical['lineups'] if l['game']==series and l['team']==side and start<=l['tick']<=end
                    and l['player'] in players and any(abs(l['tick']-e[0])<=52 and e[1:4]==['throw',l['player'],l['weapon']] for e in events)]
            events.sort(key=lambda r:r[0])
            gather_gunplay(stats,players,events,start,rate)
            for fallen,partner,delay in pairs:trade_delays[side+'/'+fallen+'/'+partner].append(delay)
            for name in players:
                if motion[name]:stats[name]['turn'].append(quantiles(motion[name])[2])
            plant=next((e for e in events if e[1]=='plant' and len(e)>4),None)
            site=min(sites,key=lambda s:math.dist(sites[s],plant[4])) if plant else None
            if site and math.dist(sites[site],plant[4])>meta['sites'][site].get('radius',6)+3:site=None
            compact=[[round((e[0]-start)/rate,3),*e[1:4]] for e in events if start<=e[0]<=end and e[1]!='effect']
            appointments=[{'id':l['id'],'player':l['player'],'at':round((l['tick']-start)/rate,2),'weapon':l['weapon']} for l in lineups]
            armed={e[2] for e in compact if e[1]=='shot' and (e[3] in RIFLES or e[3] in SCOPED or e[3] in ('mp9','mac10','mp7','mp5sd','ump45','galil'))}
            buy='pistol' if number in (1,13) else {'full-buy':'full','semi-buy':'half','semi-eco':'half','eco':'eco','force-buy':'force'}.get(buy_hint,'full' if len(armed)>=4 else 'half' if len(armed)>=2 else 'unknown')
            candidates.append(dict(number=number,side=side,source=src,sha256=digest,url=url or '',firstTick=start,tickRate=rate,
              duration=round((end-start)/rate,2),site=site,buy=buy,tracks=players,events=compact,lineups=appointments))
        seen=set()
        for info in catalog:
            if info['map']!=key or (info['sha256'],info['number']) in seen:continue
            seen.add((info['sha256'],info['number']))
            with gzip.open(lab/'rounds'/(info['key']+'.json.gz'),'rt',encoding='utf8') as f:row=json.load(f)
            metadata=sources.get(info['sha256'],{})
            match=metadata.get('match') if metadata.get('name')==info['source'] else None
            known={'2394898':'vitality-vs-fut-iem-cologne-major-2026','2394978':'vitality-vs-9z-iem-cologne-major-2026','2393243':'furia-vs-vitality-iem-rio-2026'}
            url='https://www.hltv.org/matches/'+match+'/'+known.get(match,'match') if match and str(match).isdigit() else None
            if info['source'].startswith('sample-2026-02-09_') and 'FURIA' in info['source']:
                url='https://www.hltv.org/matches/2389666/furia-vs-vitality-iem-krakw-2026'
            collect(native_round(row,info,nav),info['number'],info['source'],info['sha256'],url)
        if not seen:
            for archive in sorted(archives.glob(key[3:]+'-*.sbr.zip')):
                with archive.open('rb') as fp:digest=hashlib.file_digest(fp,'sha256').hexdigest()
                with zipfile.ZipFile(archive) as z:
                    manifest=json.loads(z.read('source.json'));url=manifest['url']
                    budgets={v['number']:v for v in manifest['demo']['rounds']}
                    for filename in sorted(z.namelist()):
                        if not filename.endswith('.sbr'):continue
                        packet,tail=parse_sbr(z.read(filename));n=packet['round']['round_number']
                        data=viewer_round(packet,tail,nav)
                        if data:collect(data,n,archive.name,digest,url+'/rounds/'+str(n),budgets.get(n,{}).get(data[1].lower()+'_buy_type'))
        chosen=[]
        for side in ('T','CT'):
            options=[c for c in candidates if c['side']==side]
            for slot in range(min(4,len(options))):
                def rank(c):
                    different=bool(c['site'] and all(v['site']!=c['site'] for v in chosen if v['side']==side))
                    loadout=c['buy']=='pistol' if slot==0 else c['buy']=='full' if slot==1 else c['buy'] in ('half','eco','force') if slot==3 else c['buy']!='pistol'
                    return (loadout,min(3,len(c['lineups']))+int(different),different,len({v['player'] for v in c['lineups']}),sum(e[1]=='throw' for e in c['events']))
                best=max(options,key=rank);options.remove(best);chosen.append(best)
        if set(c['side'] for c in chosen)!={'CT','T'}:raise ValueError('Missing five-player sides on '+key)
        styles={k:dict(turn=quantiles(v['turn'] or v['shotTurn'])) for k,v in stats.items()}
        for name,style in styles.items():
            v=stats[name];style['weapons']={}
            for band in ('rifle','pistol','scope'):
                if len(v[band+'Burst'])<6:continue
                style['weapons'][band]=dict(bursts=quantiles(v[band+'Burst']),pauses=quantiles(v[band+'Pause']),
                    settle=quantiles(v[band+'Settle']),moving=quantiles(v[band+'Speed']),
                    crouch=round(sum(v[band+'Crouch'])/len(v[band+'Crouch']),3) if v[band+'Crouch'] else None,samples=len(v[band+'Burst']))
        trades={k:{'count':len(v),'delay':quantiles(v)[1]} for k,v in trade_delays.items()}
        gunplay=fit(training,evaluation,styles,quantiles)
        gunplay['sources']={s['source']:{'sha256':s['sha256'],**gun_sources[s['sha256']]} for s in tactical['sources'] if s['sha256'] in gun_sources}
        result=dict(version=1,map=key,source=meta['sourceSha256'],nav=audit['navigationSha256'],eligible=len(candidates),styles=styles,gunplay=gunplay,trades=trades,rounds=chosen)
        dest=out/(key+'.json');tmp=dest.with_suffix('.tmp');tmp.write_text(json.dumps(result,separators=(',',':'),allow_nan=False)+'\n',encoding='utf8');tmp.replace(dest)
        print(key,len(candidates),len(chosen),sum(len(c['lineups']) for c in chosen),flush=True)
if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for arg in ('maps','lab','viewers','output'):parser.add_argument(arg,type=Path)
    args=parser.parse_args();build(args.maps,args.lab,args.viewers,args.output)
