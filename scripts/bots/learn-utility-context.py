"""Learn in-game throw/hold context from registered Vitality match recordings.

Run from the repository root. Nothing in the runtime artifact is keyed by a clock.
Replay-only observations and citations go into a separate audit artifact.
"""
import argparse
import bisect
import collections
import gzip
import hashlib
import importlib
import json
import math
import zipfile
from pathlib import Path

from replay_reader import point
team = importlib.import_module("build-team-rounds")
FEATURES = ("near", "ahead", "moving", "planted")
WEAPONS = {"hegrenade", "flashbang", "smokegrenade", "incgrenade", "molotov"}
FIRE_EVENTS = {"fire", "molotov", "incendiary", "incgrenade", "incendiarygrenade"}
ALIASES = {"flash": "flashbang", "he": "hegrenade", "smoke": "smokegrenade"}

def read(path):
    return json.loads(path.read_bytes())

def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf8")
    tmp.replace(path)

def flat(a, b):
    return math.hypot(a[0]-b[0], a[2]-b[2])

def count_band(n):
    return "2+" if n >= 2 else str(n)

def context(actor, allies, target, planted):
    """Features at decision time. Allies excludes self. Target is the candidate effect."""
    return {
        "near": count_band(sum(flat(actor, p) <= 12 and abs(actor[1]-p[1]) <= 3 for p in allies.values())),
        "ahead": count_band(sum(flat(target, p) <= 18 and abs(target[1]-p[1]) <= 4
                                and flat(actor, target) - flat(p, target) >= 2 for p in allies.values())),
        "planted": str(int(planted))
    }

def weapon(raw, side):
    name = team.weapon(raw)
    if name in FIRE_EVENTS:
        return "incgrenade" if side == "CT" else "molotov"
    return ALIASES.get(name, name)

class Round:
    def __init__(self, number, start, end, rate, side, frames, plant, releases, deaths):
        self.number, self.start, self.end, self.rate, self.side = number, start, end, rate, side
        self.frames, self.ticks = frames, sorted(frames)
        self.plant, self.releases, self.deaths = plant, sorted(releases), deaths

    def sample(self, tick):
        i = bisect.bisect_right(self.ticks, tick) - 1
        if i < 0 or tick-self.ticks[i] > self.rate*.29 or tick > self.end:
            return {}, {}
        return self.frames[self.ticks[i]]

def from_native(row):
    side = next(t["side"] for i, t in row["players"].items() if row["roster"][int(i)]["pro"])
    step, rate, start = row["step"], row["rate"], row["first"]
    frames = {}
    for i, v in row["players"].items():
        roster = row["roster"][int(i)]
        for k in range(0, len(v["frames"]), max(1, round(rate/8/step))):
            tick = start + k*step
            snap = frames.setdefault(tick, ({}, {}))
            f = v["frames"][k]
            if f and f[5] > 0:
                snap[not roster["pro"]][roster["name"]] = f[:3]
    releases, deaths, plant = [], [], None
    for tick, kind, who, detail, *rest in row["events"]:
        if kind == "plant":
            plant = tick
        if kind == "throw" and 0 <= who < len(row["roster"]) and row["roster"][who]["pro"]:
            releases.append((tick, row["roster"][who]["name"], weapon(detail, side)))
        if kind == "kill" and rest and 0 <= rest[0] < len(row["roster"]) and row["roster"][rest[0]]["pro"]:
            deaths.append((tick, row["roster"][rest[0]]["name"]))
    return Round(row["number"], start, row["last"], rate, side, frames, plant, releases, deaths)

def from_viewer(packet, tail):
    r = packet["round"]
    side = next(s for s in ("ct","t") if "vitality" in r[s+"_team"].lower())
    rate, start, end = packet["tick_rate"], r["freeze_time_end_tick"], r["end_tick"]
    names, releases, deaths = {}, [], []
    for e in r["weapon_fires"]:
        if e["shooter_side"].lower() != side: continue
        names[str(e["shooter_steam_id"])] = e["shooter_name"]
        gun = weapon(e["weapon"], side.upper())
        if gun in WEAPONS or gun in ("decoygrenade", "decoy"):
            releases.append((e["tick"], e["shooter_name"], gun))
    for e in r["kills"]:
        for key in ("attacker", "victim"):
            names[str(e[key+"_steam_id"])] = e[key+"_name"]
        if e["victim_side"].lower() == side:
            deaths.append((e["tick"], e["victim_name"]))
    frames = {}
    for tick, actors, _ in team.round_samples(packet, tail):
        if not start <= tick <= end: continue
        frame = frames[tick] = ({}, {})
        for bank in ("ct", "t"):
            for who, a in actors[bank].items():
                if a.get("health",0) > 0 and all(k in a for k in "xyz"):
                    frame[bank!=side][names.get(str(who),str(who))] = point(a["x"], a["y"], a["z"])
    return Round(r["round_number"], start, end, rate, side.upper(), frames, r.get("bomb_plant_tick"), releases, deaths)

