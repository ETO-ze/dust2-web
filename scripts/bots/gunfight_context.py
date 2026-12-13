"""Fit CS2 burst choices to game distance using only fire + confirmed victim events."""
import bisect
import math
from collections import Counter, defaultdict

ALIASES = {'glock18':'glock','uspsilencer':'usp','usps':'usp','hkp2000':'p2000','m4a1silencer':'m4a1s',
           'm4a1':'m4a4','deserteagle':'deagle','dualberettas':'elite','galil':'galilar','sg556':'sg553','cz75auto':'cz75a'}


def game_gun(name):
    return ALIASES.get(name,name)


def native_impacts(row, names, weapon):
    impacts=[]
    for event in row['events']:
        if event[1]!='kill' or len(event)<5:continue
        tick,_,attacker,gun,victim=event[:5]
        a,b=(row['players'].get(str(i)) for i in (attacker,victim))
        name=names.get(str(attacker))
        if not name or not a or not b or a['side']==b['side'] or not row['first']<=tick<=row['last']:continue
        i=(tick-row['first'])//row['step']
        # Death frames may be empty. Require a fresh position for both actors
        # on the SAME pre-impact snapshot, at most 160 ms before the event.
        for j in range(i,max(-1,i-1-int(.16*row['rate']/row['step'])),-1):
            if (tick-row['first']-j*row['step'])/row['rate']>.16:break
            if j>=len(a['frames']) or j>=len(b['frames']):continue
            x,y=a['frames'][j],b['frames'][j]
            if x and y and x[5]>0 and y[5]>0:
                impacts.append((tick,name,game_gun(weapon(gun)),str(victim),math.dist(x[:3],y[:3]),y[1]-x[1]))
                break
    return impacts


def viewer_impacts(r,names,weapon):
    impacts=[]
    for e in [*r.get('damages',[]),*r.get('kills',[])]:
        if e.get('is_friendly_fire') or e.get('is_team_kill') or e.get('is_suicide'):continue
        if e.get('attacker_side')==e.get('victim_side') or e.get('attacker_team')==e.get('victim_team'):continue
        name=names.get(str(e.get('attacker_steam_id')))
        if not name or any(e.get(k) for k in ('is_wallbang','through_smoke','attacker_blind')):continue
        a=[e.get('attacker_'+s) for s in 'xyz'];b=[e.get('victim_'+s) for s in 'xyz']
        if not all(isinstance(v,(int,float)) and math.isfinite(v) for v in a+b):continue
        impacts.append((e['tick'],name,game_gun(weapon(e['weapon'])),str(e['victim_steam_id']),.0254*math.dist(a,b),.0254*(b[2]-a[2])))
    return impacts


def sample_round(players,events,impacts,start,end,rate,kind_of):
    guns=defaultdict(list); evidence=defaultdict(list); steps={}
    for tick,tag,name,raw,*_ in events:
        if tag=='shot' and start<=tick<=end and name in players and kind_of(raw):
            guns[name].append((tick,game_gun(raw),kind_of(raw)))
    for tick,name,gun,victim,distance,height in impacts:
        if start<=tick<=end and 0<distance<105 and abs(height)<=distance:
            evidence[name,gun].append((tick,victim,distance,height))
    for hits in evidence.values():hits.sort()
    for name,shots in guns.items():
        track=players[name]
        times=steps.setdefault(name,[v[0] for v in track])
        groups=[]
        for item in sorted(shots):
            if not groups or item[1]!=groups[-1][-1][1] or item[0]-groups[-1][-1][0]>.27*rate:groups.append([])
            groups[-1].append(item)
        for idx,group in enumerate(groups):
            first,gun,kind=group[0];last=group[-1][0];ticks=[s[0] for s in group]
            hits=[]
            for ht,victim,distance,height in evidence.get((name,gun),()):
                if ht<first:continue
                if ht>last+max(1,round(rate*.035)):break
                i=bisect.bisect_right(ticks,ht)-1
                if 0<=ht-ticks[i]<=max(1,round(rate*.035)):hits.append((victim,distance,height))
            if not hits or len({h[0] for h in hits})!=1:continue
            _,distance,height=hits[0]
            band='near' if distance<12 else 'mid' if distance<26 else 'far'
            slope='up' if height>=2.5 else 'down' if height<=-2.5 else 'level'
            row=dict(name=name,gun=gun,kind=kind,band=band,slope=slope,bursts=len(group))
            if idx+1<len(groups):
                next_tick,next_gun,_=groups[idx+1][0]
                gap=(next_tick-last)/rate
                if gun==next_gun and .27<gap<=1.25:row['pauses']=gap*1000
            sec=(first-start)/rate
            i=bisect.bisect_right(times,sec+.005)-1
            if i>0 and 0<=sec-times[i]+.005<=.26:
                x,y=track[i-1:i+1];dt=y[0]-x[0]
                if .015<dt<=.3:
                    speed=math.hypot(y[1]-x[1],y[3]-x[3])/dt
                    if speed<8:row['moving']=speed
                    j=i
                    while j>0 and sec-times[j-1]<.68 and 0<times[j]-times[j-1]<=.3:
                        f=track[j-1]
                        if math.hypot((f[4]-y[4]+180)%360-180,f[5]-y[5])>1.5:break
                        j-=1
                    if j>0:row['settle']=max(0,sec-times[j])*1000
            yield row


def keys(row):
    band,cl,gun,slope=row['band'],row['kind'],row['gun'],row['slope']
    return [cl+'/'+band,'gun/'+gun+'/'+band,cl+'/'+band+'/'+slope]


def summaries(rows,quantiles):
    fields=('bursts','settle','moving','pauses')
    bins=defaultdict(lambda:defaultdict(list))
    for r in rows:
        for k in keys(r):
            for f in fields:
                if f in r:bins[k][f].append(r[f])
    return {k:{'n':len(v['bursts']), **{f:quantiles(v[f]) for f in fields if len(v[f])>=4},
               'counts':{f:len(v[f]) for f in fields if f in v}} for k,v in bins.items() if len(v['bursts'])>=4}


def fit(train,holdout,styles,quantiles):
    team=summaries(train,quantiles)
    personal={n:summaries([r for r in train if r['name']==n],quantiles) for n in styles}
    errors=defaultdict(list)
    for r in holdout:
        base=styles.get(r['name'],{}).get('weapons',{}).get(r['kind'],{}).get('bursts')
        if not base:continue
        mean=base[1]; used=False
        for model,k,support in [(team,keys(r)[0],18),(team,keys(r)[1],14),(team,keys(r)[2],20),(personal.get(r['name'],{}),keys(r)[1],16)]:
            cell=model.get(k)
            if not cell or cell['n']<6:continue
            w=cell['n']/(cell['n']+support);mean+=w*(cell['bursts'][1]-mean);used=True
        if used:errors[r['kind']].append((abs(r['bursts']-base[1]),abs(r['bursts']-mean)))
    validation={k:{'n':len(v),'baselineMae':round(sum(a for a,b in v)/len(v),3),'conditionedMae':round(sum(b for a,b in v)/len(v),3)} for k,v in errors.items()}
    return {'train':len(train),'holdout':len(holdout),'distances':dict(Counter(r['band'] for r in train)),
            'elevations':dict(Counter(r['slope'] for r in train)),'team':team,'players':personal,'validation':validation}
