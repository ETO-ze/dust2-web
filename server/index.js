import {FEEL_REVISION} from '../shared/classic-feel.js';
import {joinSettings, welcomeMessage, roomCommand} from './room-protocol.js';
import { roomMusicKits } from '../shared/music-kits.js';
import {snapshotForSide} from './snapshot-view.js';
import {prepareClassicPlays} from './demo-plays.js';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash,randomBytes } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { roomSkinPlan,roomAgentIds,roomReserveSkins,roomGloveIds,needsActiveRefresh } from '../shared/room-cosmetics.js';
import { initPhysics } from '../shared/physics.js';
import {MAP} from '../shared/map-data.js';
import {startTickLoop} from './tick-loop.js';
import { GameRoom, TICK_RATE, SNAPSHOT_RATE } from './game.js';
import {CLIENT_BUILD,RULES_VERSION,ASSET_VERSION} from '../shared/online-build.js';
import {ServerPerformance} from './performance-metrics.js';
import {serverDownloadConfig,sendDownloadConfig} from './download-config.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.webmanifest': 'application/manifest+json; charset=utf-8', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' };
let physicsReady = null;

async function loadPhysics() {
  if (!physicsReady) physicsReady = readFile(path.join(ROOT, 'public/assets/map/collision.json'), 'utf8').then(async source => {
    prepareClassicPlays(source);
    const { positions } = JSON.parse(source);
    if (!Array.isArray(positions) || positions.length < 9 || positions.length % 9) throw new Error('Invalid Dust2 collision geometry');
    const materials=await readFile(path.join(ROOT,'public/assets/map/penetration-materials.u8'));
    if(materials.length!==positions.length/9)throw new Error('Invalid Dust2 penetration material count');
    return initPhysics(positions,new Uint8Array(materials));
  }).catch(error => { physicsReady = null; throw error; });
  return physicsReady;
}

function send(socket, value) {
  if (socket.readyState === WebSocket.OPEN && socket.bufferedAmount < 1024 * 1024) socket.send(JSON.stringify(value));
}

function error(socket, code, message) { send(socket, { type: 'error', code, message }); }

function publicRoomDirectory(rooms, includeNames = false) {
  const rows = [];
  for (const room of rooms.values()) {
    if (room.visibility !== 'public') continue;
    const players = [];
    for (const [id, socket] of room.clients) {
      if (socket.readyState === WebSocket.OPEN) players.push(room.players.get(id).name);
    }
    if (!players.length) continue;
    rows.push({
      code: room.code, mode: room.mode, botDifficulty: room.botDifficulty, ...(room.classicFeel?{classicFeel:true}:{}),
      humans: players.length, bots: room.botCount, capacity: room.humanCapacity,
      full: room.humanCount >= room.humanCapacity, joinable: room.joinable,
      scores: { CT: room.scores.CT, T: room.scores.T }, phase: room.round.phase,
      ...(includeNames ? {players} : {})
    });
  }
  return rows.sort((a,b) => Number(b.joinable)-Number(a.joinable) || b.humans-a.humans || a.code.localeCompare(b.code));
}

function roomAppearance(room,v2=false){
  const plan=roomSkinPlan(room),agentIds=roomAgentIds(room),musicKitIds=roomMusicKits(room);
  // A fixed-size revision keeps a full ten-player cosmetic list out of the
  // existing 4 KiB join packet. Sorting makes it independent of owner order.
  // Switching a carried item keeps the download revision. V2 can separately request a single warm-up refresh.
  const reserveSkinIds=v2?roomReserveSkins(room):[],gloveIds=v2?roomGloveIds(room):[];
  const signature=v2?JSON.stringify([2,[...plan.skinIds].sort(),reserveSkinIds,agentIds,musicKitIds,gloveIds]):
    JSON.stringify([[...plan.activeSkinIds].sort(),[...plan.carriedSkinIds].sort(),[...plan.skinIds].sort(),agentIds,musicKitIds]);
  const revision=createHash('sha256').update(signature).digest('hex').slice(0,24);
  return {room:room.code,mode:room.mode,...plan,agentIds,musicKitIds,revision,...(v2?{cosmeticProtocol:2,reserveSkinIds,gloveIds}:{})};
}

