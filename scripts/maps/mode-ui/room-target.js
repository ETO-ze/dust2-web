import {isCode,isMap} from './portal-state.js';

// Lookup by full invitation only. Joining still goes through the authoritative
// map worker, which checks availability, map hash, assets and game protocol.
export async function resolveRoomTarget({code,selected,maps,signal,strict=false,invitation=null,request=fetch}){
 if(!isCode(code))return {error:'请检查房间码。'};
 signal?.throwIfAborted();
 // A complete host invitation already contains the routing key. The game
 // worker still enforces existing-only joins and negotiates the appearance list.
 // Keep a missing or ambiguous map from silently falling back to another room.
 if(invitation?.searchParams?.has('map')){
  const q=invitation.searchParams, id=q.get('map'), mode=q.get('matchMode');
  if(!isMap(id)||id!==selected||!maps.some(m=>m.id===id)||
     !['room','map','matchMode','join'].every(key=>q.getAll(key).length===1)||
     q.get('room')?.toUpperCase()!==code||q.get('join')!=='1'||!['defuse','deathmatch'].includes(mode))
   return {error:'这条邀请不完整或地图不可用，请向好友确认链接。'};
  return {mapId:id,mode};
 }
 const deadline=new AbortController(),cancel=()=>deadline.abort(signal.reason);
 signal?.addEventListener('abort',cancel,{once:true});
 const timer=setTimeout(()=>deadline.abort(),16000);
 const opts={cache:'no-store',redirect:'error',mode:'same-origin',signal:deadline.signal};
 try{
  const response=await request('/perf/room-route',{...opts,method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})});
  let rows,legacy=false;
  if(response.ok){
   rows=(await response.json()).routes;
  }else if([404,405,501].includes(response.status)){
   // Compatibility with an older PC host which advertises public rooms only.
   const old=await request('/perf/rooms.json',opts);
   if(!old.ok)throw Error('目录暂时不可用');
   legacy=true;
   rows=(await old.json()).rooms?.filter(r=>r.code===code);
  }else if(response.status===429)return {error:'房间查询过于频繁，稍后请重试。'};
  else throw Error('房间查询失败');
  if(!Array.isArray(rows))throw Error('房间信息不完整');
  const matches=rows.filter(r=>isMap(r?.mapId)&&maps.some(m=>m.id===r.mapId));
  const select=matches.find(r=>r.mapId===selected)||(!strict&&matches.length===1?matches[0]:null);
  if(select)return {mapId:select.mapId,mode:select.mode};
  if(matches.length>1)return {error:'多张地图使用同一房间码，请先选择对应地图再加入。'};
  if(legacy&&!matches.length)return {mapId:selected};
  return {error:strict?'这条邀请已失效，请向好友确认地图和房间码。':'没有找到房间，请检查房间码和服务器。'};
 }finally{
  clearTimeout(timer);
  signal?.removeEventListener('abort',cancel);
 }
}
