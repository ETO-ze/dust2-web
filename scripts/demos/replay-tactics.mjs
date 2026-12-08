const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b),
    mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// A recorded view is a direction, not a target. Fit it to eye/chest height on a
// walkable NAV area, then check the map's actual sight collision before accepting it.
export function fitWatchLane(origin, direction, nodes, clearSight) {
  const candidates = [];
  for (const node of nodes) {
    const dx = node.x - origin.x,
      dz = node.z - origin.z,
      range = Math.hypot(dx, dz);
    if (range < 4 || range > 40) continue;
    const horizontal = Math.hypot(direction.x, direction.z);
    if (horizontal < 0.01) continue;
    const along = (dx * direction.x + dz * direction.z) / horizontal;
    const lateral = Math.abs(dx * direction.z - dz * direction.x) / horizontal;
    if (along <= 0 || lateral > Math.min(2.3, 0.25 + along * 0.13)) continue;
    const idealY = origin.y + (along * direction.y) / horizontal;
    const y = Math.max(node.y + 1.12, Math.min(node.y + 1.62, idealY));
    const miss = Math.abs(idealY - y);
    if (miss > Math.min(1.25, 0.17 + along * 0.075)) continue;
    const point = { x: node.x, y, z: node.z };
    const angular = Math.hypot(lateral, miss) / along;
    candidates.push({ point, node: node.id, score: angular + 0.00055 * Math.abs(range - 15) });
  }
  candidates.sort((a, b) => a.score - b.score);
  return candidates.find((candidate) => clearSight(origin, candidate.point)) || null;
}

// Measure observed cooperation inside an individual round. Count each round once per
// side/site so a single unusually busy round cannot dominate the timing estimate.
export function supportWindows(replays, sites, toWorld) {
  const windows = new Map();
  for (const replay of replays) {
    const smokes = replay.throws.filter((t) => t.weapon === 'smokegrenade');
    for (const flash of replay.throws.filter((t) => t.weapon === 'flashbang')) {
      const target = toWorld(flash.target);
      const site = gap(target, sites.A) <= gap(target, sites.B) ? 'A' : 'B';
      if (gap(target, sites[site]) > 26) continue;
      const flashAt = flash.seconds + flash.flight;
      let best = null;
      for (const smoke of smokes) {
        if (smoke.team !== flash.team || smoke.round !== flash.round || smoke.player === flash.player)
          continue;
        const delay = flashAt - smoke.seconds - smoke.flight,
          cover = toWorld(smoke.target);
        const coverSite = gap(cover, sites.A) <= gap(cover, sites.B) ? 'A' : 'B';
        if (coverSite !== site || gap(cover, target) > 20 || delay < 0 || delay > 7) continue;
        if (best === null || delay < best) best = delay;
      }
      if (best === null) continue;
      const key = flash.team + '/' + site;
      if (!windows.has(key)) windows.set(key, new Map());
      const rounds = windows.get(key),
        round = replay.sha256 + '/' + flash.round;
      if (!rounds.has(round)) rounds.set(round, []);
      rounds.get(round).push(best);
    }
  }
  return Object.fromEntries(
    [...windows].flatMap(([key, rounds]) => {
      const samples = [...rounds.values()].map(median);
      return samples.length < 3
        ? []
        : [[key, { rounds: samples.length, delayMs: Math.round(median(samples) * 1000) }]];
    })
  );
}
