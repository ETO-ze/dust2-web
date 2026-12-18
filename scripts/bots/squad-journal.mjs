// Benchmark observer only. No game message, position, connection ID or
// extra random draw. Times are relative to the end of the freeze period.
export function observeUtility(room){
 const bots=room.privateBots,emit=bots.onEvent;
 let round,events,pending,serial;
 function current(){
  if(round!==room.round){
   round=room.round;events=[];pending=new Map();serial=0;
  }
  return events;
 }
 const actor=p=>p.team+String(p.seat);
 function observe(kind,e){
  const use=kind==='grenade_thrown';
  if(!use&&(!e.utility||!['weapon_dropped','weapon_picked_up'].includes(kind)))return;
  const p=room.players.get(use?e.shooterId:e.playerId);
  if(!p?.bot||p.controllerId||p.controlledBy)return;
  current();
  const now=room.clock(),ms=Math.round(now-(round.liveStartedAt??round.phaseEndsAt));
  if(use){
   events.push({ms,kind:'use',actor:actor(p),item:e.weapon,reason:bots.states.get(p.id)?.utility?.purpose||'unknown'});
   return;
  }
  const id=e.droppedId,item=e.weaponId;
  if(kind==='weapon_dropped'){
   const drop=room.droppedWeapons.items.find(q=>q.id===id);
   const target=room.players.get(drop?.intendedFor);
   if(!target||target.team!==p.team)return;
   const number=++serial;
   pending.set(id,{number,now,item,target,team:p.team,life:target.lifeId});
   events.push({ms,kind:'pass',actor:actor(p),item,to:actor(target),number});
  }else{
   const prior=pending.get(id);
   pending.delete(id);
   if(!prior||prior.target!==p||p.lifeId!==prior.life||p.team!==prior.team||
      prior.item!==item||now-prior.now>2800)return;
   events.push({ms,kind:'catch',actor:actor(p),item,number:prior.number});
  }
 }
 bots.onEvent=function(kind,e){
  observe(kind,e);
  return emit.call(this,kind,e);
 };
 return current;
}
