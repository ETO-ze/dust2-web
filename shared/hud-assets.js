// The build includes just the interface glyphs and starter thumbnails.
// Late cosmetic selections are still resolved through the object store.
export function hudPlan(entries){
 if(!Array.isArray(entries)||entries.length<1||entries.length>256)return null;
 const index=new Map(),paths=new Map();
 let bytes=0;
 for(const row of entries){
  if(!Array.isArray(row)||row.length!==3)return null;
  const [path,hash,size]=row;
  if(typeof path!=='string'||!/^assets\/(?:ui-cs2\/[-a-zA-Z0-9_]+\.svg|characters-cs2\/gloves\/previews\/glove-\d+\.webp|weapons\/wardrobe-r1\/[-\w]+\.webp|(?:characters-cs2|weapons\/cs2-loadout)\/previews\/[-\w]+\.webp)$/.test(path)
   ||paths.has(path)||typeof hash!=='string'||!/^[a-f\d]{64}$/.test(hash)
   ||!Number.isInteger(size)||size<1||size>1024*1024)return null;
  let item=index.get(hash);
  const type=path.endsWith('.svg')?'image/svg+xml':'image/webp';
  if(!item){
   item={sha256:hash,path,offset:bytes,bytes:size,type};
   bytes+=size;
   if(bytes>5*1024*1024)return null;
   index.set(hash,item);
  }else if(size!==item.bytes||item.type!==type)return null;
  paths.set(path,item);
 }
 return {index,paths,bytes,fingerprint:JSON.stringify(entries)};
}
