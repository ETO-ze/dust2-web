// One immutable block for the short match cues used by all nine rooms.
// Only compiled assets are eligible. Menu music and custom packs stay on demand.
const sha=/^[a-f\d]{64}$/;
export const MAX_EFFECT_BYTES=12*1024*1024;
const types={mp3:'audio/mpeg',ogg:'audio/ogg',json:'application/json'};
export function effectIndex(files){
 const unique=new Map();
 let logicalBytes=0,count=0;
 for(const file of files){
  if(file.group!=='audio')continue;
  if(!/^assets\/audio\/(?:(?:cs2|music)\/)?[\w .-]+\.(?:mp3|ogg|json)$/.test(file.path)
   ||!Number.isSafeInteger(file.bytes)||file.bytes<1||!sha.test(file.sha256)
   ||file.path.startsWith('assets/audio/music/')&&!file.path.endsWith('/manifest.json'))return null;
  const existing=unique.get(file.sha256);
  if(existing&&existing.bytes!==file.bytes)return null;
  if(!existing)unique.set(file.sha256,file);
  logicalBytes+=file.bytes;
  if(++count>2048||logicalBytes>2*MAX_EFFECT_BYTES)return null;
 }
 if(!count)return null;
 let bytes=0;
 const index=new Map(),lines=[];
 for(const id of [...unique.keys()].sort()){
  const file=unique.get(id);
  index.set(id,{...file,offset:bytes});
  lines.push(id+' '+file.bytes);
  bytes+=file.bytes;
 }
 if(bytes>MAX_EFFECT_BYTES)return null;
 return {index,bytes,fingerprint:lines.join('\n'),logicalBytes,count};
}
export function packInfo(text){
 const match=/^fx1:([0-9a-f]{64}):([0-9a-f]{64})$/.exec(text||'');
 return match?{key:match[1],sha256:match[2],path:'assets/dusk-fx-'+match[2].slice(0,8)+'.bin'}:null;
}
export function effectResponse(pack,sha256,bytes,url){
 const entry=pack?.index.get(sha256);
 if(!entry||entry.bytes!==bytes)return;
 const type=types[url.pathname.split('.').pop()];
 if(!type)return;
 return new Response(pack.blob.slice(entry.offset,entry.offset+bytes,type),{headers:{
  'content-type':type,'content-length':String(bytes),'x-dust2-bytes':String(bytes),
  'x-dust2-sha256':sha256,'x-dust2-asset-url':url.href
 }});
}
