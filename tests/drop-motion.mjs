import assert from 'node:assert/strict';
import test from 'node:test';
import {DropMotion} from '../client/drop-motion.js';

const first={id:'d1',weaponId:'flashbang',x:0,y:1,z:0,vx:0,vy:2,vz:-4,age:.1};
const next={...first,y:1.18775,z:-.4,vy:1.02,age:.2};
test('airborne items interpolate between authoritative frames, bounded on a late client',()=>{
 const motion=new DropMotion();
 motion.sync([first],12000,10);
 assert.equal(motion.pose(first,21).y,1);
 motion.sync([next],12100,110);
 const at=motion.pose(next,160);
 assert.ok(at.y>1.093875&&at.y<1.18);
 assert.ok(Math.abs(at.z+.2)<.0001);
 assert.ok(at.roll!==motion.pose(next,190).roll);
 assert.equal(motion.pose(next,500).z,next.z);
 assert.equal(motion.pose(next,5000).y,next.y);
});
test('snap on reconnect, tolerate old snapshots, release settled poses and clear removed items',()=>{
 const motion=new DropMotion();
 motion.sync([first],200,5);
 const late={...next,y:2};
 motion.sync([late],510,315);
 assert.equal(motion.pose(late,316).y,late.y);
 const floor={id:late.id,weaponId:late.weaponId,x:0,y:.08,z:-2};
 motion.sync([floor],610,415);
 const final=motion.pose(floor,570);
 assert.equal(final.y,.08);assert.equal(final.roll,0);
 motion.sync([],650,455);
 assert.equal(motion.frames.size,0);
 motion.sync([floor],undefined,520);
 assert.equal(motion.pose(floor,530).z,-2);
 motion.clear();assert.equal(motion.frames.size,0);
});
