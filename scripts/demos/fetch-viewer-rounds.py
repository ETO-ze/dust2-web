"""Archive public Stratbase CS2 rounds and extract throws from their recorded events."""
import argparse
import concurrent.futures
import gzip
import hashlib
import json
import math
import struct
import time
import zipfile
from pathlib import Path

import requests
from bs4 import BeautifulSoup
from viewer_tracks import effect_tracks

VIEWERS = {"cache": "jkq50siz0t", "train": "bfmuhbt3en", "vertigo": "6ooml9qp1d", "ancient": "mbtse8tfsf"}
WEAPONS = {"Smoke Grenade": "smoke", "Flashbang": "flash", "HE Grenade": "he",
           "Molotov": "fire", "Incendiary Grenade": "fire"}
IDS = {"smoke": "smokegrenade", "flash": "flashbang", "he": "hegrenade", "fire": "molotov"}

def fetch(url):
    for attempt in range(3):
        try:
            r=requests.get(url,timeout=45);r.raise_for_status();return r.content
        except requests.RequestException:
            if attempt==2:raise
            time.sleep(1+attempt)

def read_round(body,tracks=False):
    if body.startswith(b"\x1f\x8b"):
        row=json.loads(gzip.decompress(body))
        if "round_number" not in row or "frames" not in row:raise ValueError("Unrecognized historical round")
        return {"round":row,"tick_rate":64}
    if body[:4]!=b"SBRP":
        raise ValueError("Expected public viewer replay")
    length=struct.unpack_from("<I",body,5)[0]
    packet=json.loads(gzip.decompress(body[9:9+length]))
    if tracks and packet.get("format_version")==4:
        packet["tracked_effects"]=effect_tracks(packet,body[9+length:])
    return packet

def extract(packet):
    row=packet["round"];rate=packet["tick_rate"];freeze=row["freeze_time_end_tick"]
    side="CT" if "vitality" in row["ct_team"].casefold() else "T"
    if "vitality" not in row[side.lower()+"_team"].casefold():raise ValueError("Wrong team")
    live=lambda tick: freeze<=tick<=row["end_tick"]
    events=[e for e in row.get("weapon_fires") or [] if e["shooter_side"]==side and live(e["tick"])]
    throws=[];watches=[]
    def pose(e):return [round(e["shooter_"+k],2) for k in "xyz"]
    def angles(e):return [e["shooter_view_x"],e["shooter_view_y"]]
    used=set()
    effects=list(row.get("grenade_detonations") or [])+packet.get("tracked_effects",[])
    frames=sorted((row.get("frames") or {}).values(),key=lambda f:f["tick"])
    seen_smoke=set()
    projectile_paths={};ignitions={}
    for frame in frames:
        for ident,s in (frame.get("smokes") or {}).items():
            if ident in seen_smoke or not s.get("thrower_steam_id"):continue
            seen_smoke.add(ident);effects.append(dict(s,type="smoke",tick=s["start_tick"]))
        for ident,p in (frame.get("projectiles") or {}).items():
            if WEAPONS.get(p.get("type"))!="fire":continue
            first,last=projectile_paths.get(ident,((frame["tick"],p),None))
            projectile_paths[ident]=(first,(frame["tick"],p))
        for ident,i in (frame.get("infernos") or {}).items():
            if i.get("fires"):ignitions.setdefault(ident,(frame["tick"],i["fires"][0]))
    # In historical exports, fire entities have no owner. Require a unique physical
    # projectile at ignition and a unique release (including the opposing team).
    launches=[e for e in (row.get("weapon_fires") or []) if WEAPONS.get(e["weapon"])=="fire" and live(e["tick"])]
    for tick,ground in ignitions.values():
        trails=[first for first,(end,p) in projectile_paths.values() if -2<=tick-end<=rate*.45
                and math.dist([p[k] for k in "xyz"],[ground[k] for k in "xyz"])<=190]
        if len(trails)!=1:continue
        first,p=trails[0]
        launch=[e for e in launches if 0<=first-e["tick"]<=rate*.4 and
                math.dist([p[k] for k in "xyz"],pose(e))<=280]
        if len(launch)==1:effects.append(dict(ground,type="fire",tick=tick,thrower_steam_id=launch[0]["shooter_steam_id"]))
    for det in sorted(effects,key=lambda e:e["tick"]):
        kind=det["type"].casefold()
        if kind in ("inferno","incendiary","molotov","inferno_startburn"):kind="fire"
        if kind not in IDS or not live(det["tick"]):continue
        matches=[e for e in events if e["shooter_steam_id"]==det["thrower_steam_id"] and WEAPONS.get(e["weapon"])==kind
                 and 0<det["tick"]-e["tick"]<=12*rate and (e["shooter_steam_id"],e["tick"]) not in used]
        if len(matches)!=1:continue
        e=matches[0];used.add((e["shooter_steam_id"],e["tick"]))
        weapon="incgrenade" if kind=="fire" and side=="CT" else IDS[kind]
        throws.append(dict(player=e["shooter_name"],team=side,round=row["round_number"],tick=e["tick"],seconds=round((e["tick"]-freeze)/rate,2),
                           weapon=weapon,stand=pose(e),angles=angles(e),target=[det[k] for k in "xyz"],flight=round((det["tick"]-e["tick"])/rate,2)))
    for kill in row.get("kills") or []:
        if kill["attacker_side"]!=side or any(kill.get(k) for k in ("is_wallbang","attacker_blind","through_smoke","is_team_kill","is_suicide")):continue
        if frames:
            nearby=[f for f in frames if live(f["tick"]) and .14*rate<=kill["tick"]-f["tick"]<=.42*rate]
            if nearby:
                frame=min(nearby,key=lambda f:abs(kill["tick"]-f["tick"]-.25*rate))
                actor=frame[side.lower()]["players"].get(kill["attacker_steam_id"])
                if actor:
                    watches.append(dict(player=kill["attacker_name"],team=side,stand=[actor[k] for k in "xyz"],angles=[actor["view_direction_x"],actor["view_direction_y"]],tick=frame["tick"]))
                    continue
        before=[e for e in events if e["shooter_steam_id"]==kill["attacker_steam_id"] and e["weapon"]==kill["weapon"]
                and .12*rate<=kill["tick"]-e["tick"]<=.45*rate]
        if before:
            e=min(before,key=lambda e:abs(kill["tick"]-e["tick"]-.25*rate))
            watches.append(dict(player=e["shooter_name"],team=side,stand=pose(e),angles=angles(e),tick=e["tick"]))
    return throws,watches

