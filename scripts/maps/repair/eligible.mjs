// Collect only static, active primitives. This is an offline allow-list, not
// permission to draw every object from the artist's scene in a live match.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {Matrix4, Vector3, Quaternion} from 'three';
import {PRIVATE_BREAKABLES} from '../../../shared/private-map-breakables-data.js';
import {CACHE_GRILLES} from '../../../shared/cache-grilles-data.js';
import {SOURCE_DOORS} from '../../../shared/private-map-doors-data.js';
import {SOURCE_LADDERS} from '../../../shared/private-map-ladders-data.js';
import {disabledBrushModels,sourceBrushHidden} from '../source-brush-visibility.mjs';
import {inactiveVisualPropNodes} from '../inactive-source-props.mjs';
import {nukeVentPoses} from '../nuke-vent-poses.mjs';

const [id,src,expected]=process.argv.slice(2);
const bytes=fs.readFileSync(src);
if(createHash('sha256').update(bytes).digest('hex')!==expected) throw Error('Mismatched source: '+id);
const doc=JSON.parse(bytes);
const entities=path.resolve(path.dirname(src),'../source/entities.txt');
const text=fs.existsSync(entities)?fs.readFileSync(entities,'utf8'):'';
const off=disabledBrushModels(text,id);
const skip=inactiveVisualPropNodes(doc,text);
for (const door of SOURCE_DOORS[id]?.doors||[]) skip.add(door.sourceNodeIndex);
if (id==='de_nuke') skip.add(nukeVentPoses(doc,src).nodeIndex);
for (const set of [PRIVATE_BREAKABLES,CACHE_GRILLES]) {
  if (set.mapId!==id) continue;
  if (expected!==set.renderSha256) throw Error('Outdated breakable set');
  for (const p of set.objects) {
    for(const i of p.nodeIndices) skip.add(i);
    for(const i of p.restoredNodeIndices||[]) skip.add(i);
  }
  for (const i of set.initialHiddenNodeIndices) skip.add(i);
}

const instances=[],overlays=[];
function visit(i,parent) {
  const n=doc.nodes[i],name=n.name||'';
  if (skip.has(i) || sourceBrushHidden(name,off) ||
      /shadowonly|blocklight|cubemap|_shadow\.mesh|reflectionprobe|retake_[ab]site|toolsclip|_occluder|fogvolume/i.test(name)) return;
  const local=n.matrix?new Matrix4().fromArray(n.matrix):new Matrix4().compose(
    new Vector3(...(n.translation||[0,0,0])),new Quaternion(...(n.rotation||[0,0,0,1])),new Vector3(...(n.scale||[1,1,1])));
  const matrix=parent.clone().multiply(local);
  if(/_overlay|mesh_overlay/i.test(name)) {
    // Only the separately audited static sign layers. They cannot become
    // structural geometry or take part in the visibility reference.
    const spray=id==='de_anubis' && i===127 && name==='n0_lr0_c113_s_mesh_overlay113.meshset_0';
    if((id==='de_cache' || spray) && n.mesh!=null)overlays.push([i,matrix.toArray()]);
    return;
  }
  if(n.mesh!=null) instances.push([i,matrix.toArray()]);
  for(const child of n.children||[]) visit(child,matrix);
}
for(const i of doc.scenes[doc.scene||0].nodes)visit(i,new Matrix4());
process.stdout.write(JSON.stringify({instances,overlays,ladders:SOURCE_LADDERS[id]}));
