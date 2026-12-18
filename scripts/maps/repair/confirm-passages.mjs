// Supplement check_passages.py with actual foot placements. A visual gap is
// not sufficient evidence to remove any part of a competitive collision mesh.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {initPhysics,isHullClear,supportHeight} from '../../../shared/physics.js';
import {privateEntities} from '../../../shared/private-map-entities.js';
import {PrivateMapBreakables} from '../../../shared/private-map-breakables.js';
import {loadPrivatePhysics} from '../load-private-physics.mjs';
import {probeNavEdge} from '../navigation-movement.mjs';

const [maps,suspects,dest,requested='all']=process.argv.slice(2);
assert.ok(dest,'Usage: confirm-passages.mjs <maps-v1> <radial directory> <reports> [all|de_train,...]');
const load=name=>JSON.parse(readFileSync(name,'utf8'));
const names=load(join(maps,'catalog.json')).maps.map(m=>m.id);
const selected=requested==='all'?names:requested.split(',');
assert.ok(selected.every(id=>names.includes(id)));
mkdirSync(dest,{recursive:true});

function checkEdge(key,stands,props){
  const [a,b]=key.split('>').map(id=>stands.get(Number(id)));
  assert.ok(a&&b);
  props.reset();
  const normal=probeNavEdge(a,b);
  const result={key,delta:Math.hypot(a.x-b.x,a.z-b.z),rise:b.y-a.y,normal:normal.passed,
    mode:normal.passed?normal.mode:'blocked',pane:[]};
  if(normal.passed)return result;
  result.at=probeNavEdge(a,b,{walkOnly:true}).position;
  const doors=props.definitions;
  if(!doors.length)return result;
  try {
    for(const door of doors)props.damage(door.id,door.health);
    const open=probeNavEdge(a,b);
    if(open.passed){
      result.mode='broken/'+open.mode;
      for(const door of doors){
        props.reset();
        props.damage(door.id,door.health);
        if(probeNavEdge(a,b).passed)result.pane.push(door.id);
      }
    }
    return result;
  } finally { props.reset(); }
}

function footing(stand,points,hit,dx,dz,side){
  const [x,,z]=hit;
  for(const d of [.42,.67,.89,1.12]){
    const px=x+dx*side*d,pz=z+dz*side*d;
    const y=supportHeight(px,pz,stand.y+.38,.87);
    if(y==null||!isHullClear({x:px,y:y+.004,z:pz}))continue;
    // Require a navigation sample on the same side, not just a sliver
    // of floor behind the front wall of a building outside the level.
    let near=2.38,nav;
    for(const tile of points){
      const distance=Math.hypot(tile.x-px,tile.y-y,tile.z-pz);
      if(distance>=near||((tile.x-x)*dx+(tile.z-z)*dz)*side<.30)continue;
      near=distance;
      nav=tile.id;
    }
    if(nav!=null)return {x:px,y,z:pz,d,nav,near};
  }
}

function crossing(row,stands,points){
  const stand=stands.get(row.id);
  assert.ok(stand&&row.distance>0);
  const dx=(row.hit[0]-row.eye[0])/row.distance,dz=(row.hit[2]-row.eye[2])/row.distance;
  const a=footing(stand,points,row.hit,dx,dz,-1);
  const b=footing(stand,points,row.hit,dx,dz, 1);
  if(!a||!b)return;
  const outward=probeNavEdge(a,b);
  const back=probeNavEdge(b,a);
  return {...row,both:[a,b],walk:outward.passed&&outward.mode==='walk',jump:outward.passed,
    outward:outward.passed?outward.mode:'blocked',back:back.passed?back.mode:'blocked'};
}

for(const id of selected){
  const dir=join(maps,id);
  const map=load(join(dir,'compiled/map.json'));
  const audit=load(join(dir,'navigation-audit.json'));
  const scan=load(join(suspects,id+'.json'));
  assert.ok(id===map.id&&scan.map===id&&audit.map===id&&audit.standPoints.length===scan.points);
  assert.equal(scan.policySha256,audit.policySha256,'Mismatched collision revisions for '+id);
  const {positions,sourceTriangles}=loadPrivatePhysics(dir);
  const props=new PrivateMapBreakables(privateEntities(id)?.objects||[],{1:sourceTriangles});
  initPhysics(positions,null,{map,mapPatches:false,airMovement:'source',copyPositions:false,
    triangleEnabled:(channel,k)=>props.triangleEnabled(channel,k),collisionKey:()=>props.collisionKey()});
  const stands=new Map(audit.standPoints.map(row=>[row.id,row]));
  const answers=audit.rejectedEdges.map(key=>checkEdge(key,stands,props));
  props.reset();
  const inside=scan.candidates.map(row=>crossing(row,stands,audit.standPoints)).filter(Boolean);
  const blocked=inside.filter(p=>!p.jump).length;
  const reverse=inside.filter(p=>p.back==='blocked').length;
  writeFileSync(join(dest,id+'.json'),JSON.stringify({id,policySha256:scan.policySha256,answers,inside}));
  console.log(id,answers.length,'rejected edges,',inside.length,'two-sided candidates,',blocked,'outward and',reverse,'reverse blocks');
}
