"""Fit buy and weapon-retention evidence from public competitive CS match recordings.

Uses real cash/spend and the opening inventory, then follows surviving players.
A retreat is an observable proxy. Dying, standing still, or merely losing never
labels an attempted save. Ambiguous movement is excluded. Match IDs group folds.
"""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
import hashlib
import importlib
import json
import math
from pathlib import Path
import zipfile

team_reader = importlib.import_module('build-team-rounds')
from viewer_tracks import round_samples
SCALE = .0254
PRIMARY = {'rifle','sniper rifle','smg','shotgun','machinegun','machine gun','heavy'}
SIDES = ('ct','t')

def first_frame(packet):
    if packet.get('first_frame'):
        return packet['first_frame']
    row = packet['round']
    return min(row['frames'].values(),key=lambda f:abs(f['tick']-row['freeze_time_end_tick']))

def buy_row(row, side, frame, income, label):
    if label=='pistol':
        return
    members = list(frame[side]['players'].values())
    if len(members)!=5:
        return
    try:
        cash = [p['money']+p['money_spent_this_round'] for p in members]
        carried = [p['equipment_value_round_start'] for p in members]
        spent = row[side+'_round_spend_money']
        total = sum(cash)
        if total<=0 or abs(total-row[side+'_freeze_time_end_money']-spent)>400:
            return
        target=4500 if side=='t' else 4800
        armed = sum(v>=2150 for v in carried)
        affordable=sum(c+max(0,v-200)>=target for c,v in zip(cash,carried))
        if affordable>=4:
            return
        next_full=sum(c+max(0,v-200)+income>=target for c,v in zip(cash,carried))>=4
        # Require meaningful investment. A pistol-only spend of the last few dollars
        # is not evidence for a rifle/SMG force-buy.
        avg=total/5
        force=int(spent/total>=.66 and spent/5>=1050 and label in ('semi-eco','semi-buy','force-buy','full-buy'))
        return [side.upper(),sum(avg>=n for n in (1550,2400,3300,4200)),min(armed,2),int(next_full),force]
    except (TypeError,KeyError):
        return

def world(p):
    return (p['x']*SCALE,p['z']*SCALE,-p['y']*SCALE)

def state_at(packet,tail,wanted):
    row=packet['round']; frames={}
    for tick,groups,bomb in round_samples(packet,tail,stride=16):
        for tag,clock in wanted.items():
            if tag in frames or not clock<=tick<=clock+packet['tick_rate']*.65:
                continue
            people={s:{str(k):(world(p),p['health']>0) for k,p in groups[s].items()
                       if all(n in p for n in ('x','y','z','health'))} for s in SIDES}
            frames[tag]=(people,world(bomb) if all(k in bomb for k in 'xyz') else None)
        if len(frames)==len(wanted):
            break
    return frames

def observed_saves(packet,tail,opening,next_open,sites):
    if not next_open:
        return []
    r=packet['round'];rate=packet['tick_rate'];number=r['round_number']
    start=r['freeze_time_end_tick'];end=r['end_tick'];plant=r.get('bomb_plant_tick') or 0
    output=[]
    for side in SIDES:
        if side=='ct' and not plant:
            continue
        duration=r['bomb_time'] if side=='ct' else r['round_time']
        if duration<=0:
            continue
        remain=18+(number%3)*5
        marker=(plant if side=='ct' else start)+round((duration-remain)*rate)
        if marker<start or end-marker<rate*4 or (side=='t' and plant and marker>=plant):
            continue
        frames=state_at(packet,tail,{'now':marker,'after':min(end-rate,marker+7*rate),'end':end-int(rate*.55)})
        if len(frames)!=3:
            continue
        now,bomb=frames['now']
        if side=='ct' and not bomb:
            continue
        anchors=[bomb] if side=='ct' else sites
        enemy='ct' if side=='t' else 't'
        allies=sum(a for _,a in now[side].values());others=sum(a for _,a in now[enemy].values())
        if not allies or not others:
            continue
        for who,(pos,alive) in now[side].items():
            entry=opening[side]['players'].get(who,{})
            if not alive or not any(i.get('type','').lower() in PRIMARY for i in entry.get('inventory',[])):
                continue
            distances=[]
            for tag in ('now','after','end'):
                actor=frames[tag][0][side].get(who)
                if not actor:
                    break
                distances.append(min(math.dist(actor[0],g) for g in anchors))
            if len(distances)!=3:
                continue
            initial,later,final=distances
            # The next freeze's round-start value precedes any new purchases.
            next_player=next((team['players'][who] for key,team in next_open.items()
                              if key in SIDES and who in team['players']),{})
            deaths=r.get('kills') or []
            carried=next_player.get('equipment_value_round_start',0)>=2150 and not any(
                str(k['victim_steam_id'])==who and marker<=k['tick'] for k in deaths)
            withdrew=carried and later>=initial+3 and final>=initial+5 and final>=20
            approached=later<=initial-3 and min(later,final)<=11
            if not withdrew and not approached:
                continue
            output.append([side.upper(),int(others-allies>=2),int(initial>=16),int(remain<=23),int(withdrew)])
    return output

