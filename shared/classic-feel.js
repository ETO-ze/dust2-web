// Revision 1 remains available to existing rooms. Revision 2 is an original
// screen-space animation. A complete state fits in the previous snapshot
// (time + index) and never depends on frame count or a client-supplied index.
export const FEEL_REVISION=2;
const clamp01=x=>Math.max(0,Math.min(1,x));
const MAX_CHAIN=48;
const noKick=Object.freeze({yaw:0,pitch:0,heat:0});
const smooth=x=>x*x*(3-2*x);
function sustain(w){
  return Math.max(100,Math.min(220,1000*w.fireInterval+43));
}
function recovery(w,n,age){
  return 1-smooth(clamp01((age-sustain(w))/(220+10*Math.min(18,n))));
}
export function advanceChain(w,previous,now,revision=previous?.revision??FEEL_REVISION){
  const gap=previous?.id===w.id?now-previous.at:Infinity;
  if(revision===1){
    const joined=gap>=0&&gap<=sustain(w)+150;
    return {id:w.id,at:now,count:joined?Math.min(MAX_CHAIN,previous.count+1):1,revision:1};
  }
  let count=1;
  if(Number.isFinite(gap)&&gap>=0&&previous.count>0){
    const keep=recovery(w,previous.count,gap);
    // A pause lets the HUD settle in part. The last 32 indices form a loop
    // with an even seam rather than locking the view at a single position.
    const carry=keep===1?previous.count:Math.round(Math.min(16,previous.count)*keep);
    count=carry>=MAX_CHAIN?17:1+carry;
  }
  return {id:w.id,at:now,count,revision:FEEL_REVISION};
}

function legacy(w,n,strength,fade){
  const beat=n*(.54+.8*w.fireInterval);
  const swing=Math.sin(beat)+.32*Math.sin(beat*1.69);
  return {
    pitch:strength*Math.min(3.7,.72+(1-Math.exp((1-n)*.175))*2.9),
    yaw:strength*clamp01((n-1)/6)*swing,
    heat:fade*clamp01(n/10)
  };
}

// Hand-authored motion keyframes in normalized screen coordinates. The
// character of a short action, a long hold and a quick repeat is distinct.
const cadence={
  pulse:{rise:1.65,width:.52,sway:[0,.21,-.32,.1,.68,.13,-.51,.34]},
  sustained:{rise:3.28,width:1.12,sway:[.46,.96,-.32,-.91,-.52,.33,-.66,.15]},
  quick:{rise:2.65,width:.91,sway:[-.33,.51,.8,-.72,-.32,.63,.41,-.8]},
  steady:{rise:3.08,width:1.03,sway:[.26,-.31,-.87,-.45,.54,.93,.21,-.52]}
};
const profiles=new WeakMap();
function profile(w){
  let value=profiles.get(w);
  if(value)return value;
  const family=!w.automatic?cadence.pulse:w.magazine>=64?cadence.sustained:
    w.category==='mid'||w.category==='pistols'?cadence.quick:cadence.steady;
  let code=0;
  for(const ch of w.id)code=(Math.imul(code,31)+ch.charCodeAt(0))>>>0;
  value={...family,offset:(code%29)/31,flip:code&1?-1:1,accent:.92+((code>>>4)%16)/100};
  profiles.set(w,value);
  return value;
}
function keyframe(values,phase){
  const i=Math.floor(phase),a=values[i%values.length],b=values[(i+1)%values.length];
  return a+(b-a)*smooth(phase-i);
}
const vertical=[-.045,.018,.036,-.023,.052,-.032,.019,-.064];
export function chainKick(w,chain,now){
  if(!chain||chain.id!==w.id||w.slot>2||!(chain.count>0))return noKick;
  const n=chain.count,fade=recovery(w,n,Math.max(0,now-chain.at));
  if(!fade)return noKick;
  const strength=Math.min(.05,w.recoil)*fade;
  if(chain.revision===1)return legacy(w,n,strength,fade);
  const curve=profile(w),phase=n/4+curve.offset;
  const lift=1-(1-clamp01((n-1)/15))**3;
  const pitch=.72+lift*(curve.rise-.72+keyframe(vertical,phase*2));
  const swing=curve.flip*curve.width*clamp01((n-1)/6)*keyframe(curve.sway,phase);
  return {pitch:strength*pitch*curve.accent,yaw:strength*swing,heat:fade*clamp01(n/10)};
}
export function classicAccuracy(base,kick,revision=FEEL_REVISION){
  const heat=revision===1?kick.heat:smooth(kick.heat);
  const spread=base.spread*(.94+heat*.21);
  const inaccuracy=base.inaccuracy*(.91+base.moving*.32+heat*.56);
  return {spread,inaccuracy,total:spread+inaccuracy,moving:base.moving};
}

// Rebase from the confirmation every time. A burst or a rejection may
// replace several predictions, but never accumulates camera drift.
export function predictChain(w,player,serverTime,arrival,pending,now,rtt=0,revision=FEEL_REVISION){
  if(!player?.alive||w.slot>2)return noKick;
  let state=null;
  if(player.chain>0&&Number.isFinite(player.lastShotTime)){
    const delay=Number.isFinite(rtt)?Math.max(0,Math.min(170,rtt*.5)):0;
    state={id:w.id,count:player.chain,at:arrival-Math.max(0,serverTime-player.lastShotTime)-delay,revision};
  }
  for(const shot of pending){
    if(shot.weapon===w.id)state=advanceChain(w,state,Math.max(shot.at,state?.at??0),revision);
  }
  return chainKick(w,state,now);
}