def process(key,archive,out):
    url="https://stratbase.app/demos/"+VIEWERS[key]+"/viewer"
    archive.mkdir(parents=True,exist_ok=True);out.mkdir(parents=True,exist_ok=True)
    archivefile=archive/(key+"-"+VIEWERS[key]+".sbr.zip")
    if not archivefile.exists():
        page=BeautifulSoup(fetch(url),"html.parser").find("script",attrs={"data-page":"app"})
        demo=json.loads(page.string)["props"]["demo"]
        if demo["map"]!="de_"+key:raise ValueError("Viewer map mismatch")
        rows=demo["rounds"]
        temp=archivefile.with_suffix(".tmp")
        with zipfile.ZipFile(temp,"w") as z, concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            z.writestr("source.json",json.dumps({"url":url,"demo":demo}))
            for r,body in zip(rows,pool.map(fetch,[r["round_url"] for r in rows]),strict=True):
                packet=read_round(body)
                if packet["round"]["round_number"]!=r["number"]:raise ValueError("Round mismatch")
                z.writestr(str(r["number"])+".sbr",body)
        temp.replace(archivefile)
    throws=[];watches=[]
    with zipfile.ZipFile(archivefile) as z:
        match=str(json.loads(z.read("source.json"))["demo"]["hltv_match_id"])
        names=[n for n in z.namelist() if n.endswith(".sbr")]
        for n in names:
            t,w=extract(read_round(z.read(n),tracks=True));throws.extend(t);watches.extend(w)
    data=dict(map="de_"+key,source=archivefile.name,match=match,url=url,sha256=hashlib.sha256(archivefile.read_bytes()).hexdigest(),rounds=len(names),throws=throws,watches=watches)
    (out/(archivefile.stem+".json")).write_text(json.dumps(data,separators=(",",":"),allow_nan=False),encoding="utf8")
    print(key,len(names),"rounds,",len(throws),"paired throws,",len(watches),"sightlines",flush=True)

if __name__=="__main__":
    a=argparse.ArgumentParser(description=__doc__);a.add_argument("archive",type=Path);a.add_argument("observations",type=Path);a.add_argument("maps",nargs="*")
    args=a.parse_args()
    for m in args.maps or VIEWERS:process(m,args.archive,args.observations)