def hold_for(r, tick, name, actor):
    """Matched opportunity near the same stand; later use infers rather than proves inventory."""
    own = [at for at, who, _ in r.releases if who == name]
    # Earlier than the entire outcome window; don't label an ongoing release or immediate re-throw as a hold.
    for delay in (5, 7, 9, 6, 8, 10):
        earlier = tick - round(delay*r.rate)
        if earlier < r.start or any(abs(earlier-at) < 1.5*r.rate for at in own): continue
        allies, _ = r.sample(earlier)
        candidate = allies.get(name)
        if candidate and flat(candidate,actor) <= 6 and abs(candidate[1]-actor[1]) <= 1.6:
            return earlier

def situation(r, at, name, target, effects):
    players, enemies = r.sample(at)
    if name not in players: return None
    mates = {who: p for who,p in players.items() if who != name}
    features = context(players[name], mates, target, r.plant is not None and r.plant > 0 and at >= r.plant)
    prev_tick = at - round(.375*r.rate)
    idx = bisect.bisect_right(r.ticks, at)-1
    prev_idx = bisect.bisect_right(r.ticks, prev_tick)-1
    previous = r.sample(prev_tick)[0]
    moving = 0
    if idx >= 0 and prev_idx >= 0 and r.ticks[idx] > r.ticks[prev_idx]:
        dt = (r.ticks[idx]-r.ticks[prev_idx])/r.rate
        for who,p in mates.items():
            d = flat(target,p)
            if who not in previous or not 0 < d <= 24 or abs(p[1]-target[1]) > 4: continue
            old = previous[who]
            projection = ((p[0]-old[0])*(target[0]-p[0]) + (p[2]-old[2])*(target[2]-p[2]))/(dt*d)
            moving += int(projection >= 1)
    features["moving"] = count_band(moving)
    # Observer-only descriptions, never included in the runtime table.
    opposition = count_band(sum(flat(p,target) <= 14 and abs(p[1]-target[1]) <= 3 for p in enemies.values()))
    recent_loss = False
    for tick, fallen in r.deaths:
        if 0 < at-tick <= 6*r.rate:
            p = r.sample(tick-round(.2*r.rate))[0].get(fallen)
            if p and flat(p,target) <= 16 and abs(p[1]-target[1]) <= 4:
                recent_loss = True
    end = at+round(4*r.rate)
    if end > r.end:
        return features, dict(defendersNear=opposition, recentLoss=recent_loss), None
    future = r.sample(end)[0]
    advanced = any(who in future and flat(p,target) - flat(future[who],target) >= 2.5
                   and flat(future[who],target) <= 20 and abs(future[who][1]-target[1]) <= 4
                   for who,p in mates.items())
    chain = any(at < t <= end and who != name and flat(q,target) <= 15 and abs(q[1]-target[1]) <= 6
                for t,who,q in effects)
    return features, dict(defendersNear=opposition, recentLoss=recent_loss), dict(advance=advanced, followThrow=chain)

def extract_pairs(r, obs):
    effects = [(g["tick"],g["player"],point(*g["target"])) for g in obs if g["team"]==r.side]
    by_player = collections.defaultdict(list)
    for t, name, gun in r.releases:
        by_player[name,gun].append(t)
    output = []
    used = set()
    for g in obs:
        tick, name, gun = g["tick"], g["player"], g["weapon"]
        if gun not in WEAPONS or g["team"] != r.side or not r.start <= tick <= r.end: continue
        candidates = [x for x in by_player[name,gun] if abs(x-tick) <= round(.11*r.rate)]
        if len(candidates) != 1 or (name,candidates[0]) in used: continue
        used.add((name,candidates[0]))
        actor = r.sample(tick)[0].get(name)
        # Validate release location in both recordings, preventing map/axis/time mismatches.
        if actor is None or math.dist(actor, point(*g["stand"])) > 2: continue
        earlier = hold_for(r, tick, name, actor)
        if earlier is None: continue
        target = point(*g["target"])
        pos, neg = situation(r, tick, name, target, effects), situation(r, earlier, name, target, effects)
        if pos and neg:
            output.append(dict(number=r.number, player=name, tick=tick, holdTick=earlier, group=r.side+"/"+gun,
                               positive=pos, negative=neg))
    return output

