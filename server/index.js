import { isMusicKit, roomMusicKits } from '../shared/music-kits.js';
import {snapshotForSide} from './snapshot-view.js';
import {prepareClassicPlays} from './demo-plays.js';
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash,randomBytes } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import { PRIMARY_WEAPONS } from '../shared/weapons.js';
import { normalizeSkinLoadout } from '../shared/skins.js';
import { roomSkinPlan,roomAgentIds } from '../shared/room-cosmetics.js';
import { normalizeAgentLoadout } from '../shared/agents.js';
import {BOT_DIFFICULTIES,normalizeBotDifficulty} from '../shared/bot-difficulty.js';
import { botCount } from '../shared/match-rules.js';
import { initPhysics } from '../shared/physics.js';
import {MAP} from '../shared/map-data.js';
import { GameRoom, TICK_RATE, SNAPSHOT_RATE } from './game.js';
import {CLIENT_BUILD,RULES_VERSION,ASSET_VERSION,compatibilityError} from '../shared/online-build.js';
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
      code: room.code, mode: room.mode, botDifficulty: room.botDifficulty,
      humans: players.length, bots: room.botCount, capacity: room.humanCapacity,
      full: room.humanCount >= room.humanCapacity, joinable: room.joinable,
      scores: { CT: room.scores.CT, T: room.scores.T }, phase: room.round.phase,
      ...(includeNames ? {players} : {})
    });
  }
  return rows.sort((a,b) => Number(b.joinable)-Number(a.joinable) || b.humans-a.humans || a.code.localeCompare(b.code));
}

function roomAppearance(room){
  const plan=roomSkinPlan(room),agentIds=roomAgentIds(room),musicKitIds=roomMusicKits(room);
  // A fixed-size revision keeps a full ten-player cosmetic list out of the
  // existing 4 KiB join packet. Sorting makes it independent of owner order.
  const signature=JSON.stringify([[...plan.activeSkinIds].sort(),[...plan.carriedSkinIds].sort(),[...plan.skinIds].sort(),agentIds,musicKitIds]);
  const revision=createHash('sha256').update(signature).digest('hex').slice(0,24);
  return {room:room.code,mode:room.mode,...plan,agentIds,musicKitIds,revision};
}

function joinSettings(msg) {
  const incompatible=compatibilityError(msg);if(incompatible)return {error:incompatible};
  // JSON objects can override toString/valueOf; do not coerce protocol fields.
  if (msg.name !== undefined && typeof msg.name !== 'string') return { error: '玩家名称必须是文字。' };
  if (msg.room !== undefined && typeof msg.room !== 'string') return { error: '房间码必须是文字。' };
  if (msg.visibility !== undefined && !['public','private'].includes(msg.visibility)) return { error: '无效的房间可见性。' };
  const name = (msg.name || 'Player').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20) || 'Player';
  const room = (msg.room || '').trim().toUpperCase();
  if (room && !/^[A-Z0-9]{4,12}$/.test(room)) return { error: '房间码应为 4–12 位英文字母或数字。' };
  const mode = msg.mode === 'deathmatch' ? 'deathmatch' : 'defuse';
  const team = ['T', 'CT'].includes(msg.team) ? msg.team : 'auto';
  if(msg.bots!==undefined&&(!Number.isInteger(msg.bots)||msg.bots<0||msg.bots>9))return {error:'机器人数量必须为 0–9 的整数。'};
  if(msg.botDifficulty!==undefined&&!BOT_DIFFICULTIES.includes(msg.botDifficulty))return {error:'无效的人机难度。'};
  const bots = botCount(msg.bots),botDifficulty=normalizeBotDifficulty(msg.botDifficulty);
  if(msg.musicKit!==undefined&&!isMusicKit(msg.musicKit))return {error:'无效的音乐盒。'};
  const primary = PRIMARY_WEAPONS.includes(msg.primary) ? msg.primary : 'auto';
  return { name, room, mode, team, bots, botDifficulty, primary, musicKit:msg.musicKit, visibility:msg.visibility, weaponLoadout:msg.weaponLoadout,skins:normalizeSkinLoadout(msg.skins),agents:normalizeAgentLoadout(msg.agents),movementProtocol:msg.movementProtocol===1?1:0,shotProtocol:msg.shotProtocol===1?1:0 };
}

