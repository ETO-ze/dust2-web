/** Validate the actual delivered files, not merely the compatibility list.
 * The audit runs off the simulation thread as part of release preparation.
 * A missing slot, UV stream or image fails the build before the new index
 * can become visible. No attempt is made to synthesize a missing finish.
 */
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {isPristine} from '../shared/finish-policy.js';

const assert=(ok,message)=>{if(!ok)throw Error(message);};
const positive=n=>Number.isSafeInteger(n)&&n>0;
const slot=(list,index,key)=>{
  assert(Number.isSafeInteger(index)&&index>=0&&list?.[index],'Missing '+key);
  return list[index];
};
const png=Buffer.from('89504e470d0a1a0a','hex');
function verifyImage(data,mime){
  if(mime==='image/png'){
    assert(data.subarray(0,8).equals(png)&&data.toString('ascii',12,16)==='IHDR'&&
      data.readUInt32BE(16)>0&&data.readUInt32BE(20)>0&&
      data.toString('ascii',data.length-8,data.length-4)==='IEND','Broken PNG');
  }else if(mime==='image/jpeg'){
    assert(data.readUInt16BE(0)===0xffd8&&data.readUInt16BE(data.length-2)===0xffd9,'Broken JPEG');
  }else if(mime==='image/webp'){
    assert(data.toString('ascii',0,4)==='RIFF'&&data.toString('ascii',8,12)==='WEBP'&&
      data.readUInt32LE(4)+8===data.length,'Broken WebP');
  }else throw Error('Unrecognized texture encoding');
}
function inside(n,length,limit){
  assert(Number.isSafeInteger(n)&&n>=0&&positive(length)&&n+length<=limit,'Data outside GLB');
}
export function inspectModel(data,skin){
  assert(data.length>=32&&data.readUInt32LE(0)===0x46546c67&&data.readUInt32LE(4)===2&&
    data.readUInt32LE(8)===data.length,'Not a complete glTF 2.0 file');
  const offset=20+data.readUInt32LE(12);
  assert(offset%4===0&&offset+8<=data.length&&data.readUInt32LE(16)===0x4e4f534a&&
    data.readUInt32LE(offset+4)===0x004e4942&&data.readUInt32LE(offset)+offset+8===data.length,
    'Invalid GLB chunks');
  const j=JSON.parse(data.toString('utf8',20,offset)),start=offset+8;
  assert(j.buffers?.length===1&&!j.buffers[0].uri,'Embedded buffer required');
  const length=j.buffers[0].byteLength;
  inside(0,length,data.length-start);
  for(const v of j.bufferViews||[]){
    assert(v.buffer===0,'Unexpected buffer');
    inside(v.byteOffset??0,v.byteLength,length);
  }
  const images=new Set(),paints=new Set(),materials=new Set(),glass=new Set();
  let primitives=0;
  for(const mesh of j.meshes||[])for(const p of mesh.primitives||[]){
    primitives++;
    const pos=slot(j.accessors,p.attributes?.POSITION,'geometry');
    assert(positive(pos.count),'No vertices');
    const m=slot(j.materials,p.material,'material');
    const surface=m.pbrMetallicRoughness;
    // This transparent optical insert is intentionally a scalar material.
    // No opaque face or named-but-opaque insert can opt out of validation.
    if(m.name==='shared_scope_lens'&&m.alphaMode==='BLEND'&&surface?.baseColorFactor?.[3]<=.05){
      glass.add(p.material);continue;
    }
    const refs=[surface?.baseColorTexture,m.normalTexture,surface?.metallicRoughnessTexture];
    for(const ref of refs){
      const texture=slot(j.textures,ref?.index,'base color, normal or ORM texture');
      const uv=slot(j.accessors,p.attributes['TEXCOORD_'+(ref.texCoord??0)],'UVs');
      assert(uv.count===pos.count&&uv.type==='VEC2','UV count mismatch');
      const idx=texture.extensions?.EXT_texture_webp?.source??texture.source;
      if(images.has(idx))continue;
      const image=slot(j.images,idx,'embedded image');
      assert(!image.uri,'External image');
      const v=slot(j.bufferViews,image.bufferView,'texture buffer');
      const begin=start+(v.byteOffset??0);
      verifyImage(data.subarray(begin,begin+v.byteLength),image.mimeType);
      images.add(idx);
    }
    materials.add(p.material);
    if(m.extras?.paintkit!=null)paints.add(m.extras);
  }
  assert(materials.size&&images.size,'No textured surfaces');
  if(skin){
    assert(isPristine(skin),'Unavailable wear or pattern');
    if(skin.paintkit){
      const match=[...paints].some(m=>m.paintkit===skin.paintkit&&m.wear===skin.wear&&
        (skin.patternSeed==null||m.patternSeed===skin.patternSeed)&&
        (skin.referenceSeed==null||(skin.referenceSeed===m.referenceSeed&&skin.projection===m.projection))&&
        (!skin.modelKey||skin.modelKey===m.modelKey));
      assert(match,'No material with the advertised finish, wear and pattern');
    }
  }
  return {images:images.size,materials:materials.size,glass:glass.size,primitives};
}

// Menu music is optional. All ten live match events must be present.
export const kitCues=Object.freeze(['roundStart','startAction','roundWon','roundLost','mvp',
  'matchEnd','bombPlanted','bombWarning','roundWarning','death']);
export function checkCues(kit){
  for(const cue of kitCues)assert(kit.cues?.[cue],kit.id+' missing music cue '+cue);
}

export async function auditLibrary(catalog,resolve){
  const totals={models:0,materials:0,glass:0,images:0,primitives:0,previews:0,clips:0,cues:0,withoutMenu:[]};
  const clips=new Set(),previews=new Set();
  const model=async(id,key,skin)=>{
    try{
      const result=inspectModel(await readFile(resolve(key)),skin);
      for(const [k,v] of Object.entries(result))totals[k]+=v;
      totals.models++;
    }catch(error){throw Error(id+' / '+path.basename(key)+' / '+error.message,{cause:error});}
  };
  for(const skin of [...catalog.skins,...catalog.gloves??[]]){
    await model(skin.id,skin.model,skin);
    previews.add(skin.preview);
  }
  for(const agent of catalog.agents){
    await model(agent.id,agent.body);
    await model(agent.id,agent.arms);
    previews.add(agent.preview);
  }
  for(const item of catalog.equipment)await model(item.id,item.model);
  for(const key of previews)verifyImage(await readFile(resolve(key)),'image/webp');
  totals.previews=previews.size;
  for(const kit of catalog.music){
    checkCues(kit);
    if(!kit.cues.menu)totals.withoutMenu.push(kit.id);
    for(const file of Object.values(kit.cues)){
      totals.cues++;
      clips.add(file);
    }
  }
  for(const key of clips){
    const buf=await readFile(resolve(key));
    assert(buf.length>128&&(buf.toString('ascii',0,3)==='ID3'||(buf.readUInt16BE(0)&0xffe0)===0xffe0),
      'Unrecognized MP3 header: '+key);
  }
  totals.clips=clips.size;
  return totals;
}
