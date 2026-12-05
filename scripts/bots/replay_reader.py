"""Game-local replay tracks. Coordinates and actions are addressed by the source simulation tick."""
import bisect
import itertools
import json
import math
import zipfile
from collections import defaultdict

ROSTER = {"apex", "zywoo", "ropz", "flamez", "mezii", "spinx"}
POOL = {"de_dust2", "de_mirage", "de_inferno", "de_nuke", "de_ancient", "de_anubis", "de_cache", "de_train", "de_vertigo"}


def point(x, y, z):
    return [round(x * .0254, 4), round(z * .0254, 4), round(-y * .0254, 4)]


def frame(xyz, yaw, pitch, health):
    if not all(math.isfinite(float(v)) for v in (*xyz, yaw, pitch)):
        return None
    return [*xyz, round(float(yaw), 3), round(float(pitch), 3), int(health)]


def exported(path):
    with zipfile.ZipFile(path) as z:
        def get(key):
            return json.loads(z.read(key + ".json"))
        info, game, people, rounds, views, shots, bombs, nades, kills = map(get,
            ["manifest","match","players","rounds","replay","shots","bombs","grenades","kills"])
    if info["schemaVersion"] != "cs2-demo-format/3.0":
        raise ValueError("Unsupported export schema")
    team = next((key for key in ("teamA","teamB") if "vitality" in game[key]["name"].lower()),None)
    events = defaultdict(list)
    for track in shots["tracks"]:
        for tick, wid in zip(itertools.accumulate(track["tick"]),track["weapon"],strict=True):
            events[track["roundNumber"]].append([tick,"shot",track["playerIndex"],shots["weaponDict"][wid].removeprefix("weapon_")])
    for b in bombs:
        if b["type"] == "planted":
            p=b["position"]
            events[b["roundNumber"]].append([b["tick"],"plant",b["actorIndex"],(b["site"] or "").upper(),point(p["x"],p["y"],p["z"])])
    for g in nades:
        events[g["roundNumber"]].append([g["throwTick"],"throw",g["throwerIndex"],g["grenade"]])
        if g.get("effectTick") is not None and g.get("effectPosition"):
            p=g["effectPosition"]
            events[g["roundNumber"]].append([g["effectTick"],"effect",g["throwerIndex"],g["grenade"],point(p["x"],p["y"],p["z"])])
    for k in kills:
        events[k["roundNumber"]].append([k["tick"],"kill",k.get("killerIndex",-1),k["weapon"],k["victimIndex"]])
    roster=[{"name":p["name"],"pro":team is None or p["teamKey"]==team} for p in people]
    metadata={r["roundNumber"]:r for r in rounds}
    result=[]
    for item in views["rounds"]:
        number=item["roundNumber"]; r=metadata[number]; players={}
        for track in item["players"]:
            who=track["playerIndex"]
            values=list(zip(*(itertools.accumulate(track[k]) for k in ("x","y","z","yaw","pitch")),track["hp"],strict=True))
            players[str(who)]={"side":r[people[who]["teamKey"]+"Side"].upper(),"frames":[
                frame(point(x*views["meta"]["coordScale"],y*views["meta"]["coordScale"],z*views["meta"]["coordScale"]),
                      yaw/views["meta"]["angleScale"],pitch/views["meta"]["angleScale"],hp)
                for x,y,z,yaw,pitch,hp in values]}
        result.append({"number":number,"first":item["startTick"],"last":r["endTick"],"step":item["tickStep"],
            "players":players,"events":sorted((e for e in events[number] if item["startTick"]<=e[0]<=r["endTick"]),key=lambda e:e[0])})
    return {"map":info["mapName"],"rate":views["meta"]["tickrate"],"roster":roster,"rounds":result}


