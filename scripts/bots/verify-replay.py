"""Compare exported, per-tick room tracks directly with the source demo tables."""
import argparse
from collections import Counter
import gzip
import json
import math
from pathlib import Path
from demoparser2 import DemoParser

def verify(meta, source, lab):
    with gzip.open(lab/"rounds"/(meta["key"]+".json.gz"),"rt",encoding="utf8") as f: r=json.load(f)
    parser=DemoParser(str(source))
    by_name={p["name"]:i for i,p in enumerate(r["roster"])}
    ids={int(p.steamid):by_name[p.name] for p in parser.parse_player_info().itertuples(index=False)}
    ticks=range(r["first"],r["last"]+1)
    original=parser.parse_ticks(["X","Y","Z","yaw","pitch","health","is_alive","team_num"],ticks=list(ticks))
    checked=0;max_pos=0;max_angle=0
    for v in original.itertuples(index=False):
        if v.team_num not in (2,3) or int(v.steamid) not in ids:continue
        if not all(math.isfinite(x) for x in (v.X,v.Y,v.Z,v.yaw,v.pitch)):continue
        f=r["players"][str(ids[int(v.steamid)])]["frames"][v.tick-r["first"]]
        xyz=(v.X*.0254,v.Z*.0254,-v.Y*.0254)
        max_pos=max(max_pos,*(abs(a-b) for a,b in zip(xyz,f[:3])))
        max_angle=max(max_angle,abs(v.yaw-f[3]),abs(v.pitch-f[4]))
        if f[5]!=(v.health if v.is_alive else 0):raise ValueError(f"Health mismatch at {v.tick}")
        checked+=1
    if checked!=sum(sum(f is not None for f in p["frames"]) for p in r["players"].values()) or max_pos>.000051 or max_angle>.000501:
        raise ValueError(f"Pose mismatch in {source.name}")
    present=set(parser.list_game_events())
    foot="player_footstep" if "player_footstep" in present else "player_sound"
    kinds={"weapon_fire":"shot",foot:"step","player_death":"kill","bomb_planted":"plant","grenade_thrown":"throw",
           **{k:"effect" for k in ("flashbang_detonate","smokegrenade_detonate","inferno_startburn","hegrenade_detonate")}}
    tables=dict(parser.parse_events([k for k in kinds if k in present],player=["X","Y","Z"]))
    actual=Counter()
    for name,df in tables.items():
        for e in df.to_dict("records"):
            tick=e["tick"]
            if tick not in ticks or name=="player_sound" and not e.get("step"):continue
            kind=kinds[name]
            if kind=="effect" and not all(isinstance(e.get(k),(int,float)) and math.isfinite(e[k]) for k in "xyz"):continue
            if kind=="plant" and not all(isinstance(e.get("user_"+k),(int,float)) and math.isfinite(e["user_"+k]) for k in "XYZ"):continue
            actor=e.get("attacker_steamid" if kind=="kill" else "user_steamid")
            index=ids.get(int(actor),-1) if actor and math.isfinite(float(actor)) else -1
            actual[(tick,kind,index,name if kind=="effect" else "")]+=1
    saved=Counter((e[0],e[1],e[2],e[3] if e[1]=="effect" else "") for e in r["events"])
    if actual!=saved:raise ValueError(str((actual-saved,saved-actual))[:500])
    return {"source":source.name,"round":meta["number"],"ticks":len(ticks),"poses":checked,"maxAxisErrorM":round(max_pos,8),
            "maxAngleErrorDeg":round(max_angle,8),"events":dict(Counter(e[1] for e in r["events"]))}

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--lab",type=Path,required=True);ap.add_argument("--inputs",type=Path,nargs="+",required=True)
    ap.add_argument("--output",type=Path);args=ap.parse_args()
    catalog=json.loads((args.lab/"exact-catalog.json").read_text("utf8"));report=[]
    for meta in catalog:
        file=next(p/meta["source"] for p in args.inputs if (p/meta["source"]).is_file())
        report.append(verify(meta,file,args.lab))
    data=json.dumps(report,ensure_ascii=False,indent=2)
    if args.output:args.output.write_text(data,encoding="utf8")
    print(data)
if __name__=="__main__":main()
