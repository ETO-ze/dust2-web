import {Skeleton,SkinnedMesh} from 'three';
import {getGlove,DEFAULT_GLOVE} from '../shared/gloves.js';
import {fetchCachedAsset} from './loading.js';
import {gameGLTFLoader} from './gltf-loader.js';
import {takePreloadedSkin} from './room-skin-preload.js';

const models=new Map(),pending=new Map(),retry=new Map();
const applied=new WeakMap();

// The asset contains two independent pairs of primitives sharing textures.
// Do not parent its rest skeleton into the actor or replace the agent's arms.
export function gloveMeshes(scene){
  const groups={};
  for(const mode of ['view','world']){
    const group=scene.getObjectByName('glove_'+mode);
    const hands=[];
    group?.traverse(o=>{if(o.isSkinnedMesh)hands.push(o);});
    if(hands.length!==2||hands.some(h=>!h.material.map||!h.material.normalMap||!h.material.roughnessMap))
      throw Error('手套模型或贴图不完整');
    groups[mode]=hands;
  }
  return groups;
}

export async function loadGlove(id,{signal,onProgress}={}){
  const item=getGlove(id);
  if(!item)throw Error('手套不在本机目录中');
  signal?.throwIfAborted();
  if(models.has(id))return models.get(id);
  if(pending.has(id))return pending.get(id);
  const task=(async()=>{
    const url=new URL(item.model,document.baseURI);
    const response=takePreloadedSkin(item)||await fetchCachedAsset(url.href,{signal,onProgress,bytes:item.bytes,sha256:item.sha256});
    if(!response.ok)throw Error('手套文件读取失败');
    const asset=await gameGLTFLoader(undefined,{signal}).parseAsync(await response.arrayBuffer(),new URL('.',url).href);
    const groups=gloveMeshes(asset.scene);
    models.set(id,groups);
    retry.delete(id);
    return groups;
  })();
  pending.set(id,task);
  try{return await task;}
  catch(error){if(!signal?.aborted)retry.set(id,performance.now()+30000);throw error;}
  finally{pending.delete(id);}
}

function request(id){
  if(!pending.has(id)&&performance.now()>=(retry.get(id)||0)&&typeof document!=='undefined')
    void loadGlove(id).catch(()=>{});
}

function targets(root,mode){
  const original=[];
  root.traverse(o=>{
    if(!o.isSkinnedMesh)return;
    const m=o.material;
    if(mode==='world'?/^glove_(fullfinger|hardknuckle)/.test(m.name):m.userData?.paintkit===10038||/^Hedge Maze /.test(m.name))
      original.push(o);
  });
  return original;
}

// Combine by joint name, never by numeric index. A missing joint leaves both
// original gloves visible. The same new skeleton serves both sides of a pair.
export function bindGlovePair(original,hands){
  const base=original[0];
  if(!base||!hands||hands.length!==2)return null;
  const native=base.skeleton;
  const index=new Map(native.bones.map((bone,i)=>[bone.name,i]));
  const order=hands[0].skeleton.bones.map(bone=>index.get(bone.name));
  if(!order.length||order.some(i=>i===undefined)||hands[1].skeleton.bones.length!==order.length||
    hands[1].skeleton.bones.some((b,i)=>b.name!==native.bones[order[i]].name))return null;
  const shared=order.length===native.bones.length&&order.every((v,i)=>i===v);
  const rig=shared?native:new Skeleton(order.map(i=>native.bones[i]),order.map(i=>native.boneInverses[i]));
  const meshes=hands.map(hand=>{
    const child=new SkinnedMesh(hand.geometry,hand.material);
    child.name=hand.material.name;
    child.castShadow=base.castShadow;child.receiveShadow=base.receiveShadow;child.frustumCulled=false;
    child.position.copy(base.position);child.quaternion.copy(base.quaternion);child.scale.copy(base.scale);
    child.bind(rig,base.bindMatrix);
    base.parent.add(child);
    return child;
  });
  const visibility=original.map(o=>o.visible);
  for(const mesh of original)mesh.visible=false;
  return ()=>{
    for(const mesh of meshes)mesh.removeFromParent();
    if(!shared)rig.dispose();
    original.forEach((o,i)=>{o.visible=visibility[i];});
  };
}

export function syncGloves(root,mode,selection){
  if(!root?.traverse)return;
  const id=getGlove(selection)?.id||DEFAULT_GLOVE;
  let state=applied.get(root);
  if(!state){
    state={base:targets(root,mode),active:null,release:null};
    applied.set(root,state);
  }
  if(!state.base.length||state.active===id)return;
  state.release?.();state.release=null;state.active=null;
  // Every local first-person arm rig already includes the default finish.
  if(mode==='view'&&id===DEFAULT_GLOVE){state.active=id;return;}
  const pair=models.get(id);
  if(!pair){request(id);return;}
  state.release=bindGlovePair(state.base,pair[mode]);
  state.active=id;
}
