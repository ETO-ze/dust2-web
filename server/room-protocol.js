// Shared by the online transport and the browser's local practice room.
// The transport owns admission, identity, rate limits on the connection and I/O.
import {isMusicKit} from '../shared/music-kits.js';
import {CLIENT_BUILD, RULES_VERSION, ASSET_VERSION, compatibilityError} from '../shared/online-build.js';
import { PRIMARY_WEAPONS } from '../shared/weapons.js';
import { normalizeSkinLoadout } from '../shared/skins.js';
import {normalizeGloveLoadout} from '../shared/gloves.js';
import { normalizeAgentLoadout } from '../shared/agents.js';
import {BOT_DIFFICULTIES,normalizeBotDifficulty} from '../shared/bot-difficulty.js';
import { botCount } from '../shared/match-rules.js';

export function joinSettings(msg) {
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
  if(msg.classicFeel!==undefined && typeof msg.classicFeel!=='boolean')return {error:'经典手感开关格式无效。'};
  if(msg.musicKit!==undefined&&!isMusicKit(msg.musicKit))return {error:'无效的音乐盒。'};
  const primary = PRIMARY_WEAPONS.includes(msg.primary) ? msg.primary : 'auto';
  return { name, room, mode, team, bots, botDifficulty, classicFeel:msg.classicFeel===true, primary, musicKit:msg.musicKit, visibility:msg.visibility, weaponLoadout:msg.weaponLoadout,skins:normalizeSkinLoadout(msg.skins),agents:normalizeAgentLoadout(msg.agents),gloves:normalizeGloveLoadout(msg.gloves),movementProtocol:msg.movementProtocol===1?1:0,shotProtocol:msg.shotProtocol===1?1:0 };
}

export function welcomeMessage(room, player, privateMap, now, TICK_RATE, SNAPSHOT_RATE) {
  return { type: 'welcome', ...(privateMap?{mapId:privateMap.mapId,mapSignature:privateMap.mapSignature,physicsSha256:privateMap.config.physicsSha256}:{}),clientBuild:CLIENT_BUILD,rulesVersion:RULES_VERSION,assetVersion:ASSET_VERSION,id: player.id, room: room.code, mode: room.mode, team: player.team,teamId:player.teamId,hostId:room.hostId,desiredBots:room.desiredBots,botCount:room.botCount,botDifficulty:room.botDifficulty,match:room.matchSnapshot(), tickRate: TICK_RATE, snapshotRate: SNAPSHOT_RATE, serverTime: now, protocol: 1, movementProtocol:1,shotProtocol:1,shopProtocol:2,relayProtocol:1,livePassProtocol:1,feelProtocol:1,feelRevision:room.feelRevision,classicFeel:room.classicFeel };
}

export function roomCommand(room, socket, msg, now, send, error) {
  if(['setWeaponLoadout','equipSkin','equipMusic','equipAgent','equipGlove','takeSeat'].includes(msg.type))room.closetChanged=true;
  if(msg.type==='chat'){const result=room.chat(socket.playerId,msg.text,msg.channel);if(!result.ok)error(socket,'CHAT_REJECTED',result.message);}
  else if(msg.type==='setUtilityRelay'){
    const result=room.teamRelay.select(socket.playerId,msg);
    if(result.ok)send(socket,{type:'teamGear',...result});
    else error(socket,'TEAM_GEAR_REJECTED',result.message);
  }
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
    socket.dropWeaponAt=now;const result=room.dropWeapon(socket.playerId,false,msg);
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
  } else if(msg.type==='equipGlove'){
    if(now-(socket.equipGloveAt||0)<250){error(socket,'GLOVE_RATE','更换过于频繁，请稍后重试。');return;}
    socket.equipGloveAt=now;const result=room.equipGlove(socket.playerId,msg.team,msg.glove);
    if(!result.ok)error(socket,'GLOVE_REJECTED',result.message);else send(socket,{type:'gloveEquipped',...result});
  } else if(msg.type==='equipAgent'){
    if(now-(socket.equipAgentAt||0)<250){error(socket,'AGENT_RATE','更换过于频繁，请稍后重试。');return;}
    socket.equipAgentAt=now;const result=room.equipAgent(socket.playerId,msg.agent);
    if(!result.ok)error(socket,'AGENT_REJECTED',result.message);else send(socket,{type:'agentEquipped',...result});
  } else if(msg.type==='refund'){
    if(now-socket.buyAt<250){error(socket,'BUY_RATE','请稍后再退还。');return;}
    socket.buyAt=now;const result=room.refund(socket.playerId,msg.weapon);
    if(!result.ok)error(socket,'BUY_REJECTED',result.message);else send(socket,{type:'refund',...result});
  } else if (msg.type === 'buy'||msg.type==='buyOrder') {
    if (now - socket.buyAt < 250) { error(socket, 'BUY_RATE', '购买操作过于频繁。'); return; }
    socket.buyAt = now;
    const result = msg.type==='buyOrder'?room.buyOrder(socket.playerId,msg.weapons):room.buy(socket.playerId, msg.weapon);
    if (!result.ok) error(socket, 'BUY_REJECTED', result.message); else send(socket, { type: 'purchase', ...result });
  } else error(socket, 'UNKNOWN_MESSAGE', '不支持的消息类型。');
}
