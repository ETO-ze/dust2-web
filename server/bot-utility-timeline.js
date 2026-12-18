/** Internal squad timing from REAL grenade releases/effects. No enemy data.
 * Demo cooperation windows inform sequencing, not hard-coded aim/coordinates. */
export class BotUtilityTimeline {
 constructor(clock,siteForEffect=null){this.clock=clock;this.siteForEffect=siteForEffect;this.items=new Map();this.history=[];}
 clear(){this.items.clear();this.history.length=0;}
 remember(entry){
  this.history.push(entry);
  while(this.history.length>48||this.history[0].at<entry.at-4000)this.history.shift();
 }
 prune(){const now=this.clock();for(const[id,item]of this.items)if(now>=item.expiresAt)this.items.delete(id);}
 observe(type,event,players){
  this.prune();const now=this.clock();
  if(type==='kill'){
   const q=players.get(event.victimId);
   if(q)this.remember({at:now,team:q.team,id:q.id,loss:true});
   return;
  }
  if(type==='grenade_thrown'){
   const p=players.get(event.shooterId);
   if(!p||!['CT','T'].includes(p.team))return;
   this.remember({at:now,team:p.team,id:p.id,weapon:event.weapon});
   const order=p.bot&&!p.controllerId&&!p.controlledBy?p.botAI:null;
   if(!order?.site&&!this.siteForEffect)return;
   this.items.set(event.grenadeId,{ownerId:p.id,team:p.team,site:order?.site||null,lane:order?.lane??null,weapon:event.weapon,at:now,from:{x:p.x,y:p.y,z:p.z},effectAt:null,expiresAt:now+6500,origin:event.origin});
   while(this.items.size>40)this.items.delete(this.items.keys().next().value);
   return;
  }
  const item=this.items.get(event.grenadeId);if(!item)return;
  if(['fire_failed','fire_extinguished'].includes(type)){this.items.delete(event.grenadeId);return;}
  if(['smoke','flash','fire_started','explosion'].includes(type)){
   if(!item.site&&event.origin)item.site=this.siteForEffect?.(event.origin)||null;
   item.effectAt=now;item.origin=event.origin;item.expiresAt=now+(type==='smoke'?Math.min(20000,(event.duration||18)*1000):type==='flash'?250:1500);
  }
 }
 related(p,item){return !!item.site&&item.team===p.team&&item.site===p.botAI?.site&&(item.lane==null||p.botAI?.lane==null||item.lane===p.botAI.lane);}
 coverPending(p){this.prune();return [...this.items.values()].some(item=>this.related(p,item)&&item.weapon==='smokegrenade'&&item.effectAt===null);}
 waiting(p,item){
  return this.related(p,item)&&['smokegrenade','flashbang'].includes(item.weapon)&&
    (item.effectAt===null||item.weapon==='flashbang'&&this.clock()-item.effectAt<200);
 }
 entryHold(p){this.prune();return [...this.items.values()].some(item=>this.waiting(p,item));}
 entrySpeed(p,gap){
  if(!(gap<8))return 1;
  this.prune();
  const now=this.clock();
  let scale=1;
  for(const item of this.items.values()){
   if(!this.waiting(p,item))continue;
   // Time estimates control the walk up to the waiting area only.
   // Crossing it still requires an observed effect or an expired event.
   if(gap<=3.8)return 0;
   const at=item.effectAt==null?item.predictedEffectAt:item.effectAt+200;
   const seconds=Number.isFinite(at)?Math.max(.2,(at-now)/1000):.85;
   scale=Math.min(scale,(gap-3.65)/(seconds*6));
  }
  return scale;
 }
 canPrime(p,weapon){return weapon!=='flashbang'||!this.coverPending(p);}
}
