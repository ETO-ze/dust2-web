import fs from 'node:fs';
import path from 'node:path';

// Only mounted map directories reach this lookup. Cache two small indexes per
// map, never entries keyed by a client's filename, version or query string.
export function mapDigestIndex(io=fs){
  const cache=new Map();
  function read(directory,file,entries){
    const location=path.join(directory,file);
    const st=io.statSync(location,{bigint:true});
    const stamp=[st.ino,st.size,st.mtimeNs,st.ctimeNs].join('/');
    const previous=cache.get(location);
    if(previous?.stamp===stamp)return previous.index;
    const index=new Map(entries(JSON.parse(io.readFileSync(location,'utf8'))));
    cache.set(location,{stamp,index});
    return index;
  }
  return {
    gameplay:directory=>read(directory,'READY.json',doc=>Object.entries(doc.gameplayHashes||{})),
    render:directory=>read(directory,'render-manifest.json',doc=>doc.files.map(f=>[f.path,f.sha256]))
  };
}
