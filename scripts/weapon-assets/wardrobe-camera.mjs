import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';

const phase=document.querySelector('[role=status]'),status=document.querySelector('progress');
const frame=document.querySelector('canvas'),ctx=frame.getContext('2d',{alpha:true});
const renderer=new T.WebGLRenderer({alpha:true,preserveDrawingBuffer:true,antialias:true,powerPreference:'high-performance'});
renderer.setSize(1280,960,false);
renderer.setClearColor(0,0);
renderer.toneMapping=T.ACESFilmicToneMapping;
renderer.toneMappingExposure=.6;
const room=new RoomEnvironment(),environment=new T.PMREMGenerator(renderer);
const scene=new T.Scene(),profile=environment.fromScene(room,.05,1,90);
scene.environment=profile.texture;
room.dispose();environment.dispose();
scene.add(new T.HemisphereLight(0xf4f8ff,0xffe5cd,.91));
for(const [col,power,x,y,z] of [[0xfff5e7,2.27,-1.67,1.5,2],[0xbaddff,2.8,1.5,1.7,-1.4],
  [0xffc49a,1.48,-2,.48,-1.8],[0xe7fbff,.54,1,-1,1.75]]){
 const light=new T.DirectionalLight(col,power);
 light.position.set(x,y,z);
 scene.add(light);
}
const camera=new T.OrthographicCamera(-2,2,1.5,-1.5,.01,20);
camera.position.z=6;
const loader=new GLTFLoader();
const params=new URL(location.href).searchParams;
const choices=new Set((params.get('pick')||'').split(',').filter(Boolean));
function dispose(item){
 const mats=new Set(),maps=new Set(),meshes=new Set(),bones=new Set();
 item.traverse(o=>{
  if(o.isSkinnedMesh)bones.add(o.skeleton);
  if(!o.isMesh)return;
  meshes.add(o.geometry);
  for(const m of [].concat(o.material||[])){
    mats.add(m);
    for(const x of Object.values(m))if(x?.isTexture)maps.add(x);
  }
 });
 item.removeFromParent();
 for(const o of [...meshes,...mats,...bones,...maps])o.dispose();
 for(const map of maps)map.image?.close?.();
 item.clear();renderer.renderLists.dispose();
}
// A few legacy skinned meshes bind outside their rest box. Measure projected
// coverage in the actual skin pose, then adjust the orthographic lens. Every
// output pixel comes from a fresh supersampled render of the model.
const gl=renderer.getContext(),coverage=new Uint8Array(1280*960*4);
function coverageBox(){
 const w=1280,h=960;
 gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,coverage);
 let x0=w,x1=-1,y0=h,y1=-1;
 for(let y=0;y<h;y++)for(let x=0,i=y*w*4+3;x<w;x++,i+=4)if(coverage[i]>48){
  if(x<x0)x0=x;if(x>x1)x1=x;if(y<y0)y0=y;if(y>y1)y1=y;
 }
 if(x0>=x1||y0>=y1)throw Error('没有可见模型');
 return {x:(x0+x1+1-w)*2/w,y:(y0+y1+1-h)*1.5/h,zoom:Math.min(w*.928/(x1-x0+1),h*.87/(y1-y0+1)),
          edge:x0<2||y0<2||x1>=w-2||y1>=h-2};
}
function framePose(){
 camera.position.set(0,0,6);camera.zoom=.48;
 let box;
 for(let i=0;i<4;i++){
  camera.updateProjectionMatrix();renderer.render(scene,camera);
  box=coverageBox();
  if(!box.edge)break;
  camera.zoom*=.5;
 }
 if(box.edge)throw Error('模型超出取景框');
 camera.position.x+=box.x/camera.zoom;camera.position.y+=box.y/camera.zoom;camera.zoom*=box.zoom;
 camera.updateProjectionMatrix();
 renderer.render(scene,camera);
}
// Ignore the detached helper props that the game only reveals during animations.
// Match the exclusions used by finish_render.py without changing the source GLB.
function restPose(mesh){
 if(!mesh.isSkinnedMesh)return;
 const hidden=new Set(mesh.skeleton.bones.flatMap((bone,i)=>/^(?:shell|loader_)/.test(bone.name)?[i]:[]));
 const {index,attributes}=mesh.geometry;
 if(!hidden.size||!index||!attributes.skinIndex)return;
 const keep=[],hide=i=>hidden.has(attributes.skinIndex.getX(index.getX(i)));
 for(let i=0;i<index.count;i+=3){
  if(hide(i)&&hide(i+1)&&hide(i+2))continue;
  keep.push(index.getX(i),index.getX(i+1),index.getX(i+2));
 }
 if(!keep.length)mesh.visible=false;
 else if(keep.length!==index.count)mesh.geometry.setIndex(keep);
}
async function draw(item){
 const {scene:model}=await loader.loadAsync('/model/'+item.id);
 const group=new T.Group(),rig=new T.Group();
 scene.add(group);group.add(rig);rig.add(model);
 try{
  model.traverse(obj=>{
   if(!obj.isMesh)return;
   restPose(obj);
   obj.frustumCulled=false;
   for(const mat of [].concat(obj.material)){
    if(mat.map)mat.map.anisotropy=8;
    mat.envMapIntensity=.65;
   }
  });
  model.rotation.y=Math.PI/2;
  const blade=item.group==='knife';
  if(item.family==='push')rig.rotation.set(-.5,-.24,.32,'ZYX');
  else rig.rotation.set(-.12,-.245,blade ? .99 : -.159,'ZYX');
  rig.updateWorldMatrix(true,true);
  const box=new T.Box3().setFromObject(rig,true),ext=box.getSize(new T.Vector3());
  const scale=Math.min(3.73/ext.x,2.63/ext.y);
  if(!Number.isFinite(scale)||scale<=0)throw Error('无有效边界 '+item.id);
  group.position.copy(box.getCenter(new T.Vector3())).multiplyScalar(-scale);
  group.scale.setScalar(scale);
  framePose();
  ctx.clearRect(0,0,frame.width,frame.height);
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(renderer.domElement,0,0,frame.width,frame.height);
  const bytes=await new Promise(resolve=>frame.toBlob(resolve,'image/webp',.935));
  if(!bytes||bytes.size<1024)throw Error('图像输出失败');
  const saved=await fetch('/frame/'+item.id,{method:'POST',body:bytes});
  if(!saved.ok&&saved.status!==409)throw Error('图像写入失败 '+saved.status);
 }finally{dispose(group);}
}
try{
 const items=await (await fetch('/items.json')).json(),unique=new Set();
 const active=items.filter(item=>{
  if(choices.size&&!choices.has(item.id))return false;
  const family=item.family||item.group;
  if(params.has('families')&&unique.has(family))return false;
  unique.add(family);
  return !item.done;
 });
 const batch=active.slice(0,Number(params.get('count')||active.length));
 status.max=batch.length||1;
 for(let index=0;index<batch.length;index++){
  const item=batch[index];phase.textContent=(index+1)+' / '+batch.length+' · '+item.id;
  await draw(item);status.value=index+1;
 }
 phase.textContent='完成 · '+batch.length+' 张';
}catch(error){phase.textContent='失败 · '+phase.textContent+' · '+error.message;}
finally{profile.dispose();renderer.dispose();}
