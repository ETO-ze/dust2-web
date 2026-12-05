import {Matrix4} from 'three';
import {eyePosition} from '../shared/aim.js';
import {MapDoors,usableDoor,doorFraction} from '../shared/map-doors.js';

// Bind movable leaves only. Their original materials, winding and hierarchy are
// preserved. All motion is in gameplay world space, including nested glTF nodes.
export class DoorView {
  constructor(gltf,definitions,flat){
    this.serverTime=0;this.receivedAt=0;
    this.doors=new MapDoors(definitions,()=>this.serverTime+Math.max(0,performance.now()-this.receivedAt));
    this.bindings=[];
    this.transform=new Matrix4();this.scratch=new Matrix4();
    const nodes=new Map();
    gltf.scene.traverse(object=>{
      const index=gltf.parser.associations.get(object)?.nodes;
      if(Number.isInteger(index))nodes.set(index,object);
    });
    const claimed=new Set();
    for(const def of definitions){
      const index=flat?gltf.parser.json.nodes.findIndex(node=>node.name===def.flatNodeName):def.sourceNodeIndex;
      const object=nodes.get(index);
      if(!object||claimed.has(object))throw Error('互动门模型与地图不匹配：'+def.id);
      claimed.add(object);
      object.traverse(child=>{child.matrixWorldAutoUpdate=true;});
      this.bindings.push({def,object,world:object.matrixWorld.clone(),parentInverse:object.parent.matrixWorld.clone().invert(),last:null});
    }
    this.update();
  }
  sync(snapshot){
    if(!snapshot||!Array.isArray(snapshot.doors)||!Number.isFinite(snapshot.time))return;
    this.serverTime=snapshot.time;this.receivedAt=performance.now();
    this.doors.applySnapshot(snapshot.doors);this.update();
  }
  reset(){this.doors.reset();this.update();}
  update(){
    const now=this.doors.clock();
    for(const binding of this.bindings){
      const {def,object,world,parentInverse}=binding;
      const state=this.doors.states.get(def.id);
      if(binding.last===state.to&&state.to===state.from)continue;
      const pose=this.doors.pose(def.id,now);
      if(pose.fraction===binding.last)continue;
      binding.last=pose.fraction;
      const m=this.transform;
      if(def.kind==='slide'){
        const t=def.translation;
        m.makeTranslation(t.x*pose.fraction,t.y*pose.fraction,t.z*pose.fraction);
      }else{
        const h=def.hinge;
        m.makeTranslation(h.x,h.y,h.z);
        m.multiply(this.scratch.makeRotationY((def.visualYawCorrection||0)+pose.fraction*def.openAngle));
        m.multiply(this.scratch.makeTranslation(-h.x,-h.y,-h.z));
      }
      object.matrix.multiplyMatrices(parentInverse,m).multiply(world);
      object.updateWorldMatrix(false,true,true);
    }
  }
  prompt(player,yaw,pitch,castWorld){
    const cp=Math.cos(pitch);
    const id=usableDoor(this.doors,eyePosition(player),{x:-Math.sin(yaw)*cp,y:Math.sin(pitch),z:-Math.cos(yaw)*cp},castWorld);
    if(!id)return '';
    const state=this.doors.states.get(id);
    if(Math.abs(doorFraction(state,this.doors.clock())-state.to)>.001)return '';
    return state.to===0?'开门':'关门';
  }
  status(){
    return this.bindings.map(({def,object,last})=>({id:def.id,fraction:last,world:object.matrixWorld.toArray()}));
  }
}

