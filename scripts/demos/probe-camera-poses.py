"""Read actual rival encounters and existing smoke from a tournament Source 2 demo."""
import argparse
import json
import math
from pathlib import Path
from demoparser2 import DemoParser

p=argparse.ArgumentParser(description=__doc__);p.add_argument("demo",type=Path);p.add_argument("output",type=Path)
a=p.parse_args();demo=DemoParser(str(a.demo));rate=64
def point(x,y,z):return dict(x=x*.0254,y=z*.0254,z=-y*.0254)
kills=[r for r in demo.parse_event("player_death",other=["is_warmup_period"]).to_dict("records") if not any(r.get(k) for k in
       ("is_warmup_period","attackerblind","thrusmoke","penetrated")) and str(r.get("attacker_name","")).casefold() in {"apex","mezii","flamez","zywoo","ropz"}
       and r["weapon"] not in ("inferno","hegrenade","knife") and r["tick"]>16]
ticks=sorted({q["tick"]-16 for q in kills})
duck="CCSPlayerPawn.CCSPlayer_MovementServices.m_bDucked"
props=["X","Y","Z","yaw","pitch","is_alive","team_num","is_scoped",duck,"active_weapon_name"]
rows=demo.parse_ticks(props,ticks=ticks).groupby("tick");clouds=[]
exp=demo.parse_event("smokegrenade_expired").to_dict("records")
for e in demo.parse_event("smokegrenade_detonate").to_dict("records"):
    t=e["tick"];end=min((q["tick"] for q in exp if q["entityid"]==e["entityid"] and q["tick"]>t),default=t+rate*18)
    pos=point(e["x"],e["y"],e["z"]);pos["y"]+=1.3
    clouds.append((t,end,pos))
frames=[]
for kill in kills:
    t=kill["tick"]-16;actors=[]
    if t not in rows.groups:continue
    for row in rows.get_group(t).to_dict("records"):
        if not row["is_alive"] or not all(math.isfinite(row[k]) for k in ("X","Y","Z","yaw","pitch")):continue
        w=str(row["active_weapon_name"]).lower().replace("weapon_","")
        actors.append(dict(id=str(row["steamid"]),lifeId=1,team="CT" if row["team_num"]==3 else "T",alive=True,crouch=bool(row[duck]),
            **point(row["X"],row["Y"],row["Z"]),yaw=math.radians(row["yaw"]-90),pitch=-math.radians(row["pitch"]),
            weapon=w,zoomLevel=1 if row["is_scoped"] else 0))
    frames.append(dict(tick=t,observer=str(kill["attacker_steamid"]),victim=str(kill["user_steamid"]),actors=actors,
        smokes=[dict(pos,radius=4.5) for start,end,pos in clouds if start<=t<end]))
a.output.write_text(json.dumps(dict(map=demo.parse_header()["map_name"],source=a.demo.name,frames=frames),separators=(",",":")),encoding="utf8")
print(len(frames),"recorded pre-kill frames",flush=True)
