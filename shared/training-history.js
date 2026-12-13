// Only completed or explicitly ended human sessions contribute to the local profile.
export const TRAINING_HISTORY_KEY='dust2.training-history.v1';
export const MAX_TRAINING_SESSIONS=60;
const LIMIT_SAMPLES=80;
const finite=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const bounds={reactionMs:[0,60000],firstShotMs:[0,60000],initialAngle:[0,180],errorDeg:[0,180],
  turnSpeed:[0,3000],moveAtShot:[0,8],aimBias:[-60,60],pitchBias:[-60,60]};

export function percentile(values,part=.5){
  const a=values.filter(Number.isFinite).sort((a,b)=>a-b);
  if(!a.length)return null;
  const at=(a.length-1)*part,lo=Math.floor(at);
  return a[lo]+(a[Math.ceil(at)]-a[lo])*(at-lo);
}
function cleanSample(raw){
  if(!raw||!finite(raw.firstShotMs,0,60000))return null;
  return Object.fromEntries(Object.entries(bounds)
    .filter(([key,[min,max]])=>finite(raw[key],min,max)).map(([key])=>[key,Math.round(raw[key]*100)/100]));
}
function validSession(raw){
  if(!raw||typeof raw.id!=='string'||raw.id.length>80||!finite(raw.ended,1,9e15)||!['mixed','peek','trade','strafe'].includes(raw.mode))return null;
  if(!['shots','hits','kills','heads','deaths'].every(k=>Number.isInteger(raw[k])&&finite(raw[k],0,5000))
    ||raw.hits>raw.shots||raw.heads>raw.kills||!finite(raw.seconds,0,60))return null;
  return {id:raw.id,ended:raw.ended,mode:raw.mode,arc:[90,180,360].includes(raw.arc)?raw.arc:360,
    seconds:raw.seconds,shots:raw.shots,hits:raw.hits,kills:raw.kills,heads:raw.heads,deaths:raw.deaths,
    samples:(Array.isArray(raw.samples)?raw.samples:[]).slice(0,LIMIT_SAMPLES).map(cleanSample).filter(Boolean)};
}
export function readTrainingHistory(store){
  const rows=store.readJSON(TRAINING_HISTORY_KEY).sessions;
  return (Array.isArray(rows)?rows:[]).slice(-MAX_TRAINING_SESSIONS).map(validSession).filter(Boolean);
}
export function saveTrainingSession(store,session){
  const rows=readTrainingHistory(store),clean=validSession(session);
  if(!clean||rows.some(r=>r.id===clean.id))return rows;
  rows.push(clean);
  rows.sort((a,b)=>a.ended-b.ended);
  const sessions=rows.slice(-MAX_TRAINING_SESSIONS);
  store.setItem(TRAINING_HISTORY_KEY,JSON.stringify({version:1,sessions}));
  return sessions;
}
export function summarizeTraining(sessions){
  const samples=sessions.flatMap(s=>s.samples);
  const med=key=>percentile(samples.map(s=>s[key]));
  const shots=sessions.reduce((a,r)=>a+r.shots,0),hits=sessions.reduce((a,r)=>a+r.hits,0);
  return {encounters:samples.length,reaction:med('reactionMs'),firstShot:med('firstShotMs'),angle:med('initialAngle'),
    error:med('errorDeg'),turn:med('turnSpeed'),accuracy:shots?100*hits/shots:null,
    early:percentile(samples.map(s=>s.reactionMs),.25),late:percentile(samples.map(s=>s.reactionMs),.75),
    yawBias:med('aimBias'),pitchBias:med('pitchBias'),moveAtShot:med('moveAtShot')};
}
export function imitationProfile(summary){
  if(summary.encounters<3||summary.reaction==null)return null;
  return {delay:clamp(summary.reaction/1000,.085,1.5),firstShot:clamp((summary.firstShot??summary.reaction)/1000,.09,2.8),
    turn:clamp((summary.turn??110)*Math.PI/180,.35,4.8),yawBias:clamp(summary.yawBias??0,-4,4)*Math.PI/180,
    pitchBias:clamp(summary.pitchBias??0,-3,3)*Math.PI/180,spread:clamp(summary.error??.7,.08,4)*Math.PI/180,
    moveAtShot:clamp(summary.moveAtShot??0,0,4.4)};
}
