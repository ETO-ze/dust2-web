// Check the in-game hull at each authored location before photographing it.
// A nav record can sit on a counter: it fits a crouched player but a
// standing camera would incorrectly photograph the space above the ceiling.
import {readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {initPhysics,isHullClear,CROUCH_HEIGHT,STAND_HEIGHT,createPlayerState,stepPlayer,raycastWorld} from '../../../shared/physics.js';
import {privateEntities} from '../../../shared/private-map-entities.js';
import {PrivateMapBreakables} from '../../../shared/private-map-breakables.js';
import {loadPrivatePhysics} from '../load-private-physics.mjs';

const read=file=>JSON.parse(readFileSync(file));

export function checkStances(root,id) {
  const directory=join(root,id);
  const map=read(join(directory,'compiled/map.json'));
  const {positions,sourceTriangles}=loadPrivatePhysics(directory);
  const props=new PrivateMapBreakables(privateEntities(id)?.objects||[],{1:sourceTriangles});
  initPhysics(positions,null,{map,mapPatches:false,copyPositions:false,airMovement:'source',
    triangleEnabled:(channel,index)=>props.triangleEnabled(channel,index),collisionKey:()=>props.collisionKey()});
  const {standPoints}=read(join(directory,'navigation-audit.json'));
  const changed=[],blocked=[],adjustments={};
  for(const p of standPoints) {
    const q={...p,y:p.y+.003};
    const head=raycastWorld({...q,y:q.y+CROUCH_HEIGHT-.01},{x:0,y:1,z:0},STAND_HEIGHT-CROUCH_HEIGHT+.01);
    if(!p.crouch && head===null && isHullClear(q,STAND_HEIGHT)) continue;
    // A narrow space can generate two simultaneous contacts cancelling
    // the net correction returned by isHullClear. Test an actual rise.
    const a={...createPlayerState(p),height:CROUCH_HEIGHT,crouch:true,grounded:true};
    for(let i=0;i<32;i++)stepPlayer(a,{yaw:0,forward:0,right:0,jump:false,crouch:!!p.crouch},1/64);
    const delta=Math.hypot(a.x-p.x,a.y-p.y,a.z-p.z);
    if(a.crouch&&!p.crouch)changed.push(p.id);
    if(!a.grounded||Math.hypot(a.x-p.x,a.z-p.z)>.40||Math.abs(a.y-p.y)>.60)blocked.push(p.id);
    if(delta>.01||a.crouch!==!!p.crouch)
      adjustments[p.id]={x:a.x,y:a.y,z:a.z,crouch:a.crouch,delta,grounded:a.grounded};
  }
  return {id,points:standPoints.length,crouching:standPoints.filter(p=>p.crouch).length,changed,blocked,adjustments};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [, ,root,target]=process.argv;
  const rows={};
  for(const {id} of read(join(root,'catalog.json')).maps) {
    const r=rows[id]=checkStances(root,id);
    console.log(id,r.points,'stated crouch',r.crouching,'additional crouch',r.changed.length,'review',r.blocked.length);
  }
  writeFileSync(target,JSON.stringify(rows));
}
