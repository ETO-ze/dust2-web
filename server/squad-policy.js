import pack from './data/squad-rhythm.json' with {type:'json'};

const fields = ['close','near','running','advancing','recentSmoke','otherSupport','recentLoss','remaining','planted'];
const flat = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
const clamp = (x,lo,hi) => Math.min(hi,Math.max(lo,x));

// The same coordinate scales and teammate features as fit-squad-policy.py.
// A missing / outdated profile is an abstention. Never change a hard veto.
export function squadProfile(identity, policy=pack) {
  if (!identity || policy?.version!==1 || policy.fields?.join('|')!==fields.join('|')) return null;
  const map = policy.maps?.[identity.mapId];
  if (!map || map.source!==identity.sourceSha256 || map.nav!==identity.navigationSha256) return null;
  return {spacing:map.spacing, models:policy.models};
}

export function releaseFeatures(p,friends,events,now,planted,previous) {
  let close=0, near=0, running=0, advancing=0;
  for (const q of friends) {
    if (Math.abs(q.y-p.y)>3) continue;
    const d=flat(p,q);
    if (d<=5) close++;
    if (d<=12) near++;
    if (d>18) continue;
    const old=previous?.get(q.id);
    if (!old || old.life!==q.lifeId || old.team!==q.team) continue;
    const seconds=(now-old.at)/1000;
    if (seconds<.25 || seconds>.52) continue;
    if (flat(old,q)>3.2*seconds) running++;
    if (flat(old,p)+.4<d) advancing++;
  }
  let recentSmoke=0, otherSupport=0, recentLoss=0;
  for (const e of events||[]) {
    if (e.team!==p.team || e.id===p.id || e.at>=now || now-e.at>4000) continue;
    if (e.loss) recentLoss=1;
    else if (e.weapon==='smokegrenade') recentSmoke=1;
    else if (['hegrenade','flashbang','incgrenade','molotov'].includes(e.weapon)) otherSupport=1;
  }
  return [close/4,near/4,running/4,advancing/4,recentSmoke,otherSupport,recentLoss,friends.length/4,+planted];
}

export function rankRelease(model,features) {
  if (model?.w?.length!==fields.length || features?.length!==fields.length) return 0;
  let value=-model.center;
  for (let i=0;i<fields.length;i++) value+=model.w[i]*features[i];
  return Number.isFinite(value) ? clamp(value*.55,-.4,.4) : 0;
}

// Store four small position snapshots, by team. No copying player inventories,
// opponents' observations or a growing series of frames into bot memory.
export class SquadRhythm {
  constructor(id) {
    this.profile=squadProfile(id);
    this.clear();
  }
  clear() { this.frames=[]; this.next=-Infinity; }
  sample(players,now) {
    if (!this.profile || now<this.next) return;
    this.next=now+112;
    const frame={at:now,CT:new Map(),T:new Map()};
    for (const p of players) {
      if (!p.alive || !['CT','T'].includes(p.team)) continue;
      frame[p.team].set(p.id,{at:now,x:p.x,z:p.z,team:p.team,life:p.lifeId});
    }
    this.frames.push(frame);
    if (this.frames.length>4) this.frames.shift();
  }
  assess(p,ctx,timeline,now) {
    if (!this.profile) return;
    let previous;
    for (const f of this.frames) {
      if (!previous || Math.abs(now-f.at-375)<Math.abs(now-previous.at-375)) previous=f;
    }
    ctx.rhythm = releaseFeatures(p,ctx.friends,timeline?.history,now,ctx.planted,previous?.[p.team]);
    ctx.models = this.profile.models;
  }
}
