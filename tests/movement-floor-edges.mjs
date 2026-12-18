import test from 'node:test';
import assert from 'node:assert/strict';
import {Box3,Vector3,Triangle} from 'three';
import {HullContact} from '../shared/hull-collision.js';

const a=new Vector3(0,0,0),b=new Vector3(5,-.1,0),c=new Vector3(0,0,5);
const sole=(y)=>new Box3(new Vector3(1.99999,y,2.99999),new Vector3(2.59999,y+1.8,3.59999));

test('the leading corner grazing an almost level floor seam resolves upward with either winding',()=>{
  const solver=new HullContact();
  for(const tri of [new Triangle(a,b,c),new Triangle(a,c,b)]){
    const box=sole(-.0402);
    const hit=solver.intersect(tri,box);
    assert.ok(hit?.walkable);
    assert.ok(hit.normal.y>.999 && hit.depth<.0003);
    box.translate(hit.normal.clone().multiplyScalar(hit.depth+.00001));
    assert.equal(solver.intersect(tri,box),null);
  }
});

test('thin side contacts, genuine ledges and ceiling edges remain solid',()=>{
  const solver=new HullContact();
  const floor=new Triangle(a,b,c);
  const below=solver.intersect(floor,sole(-.084));
  assert.ok(below&&!below.walkable&&Math.abs(below.normal.y)<.01);
  const head=solver.intersect(floor,sole(-1.8398));
  assert.ok(head&&!head.walkable);
  const wall=new Triangle(new Vector3(2,-1,2),new Vector3(2,2,2),new Vector3(2,1,5));
  const side=solver.intersect(wall,sole(-.04));
  assert.ok(side&&!side.walkable&&side.normal.x>.999);
});
