"""Fit game-input distributions on professional rounds. Keep a whole series out of every fit."""
import bisect
import collections
import itertools
import math
import statistics as st

RIFLES={"ak47","m4a1","m4a4","m4a1_silencer","galilar","famas","aug","sg556","mp9","mac10","mp7","mp5sd","ump45","p90","bizon"}
PISTOLS={"usp","usp_silencer","hkp2000","glock","p250","fiveseven","tec9","cz75a","elite","deagle","revolver"}
SNIPERS={"awp","ssg08","g3sg1","scar20"}


def weapon_kind(weapon):
    w=weapon.removeprefix("weapon_")
    return "rifle" if w in RIFLES else "pistol" if w in PISTOLS else "scope" if w in SNIPERS else None


def pose(r, who, tick):
    p=r["players"].get(str(who))
    i=(tick-r["first"])//r["step"]
    if not p or i<0 or i>=len(p["frames"]):return None
    f=p["frames"][i]
    return f if f and f[5]>0 else None


def bearing(f, point):
    yaw=math.degrees(math.atan2(-(point[2]-f[2]),point[0]-f[0]))
    return abs((yaw-f[3]+180)%360-180)


def sector(p, center):
    return math.floor((math.atan2(p[2]-center[2],p[0]-center[0])+math.pi/8)/(math.pi/4))%8


def burst_range(r, actor, tick):
    origin=pose(r,actor,tick)
    if not origin:return None
    side=r["players"][str(actor)]["side"]
    candidates=[]
    for key,track in r["players"].items():
        if track["side"]==side:continue
        enemy=pose(r,int(key),tick)
        if not enemy:continue
        dy=enemy[1]-origin[1]
        flat=math.hypot(enemy[0]-origin[0],enemy[2]-origin[2])
        pitch=-math.degrees(math.atan2(dy,max(.01,flat)))
        error=math.hypot(bearing(origin,enemy),pitch-origin[4])
        if error<=8:candidates.append((error,math.hypot(flat,dy)))
    if not candidates:return None
    candidates.sort()
    if len(candidates)>1 and candidates[1][0]-candidates[0][0]<2:return None
    distance=candidates[0][1]
    return "near" if distance<12 else "mid" if distance<26 else "far"

