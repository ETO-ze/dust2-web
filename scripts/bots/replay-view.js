import * as THREE from 'three';
import {GLTFLoader} from './vendor/loaders/GLTFLoader.js';

const rad=Math.PI/180;
function disposeMap(root){
  if(!root)return;
  root.traverse(o=>{
    o.geometry?.dispose();
    for(const m of [].concat(o.material||[]))m.dispose();
  });
}
export function createView(canvas){
  const renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'});
  renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.6));
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(74,1,.035,750);
  camera.rotation.order='YXZ';scene.background=new THREE.Color(0x9fb9c7);
  const world=new THREE.Group();scene.add(world);
  const light=new THREE.HemisphereLight(0xf8f4df,0x74838a,2.3);scene.add(light);
  const actorGeometry=new THREE.CapsuleGeometry(.22,1.23,3,8);
  const faceGeometry=new THREE.BoxGeometry(.12,.12,.37);
  const materials={CT:new THREE.MeshStandardMaterial({color:0x4f9df3}),T:new THREE.MeshStandardMaterial({color:0xe9a34c})};
  const flash=new THREE.MeshBasicMaterial({color:0xffee9c});
  const cloudGeometry=new THREE.SphereGeometry(1,13,8);
  const cloudMaterial=new THREE.MeshBasicMaterial({color:0x91a1a8,transparent:true,opacity:.5,depthWrite:false});
  const fireMaterial=new THREE.MeshBasicMaterial({color:0xf29d3c,transparent:true,opacity:.66,depthWrite:false});
  const actors=new Map(),effects=new Map();
  let mapId,mapMesh,loadJob,generation=0,effectGame,lastWidth=0,lastHeight=0;
  let shots=new Map(),areaEvents=[];
  function load(id){
    if(mapId===id&&loadJob)return loadJob;
    const token=++generation;mapId=id;
    loadJob=new GLTFLoader().loadAsync('/map/'+id+'/map.gltf').then(result=>{
    if(token!==generation){disposeMap(result.scene);return;}
    if(mapMesh){world.remove(mapMesh);disposeMap(mapMesh);}
    // Use the same Source/glTF coordinate conversion as client/private-map-scene.js.
    mapMesh=result.scene;mapMesh.rotation.y+=Math.PI/2;world.add(mapMesh);
    }).catch(error=>{if(token===generation)loadJob=null;throw error;});
    return loadJob;
  }
  function actor(id,team){
    if(!actors.has(id)){
      const root=new THREE.Group(),body=new THREE.Mesh(actorGeometry,materials[team]),nose=new THREE.Mesh(faceGeometry,materials[team]);
      body.position.y=.84;nose.position.set(0,1.45,-.24);root.add(body,nose);world.add(root);
      actors.set(id,{root,body,nose});
    }
    const a=actors.get(id);a.body.material=materials[team];a.nose.material=materials[team];return a;
  }
  function draw(game,index,selected){
    if(!mapMesh||!game)return;
    const width=canvas.clientWidth,height=canvas.clientHeight;if(!width||!height)return;
    if(width!==lastWidth||height!==lastHeight){renderer.setSize(width,height,false);lastWidth=width;lastHeight=height;}
    camera.aspect=width/height;
    const id=selected!==''?selected:Object.keys(game.players)[0];
    const p=game.players[id],f=p?.frames[index];if(!f){renderer.clear();return;}
    camera.position.set(f[0],f[1]+1.62-.67*(f[6]||0),f[2]);
    camera.rotation.set(-f[4]*rad,(f[3]-90)*rad,0,'YXZ');
    const scope={awp:[90,40,10],ssg08:[90,40,15],scar20:[90,40,15],g3sg1:[90,40,15],aug:[90,45],sg553:[90,45]}[f[7]];
    const horizontal=scope?.[f[8]]||90;
    camera.fov=2*Math.atan(Math.tan(horizontal*rad/2)/(4/3))/rad;camera.updateProjectionMatrix();
    for(const a of actors.values())a.root.visible=false;
    const tick=game.first+index*game.step;
    if(effectGame!==game){
      for(const e of effects.values())world.remove(e);effects.clear();shots=new Map();areaEvents=[];
      for(const e of game.events){
        if(e[1]==='effect'&&Array.isArray(e[4]))areaEvents.push(e);
        if(e[1]==='shot'){if(!shots.has(e[0]))shots.set(e[0],new Set());shots.get(e[0]).add(e[2]);}
      }
      effectGame=game;
    }
    const firing=new Set();
    for(let t=tick;t>tick-game.rate*.08;t--)for(const who of shots.get(t)||[])firing.add(who);
    for(const [key,track] of Object.entries(game.players)){
      const v=track.frames[index];if(!v||!v[5]||key===id)continue;
      const a=actor(key,track.side);a.root.visible=true;a.root.position.set(v[0],v[1],v[2]);
      a.root.rotation.y=(v[3]-90)*rad;a.root.scale.y=1-.33*(v[6]||0);
      if(firing.has(Number(key)))a.nose.material=flash;
    }
    for(const e of effects.values())e.visible=false;
    for(const e of areaEvents){
      if(tick<e[0])break;
      const smoke=e[3].includes('smoke'),burn=/inferno|molotov|incgrenade/.test(e[3]);
      const duration=smoke?18:burn?7:.18,age=(tick-e[0])/game.rate;
      if(age>duration)continue;
      let mesh=effects.get(e);if(!mesh){mesh=new THREE.Mesh(cloudGeometry,smoke?cloudMaterial:fireMaterial);effects.set(e,mesh);world.add(mesh);}
      mesh.visible=true;mesh.position.set(e[4][0],e[4][1]+(smoke?1.2:.15),e[4][2]);
      const radius=(smoke?3.9:burn?2.1:.5)*Math.min(1,.2+age*3);mesh.scale.set(radius,radius*(burn?.18:smoke?.7:1),radius);
    }
    renderer.render(scene,camera);
  }
  return {load,draw};
}
