import {readFileSync} from 'node:fs';
import builtIn from './data/replay-policy.json' with {type:'json'};

const localFile = new URL('../artifacts/bot-lab/policy.json', import.meta.url);
const clamp = (v,lo,hi) => Math.min(hi,Math.max(lo,v));
export function roomReplayPolicy() {
  // Read once at room creation. Training uses an atomic rename and existing rooms keep their model.
  try {
    const raw = readFileSync(localFile,'utf8');
    if (raw.length < 65536) {
      const p=JSON.parse(raw);
      if(p?.schema===1 && /^[a-f0-9]{64}$/.test(p.hash) && p.bursts?.rifle?.samples>=12) return p;
    }
  } catch {}
  return builtIn;
}
function sample(row, random=Math.random){
  const q=row?.q;
  if(!Array.isArray(q)||q.length!==3||!q.every(Number.isFinite)||q[0]>q[1]||q[1]>q[2])return null;
  const u=clamp(random(),0,1)*2,i=u<1?0:1;
  return q[i]+(q[i+1]-q[i])*(u-i);
}
export function heardDelay(policy,kind,difficulty,random){
  const base=difficulty==='easy'?420:difficulty==='normal'?230:160;
  const key=kind==='footstep'?'step':['gunshot','suppressed'].includes(kind)?'shot':null;
  const value=key&&sample(policy?.turns?.[key],random);
  return value==null?base:clamp(base*.4+value*.6*(base/230),base*.65,base*2.6);
}
const scoped=new Set(['awp','ssg08','scar20','g3sg1']);
const rifles=new Set(['ak47','m4a1','m4a4','galilar','famas','aug','sg553','mp9','mac10','mp7','mp5sd','ump45','p90','bizon']);
const proRifles=new Set(['ak47','m4a1','m4a4','galilar','famas','aug','sg553']);
export function recordedWeaponStyle(style,weapon){
  const band=scoped.has(weapon.id)?'scope':weapon.slot===2?'pistol':proRifles.has(weapon.id)?'rifle':null;
  const row=style?.weapons?.[band];
  return row?.samples>=6?row:null;
}
const distanceBand=r=>r<12?'near':r<26?'mid':'far';
const elevationBand=h=>h>=2.5?'up':h<=-2.5?'down':'level';
const blend=(base,condition,weight)=>condition.map((v,i)=>base?.length===3?base[i]+weight*(v-base[i]):v);
export function recordedDuelStyle(state,weapon,range,height=0){
  const style=state.filmStyle??state.film?.book?.styles?.[state.film?.name];
  const individual=recordedWeaponStyle(style,weapon),book=state.film?.book?.gunplay;
  if(!Number.isFinite(range)||!book)return individual;
  const kind=scoped.has(weapon.id)?'scope':weapon.slot===2?'pistol':proRifles.has(weapon.id)?'rifle':null;
  if(!kind)return individual;
  const band=distanceBand(range),slope=elevationBand(height);
  // Game inventory IDs distinguish the two M4 models differently from demos.
  const id=weapon.id==='m4a1'?'m4a1s':weapon.id;
  const key=[state.film.name,id,band,slope].join('/');
  if(state.duelStyle?.book===book&&state.duelStyle.key===key)return state.duelStyle.value;
  const group=book.team||{},personal=book.players?.[state.film.name]||{};
  const value={...individual,contextBurst:false};
  const check=book.validation?.[kind];
  const weakBurst=check?.n>=8&&check.conditionedMae>check.baselineMae+.15;
  for(const [row,support] of [[group[kind+'/'+band],18],[group['gun/'+id+'/'+band],14],
    [group[kind+'/'+band+'/'+slope],20],[personal['gun/'+id+'/'+band],16]]){
    if(!row||row.n<6)continue;
    for(const field of ['bursts','pauses','moving','settle']){
      const n=row.counts?.[field];
      if(!(n>=6)||!Array.isArray(row[field])||row[field].length!==3||field==='bursts'&&weakBurst)continue;
      value[field]=blend(value[field],row[field],n/(n+support));
      if(field==='bursts')value.contextBurst=true;
    }
  }
  const fitted=value.bursts||value.settle||value.moving||value.pauses?value:individual;
  state.duelStyle={key,book,value:fitted};
  return fitted;
}
export function recognizeDuel(state,target,now,skill,random=Math.random){
  const id=target?.id??null;
  const sameLife=id!==null&&state.recognizedId===id&&state.recognizedLife===target.lifeId;
  const reacquired=sameLife&&now-state.recognizedAt<650;
  const changed=state.confirmedTarget!==id||id!==null&&!sameLife;
  state.confirmedTarget=id;
  if(id!==null){state.recognizedId=id;state.recognizedLife=target.lifeId;state.recognizedAt=now;}
  if(changed){
    state.burst=null;state.alignedFor=0;state.viewTrack=null;
    if(id!==null){
      const delay=skill.reactionMinMs+random()*skill.reactionRangeMs;
      // Missing one recognition sample never makes the first reaction finish early.
      const remaining=reacquired?Math.max((state.reactionAt||0)-now,delay*.4):delay;
      state.reactionAt=now+remaining;
      state.orientAt=now+Math.min(165,remaining*.36);
      state.duelBias={yaw:random()*2-1,pitch:random()*2-1};
    }
  }
  return changed&&id!==null;
}
export function replayTrigger(policy,state,weapon,target,now,random=Math.random,range=null,height=0){
  const kind=scoped.has(weapon.id)?'scope':weapon.slot===2?'pistol':rifles.has(weapon.id)?'rifle':null;
  if(!kind||!policy?.bursts?.[kind])return Math.floor(now/150)%7<5;
  let b=state.burst;
  if(!b||b.target!==target||b.weapon!==weapon.id)b=state.burst={target,weapon:weapon.id,left:0,next:0,release:false};
  if(b.release){b.release=false;return false;}
  if(now<b.next)return false;
  if(b.left===0){
    const band=Number.isFinite(range)?distanceBand(range):null;
    const individual=recordedDuelStyle(state,weapon,range,height);
    const generic=policy.burstRanges?.[kind+'/'+band];
    let row=generic||policy.bursts[kind];
    if(individual?.bursts?.length===3){
      const mix=generic?.q?.length===3&&!individual.contextBurst;
      row={q:mix?blend(individual.bursts,generic.q,Math.min(.7,(generic.samples||0)/((generic.samples||0)+35))):individual.bursts};
    }
    const pauseRow=individual?.pauses?.length===3?{q:individual.pauses}:policy.pauses?.[kind];
    const count=sample(row,random),pause=sample(pauseRow,random);
    b.left=clamp(Math.round(count??1),1,kind==='scope'?2:10);
    b.pause=clamp(pause??350,170,1200);
  }
  return true;
}
export function confirmReplayShot(state,weapon,now){
  const b=state?.burst;
  if(!b||weapon.id!==b.weapon||b.left<=0)return;
  b.confirmedAt=now;
  b.left--;
  b.release=!weapon.automatic;
  if(!b.left)b.next=now+b.pause;
}