def counts(pairs):
    groups = {}
    for p in pairs:
        row = groups.setdefault(p["group"], dict(nThrow=0,nHold=0,features={name:{} for name in FEATURES}))
        for i, label in enumerate(("positive","negative")):
            row[("nThrow","nHold")[i]] += 1
            for feature, bucket in p[label][0].items():
                row["features"][feature].setdefault(bucket,[0,0])[i] += 1
    return groups

def assess(groups, samples):
    better = tied = worse = unsupported = 0
    for p in samples:
        row = groups.get(p["group"])
        if not row or row["nThrow"] < 6:
            unsupported += 1
            continue
        scores=[]
        for label in ("positive","negative"):
            score=0.
            for feature,bucket in p[label][0].items():
                yes,no = row["features"][feature].get(bucket,[0,0])
                if yes+no >= 3: score += math.log((yes+1)/(no+1))
            scores.append(score)
        diff = scores[0]-scores[1]
        if diff > 1e-9: better += 1
        elif diff < -1e-9: worse += 1
        else: tied += 1
    return dict(better=better,tied=tied,worse=worse,unsupported=unsupported)

def describe(samples):
    rows = {}
    for p in samples:
        for label in ("positive","negative"):
            features, audit, after = p[label]
            key = "/".join((p["group"],label,audit["defendersNear"]))
            row = rows.setdefault(key,dict(count=0,nearbyFriendlyLoss=0,withFollowup=0,advance=0,followThrow=0))
            row["count"] += 1
            row["nearbyFriendlyLoss"] += int(audit["recentLoss"])
            if after:
                row["withFollowup"] += 1
                row["advance"] += int(after["advance"])
                row["followThrow"] += int(after["followThrow"])
    return rows

def external_assessment(directory, runtime, audit):
    viewer = importlib.import_module("fetch-viewer-rounds")
    for path in sorted(directory.glob("*.sbr.zip")):
        with zipfile.ZipFile(path) as z:
            meta = json.loads(z.read("source.json"))
            map_id = meta["demo"]["map"]
            if map_id not in runtime["maps"]: continue
            match = str(meta["demo"]["hltv_match_id"])
            report = audit["maps"][map_id]
            if any(s["match"] == match for s in report["sources"].values()):
                raise ValueError("External game overlaps training: "+path.name)
            samples, observed, rounds = [], 0, []
            for f in sorted((n for n in z.namelist() if n.endswith(".sbr")),key=lambda n:int(Path(n).stem)):
                packet, tail = team.parse_sbr(z.read(f))
                if packet.get("format_version")==4:
                    packet["tracked_effects"] = viewer.effect_tracks(packet,tail)
                obs, _ = viewer.extract(packet)
                r = from_viewer(packet,tail)
                samples.extend(extract_pairs(r,obs))
                observed += len(obs)
                rounds.append(r.number)
        with path.open("rb") as fp: digest = hashlib.file_digest(fp,"sha256").hexdigest()
        external = report.setdefault("external",{})
        if any(v["match"]==match for v in external.values()): raise ValueError("Duplicate external game")
        external[digest] = dict(match=match, url=meta["url"], file=path.name, rounds=rounds, observed=observed,
                                pairs=len(samples), ranking=assess(runtime["maps"][map_id]["groups"],samples),
                                observedContext=describe(samples))
        print("external",map_id,match,len(rounds),len(samples),flush=True)

