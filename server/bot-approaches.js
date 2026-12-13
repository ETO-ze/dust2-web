import learned from './data/rehearsed-entrances.json' with {type:'json'};
import {angleDifference} from './bot-aim.js';
import {lookAt} from './bot-perception.js';
import {eyePosition} from '../shared/aim.js';

const tile=12;
const cell=(x,z)=>Math.floor(x/tile)+','+Math.floor(z/tile);
const range=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const byMap=new WeakMap();
function lookup(map){
 if(byMap.has(map))return byMap.get(map);
 const pack=learned.maps[map.mapId],index={T:new Map(),CT:new Map()};
 if(pack&&pack.source===map.meta?.sourceSha256&&pack.nav===map.identity?.navigationSha256){
  for(const team of ['T','CT'])for(const [x,y,z,traffic,samples] of pack.teams[team]){
   const k=cell(x,z),bucket=index[team].get(k)||[];
   bucket.push({x,y:y+1.48,z,traffic,samples});index[team].set(k,bucket);
  }
 }
 byMap.set(map,index);return index;
}

// Search only historical lanes; current enemy positions are never inputs.
// A remembered sound behind a wall points attention towards a visible opening.
export function approachWatch(room,p,s,heading,evidence=null){
 if(!room.privateMap)return null;
 const eye=eyePosition(p),now=room.clock(),focus=evidence&&lookAt(eye,evidence).yaw;
 if(s.watchReview>now&&s.watchOrigin&&range(p,s.watchOrigin)<1.6&&
    Math.abs(angleDifference(focus??heading,s.watchHeading))<.44){
  if(!s.watchLane||room.visibleToBot(eye,s.watchLane))return s.watchLane;
 }
 const heat=lookup(room.privateMap)[p.team==='T'?'CT':'T'],candidates=[];
 for(let x=-2;x<=2;x++)for(let z=-2;z<=2;z++)for(const mark of heat.get(cell(p.x+x*tile,p.z+z*tile))||[]){
  const d=range(eye,mark),dy=Math.abs(eye.y-mark.y);
  if(d<3.3||d>28||dy>Math.min(4.8,d*.4))continue;
  const delta=Math.abs(angleDifference(lookAt(eye,mark).yaw,focus??heading));
  if(delta>(focus==null?1.13:1.32))continue;
  const score=delta*4+Math.abs(d-13)*.085+dy*.24-Math.log1p(mark.traffic)*.41-Math.min(2,mark.samples)*.18
    -(s.watchLane===mark ? .55:0);
  candidates.push({mark,score});
 }
 candidates.sort((a,b)=>a.score-b.score);
 const lane=candidates.slice(0,10).find(({mark})=>room.visibleToBot(eye,mark))?.mark;
 let next=lane||null;
 if(!next&&!evidence){
  for(const n of s.path.slice(s.index+1,s.index+7).reverse()){
   const mark={x:n.x,y:n.y+(n.crouch?.93:1.48),z:n.z};
   if(range(eye,mark)>=3&&room.visibleToBot(eye,mark)){next=mark;break;}
  }
 }
 s.watchLane=next;s.watchReview=now+(next?420:240)+(p.seat||0)*13;
 s.watchHeading=focus??heading;s.watchOrigin={x:p.x,y:p.y,z:p.z};return next;
}

export function shotFacesVisiblePoint(p,input,point,scoped){
 const eye=eyePosition(p),aim=lookAt(eye,point),d=range(eye,point);
 const yaw=angleDifference(input.yaw,aim.yaw)*Math.cos(aim.pitch);
 const pitch=input.pitch-aim.pitch;
 // Silhouette narrows with distance. Preserve ordinary spread and the sensed point.
 return Math.hypot(yaw,pitch)<=Math.min(.052,Math.atan2(scoped?.19:.26,Math.max(.25,d))+.0025);
}