def native(path, *, step=8, only_round=None):
    from demoparser2 import DemoParser
    selection=None if only_round is None else {only_round} if isinstance(only_round,int) else set(only_round)
    parser=DemoParser(str(path))
    game_map=parser.parse_header()["map_name"]
    if game_map not in POOL:
        return {"map":game_map,"rounds":[]}
    rows=parser.parse_player_info().to_dict("records")
    slots={int(row["steamid"]):i for i,row in enumerate(rows)}
    # Start-of-demo team numbers identify the roster even after sides swap.
    votes=defaultdict(int)
    for row in rows:
        if row["name"].casefold() in ROSTER:votes[row["team_number"]]+=1
    preferred=next((side for side,count in votes.items() if count>=3),None)
    roster=[{"name":row["name"],"pro":row["team_number"] in (2,3) and (preferred is None or row["team_number"]==preferred)} for row in rows]
    kinds=["round_freeze_end","round_end","weapon_fire","player_footstep","bomb_planted","grenade_thrown",
           "player_death","flashbang_detonate","smokegrenade_detonate","inferno_startburn","hegrenade_detonate"]
    events_present=set(parser.list_game_events())
    if "player_footstep" not in events_present and "player_sound" in events_present:
        kinds[kinds.index("player_footstep")]="player_sound"
    dfs=dict(parser.parse_events(kinds,player=["X","Y","Z"],other=["is_warmup_period"]))
    def records(name):
        df=dfs.get(name)
        return [] if df is None else [r for r in df.to_dict("records") if not r.get("is_warmup_period")]
    begins=sorted(set(int(r["tick"]) for r in records("round_freeze_end")))
    ends=sorted(set(int(r["tick"]) for r in records("round_end") if r.get("winner") in (2,3,"CT","T")))
    rounds={}
    for i,t in enumerate(begins):
        idx=bisect.bisect_left(ends,t)
        if idx==len(ends) or (i+1<len(begins) and ends[idx]>=begins[i+1]) or (selection is not None and i+1 not in selection): continue
        rounds[i+1]={"number":i+1,"first":t,"last":ends[idx],"step":step,"players":{},"events":[]}
    ticks=[t for r in rounds.values() for t in range(r["first"],r["last"]+1,step)]
    if not ticks: raise ValueError("No complete live round for this selection")
    actors=parser.parse_ticks(["X","Y","Z","yaw","pitch","health","is_alive","team_num","duck_amount","active_weapon_name","is_scoped","zoom_lvl"],ticks=ticks)
    for row in actors.itertuples(index=False):
        who=slots.get(int(row.steamid)); rnd=rounds.get(bisect.bisect_right(begins,row.tick))
        if who is None or not rnd or row.team_num not in (2,3): continue
        i=(row.tick-rnd["first"])//step
        if row.tick!=rnd["first"]+step*i or not rnd["first"]<=row.tick<=rnd["last"]:continue
        player=rnd["players"].setdefault(str(who),{"side":"T" if row.team_num==2 else "CT",
            "frames":[]})
        while len(player["frames"])<=i:player["frames"].append(None)
        if all(v is not None for v in (row.X,row.Y,row.Z,row.yaw,row.pitch,row.health)):
            f=frame(point(row.X,row.Y,row.Z),row.yaw,row.pitch,row.health if row.is_alive else 0)
            if f is not None:
                duck=float(row.duck_amount or 0)
                gun=str(row.active_weapon_name or "").lower().replace("-","").replace(" ","")
                zoom=row.zoom_lvl
                level=(min(2,max(1,int(zoom))) if zoom is not None and math.isfinite(zoom) else 1) if row.is_scoped else 0
                f.extend((round(duck,3) if math.isfinite(duck) else 0,gun if gun!="nan" else "",level))
            player["frames"][i]=f
    def player(row,key):
        try:return slots.get(int(row.get(key,0)),-1)
        except (ValueError,TypeError,OverflowError):return -1
    for kind in kinds[2:]:
        for row in records(kind):
            tick=int(row["tick"]);r=rounds.get(bisect.bisect_right(begins,tick))
            if not r or tick>r["last"]:continue
            if kind=="player_sound" and not row.get("step"):continue
            who=player(row,"user_steamid")
            name=row.get("weapon","")
            if kind=="player_death": event=[tick,"kill",player(row,"attacker_steamid"),name,who]
            elif kind=="bomb_planted":
                if not all(isinstance(row.get("user_"+k),(int,float)) and math.isfinite(row["user_"+k]) for k in "XYZ"):continue
                event=[tick,"plant",who,"",point(*[row["user_"+k] for k in "XYZ"])]
            elif kind in ("weapon_fire","player_footstep","player_sound","grenade_thrown"):
                event=[tick,{"weapon_fire":"shot","player_footstep":"step","player_sound":"step","grenade_thrown":"throw"}[kind],who,name]
            else:
                if not all(isinstance(row.get(k),(int,float)) and math.isfinite(row[k]) for k in "xyz"):continue
                event=[tick,"effect",who,kind,point(row["x"],row["y"],row["z"])]
            r["events"].append(event)
    for r in rounds.values():r["events"].sort(key=lambda e:e[0])
    return {"map":game_map,"rate":64,"roster":roster,"rounds":list(rounds.values())}

