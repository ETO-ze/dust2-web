"""Fit two in-game timing priors. Runtime gets aggregate durations only.

Pass local SBR directories. Splitting by match keeps all maps of a series
together. Neither incoming map geometry nor player identities are exported.
"""
import argparse
import hashlib
import importlib
import json
import math
import statistics
import zipfile
from collections import defaultdict
from pathlib import Path

reader = importlib.import_module("learn-utility-context")


def held_out(matches):
    ordered = sorted(set(matches), key=lambda m: hashlib.sha256(f"squad-v1/{m}".encode()).digest())
    return set(ordered[:max(1, len(ordered) // 5)])


def releases(events):
    for e in events:
        side = e["shooter_side"].upper()
        item = reader.weapon(e["weapon"], side)
        if item in ("smokegrenade", "flashbang"):
            yield dict(tick=e["tick"], side=side, type="smoke" if item == "smokegrenade" else "flash",
                       thrower_steam_id=e["shooter_steam_id"],
                       **{k: e["shooter_"+k] for k in "xyz"})


def pairs(events, rate):
    """A one-to-one temporal association, not a label of deliberate support."""
    recent = {"T": [], "CT": []}
    for e in sorted(events, key=lambda a: a["tick"]):
        side, actor, at = e["side"], e["thrower_steam_id"], e["tick"]
        if not actor or side not in recent:
            continue
        previous = recent[side] = [a for a in recent[side] if at - a["tick"] <= 7 * rate]
        if e["type"] == "smoke":
            previous.append(e)
        elif e["type"] == "flash":
            for a in reversed(previous):
                if a["thrower_steam_id"] == actor or at <= a["tick"]:
                    continue
                if math.dist([a[k] for k in "xyz"], [e[k] for k in "xyz"]) * .0254 > 15:
                    continue
                previous.remove(a)
                yield side, round((at - a["tick"]) * 1000 / rate)
                break


def transfers(events, rate):
    """Interval between distinct avatar hit records. Visibility is unknown in recordings."""
    last = {}
    for e in sorted(events, key=lambda a: a["tick"]):
        actor, at = e["attacker_steam_id"], e["tick"]
        if (not actor or not e["victim_steam_id"] or e["is_friendly_fire"] or
                not e["health_damage_taken"] or e["weapon"] in ("World", "C4", "Knife")
                or reader.weapon(e["weapon"], "T") in reader.WEAPONS):
            continue
        prev = last.get(actor)
        last[actor] = e
        if prev and e["weapon"] == prev["weapon"] and e["victim_steam_id"] != prev["victim_steam_id"]:
            gap = round((at - prev["tick"]) * 1000 / rate)
            if 90 <= gap <= 650:
                yield gap


def quantiles(seq):
    if not seq:
        return None
    values = statistics.quantiles(seq, n=4, method="inclusive") if len(seq)>1 else [seq[0]]*3
    return dict(n=len(seq), qMs=[round(v) for v in values])


def collect(path):
    with zipfile.ZipFile(path) as arc:
        source = json.loads(arc.read("source.json"))
        game = source["demo"]
        ids = set()
        events = defaultdict(list)
        for file in sorted(n for n in arc.namelist() if n.endswith(".sbr")):
            packet, _ = reader.team.parse_sbr(arc.read(file))
            row, rate = packet["round"], packet["tick_rate"]
            if row["round_number"] in ids or not 0 < rate < 1024:
                raise ValueError("Invalid round in " + path.name)
            ids.add(row["round_number"])

            def live(key):
                return (e for e in row[key] if row["freeze_time_end_tick"] <= e["tick"] <= row["end_tick"])

            for side, ms in pairs(releases(live("weapon_fires")), rate):
                events[side].append(ms)
                events["support"].append(ms)
            events["transfer"].extend(transfers(live("damages"), rate))
        if not ids:
            raise ValueError("Empty archive " + path.name)
    with path.open("rb") as fp:
        digest = hashlib.file_digest(fp, "sha256").hexdigest()
    return (dict(map=game["map"], match=int(game["hltv_match_id"]), url=source["url"],
                 rounds=len(ids), sha256=digest), events)


def fit(folders):
    docs, seen = [], set()
    for folder in folders:
        for p in sorted(folder.glob("*.sbr.zip")):
            source, values = collect(p)
            key = source["match"], source["map"]
            if key in seen:
                raise ValueError("Duplicate match/map " + p.name)
            seen.add(key)
            docs.append((source, values))
    matches = {d["match"] for d, _ in docs}
    if len(matches) < 5:
        raise ValueError("Need five independent matches")
    holdout = held_out(matches)
    fit_set, test_set = defaultdict(list), defaultdict(list)
    for doc, values in docs:
        doc["holdout"] = doc["match"] in holdout
        for key, sample in values.items():
            (test_set if doc["holdout"] else fit_set)[key].extend(sample)
    profile, evaluation = {}, {}
    for key in ("support", "T", "CT", "transfer"):
        observed, test = quantiles(fit_set[key]), quantiles(test_set[key])
        if not observed or observed["n"] < 30 or not test or test["n"] < 8:
            if key in ("T", "CT"):
                evaluation[key] = dict(train=observed, holdout=test, fallback="support")
                continue
            raise ValueError("Insufficient evidence for " + key)
        profile[key] = observed
        evaluation[key] = dict(**test, medianDifferenceMs=abs(test["qMs"][1]-observed["qMs"][1]))
    summary = dict(recordings=len(docs), matches=len(matches), rounds=sum(d["rounds"] for d, _ in docs),
                   withheld=len(holdout), withheldRounds=sum(d["rounds"] for d, _ in docs if d["holdout"]))
    return {"version": 1, **profile}, dict(**summary, test=evaluation, files=[s for s, _ in docs])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("audit", type=Path)
    parser.add_argument("data", type=Path, nargs="+")
    args = parser.parse_args()
    profile, audit = fit(args.data)
    for dest, data in ((args.output, profile), (args.audit, audit)):
        dest.write_text(json.dumps(data, indent=2)+"\n", encoding="utf8")
    print(profile, {k: v for k, v in audit.items() if k != "files"})