// Coalesce a burst of changes. Active weapons are intentionally omitted from
// in-match hints. These are catalog changes, independent of simulation ticks.
function flushCloset(room,now){
  if(!room.closetChanged||now<(room.nextClosetAt||0))return;
  room.closetChanged=false;
  room.nextClosetAt=now+1000;
  const peers=[...room.clients.values()].filter(s=>s.cosmeticProtocol===2&&s.readyState===WebSocket.OPEN);
  if(!peers.length)return;
  const data={type:'cosmeticHints',reserveSkinIds:roomReserveSkins(room),
    agentIds:roomAgentIds(room),gloveIds:roomGloveIds(room),musicKitIds:roomMusicKits(room)};
  const signature=JSON.stringify(data);
  if(signature===room.closetSignature)return;
  room.closetSignature=signature;
  for(const peer of peers)send(peer,data);
}

/** Start the authoritative server after loading collision geometry. No external services. */
export async function startGameServer({ port = Number(process.env.PORT || 3000), host = process.env.HOST || '0.0.0.0', staticDir = path.join(ROOT, 'dist'), rules = {}, privateMap=null,roomsPerMap=1,indexFile='index.html', performanceDirectory=false, onRoomRoute=null } = {}) {
  if(MAP.private&&(!privateMap||privateMap.mapSignature!==MAP.mapSignature))throw Error('A fixed private-map process cannot start a different map server');
  if(!privateMap)await loadPhysics();
  const rooms = new Map();
  if(privateMap&&(![1,2].includes(roomsPerMap)||roomsPerMap===2&&typeof privateMap.activate!=='function'))
    throw Error('DUSK_ROOMS_PER_MAP must be 1 or 2 and requires isolated map state');
  const maxRooms = privateMap?roomsPerMap:Math.max(1, Math.min(100, Number(process.env.MAX_ROOMS) || 12));
  const startedAt = Date.now();
  const performanceMetrics=new ServerPerformance(TICK_RATE*60,TICK_RATE);
  const publicDir = path.join(ROOT, 'public');
  const downloadConfig=serverDownloadConfig();
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if(req.url?.startsWith('/assets/'))res.setHeader('Access-Control-Allow-Origin','*');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
    let requestPath;
    try { requestPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
    catch { res.writeHead(400); res.end('Bad URL'); return; }
    if(requestPath==='/download-config.json'){sendDownloadConfig(req,res,downloadConfig);return;}
    if (performanceDirectory && requestPath === '/room-directory.json') {
      res.writeHead(200, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(publicRoomDirectory(rooms, true)));
      return;
    }
    if(privateMap?.handleRequest(req,res,requestPath))return;
    if (requestPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      const memory = process.memoryUsage();
      res.end(JSON.stringify({ ok: true, service: privateMap?'dust2-private-game':'dust2-web',...(privateMap?{mapId:privateMap.mapId,mapSignature:privateMap.mapSignature,physicsSha256:privateMap.config.physicsSha256}:{}), release: process.env.DUST2_RELEASE || 'local', protocol: 1, tickRate: TICK_RATE, uptime: Math.round((Date.now() - startedAt) / 1000), maxRooms, rooms: rooms.size, humans: [...rooms.values()].reduce((n, r) => n + r.humanCount, 0), players: [...rooms.values()].reduce((n, r) => n + r.players.size, 0), memory: { rssMiB: Math.round(memory.rss / 1048576), heapMiB: Math.round(memory.heapUsed / 1048576) },performance:performanceMetrics.snapshot() })); return;
    }
    if (requestPath.includes('\0') || requestPath.includes('\\')) { res.writeHead(400); res.end('Bad path'); return; }
    let found = null, info = null;
    for (const directory of [staticDir, publicDir]) {
      const base = path.resolve(directory), candidate = path.resolve(base, `.${requestPath === '/' ? '/'+indexFile : requestPath}`);
      if (!candidate.startsWith(base + path.sep)) continue;
      try { const candidateInfo = await stat(candidate); if (candidateInfo.isFile()) { found = candidate; info = candidateInfo; break; } } catch { /* Try the next permitted static root. */ }
    }
    if (!found && !path.extname(requestPath) && !requestPath.startsWith('/assets')) {
      const index = path.join(staticDir, indexFile);
      try { const candidateInfo = await stat(index); if (candidateInfo.isFile()) { found = index; info = candidateInfo; } } catch { /* The frontend has not been built yet. */ }
    }
    if (!found) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('文件不存在。请先运行 npm run build，然后打开游戏首页。'); return; }
    // Reuse the lookup's metadata. A second awaited stat could reject outside
    // the lookup's catch if an asset is replaced/deleted during deployment.
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(found).toLowerCase()] || 'application/octet-stream', 'Content-Length': info.size, 'Cache-Control': path.extname(found) === '.html' ? 'no-cache' : 'public, max-age=3600' });
    if (req.method === 'HEAD') res.end(); else { const stream = createReadStream(found); stream.on('error', () => res.destroy()); stream.pipe(res); }
  });
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096, perMessageDeflate: {serverNoContextTakeover:true,clientNoContextTakeover:true,threshold:1024,concurrencyLimit:2,zlibDeflateOptions:{level:1,memLevel:7}} });
  wss.on('connection', socket => {
    // Rejected connections can still receive invalid frames while closing.
    socket.on('error', () => {});
    if (wss.clients.size > maxRooms * 10 + 20) { socket.close(1013, 'Server busy'); return; }
    socket.isAlive = true; socket.playerId = null; socket.roomCode = null;
    socket.tokens = 150; socket.tokensAt = Date.now(); socket.strikes = 0; socket.connectedAt = Date.now(); socket.buyAt = 0;
    socket.on('pong', () => { socket.isAlive = true; });
    socket.on('message', (data, binary) => {
      const now = Date.now();
      socket.tokens = Math.min(150, socket.tokens + (now - socket.tokensAt) * 0.09); socket.tokensAt = now;
      if (socket.tokens < 1) { error(socket, 'RATE_LIMIT', '请求过于频繁。'); socket.close(1008, 'Rate limit'); return; }
      socket.tokens--;
      let msg;
      try { if (binary) throw new Error('binary'); msg = JSON.parse(data.toString()); if (!msg || typeof msg !== 'object' || Array.isArray(msg)) throw new Error('object'); }
      catch { error(socket, 'BAD_MESSAGE', '消息格式无效。'); if (++socket.strikes > 5) socket.close(1008, 'Bad messages'); return; }
      if (msg.type === 'ping') { send(socket, { type: 'pong', time: typeof msg.time === 'number' ? msg.time : null, serverTime: now }); return; }
      if(msg.type==='listRooms'){
        if(now-(socket.listRoomsAt||0)<1000)return;
        socket.listRoomsAt=now;
        send(socket,{type:'rooms',...(privateMap?{mapId:privateMap.mapId,mapSignature:privateMap.mapSignature,physicsSha256:privateMap.config.physicsSha256}:{}),rooms:publicRoomDirectory(rooms)});return;
      }
      if (msg.type === 'roomCosmetics') {
        if (socket.playerId || now - (socket.cosmeticsAt || 0) < 1000) return;
        socket.cosmeticsAt = now;
        const code = typeof msg.room === 'string' ? msg.room.trim().toUpperCase() : '';
        const room = rooms.get(code);
        if (!room) { error(socket,'ROOM_GONE','房间已经关闭，请在大厅重新选择。'); return; }
        if (!room.joinable) {
          error(socket,'ROOM_UNAVAILABLE','房间已满或对局已结束，请在大厅重新选择。'); return;
        }
        send(socket,{type:'roomCosmetics',...roomAppearance(room,msg.cosmeticProtocol===2)});
        return;
      }
      if (msg.type === 'join') {
        if (socket.playerId) { error(socket, 'ALREADY_JOINED', '当前连接已经加入房间。'); return; }
        if(privateMap&&(msg.mapId!==privateMap.mapId||msg.mapSignature!==privateMap.mapSignature)){error(socket,'MAP_MISMATCH','地图或碰撞版本不匹配，请重新载入当前地图。');return;}
        const settings = joinSettings(msg);
        if (settings.error) { error(socket, 'BAD_JOIN', settings.error); return; }
        if (!settings.room) { do { settings.room = randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(settings.room)); }
        let room = rooms.get(settings.room), created = false;
        if(msg.existing===true&&!room){error(socket,'ROOM_GONE','房间已经关闭，请在大厅选择有玩家的房间。');return;}
        if (room && msg.existing === true && !room.joinable) {
          error(socket,'ROOM_UNAVAILABLE','房间已满或对局已结束，请在大厅重新选择。'); return;
        }
        const feelRevision=msg.feelRevision===FEEL_REVISION?FEEL_REVISION:1;
        if ((room?.classicFeel ?? settings.classicFeel) &&
            (msg.feelProtocol!==1 || room?.feelRevision>feelRevision)) {
          error(socket,'FEEL_VERSION','此房间已启用经典手感，请更新客户端再加入。');return;
        }
        if(room && msg.existing===true && typeof msg.appearanceRevision==='string'){
          const appearance=roomAppearance(room,msg.cosmeticProtocol===2);
          const activeRefresh=appearance.revision===msg.appearanceRevision&&msg.cosmeticProtocol===2&&
            needsActiveRefresh(appearance,msg.warmMask);
          if(appearance.revision!==msg.appearanceRevision||activeRefresh){
            send(socket,{type:'roomCosmeticsChanged',...appearance,...(activeRefresh?{activeRefresh:true}:{})});
            return;
          }
        }
        if (!room) {
          if (rooms.size >= maxRooms) { error(socket, 'SERVER_FULL', '服务器当前房间数量已达上限。'); return; }
          room = new GameRoom(settings.room, { mode: settings.mode, classicFeel:settings.classicFeel, feelRevision, bots: settings.bots, botDifficulty:settings.botDifficulty, visibility:settings.visibility, rules:{gridVision:process.env.DUSTII_GRID_VISION!=='0',...rules}, privateMap }); rooms.set(settings.room, room); created = true;
        }
        try {
          privateMap?.activate?.(room);
          const player = room.addHuman(socket, settings); socket.playerId = player.id; socket.roomCode = room.code;
          socket.cosmeticProtocol=msg.cosmeticProtocol===2?2:1;
          room.closetChanged=true;
          if(created)onRoomRoute?.(room.code,room.mode,true);
          send(socket,welcomeMessage(room,player,privateMap,now,TICK_RATE,SNAPSHOT_RATE));
          send(socket, snapshotForSide(room.snapshot({ drainEvents: false }),player.team));
        } catch (e) { if (created){rooms.delete(room.code);onRoomRoute?.(room.code,room.mode,false);} error(socket, 'JOIN_FAILED', e.message); }
        return;
      }
      const room = rooms.get(socket.roomCode);
      if (!room || !socket.playerId) { error(socket, 'NOT_JOINED', '请先加入一个房间。'); return; }
      // The geometry is shared, the collision masks and doors are per room.
      // Bind them for each synchronous command as well as for simulation ticks.
      privateMap?.activate?.(room);
      roomCommand(room,socket,msg,now,send,error);
    });
    socket.on('close', () => {
      const room = rooms.get(socket.roomCode); if (!room) return;
      privateMap?.activate?.(room);
      room.removePlayer(socket.playerId);
      if (!room.humanCount) {rooms.delete(room.code);onRoomRoute?.(room.code,room.mode,false);} else { room.ensureBots(); room.maybeStart(); }
    });
  });
  let tickNumber = 0;
  const stopTicks = startTickLoop(TICK_RATE,(tickStarted,delay,skipped)=>{
    tickNumber++;
    for (const room of rooms.values()) {
      try {
        room.tick(1 / TICK_RATE);
        if(room.closetChanged)flushCloset(room,tickStarted);
        if (tickNumber % (TICK_RATE / SNAPSHOT_RATE) === 0) {
          const snapshot=room.snapshot(),views=new Map();
          for (const socket of room.clients.values()) {
            if (socket.readyState === WebSocket.OPEN) { if (socket.bufferedAmount > 1024 * 1024) socket.close(1008, 'Client too slow'); else {const side=room.players.get(socket.playerId)?.team;if(!views.has(side))views.set(side,JSON.stringify(snapshotForSide(snapshot,side)));socket.send(views.get(side));} }
          }
        }
      } catch (e) { console.error(`[room ${room.code}]`, e); for (const socket of room.clients.values()) error(socket, 'SIMULATION_ERROR', '房间模拟出现错误，请重新加入。'); }
    }
    performanceMetrics.record(performance.now()-tickStarted,delay,tickStarted,skipped);
  });
  const heartbeatTimer = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.isAlive || (!socket.playerId && Date.now() - socket.connectedAt > 20000)) { socket.terminate(); continue; }
      socket.isAlive = false; socket.ping();
    }
  }, 10000);
  try { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => { server.off('error', reject); resolve(); }); }); }
  catch (e) { stopTicks(); clearInterval(heartbeatTimer); wss.close(); throw e; }
  const actualPort = server.address().port;
  let closed = false;
  const close = async () => {
    if (closed) return; closed = true; stopTicks(); clearInterval(heartbeatTimer);
    for (const socket of wss.clients) socket.terminate();
    await Promise.all([new Promise(resolve => wss.close(resolve)), new Promise(resolve => server.close(resolve))]); rooms.clear();
  };
  return { server, wss, rooms, maxRooms, port: actualPort, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startGameServer().then(app => {
    console.log(`Dust2 Web ready: http://localhost:${app.port} | WebSocket /ws | Health /health`);
    const stop = () => app.close().then(() => process.exit(0));
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
  }).catch(e => { console.error('Dust2 Web failed to start:', e); process.exitCode = 1; });
}
