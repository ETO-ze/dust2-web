import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

// Shared static scene assets, baked from the equipped CS2 model at bind pose.
// Each chunk uses the build's asset base, including local/mobile installations.
const urls=import.meta.glob('./assets/utility-world/*.glb',{eager:true,query:'?url',import:'default'});
const templates=new Map(),pending=new Map(),retryAfter=new Map(),loader=new GLTFLoader();
export function worldUtility(id){return templates.get(id);}
export function prepareWorldUtility(id){
  if(pending.has(id))return pending.get(id);
  if(performance.now()<(retryAfter.get(id)||0))return;
  const url=urls['./assets/utility-world/'+id+'.glb'];if(!url)return;
  const load=loader.loadAsync(url).then(g=>{
    if(g.asset.extras?.wick)g.scene.userData.wick=g.asset.extras.wick;
    templates.set(id,g.scene);return g.scene;
  }).catch(()=>{pending.delete(id);retryAfter.set(id,performance.now()+15000);});
  pending.set(id,load);return load;
}
export function fallbackUtility(id,cache){
  if(cache.has(id))return cache.get(id);
  const mat=(color,extra={})=>new THREE.MeshStandardMaterial({color,roughness:.56,metalness:.28,...extra});
  const g=new THREE.Group();
  function part(shape,material,y=0){const m=new THREE.Mesh(shape,material);m.position.y=y;g.add(m);return m;}
  if(id==='defusekit')part(new THREE.BoxGeometry(.23,.10,.17),mat(0x506054));
  else if(id==='molotov'){
    part(new THREE.CylinderGeometry(.036,.043,.17,10),mat(0x70421d));
    part(new THREE.CylinderGeometry(.015,.034,.066,10),mat(0x496335),.111);
    part(new THREE.ConeGeometry(.016,.055,5),mat(0xff9b37,{emissive:0xff6a14}),.17);
  }else{
    const colors={hegrenade:0x50542a,flashbang:0x939899,smokegrenade:0x84968a,incgrenade:0xa5442f,decoy:0x526347};
    const body=id==='hegrenade'?new THREE.SphereGeometry(.053,10,8):new THREE.CylinderGeometry(.034,.034,.13,10);
    part(body,mat(colors[id]));part(new THREE.CylinderGeometry(.035,.035,.013,10),mat(id==='smokegrenade'?0xe08137:0x43494a),.036);
    const lever=part(new THREE.BoxGeometry(.018,.068,.012),mat(0x555957),.026);lever.position.x=.041;lever.rotation.z=.24;
  }
  cache.set(id,g);return g;
}
