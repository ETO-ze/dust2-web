import assert from 'node:assert/strict';
import test from 'node:test';
import {Group,Vector3} from 'three';
import {DoorView} from '../client/private-map-doors.js';

for(const flat of [true,false])test('actual door leaf moves around world hinge in '+(flat?'flat':'quality')+' graph',()=>{
 const stage=new Group();stage.rotation.y=Math.PI/2;
 const parent=new Group();stage.add(parent);
 const leaf=new Group(),child=new Group(),frame=new Group();
 parent.add(leaf,frame);leaf.add(child);
 leaf.position.set(0,0,1);child.position.set(0,0,.25);frame.position.set(0,0,2);
 stage.updateMatrixWorld(true);
 stage.traverse(o=>{o.matrixAutoUpdate=false;o.matrixWorldAutoUpdate=false;});
 const stationary=frame.matrixWorld.clone();
 const id='door-1',def={id,kind:'rotate',hinge:{x:0,y:0,z:0},closed:{center:{x:1,y:0,z:0},half:{x:.6,y:1,z:.05},yaw:0},openAngle:Math.PI/2,durationMs:500,sourceNodeIndex:1,flatNodeName:id};
 const parsed={scene:stage,parser:{json:{nodes:[{}, {name:id}]},associations:new Map([[leaf,{nodes:1}]])}};
 const view=new DoorView(parsed,[def],flat);
 view.sync({time:1100,doors:[{id,to:1}]});
 const actual=new Vector3().setFromMatrixPosition(leaf.matrixWorld);
 assert(actual.distanceTo(new Vector3(0,0,-1))<1e-8);
 assert(new Vector3().setFromMatrixPosition(child.matrixWorld).distanceTo(new Vector3(0,0,-1.25))<1e-8);
 assert.deepEqual(frame.matrixWorld,stationary);
 view.sync({time:1200,doors:[]});
 assert(new Vector3().setFromMatrixPosition(leaf.matrixWorld).distanceTo(new Vector3(1,0,0))<1e-8);
});