/** Start the authoritative server after loading collision geometry. No external services. */
export async function startGameServer({ port = Number(process.env.PORT || 3000), host = process.env.HOST || '0.0.0.0', staticDir = path.join(ROOT, 'dist'), rules = {}, privateMap=null,indexFile='index.html', performanceDirectory=false } = {}) {
  if(MAP.private&&(!privateMap||privateMap.mapSignature!==MAP.mapSignature))throw Error('A fixed private-map process cannot start a different map server');
  if(!privateMap)await loadPhysics();
  const rooms = new Map();
  const maxRooms = privateMap?1:Math.max(1, Math.min(100, Number(process.env.MAX_ROOMS) || 12));
  const startedAt = Date.now();
  const performanceMetrics=new ServerPerformance();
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
      res.end(JSON.stringify({ ok: true, service: privateMap?'dust2-private-game':'dust2-web',...(privateMap?{mapId:privateMap.mapId,mapSignature:privateMap.mapSignature,physicsSha256:privateMap.config.physicsSha256}:{}), release: process.env.DUST2_RELEASE || 'local', protocol: 1, tickRate: TICK_RATE, uptime: Math.round((Date.now() - startedAt) / 1000), rooms: rooms.size, humans: [...rooms.values()].reduce((n, r) => n + r.humanCount, 0), players: [...rooms.values()].reduce((n, r) => n + r.players.size, 0), memory: { rssMiB: Math.round(memory.rss / 1048576), heapMiB: Math.round(memory.heapUsed / 1048576) },performance:performanceMetrics.snapshot() })); return;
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
        send(socket,{type:'roomCosmetics',...roomAppearance(room)});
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
        if(room && msg.existing===true && typeof msg.appearanceRevision==='string'){
          const appearance=roomAppearance(room);
          if(appearance.revision!==msg.appearanceRevision){
            send(socket,{type:'roomCosmeticsChanged',...appearance});
            return;
          }
        }
        if (!room) {
          if (rooms.size >= maxRooms) { error(socket, 'SERVER_FULL', '服务器当前房间数量已达上限。'); return; }
          room = new GameRoom(settings.room, { mode: settings.mode, bots: settings.bots, botDifficulty:settings.botDifficulty, visibility:settings.visibility, rules:{gridVision:process.env.DUSTII_GRID_VISION!=='0',...rules}, privateMap }); rooms.set(settings.room, room); created = true;
        }
        try {
          const player = room.addHuman(socket, settings); socket.playerId = player.id; socket.roomCode = room.code;
          send(socket, { type: 'welcome', ...(privateMap?{mapId:privateMap.mapId,mapSignature:privateMap.mapSignature,physicsSha256:privateMap.config.physicsSha256}:{}),clientBuild:CLIENT_BUILD,rulesVersion:RULES_VERSION,assetVersion:ASSET_VERSION,id: player.id, room: room.code, mode: room.mode, team: player.team,teamId:player.teamId,hostId:room.hostId,desiredBots:room.desiredBots,botCount:room.botCount,botDifficulty:room.botDifficulty,match:room.matchSnapshot(), tickRate: TICK_RATE, snapshotRate: SNAPSHOT_RATE, serverTime: now, protocol: 1, movementProtocol:1,shotProtocol:1 });
          send(socket, snapshotForSide(room.snapshot({ drainEvents: false }),player.team));
        } catch (e) { if (created) rooms.delete(room.code); error(socket, 'JOIN_FAILED', e.message); }
        return;
      }
      const room = rooms.get(socket.roomCode);
      if (!room || !socket.playerId) { error(socket, 'NOT_JOINED', '请先加入一个房间。'); return; }
      if(msg.type==='chat'){const result=room.chat(socket.playerId,msg.text,msg.channel);if(!result.ok)error(socket,'CHAT_REJECTED',result.message);}
      else if(msg.type==='requestWeapon'||msg.type==='donateWeapon'){const result=msg.type==='requestWeapon'?room.requestWeapon(socket.playerId,msg.weapon):room.donateWeapon(socket.playerId,msg.playerId,msg.weapon);if(!result.ok)error(socket,'TEAM_GEAR_REJECTED',result.message);else send(socket,{type:'teamGear',...result});}
      else if (msg.type === 'input') {
        if (!room.receiveInput(socket.playerId, msg)) { if (++socket.strikes > 100) socket.close(1008, 'Invalid input'); }
      } else if(msg.type==='takeBot'){
        if(now-(socket.takeBotAt||0)<300)return;
        socket.takeBotAt=now;const result=room.takeBot(socket.playerId,typeof msg.botId==='string'?msg.botId:null);
        if(!result.ok)error(socket,'BOT_CONTROL_REJECTED',result.message);else send(socket,{type:'botControl',...result});
      } else if(msg.type==='takeSeat'||msg.type==='setSeatBot'){
        if(now-(socket.seatAt||0)<300){error(socket,'SEAT_RATE','请稍后再操作席位。');return;}
        socket.seatAt=now;const result=msg.type==='takeSeat'?room.takeSeat(socket.playerId,msg.team,msg.seat):room.setSeatBot(socket.playerId,msg.team,msg.seat,msg.enabled);
        if(!result.ok)error(socket,'SEAT_REJECTED',result.message);else send(socket,{type:'seatUpdated',...result});
      } else if(msg.type==='setWeaponLoadout'){
        if(now-(socket.setLoadoutAt||0)<500){error(socket,'LOADOUT_RATE','设置过于频繁，请稍后重试。');return;}
        socket.setLoadoutAt=now;const result=room.setWeaponLoadout(socket.playerId,msg.weaponLoadout);
        if(!result.ok)error(socket,'LOADOUT_REJECTED',result.message);else send(socket,{type:'weaponLoadoutUpdated',...result});
      } else if(msg.type==='setBotDifficulty'){
        if(now-(socket.setDifficultyAt||0)<250){error(socket,'BOT_DIFFICULTY_RATE','设置过于频繁，请稍后重试。');return;}
        socket.setDifficultyAt=now;const result=room.setBotDifficulty(socket.playerId,msg.botDifficulty);
        if(!result.ok)error(socket,'BOT_DIFFICULTY_REJECTED',result.message);else send(socket,{type:'botDifficultyUpdated',...result});
      } else if(msg.type==='setBots'){
        if(now-(socket.setBotsAt||0)<250){error(socket,'BOTS_RATE','设置过于频繁，请稍后重试。');return;}
        socket.setBotsAt=now;const result=room.setBots(socket.playerId,msg.bots);
        if(!result.ok)error(socket,'BOTS_REJECTED',result.message);else send(socket,{type:'botsUpdated',...result});
      } else if(msg.type==='dropWeapon'){
        if(now-(socket.dropWeaponAt||0)<250){error(socket,'DROP_RATE','丢弃过于频繁，请稍后重试。');return;}
        socket.dropWeaponAt=now;const result=room.dropWeapon(socket.playerId);
        if(!result.ok)error(socket,'DROP_REJECTED',result.message);else send(socket,{type:'weaponDropped',...result});
      } else if(msg.type==='equipSkin'){
        if(now-(socket.equipSkinAt||0)<250){error(socket,'SKIN_RATE','更换过于频繁，请稍后重试。');return;}
        socket.equipSkinAt=now;const result=room.equipSkin(socket.playerId,msg.weapon,msg.skin);
        if(!result.ok)error(socket,'SKIN_REJECTED',result.message);else send(socket,{type:'skinEquipped',...result});
      } else if(msg.type==='equipMusic'){
        const player=room.players.get(socket.playerId);
        if(!player||!isMusicKit(msg.kit)){error(socket,'MUSIC_REJECTED','无效的音乐盒。');return;}
        if(player.musicKit!==msg.kit){
          player.musicKit=msg.kit;
          room.emit('music_equipped',{playerId:player.id,musicKit:player.musicKit});
        }
      } else if(msg.type==='equipAgent'){
        if(now-(socket.equipAgentAt||0)<250){error(socket,'AGENT_RATE','更换过于频繁，请稍后重试。');return;}
        socket.equipAgentAt=now;const result=room.equipAgent(socket.playerId,msg.agent);
        if(!result.ok)error(socket,'AGENT_REJECTED',result.message);else send(socket,{type:'agentEquipped',...result});
      } else if(msg.type==='refund'){
        if(now-socket.buyAt<250){error(socket,'BUY_RATE','请稍后再退还。');return;}
        socket.buyAt=now;const result=room.refund(socket.playerId,msg.weapon);
        if(!result.ok)error(socket,'BUY_REJECTED',result.message);else send(socket,{type:'refund',...result});
      } else if (msg.type === 'buy') {
        if (now - socket.buyAt < 250) { error(socket, 'BUY_RATE', '购买操作过于频繁。'); return; }
        socket.buyAt = now;
        const result = room.buy(socket.playerId, msg.weapon);
        if (!result.ok) error(socket, 'BUY_REJECTED', result.message); else send(socket, { type: 'purchase', ...result });
      } else error(socket, 'UNKNOWN_MESSAGE', '不支持的消息类型。');
    });
    socket.on('close', () => {
      const room = rooms.get(socket.roomCode); if (!room) return;
      room.removePlayer(socket.playerId);
      if (!room.humanCount) rooms.delete(room.code); else { room.ensureBots(); room.maybeStart(); }
    });
  });
  let tickNumber = 0,lastTickAt=performance.now();
  const tickTimer = setInterval(() => {
    const tickStarted=performance.now(),delay=Math.max(0,tickStarted-lastTickAt-1000/TICK_RATE);lastTickAt=tickStarted;
    tickNumber++;
    for (const room of rooms.values()) {
      try {
        room.tick(1 / TICK_RATE);
        if (tickNumber % (TICK_RATE / SNAPSHOT_RATE) === 0) {
          const snapshot=room.snapshot(),views=new Map();
          for (const socket of room.clients.values()) {
            if (socket.readyState === WebSocket.OPEN) { if (socket.bufferedAmount > 1024 * 1024) socket.close(1008, 'Client too slow'); else {const side=room.players.get(socket.playerId)?.team;if(!views.has(side))views.set(side,JSON.stringify(snapshotForSide(snapshot,side)));socket.send(views.get(side));} }
          }
        }
      } catch (e) { console.error(`[room ${room.code}]`, e); for (const socket of room.clients.values()) error(socket, 'SIMULATION_ERROR', '房间模拟出现错误，请重新加入。'); }
    }
    performanceMetrics.record(performance.now()-tickStarted,delay);
  }, 1000 / TICK_RATE);
  const heartbeatTimer = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.isAlive || (!socket.playerId && Date.now() - socket.connectedAt > 20000)) { socket.terminate(); continue; }
      socket.isAlive = false; socket.ping();
    }
  }, 10000);
  try { await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, () => { server.off('error', reject); resolve(); }); }); }
  catch (e) { clearInterval(tickTimer); clearInterval(heartbeatTimer); wss.close(); throw e; }
  const actualPort = server.address().port;
  let closed = false;
  const close = async () => {
    if (closed) return; closed = true; clearInterval(tickTimer); clearInterval(heartbeatTimer);
    for (const socket of wss.clients) socket.terminate();
    await Promise.all([new Promise(resolve => wss.close(resolve)), new Promise(resolve => server.close(resolve))]); rooms.clear();
  };
  return { server, wss, rooms, port: actualPort, close };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  startGameServer().then(app => {
    console.log(`Dust2 Web ready: http://localhost:${app.port} | WebSocket /ws | Health /health`);
    const stop = () => app.close().then(() => process.exit(0));
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
  }).catch(e => { console.error('Dust2 Web failed to start:', e); process.exitCode = 1; });
}
