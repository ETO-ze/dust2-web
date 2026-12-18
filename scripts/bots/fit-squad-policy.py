"""Fit game-only, teammate-visible cues from existing, registered recordings.

Offline only. One row is one game round, with every fifth round reserved for
evaluation. The service receives aggregate coefficients, never replay frames.
"""
import argparse
import gzip
import hashlib
import importlib
import json
import math
from pathlib import Path
from collections import Counter, defaultdict
from statistics import median
import zipfile

import numpy as np

samples = importlib.import_module("learn-utility-context")
ROOT = Path(__file__).resolve().parents[2]
FIELDS = ["close", "near", "running", "advancing", "recentSmoke",
          "otherSupport", "recentLoss", "remaining", "planted"]


# Only this specific repack was compared with the registered observations.
# Match 2398108, 20 rounds, identical map, releases and watches. Do not
# accept arbitrary archives with the same name or similar metadata.
REPACKS = {
    ("de_cache", "cache-jkq50siz0t.sbr.zip",
     "56e2b36c4e3cad7217ce771329a9d0c7a2e2b8e2f835006127c43f7f79682e56"):
    "235b4b6f88a9d7792ad876bdbd7daab09765f0f8de6100b9058370edff49f161"
}
NATIVE_MATCHES = {2394898, 2394978, 2393243, 2389666}


def viewer_data(path, key, matches, registered=None):
    with path.open("rb") as fp:
        actual = hashlib.file_digest(fp, "sha256").hexdigest()
    if registered and actual not in (registered, REPACKS.get((key, path.name, registered))):
        raise ValueError("Incorrect recording for " + key)
    with zipfile.ZipFile(path) as archive:
        src = json.loads(archive.read("source.json"))
        demo = src["demo"]
        match = int(demo["hltv_match_id"])
        if key != demo["map"] or (not registered and match in matches):
            raise ValueError("Wrong map or overlapping evaluation for " + path.name)
        if registered:
            matches.add(match)
        entries = [f for f in archive.namelist() if f.endswith(".sbr")]
        rows = [samples.from_viewer(*samples.team.parse_sbr(archive.read(f)))
                for f in sorted(entries, key=lambda f: int(Path(f).stem))]
        report = dict(url=src["url"], match=match, map=key, rounds=len(rows), sha256=actual)
        if registered and actual != registered:
            report["registeredSha256"] = registered
        return report, rows


def recordings(lab, archives, matches, sources):
    registered = samples.read(ROOT / "server/data/vitality-plays.json")["maps"]
    catalog = samples.read(lab / "catalog.json")
    by_source = defaultdict(dict)
    for item in sorted(catalog, key=lambda v: v["step"]):
        by_source[item["sha256"]].setdefault(item["number"], item)
    seen = set()
    for key, book in registered.items():
        if not key.startswith("de_"):
            continue
        for source in book["sources"]:
            digest, name = source["sha256"], source["source"]
            if digest in seen:
                continue
            seen.add(digest)
            if digest in by_source:
                for n, entry in sorted(by_source[digest].items()):
                    if entry["map"] != key or entry["source"] != name:
                        raise ValueError("Map/source mismatch for " + name)
                    file = lab / "rounds" / (entry["key"] + ".json.gz")
                    with gzip.open(file, "rt", encoding="utf-8") as fp:
                        row = json.load(fp)
                    if row["map"] != key or row["number"] != n or row["step"] != entry["step"]:
                        raise ValueError("Unaligned game data for " + name)
                    yield key, digest, samples.from_native(row)
            else:
                info, rows = viewer_data(archives / name, key, matches, digest)
                if len(rows) != source["rounds"]:
                    raise ValueError("Unexpected number of viewer rounds")
                sources.append(info)
                for row in rows:
                    yield key, digest, row


def state(r, tick, name):
    # No enemy positions, targets, outcome labels or absolute round time.
    team, _ = r.sample(tick)
    old, _ = r.sample(tick-round(.375*r.rate))
    p = team.get(name)
    if p is None or name not in old:
        return None
    close = near = running = advancing = 0
    for who, q in team.items():
        if who == name or abs(q[1]-p[1]) > 3:
            continue
        dist = samples.flat(q, p)
        close += dist <= 5
        near += dist <= 12
        if who not in old or dist > 18:
            continue
        speed = samples.flat(q, old[who]) / .375
        running += speed > 3.2
        advancing += samples.flat(old[who], p) + .4 < dist
    recent = [w for t, who, w in r.releases
              if who != name and 0 < tick-t <= 4*r.rate and w in samples.WEAPONS]
    return [close/4, near/4, running/4, advancing/4,
            int("smokegrenade" in recent), int(any(w != "smokegrenade" for w in recent)),
            int(any(0 < tick-t <= 4*r.rate for t, _ in r.deaths)),
            (len(team)-1)/4, int(bool(r.plant and r.plant > 0 and tick >= r.plant))]


def paired(r):
    # Pair a release with the same player earlier in the same area. The earlier
    # choice is a proxy for holding, since recordings do not prove possession.
    for tick, name, weapon in r.releases:
        if weapon not in samples.WEAPONS or not r.start <= tick <= r.end:
            continue
        p = r.sample(tick)[0].get(name)
        if not p:
            continue
        control = samples.hold_for(r, tick, name, p)
        if control is None:
            continue
        a, b = state(r, tick, name), state(r, control, name)
        if a and b:
            yield ("fire" if weapon in ("incgrenade", "molotov") else weapon), a, b


