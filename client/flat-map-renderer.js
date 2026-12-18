import * as THREE from 'three';
import {attachAtelier} from './atelier-materials.js';
import {attachReceiver} from './light-receivers.js';
import {mapLightingUniforms} from './map-lighting.js';
import {batchStaticTiles} from './static-map-batches.js';
import {installMapTrim} from './map-trim.js';
import {installRepairs} from './map-repairs.js';
import {createFlatWireFence,prepareWireFence} from './flat-wire-fence.js';
import {applySurfaceDetail} from './flat-surface-detail.js';
import {applySandstoneStudy} from './sandstone-study.js';
import {applySandstoneRail} from './sandstone-rail.js';
import {addArchitecturalFinish, architecturalFinish} from './architectural-finishes.js';
import {addMirageFinish,lastMirageFinishTag,useMirageFinish} from './mirage-finish-atlas.js';

function applyStaticSurfaces(material,depth,finish,mapId) {
  // Only reviewed, isolated decals use reserved COLOR_0 alpha values 251–254.
  // Keep the original texture alpha and the opaque wall behind each decal.
  const mirage = finish && mapId === 'de_mirage';
  if(mirage) useMirageFinish(material);
  material.customProgramCacheKey = () => `flat-static-${depth ? 'depth' : 'base'}-${finish ? mapId : 'unpainted'}-${mirage ? 'tiles' : 'v1'}`;
  material.onBeforeCompile = shader => {
    const vary = finish ? 'varying vec3 finishWorld; varying vec2 finishTag;' : '';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>','#include <common>\n'+vary)
      .replace('#include <color_vertex>', `
      #include <color_vertex>
      ${depth ? 'float surfaceLayer = 0.;' : ''}
      ${finish ? 'finishTag=vec2(0.);' : ''}
      #ifdef USE_COLOR_ALPHA
        float alphaByte = floor(color.a * 255. + .5);
        ${depth ? `
        if (alphaByte >= 251. && alphaByte <= 254.) {
          surfaceLayer = 255. - alphaByte;
          vColor.a = 1.;
        }
        ` : ''}
        ${finish ? `
        if (alphaByte >= 90. && alphaByte <= ${mirage ? lastMirageFinishTag : 103}.) {
          float k=alphaByte-89.;
          finishTag=vec2(k,k*k);
          vColor.a=1.;
        }
        ` : ''}
      #endif
    `).replace('#include <project_vertex>', `
      #include <project_vertex>
      ${depth ? `
      if (surfaceLayer > 0. && gl_Position.w > 0.) {
        float metres = .006 + .004 * (surfaceLayer - 1.);
        float offset = abs(projectionMatrix[3][2]) * metres / max(gl_Position.w,.2);
        gl_Position.z -= offset + 1.8e-7 * surfaceLayer * gl_Position.w;
      }
      ` : ''}
      ${finish ? 'finishWorld=(modelMatrix*vec4(transformed,1.)).xyz;' : ''}
    `);
    if (mirage) addMirageFinish(shader);
    else if (finish) addArchitecturalFinish(shader,finish);
  };
}

// GLTFLoader has resolved any alpha textures by this point. Use one Lambert
// material per parsed variant, including variants produced for vertex colours.
export function applyFlatMaterials(root, detailTexture, mapId, atelier = null) {
  const replacements = new Map();
  let owners=0;
  const design = architecturalFinish(mapId);
  const replace = original => {
    if (replacements.has(original)) return replacements.get(original);
    if (original.userData.performanceFence === true) {
      const wire = createFlatWireFence(original.visible && !original.userData.flatHidden);
      replacements.set(original, wire);
      return wire;
    }
    const baked=original.userData.bakedSurface===true;
    const Surface=baked?THREE.MeshBasicMaterial:THREE.MeshLambertMaterial;
    const material = new Surface({
      color: original.color, map: original.map || null, side: original.side,
      transparent: original.transparent, opacity: original.opacity, alphaTest: original.alphaTest,
      depthWrite: original.depthWrite, vertexColors: original.vertexColors,
      visible: original.visible && !original.userData.flatHidden,
      polygonOffset: baked || !!original.userData.flatOverlay, polygonOffsetFactor: baked?1:-1, polygonOffsetUnits: baked?1:-1,
    });
    const depth = original.userData.flatSurfaceDepth === 1;
    const finish = original.userData.architecturalFinish === 1 ? design : null;
    if(baked)material.toneMapped=false;
    if(mapId==='de_dust2' && original.userData.sandstoneRail && baked && original.map){
      applySandstoneRail(material);
    }else if(mapId==='de_dust2' && original.userData.sandstoneStudy && baked && !original.map){
      applySandstoneStudy(material);
    }else if(baked && (depth || finish)){
      // Seven maps use the new table directly. Mirage keeps its specialist fixture atlas.
      applyStaticSurfaces(material,depth,atelier && mapId!=='de_mirage' ? null : finish,mapId);
    }else if(detailTexture && original.userData.surfaceMaterialVersion===1 && baked && !original.map){
      applySurfaceDetail(material,detailTexture,mapId);
    }
    if (original.map && !original.userData.sourcePropAlbedo) {
      // Preserve the exact source alpha test without sampling decorative RGB.
      material.onBeforeCompile = shader => {
        shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>',
          'diffuseColor.a *= texture2D(map, vMapUv).a;');
      };
    }
    if (atelier && (baked || original.userData.propFinish) && !material.transparent) {
      if (baked) {
        const paint = !!(finish || original.userData.sandstoneStudy) &&
          (!material.map || mapId==='de_mirage' && !!finish);
        const reflectOnly=!paint && !!material.map && original.userData.architecturalFinish===1;
        attachAtelier(material,atelier,paint,original.userData.projectedDepthFinish,original.userData.drumProfile,reflectOnly);
        if (original.userData.sourcePropAlbedo && !original.userData.flatOverlay) {
          material.userData.batchSurface=JSON.stringify(original.userData);
        }
      } else {
        attachReceiver(material,atelier,mapLightingUniforms(atelier),original.userData.propFinish);
      }
      owners++;
      const release=()=>{
        material.removeEventListener('dispose',release);
        if (!--owners) atelier.dispose();
      };
      material.addEventListener('dispose',release);
    }
    replacements.set(original, material);
    return material;
  };
  root.traverse(mesh => {
    if (mesh.isLineSegments) {
      mesh.material.toneMapped=false;
      mesh.material.depthWrite=false;
      mesh.renderOrder=1;
      return;
    }
    if (!mesh.isMesh) return;
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(replace) : replace(mesh.material);
    if (Array.isArray(mesh.material)?mesh.material.some(m=>m.userData.performanceFence):mesh.material.userData.performanceFence)
      prepareWireFence(mesh);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
  });
  if (owners && atelier.refit) {
    atelier.repair=installRepairs(root,atelier.refit);
    atelier.refit=null;
  }
  if (owners && !atelier.baking) {
    atelier.batches=batchStaticTiles(root);
    atelier.trim=installMapTrim(root,mapId,atelier.layout);
  }
  if (!owners) atelier?.dispose();
  for (const original of replacements.keys()) original.dispose();
}