def observe(game, sites):
    out={"bursts":[],"burstRanges":[],"pauses":[],"turns":[],"watches":[],"scans":[],"entries":[],"throwPairs":[]}
    rate=game["rate"]; roster=game["roster"]
    for r in game["rounds"]:
        rnd=r["number"]; pros=[int(k) for k in r["players"] if roster[int(k)]["pro"]]
        # A held angle during a quiet approach is also a labelled decision.
        # Sample the actual view while travelling and stationary, once per cell,
        # direction and player per round so a long hold does not swamp the fit.
        seen_scans=set()
        for pid in pros:
            side=r["players"][str(pid)]["side"]
            for t in range(r["first"]+rate,r["last"],2*rate):
                f=pose(r,pid,t);old=pose(r,pid,t-rate//2)
                if not f or not old or abs(f[4])>18 or abs((f[3]-old[3]+180)%360-180)>16:continue
                yaw=math.radians(f[3]);pitch=math.radians(f[4]);span=10
                key=(pid,round(f[0]/5),round(f[1]/3),round(f[2]/5),round(f[3]/30))
                if key in seen_scans:continue
                seen_scans.add(key)
                target=[f[0]+span*math.cos(yaw),f[1]+1.55-span*math.tan(pitch),f[2]-span*math.sin(yaw)]
                moving=math.atan2(f[2]-old[2],f[0]-old[0]) if math.hypot(f[0]-old[0],f[2]-old[2])>.7 else None
                out["scans"].append([rnd,side,[*[round(x,2) for x in (*f[:3],*target)],moving]])
        fire=collections.defaultdict(list); auditory={}; smokes=[]
        for e in r["events"]:
            tick,kind,who,label=e[:4]
            w=weapon_kind(label)
            if kind=="shot" and who in pros and w: fire[who,w].append(tick)
            if kind=="kill" and who in pros and w and len(e)>4:
                victim=e[4];other=r["players"].get(str(victim))
                if other and other["side"]!=r["players"][str(who)]["side"]:
                    before=tick-max(r["step"],round(.3*rate))
                    f=pose(r,who,before);v=pose(r,victim,before)
                    if f and v and 4<math.dist(f[:3],v[:3])<55 and bearing(f,v)<24:
                        old=pose(r,who,before-rate//2)
                        movement=None
                        if old and math.hypot(f[0]-old[0],f[2]-old[2])>.7:
                            movement=math.atan2(f[2]-old[2],f[0]-old[0])
                        out["watches"].append([rnd,r["players"][str(who)]["side"],
                            [*[round(x,2) for x in f[:3]],round(v[0],2),round(v[1]+1.3,2),round(v[2],2),movement]])
            if kind=="effect" and who in pros and len(e)>4:
                team=r["players"].get(str(who),{}).get("side")
                if not team:continue
                if "smoke" in label:smokes.append((tick,who,team,e[4]))
                if "flash" in label:
                    candidates=[s for s in smokes if s[1]!=who and s[2]==team and 0<=tick-s[0]<=7*rate and math.dist(s[3],e[4])<20]
                    if candidates:
                        site=min(sites,key=lambda k:math.dist(candidates[-1][3],sites[k]))
                        if math.dist(candidates[-1][3],sites[site])<=28:
                            out["throwPairs"].append([rnd,team+"/"+site,round((tick-candidates[-1][0])*1000/rate)])
            if kind=="plant" and len(e)>4:
                center=e[4]
                site=label if label in ("A","B") else min(sites,key=lambda k:math.dist(center,sites[k]))
                center=sites[site]
                for pid in pros:
                    if r["players"][str(pid)]["side"]!="CT":continue
                    start=pose(r,pid,tick)
                    if not start or math.dist(start[:3],center)<=11:continue
                    prev=start
                    for t in range(tick+r["step"],r["last"]+1,r["step"]):
                        pos=pose(r,pid,t)
                        if not pos:break
                        if math.dist(pos[:3],center)<11:
                            out["entries"].append([rnd,site,sector(prev,center)]);break
                        prev=pos
            if kind not in ("shot","step") or (kind=="shot" and not w) or who<0:continue
            source=pose(r,who,tick)
            if not source:continue
            for pid in pros:
                q=r["players"][str(pid)]; target=r["players"].get(str(who))
                if not target or q["side"]==target["side"] or tick-auditory.get((pid,kind),-100000)<rate*2:continue
                current=pose(r,pid,tick);before=pose(r,pid,tick-rate//4)
                if not current or not before:continue
                dist=math.dist(current[:3],source[:3])
                if not (4<dist<(18 if kind=="step" else 40)):continue
                angle=bearing(current,source)
                if angle<22 or bearing(before,source)-angle>7:continue
                auditory[pid,kind]=tick
                for dt in range(r["step"],rate+1,r["step"]):
                    after=pose(r,pid,tick+dt)
                    if not after:break
                    if bearing(after,source)<angle-12:
                        out["turns"].append([rnd,kind,round(dt*1000/rate)]);break
        for (actor,w),ticks in fire.items():
            def record(begin, count):
                value=min(20,count)
                out["bursts"].append([rnd,w,value])
                band=burst_range(r,actor,begin)
                if band:out["burstRanges"].append([rnd,w+"/"+band,value])
            start=ticks[0];group=1
            for last,t in itertools.pairwise(ticks):
                interval=(t-last)/rate
                if interval<=.27:group+=1;continue
                record(start,group);start=t;group=1
                if interval<1.8:out["pauses"].append([rnd,w,round(interval*1000)])
            record(start,group)
    return out


def quantiles(values):
    values=sorted(values)
    return [values[round((len(values)-1)*p)] for p in (.25,.5,.75)]


def fit(records):
    samples={key:collections.defaultdict(list) for key in ("bursts","burstRanges","pauses","turns","entries","throwPairs")}
    for row in records:
        for key,events in row["samples"].items():
            if key in ("watches","scans"):continue
            for rnd,condition,v in events:
                name=row["map"]+"/"+condition if key in ("entries","throwPairs") else condition
                samples[key][name].append((row["hash"],rnd,v))
    model={}
    for key,conditions in samples.items():
        model[key]={}
        for name,v in conditions.items():
            rounds=len({(sha,r) for sha,r,_ in v})
            if rounds<(2 if key=="entries" else 3) or len(v)<(3 if key in ("entries","throwPairs") else 12):continue
            values=[i[2] for i in v]
            if key=="entries":
                model[key][name]={"counts":[values.count(i) for i in range(8)],"rounds":rounds}
            else:model[key][name]={"q":quantiles(values),"samples":len(v),"rounds":rounds}
    # Cluster observed, pre-contact angles by side, stand, floor and viewing direction.
    # Select a recorded example rather than averaging two positions through a wall.
    groups=collections.defaultdict(list)
    for row in records:
        for rnd,side,p in itertools.chain(row["samples"]["watches"],row["samples"]["scans"]):
            key=(row["map"],row.get("geometry"),side,round(p[0]/7),round(p[1]/3),round(p[2]/7),
                 sector([p[3],p[4],p[5]],p[:3]))
            groups[key].append((row["hash"],rnd,p))
    watches={}
    for (game_map,signature,side,*_),group in sorted(groups.items(),key=lambda item:-len(item[1])):
        rounds=len({(sha,rnd) for sha,rnd,_ in group})
        if not signature or rounds<2:continue
        items=[p for _,_,p in group]
        center=[st.median(p[i] for p in items) for i in range(6)]
        typical=min(items,key=lambda p:math.dist(p[:6],center))
        collection=watches.setdefault(game_map,{"geometry":signature,"points":[]})
        if collection["geometry"]==signature and len(collection["points"])<64:
            collection["points"].append([side,typical[:3],typical[3:6],rounds])
    model["watches"]=watches
    return model


def evaluate(model,records):
    result={}
    for key,defaults in (("bursts",{"rifle":4,"pistol":2,"scope":1}),("turns",{"shot":230,"step":230})):
        errors=[];baseline=[]
        for row in records:
            for _,name,value in row["samples"][key]:
                if name not in model[key] or name not in defaults:continue
                errors.append(abs(value-model[key][name]["q"][1]));baseline.append(abs(value-defaults[name]))
        result[key]={"n":len(errors),"mae":round(st.mean(errors),2) if errors else None,
                     "baselineMae":round(st.mean(baseline),2) if errors else None}
    errors=[];baseline=[]
    for row in records:
        for _,condition,value in row["samples"]["burstRanges"]:
            pooled=model["bursts"].get(condition.split("/")[0]);local=model["burstRanges"].get(condition)
            if pooled and local:
                errors.append(abs(value-local["q"][1]));baseline.append(abs(value-pooled["q"][1]))
    result["burstRanges"]={"n":len(errors),"mae":round(st.mean(errors),2) if errors else None,
                           "baselineMae":round(st.mean(baseline),2) if errors else None}
    def delta(a,b):return abs(math.degrees((a-b+math.pi)%(2*math.pi)-math.pi))
    def watch_error(key):
        errors=[];baseline=[]
        for row in records:
            evaluate_watches(row,key,errors,baseline)
        return {"n":len(errors),"mae":round(st.mean(errors),2) if errors else None,
                "baselineMae":round(st.mean(baseline),2) if errors else None}
    def evaluate_watches(row,key,errors,baseline):
        pack=model["watches"].get(row["map"],{})
        if not pack or pack["geometry"]!=row.get("geometry"):return
        for _,side,p in row["samples"][key]:
            if p[6] is None:continue
            options=[]
            for team,s,t,_ in pack["points"]:
                gap=math.dist(p[:3],s)
                if team!=side or gap>5 or abs(s[1]-p[1])>.95:continue
                aim=math.atan2(t[2]-p[2],t[0]-p[0])
                d=delta(aim,p[6])
                if d<65:options.append((d*.04+gap,aim))
            if options:
                actual=math.atan2(p[5]-p[2],p[3]-p[0])
                errors.append(delta(min(options)[1],actual));baseline.append(delta(p[6],actual))
    result["watches"]=watch_error("scans")
    result["precontact"]=watch_error("watches")
    return result