def build(pool, lab, observations, viewers, dest, audit_path, external=None):
    runtime, audit = {"version":1,"maps":{}}, {"version":1,"maps":{}}
    catalog = read(lab/"catalog.json")
    links = {x["sha256"]:x for x in read(viewers/"sources.json")}
    tactical = read(Path("server/data/vitality-plays.json"))["maps"]
    for m in read(pool/"catalog.json")["maps"]:
        map_id = m["id"]
        source = read(pool/map_id/"compiled/map.json")["sourceSha256"]
        nav = read(pool/map_id/"navigation-audit.json")["navigationSha256"]
        index = {}
        for entry in catalog:
            key = entry["sha256"], entry["number"]
            if entry["map"] == map_id and (key not in index or entry["step"] < index[key]["step"]):
                index[key] = entry
        all_pairs, sources = [], {}
        for source_info in tactical[map_id]["sources"]:
            name, digest = source_info["source"], source_info["sha256"]
            obs = read(observations/(Path(name).stem+".json"))
            if obs["map"] != map_id or obs["sha256"] != digest: raise ValueError("Wrong observation file: "+name)
            by_number = collections.defaultdict(list)
            for g in obs["throws"]: by_number[g["round"]].append(g)
            parsed = [v for (sha,_),v in index.items() if sha == digest]
            link = links.get(digest, {})
            match = str(obs.get("match") or link.get("match") or ("2389666" if name.startswith("sample-2026-02-09") else ""))
            src = sources[digest] = dict(file=name, match=match, url=obs.get("url") or link.get("source") or
                                          ("https://www.hltv.org/matches/"+match if match else ""), rounds=[], observed=0, paired=0)
            def include(r):
                src["rounds"].append(r.number)
                src["observed"] += len(by_number[r.number])
                samples = extract_pairs(r, by_number[r.number])
                for s in samples: s["sha256"] = digest
                all_pairs.extend(samples)
                src["paired"] += len(samples)
            if parsed:
                for v in sorted(parsed,key=lambda item:item["number"]):
                    with gzip.open(lab/"rounds"/(v["key"]+".json.gz"),"rt",encoding="utf8") as fp:
                        include(from_native(json.load(fp)))
            elif name.endswith(".sbr.zip"):
                archive = viewers/name
                with archive.open("rb") as fp:
                    if hashlib.file_digest(fp,"sha256").hexdigest() != digest: raise ValueError("Wrong viewer archive: "+name)
                with zipfile.ZipFile(archive) as z:
                    for f in sorted((f for f in z.namelist() if f.endswith(".sbr")),key=lambda f:int(Path(f).stem)):
                        packet, tail = team.parse_sbr(z.read(f))
                        include(from_viewer(packet,tail))
            else: raise ValueError("Missing source recording: "+name)
        # Exclude duplicate representations of the same match/map. Prefer higher-frequency native rounds.
        seen = set()
        for sha,v in list(sources.items()):
            if not v["match"]: raise ValueError("Missing match identity: "+v["file"])
            if v["match"] in seen: raise ValueError("Duplicate match representation: "+v["file"])
            seen.add(v["match"])
        fitted = [p for p in all_pairs if p["number"]%5]
        held = [p for p in all_pairs if not p["number"]%5]
        groups = counts(fitted)
        if not fitted or not held: raise ValueError("Insufficient round splits for "+map_id)
        runtime["maps"][map_id] = dict(source=source,nav=nav,groups=groups)
        transfer = {}
        if len(sources) > 1:
            for sha in sources:
                transfer[sha] = assess(counts([p for p in all_pairs if p["sha256"]!=sha]),
                                       [p for p in all_pairs if p["sha256"]==sha])
        examples = []
        for group in groups:
            for label in ("advance", "followThrow"):
                sample = next((p for p in held if p["group"]==group and p["positive"][2] and p["negative"][2]
                               and p["positive"][2][label] and not p["negative"][2][label]), None)
                if sample and sample not in examples: examples.append(sample)
        audit["maps"][map_id] = dict(sources=sources, fitPairs=len(fitted),heldPairs=len(held),
                                     heldRoundRanking=assess(groups,held), heldRecordingRanking=transfer,
                                     observedContext=describe(all_pairs),examples=examples)
        print(map_id,len(fitted),len(held),len(groups),flush=True)
    if external: external_assessment(external,runtime,audit)
    save(dest,runtime)
    save(audit_path,audit)

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    for key in ("pool","lab","observations","viewers","output","audit"): ap.add_argument(key,type=Path)
    ap.add_argument("--external",type=Path)
    a = ap.parse_args()
    build(a.pool,a.lab,a.observations,a.viewers,a.output,a.audit,a.external)
