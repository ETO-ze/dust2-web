import test from 'node:test';
import assert from 'node:assert/strict';
import { readEntry, lobbyURL, matchURL, sceneMode } from '../scripts/maps/mode-ui/portal-state.js';
import { fitWatchLane, supportWindows } from '../scripts/demos/replay-tactics.mjs';
import { demoSupportWindow, demoWatchPoint } from '../server/demo-plays.js';
import { MapPerception } from '../server/map-ai.js';
import evidence from '../server/data/vitality-plays.json' with { type: 'json' };
import { BotUtilityTimeline } from '../server/bot-utility-timeline.js';

test('old room invites require confirmation, directory joins consume explicit intent and the engine stays private', () => {
  const host = 'https://test.invalid',
    shared = matchURL(host, 'de_mirage', 'quality', 'ROOM42');
  assert.equal(shared.pathname, '/');
  assert.equal(shared.searchParams.get('mode'),'quality');
  assert.deepEqual(readEntry(new URL('/perf/quality/play/de_mirage/?room=ROOM42',host)),readEntry(shared));
  assert.equal(readEntry(shared).autoJoin, false);
  const directory = new URL(shared);
  directory.searchParams.set('matchMode', 'deathmatch');
  directory.searchParams.set('join', '1');
  const picked = readEntry(directory);
  assert.equal(picked.autoJoin, true);
  assert.equal(picked.match, 'deathmatch');
  const home = lobbyURL(host, { ...picked, tab: 'rooms' });
  assert.equal(home.searchParams.get('join'), null);
  assert.equal(home.searchParams.get('engine'), null);
  assert.equal(readEntry(home).code, 'ROOM42');
  assert.equal(readEntry(home).tab, 'rooms');
  assert.equal(sceneMode({ qualityURL: null }, picked.mode), 'performance');
  assert.equal(sceneMode({ qualityURL: shared.pathname }, picked.mode), 'quality');
});

test('pre-contact views fit a visible walkable lane at character height and skip a wall or stacked floor', () => {
  const from = { x: 0, y: 1.5, z: 0 },
    axis = { x: 0, y: 0, z: -1 };
  const nodes = [
    { id: 1, x: 0, y: 0, z: -8 },
    { id: 2, x: 0, y: 6, z: -10 },
    { id: 3, x: 0.4, y: 0, z: -12 },
    { id: 4, x: 8, y: 0, z: -4 },
  ];
  const view = fitWatchLane(from, axis, nodes, (_, p) => p.z !== -8);
  assert.equal(view.node, 3);
  assert.equal(view.point.y, 1.5);
  assert.equal(
    fitWatchLane(from, axis, nodes, () => false),
    null
  );
});

test('support timings count rounds once and distinguish teammates, sites and sides', () => {
  const site = { A: { x: 0, y: 0, z: 0 }, B: { x: 80, y: 0, z: 0 } },
    events = [];
  for (let r = 1; r <= 3; r++) {
    const smoke = {
      round: r,
      team: 'T',
      player: 'A',
      weapon: 'smokegrenade',
      seconds: 2,
      flight: 2,
      target: [0, 0, 0],
    };
    const flash = { ...smoke, player: 'B', weapon: 'flashbang', seconds: 4 + r, flight: 1 };
    events.push(
      smoke,
      flash,
      { ...flash },
      { ...flash, team: 'CT' },
      { ...flash, player: 'A', seconds: 10 },
      { ...flash, target: [80, 0, 0] }
    );
  }
  const build = (throws) =>
    supportWindows([{ sha256: 'sample', throws }], site, ([x, y, z]) => ({ x, y, z }));
  assert.deepEqual(build(events), { 'T/A': { rounds: 3, delayMs: 3000 } });
  assert.deepEqual(build(events.filter((e) => e.round !== 3)), {});
});

test('a matching replay window uses the actual effect of another teammate and expires', () => {
  let now = 5000;
  const pool = evidence.maps.de_mirage,
    timeline = new BotUtilityTimeline(() => now);
  const room = {
    clock: () => now,
    privateMap: { mapId: 'de_mirage', mapSignature: pool.signature },
    round: { phase: 'live' },
    bomb: { state: 'carried' },
    botUtilityTimeline: timeline,
  };
  const p = {
    id: 'bot',
    team: 'T',
    x: 0,
    y: 0,
    z: 0,
    inventory: { flashbang: { ammo: 1 } },
    botAI: { site: 'A', lane: 1 },
  };
  const item = {
    weapon: 'smokegrenade',
    ownerId: 'mate',
    team: 'T',
    site: 'A',
    lane: 1,
    origin: { x: 5, y: 0, z: 0 },
    expiresAt: 30000,
    effectAt: null,
  };
  timeline.items.set('smoke', item);
  assert.equal(demoSupportWindow(room, p, 'A'), null);
  item.effectAt = now;
  const cue = demoSupportWindow(room, p, 'A');
  assert.equal(cue.due, now + pool.support['T/A'].delayMs);
  item.ownerId = p.id;
  assert.equal(demoSupportWindow(room, p, 'A'), null);
  item.ownerId = 'mate';
  assert.equal(demoSupportWindow(room, { ...p, team: 'CT' }, 'A'), null);
  room.bomb.state = 'planted';
  assert.equal(demoSupportWindow(room, p, 'A'), null);
  room.bomb.state = 'carried';
  now = cue.due + 2000;
  assert.equal(demoSupportWindow(room, p, 'A'), null);
});

test('NPC sight accepts a visible head above cover and loses contact behind smoke', () => {
  let smoky = false;
  const eyes = new MapPerception({
    clock: () => 5000,
    clearSight: (_, p) => p.y > 1.4,
    smokeBlocked: () => smoky,
  });
  const observer = { id: 1, team: 'CT', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, alive: true },
    other = { id: 2, team: 'T', x: 0, y: 0, z: -12, alive: true };
  assert.equal(eyes.observe(observer, other, { publish: false }).point.y, 1.62);
  smoky = true;
  assert.equal(eyes.observe(observer, other, { publish: false }), null);
  smoky = false;
  assert.equal(eyes.observe(observer, { ...other, crouch: true }, { publish: false }), null);
});

test('a previously selected replay view is dropped immediately when its sightline closes', () => {
  const data = evidence.maps.de_mirage,
    w = data.watches[0];
  const p = { ...w.stand, id: 'watch', team: w.team, lifeId: 1 };
  let clear = true;
  const room = {
    privateMap: { mapId: 'de_mirage', mapSignature: data.signature },
    clock: () => 1000,
    visibleToBot: () => clear,
  };
  const heading = Math.atan2(p.x - w.target.x, p.z - w.target.z);
  assert(demoWatchPoint(room, p, heading));
  clear = false;
  assert.equal(demoWatchPoint(room, p, heading), null);
});
