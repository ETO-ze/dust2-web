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


def observe(game, sites):
    out={"bursts":[],"pauses":[],"turns":[],"entries":[],"throwPairs":[]}
    rate=game["rate"]; roster=game["roster"]
    for r in game["rounds"]:
        rnd=r["number"]; pros=[int(k) for k in r["players"] if roster[int(k)]["pro"]]
        fire=collections.defaultdict(list); auditory={}; smokes=[]
        for e in r["events"]:
            tick,kind,who,label=e[:4]
            w=weapon_kind(label)
            if kind=="shot" and who in pros and w: fire[who,w].append(tick)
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
                for pid in pros:
                    if r["players"][str(pid)]["side"]!="CT":continue
                    start=pose(r,pid,tick)
                    if not start or math.dist(start[:3],center)<=13:continue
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
        for (_,w),ticks in fire.items():
            group=1
            for last,t in itertools.pairwise(ticks):
                interval=(t-last)/rate
                if interval<=.27:group+=1;continue
                out["bursts"].append([rnd,w,min(20,group)]);group=1
                if interval<1.8:out["pauses"].append([rnd,w,round(interval*1000)])
            if ticks:out["bursts"].append([rnd,w,min(20,group)])
    return out


def quantiles(values):
    values=sorted(values)
    return [values[round((len(values)-1)*p)] for p in (.25,.5,.75)]


def fit(records):
    samples={key:collections.defaultdict(list) for key in ("bursts","pauses","turns","entries","throwPairs")}
    for row in records:
        for key,events in row["samples"].items():
            for rnd,condition,v in events:
                name=row["map"]+"/"+condition if key in ("entries","throwPairs") else condition
                samples[key][name].append((row["hash"],rnd,v))
    model={}
    for key,conditions in samples.items():
        model[key]={}
        for name,v in conditions.items():
            rounds=len({(sha,r) for sha,r,_ in v})
            if rounds<3 or len(v)<(3 if key in ("entries","throwPairs") else 12):continue
            values=[i[2] for i in v]
            if key=="entries":
                model[key][name]={"counts":[values.count(i) for i in range(8)],"rounds":rounds}
            else:model[key][name]={"q":quantiles(values),"samples":len(v),"rounds":rounds}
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
    return result