def spacing(r):
    # Sample moving, same-floor pairs once per second. This guides teammate
    # spacing only. Physics, visibility and room rules still decide each step.
    for t in range(r.start + r.rate, r.end, r.rate):
        friends = r.sample(t)[0]
        prev = r.sample(t-round(.5*r.rate))[0]
        for k, p in friends.items():
            if k not in prev or not 1.5 < samples.flat(p, prev[k]) < 3.65:
                continue
            distances = [samples.flat(p, q) for who, q in friends.items()
                         if who != k and abs(p[1]-q[1]) < 2.5]
            if distances and 1 <= min(distances) <= 14:
                yield min(distances)


def fit(train):
    # Regularised pairwise logistic ranking. No clock feature and no
    # per-map fitting of tiny buckets. The score is a weak ranking prior.
    x = np.array([a for a, _ in train], dtype=float)
    y = np.array([b for _, b in train], dtype=float)
    diff = x-y
    w = np.zeros(len(FIELDS))
    for _ in range(14):
        p = 1 / (1 + np.exp(-diff @ w))
        grad = diff.T @ (p-1) + 5*w
        hess = (diff.T * (p*(1-p))) @ diff + 5*np.eye(len(w))
        step = np.linalg.solve(hess, grad)
        w -= step
        if np.linalg.norm(step) < 1e-8:
            break
    return w, float(np.mean(.5*(x+y) @ w))


def assess(weights, test):
    outcomes = np.array([(np.array(a)-b) @ weights for a, b in test])
    return dict(pairs=len(test), tie=int(sum(abs(outcomes) <= 1e-8)),
                rank=round(float(np.mean((outcomes > 1e-8) + .5*(abs(outcomes) <= 1e-8))), 4),
                logLoss=round(float(np.logaddexp(0, -outcomes).mean()), 4))


def run(args):
    train, test, gaps = defaultdict(list), defaultdict(list), defaultdict(list)
    audit, unique, observed = defaultdict(Counter), set(), Counter()
    matches, sources = set(NATIVE_MATCHES), []
    for key, digest, r in recordings(args.lab, args.viewers, matches, sources):
        stamp = digest, r.number
        if stamp in unique:
            raise ValueError("Duplicated round")
        unique.add(stamp)
        holdout = r.number % 5 == 0
        audit[key]["holdout" if holdout else "train"] += 1
        if not holdout:
            gaps[key, r.side].extend(spacing(r))
        for tick, name, weapon in r.releases:
            if weapon in samples.WEAPONS and r.start <= tick <= r.end:
                observed[weapon] += 1
        for group, a, b in paired(r):
            (test if holdout else train)[group].append((a, b))
            audit[key]["holdoutPairs" if holdout else "trainPairs"] += 1
    external, independent, seen = defaultdict(list), [], set()
    if args.external:
        for archive in sorted(args.external.glob("*.sbr.zip")):
            key = "de_" + archive.name.split("-")[0]
            if key not in audit:
                raise ValueError("Missing profile for " + key)
            info, rows = viewer_data(archive, key, matches)
            stamp = key, info["match"]
            if stamp in seen:
                raise ValueError("Reused external map " + key)
            seen.add(stamp)
            independent.append(info)
            for r in rows:
                for group, a, b in paired(r):
                    external[group].append((a, b))
        if not independent:
            raise ValueError("No external replays")
    maps, models, checks = {}, {}, {}
    for key in sorted(audit):
        book = samples.read(ROOT / ("server/data/team-rounds/" + key + ".json"))
        maps[key] = dict(source=book["source"], nav=book["nav"], spacing={})
        for side in ("CT", "T"):
            data = gaps[key, side]
            if len(data) >= 30:
                maps[key]["spacing"][side] = round(median(data), 2)
                audit[key][side+"Distances"] = len(data)
    for group in sorted(train):
        if len(train[group]) < 40 or len(test[group]) < 12:
            continue
        w, bias = fit(train[group])
        result = assess(w, test[group])
        checks[group] = dict(training=len(train[group]), **result)
        if external[group]:
            checks[group]["external"] = assess(w, external[group])
        # Include only groups whose held-out ranking and log loss beat an
        # indifferent model. Never refit with these evaluation rounds.
        if result["rank"] > .51 and result["logLoss"] < math.log(2):
            models[group] = dict(w=w.round(5).tolist(), center=round(bias, 5))
    if len(maps) != 9 or not models:
        raise ValueError("Insufficient data, refusing to replace the current policy")
    policy = dict(version=1, fields=FIELDS, maps=maps, models=models)
    report = dict(rounds=len(unique), recordings=len({r[0] for r in unique}), releases=observed,
                  byMap=audit, evaluation=checks, retained=list(models),
                  archiveChecks=sources, independent=independent)
    samples.save(args.output, policy)
    samples.save(args.report, report)
    print(json.dumps({k:v for k,v in report.items() if k not in ("byMap","archiveChecks","independent")}))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for key in ("lab", "viewers", "output", "report"):
        parser.add_argument(key, type=Path)
    parser.add_argument("--external", type=Path, help="Optional out-of-match validation set")
    run(parser.parse_args())
