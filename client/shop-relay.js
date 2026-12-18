// Rebuild the command from the latest server snapshot immediately before
// submission so stale menus cannot change the next round or a borrowed body.
export function relayButton(state,supported){
 const {player:p,round,relay}=state||{};
 if(!supported||state?.mode!=='defuse'||!p||!round||p.bot||!Number.isInteger(p.lifeId))return null;
 const active=relay?.playerId===p.id,taken=!!relay&&!active;
 const allowed=p.alive&&(p.buyAllowed!==false||active)&&!taken;
 const label=taken?'已有道具手':active?'退出接力':'我当道具手';
 const hint=taken?`${relay.name} 是本回合的道具手`:active?'用完最后一枚时，附近空闲人机会尝试递送同类道具。再次点击退出。':
   '本回合用完一类道具时，请附近空闲人机递送一枚。';
 return {label,active,hint,message:allowed?{type:'setUtilityRelay',enabled:!active,round:round.number,lifeId:p.lifeId}:null};
}

export function installRelayButton(root,send){
 const el=root.querySelector('.relay-toggle');
 let command=null;
 el.addEventListener('click',()=>{if(command)send(command);});
 return (state,supported)=>{
  const view=relayButton(state,supported&&!!send);
  command=view?.message||null;el.hidden=!view;
  if(!view)return;
  if(el.textContent!==view.label)el.textContent=view.label;
  el.disabled=!command;
  el.title=view.hint;el.setAttribute('aria-description',view.hint);
  el.setAttribute('aria-pressed',String(view.active));
 };
}

export function handoffWindow({player,mode,round},livePass){
 return !!(mode==='defuse'&&player?.alive&&(player.buyAllowed!==false||livePass&&round?.phase==='live'));
}