def read_archive(args):
    archive,sites,cache=args
    digest=hashlib.sha256(archive.read_bytes()).hexdigest()
    item=cache/(digest+'.json')
    if item.exists():
        return json.loads(item.read_text())
    with zipfile.ZipFile(archive) as z:
        meta=json.loads(z.read('source.json'));demo=meta['demo']; map_id=demo['map']
        report={'source':meta['url'],'sha256':digest,'match':str(demo['hltv_match_id']),'map':map_id,
                'rounds':0,'buy':[],'save':[]}
        rows={int(r['number']):r for r in demo['rounds']}
        levels={'ct':1,'t':1}
        opening=None
        for n,desc in sorted(rows.items()):
            packet,tail=team_reader.parse_sbr(z.read(str(n)+'.sbr'));r=packet['round']
            if r['round_number']!=n:
                raise ValueError('round identity mismatch')
            frame=opening or first_frame(packet)
            opening=first_frame(team_reader.parse_sbr(z.read(str(n+1)+'.sbr'))[0]) if n+1 in rows else None
            report['rounds']+=1
            if n in (1,13) or n>24 and (n-25)%3==0:
                levels={'ct':1,'t':1}
            for side in SIDES:
                obs=buy_row(r,side,frame,1400+500*levels[side],desc.get(side+'_buy_type'))
                if obs:report['buy'].append(obs)
                levels[side]=min(4,max(0,levels[side]+(-1 if str(desc['winning_side']).upper()==side.upper() else 1)))
            if n not in (12,24) and not (n>24 and (n-24)%3==0):
                report['save']+=observed_saves(packet,tail,frame,opening,sites[map_id])
        item.write_text(json.dumps(report,separators=(',',':')),encoding='utf8')
        print(archive.name,report['rounds'],len(report['buy']),len(report['save']),flush=True)
        return report

def table(observations):
    counts=defaultdict(lambda:[0,0])
    for row in observations:
        key='/'.join(map(str,row[:-1]))
        counts[key][row[-1]]+=1
    return dict(sorted(counts.items()))

def validation(files,kind):
    good=total=baseline=0
    for match in sorted({f['match'] for f in files}):
        train=[r for f in files if f['match']!=match for r in f[kind]]
        counts=table(train)
        majority=sum(r[-1] for r in train)*2>len(train)
        for f in files:
            if f['match']!=match:continue
            for row in f[kind]:
                c=counts.get('/'.join(map(str,row[:-1])),[])
                if sum(c)<6:continue
                good+=int(c[1]>c[0])==row[-1]
                baseline+=majority==row[-1];total+=1
    return dict(supported=total,correct=good,majorityCorrect=baseline)

def main():
    a=argparse.ArgumentParser(description=__doc__)
    for k in ('pool','cache','output'):a.add_argument(k,type=Path)
    a.add_argument('directories',nargs='+',type=Path);args=a.parse_args()
    args.cache.mkdir(parents=True,exist_ok=True)
    sites={}
    for entry in json.loads((args.pool/'catalog.json').read_bytes())['maps']:
        key=entry['id'];meta=json.loads((args.pool/key/'compiled/map.json').read_bytes())
        sites[key]=[tuple(p[c] for c in 'xyz') for p in meta['sites'].values()]
    jobs=[(f,sites,args.cache) for d in args.directories for f in sorted(d.glob('*.sbr.zip'))]
    with ProcessPoolExecutor(max_workers=3) as pool: files=list(pool.map(read_archive,jobs))
    files=list({(f['match'],f['map']):f for f in files}.values())
    result=dict(version=1,sources=[{k:f[k] for k in ('map','match','source','sha256','rounds')} for f in files],
                buy=table([r for f in files for r in f['buy']]),save=table([r for f in files for r in f['save']]),
                validation={k:validation(files,k) for k in ('buy','save')})
    if len({f['map'] for f in files})!=9:raise ValueError('incomplete map coverage')
    tmp=args.output.with_suffix('.tmp');tmp.write_text(json.dumps(result,separators=(',',':'))+'\n',encoding='utf8');tmp.replace(args.output)
    print('series',len({f['match'] for f in files}),'maps',len(files),'rounds',sum(f['rounds'] for f in files),result['validation'],flush=True)
if __name__=='__main__':main()
