// Reader for the deterministic store ZIP only. Paths, sizes and SHA-256 values
// must independently agree with the game release. Never unpack to disk.
const namePattern=/^objects\/([a-f0-9]{2})\/([a-f0-9]{64})\.(glb|webp|mp3)$/;
const decode=new TextDecoder('utf-8',{fatal:true});
const valid=(ok,message='装备包结构有误或文件不完整')=>{if(!ok)throw Error(message);};
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
const u16=(v,n)=>v.getUint16(n,true);
const u32=(v,n)=>v.getUint32(n,true);
async function read(file,offset,length){
  valid(offset>=0&&length>=0&&offset+length<=file.size);
  const buf=await file.slice(offset,offset+length).arrayBuffer();
  valid(buf.byteLength===length);
  return new DataView(buf);
}
const ascii=(v,start,n)=>decode.decode(new Uint8Array(v.buffer,start,n));
const types={webp:'image/webp',mp3:'audio/mpeg',glb:'model/gltf-binary'};

// The writer uses no comments, ZIP64, encrypted entries or data descriptors.
export async function directory(file,signal){
  signal?.throwIfAborted();
  valid(file.size>=22&&file.size<0xffffffff,'请选择本项目生成的装备 ZIP');
  const end=await read(file,file.size-22,22);
  valid(u32(end,0)===0x06054b50&&u32(end,4)===0&&u16(end,20)===0,'请选择完整的装备 ZIP');
  const count=u16(end,10),length=u32(end,12),offset=u32(end,16);
  valid(count>=2&&count<=20000&&u16(end,8)===count&&length<=4*1024*1024&&offset+length===file.size-22);
  const table=await read(file,offset,length);
  let start=0,i=0;
  const entries=new Map();
  for(let j=0;j<count;j++){
    valid(i+46<=length&&u32(table,i)===0x02014b50&&u16(table,i+8)===0);
    const method=u16(table,i+10),size=u32(table,i+24),packed=u32(table,i+20),n=u16(table,i+28);
    valid((method===0||method===8)&&n>0&&n<=128&&i+46+n<=length);
    valid(u32(table,i+30)===0&&u16(table,i+34)===0&&u32(table,i+42)===start);
    const name=ascii(table,i+46,n),obj=namePattern.exec(name);
    valid(!entries.has(name)&&(j===0?name==='catalog.json':obj&&obj[1]===obj[2].slice(0,2)));
    valid(size>0&&size<=(j===0?16:64)*1024*1024&&packed>0&&packed<=size&&(method||packed===size));
    const data=start+30+n;
    entries.set(name,{name,start,data,size,packed,method,crc:u32(table,i+16),mime:types[obj?.[3]]});
    start=data+packed;
    i+=46+n;
  }
  valid(i===length&&start===offset);
  return entries;
}

export async function inflate(file,entry,signal){
  signal?.throwIfAborted();
  const {start,data,name,packed,size,method}=entry;
  const h=await read(file,start,data-start);
  valid(u32(h,0)===0x04034b50&&u16(h,6)===0&&u16(h,8)===method&&u32(h,14)===entry.crc&&
    u32(h,18)===packed&&u32(h,22)===size&&u16(h,26)===name.length&&u16(h,28)===0&&ascii(h,30,name.length)===name);
  const compressed=file.slice(data,data+packed);
  if(!method)return new Uint8Array(await compressed.arrayBuffer());
  let decoder;
  try{decoder=new DecompressionStream('deflate-raw');}
  catch{throw Error('此浏览器不支持 ZIP 解压，请更新浏览器或使用按款下载');}
  const reader=compressed.stream().pipeThrough(decoder).getReader();
  const bytes=new Uint8Array(size);
  let used=0;
  try{
    for(;;){
      signal?.throwIfAborted();
      const {value,done}=await reader.read();
      if(done)break;
      valid(used+value.byteLength<=size);
      bytes.set(value,used);used+=value.byteLength;
    }
  }catch(error){
    await reader.cancel().catch(()=>{});
    signal?.throwIfAborted();
    throw Error('压缩内容损坏，请检查装备包');
  }finally{reader.releaseLock();}
  valid(used===size);
  return bytes;
}

export async function bundleCatalog(file,signal){
  const entries=await directory(file,signal);
  const content=await inflate(file,entries.get('catalog.json'),signal);
  const {revision,...catalog}=JSON.parse(decode.decode(content));
  valid(catalog.version===1&&catalog.objects&&Object.keys(catalog.objects).length===entries.size-1&&
    await hash(new TextEncoder().encode(JSON.stringify(catalog)))===revision,'装备包目录校验未通过');

  for(const [key,info] of Object.entries(catalog.objects)){
    const entry=entries.get(key);
    valid(entry?.mime&&info?.bytes===entry.size&&namePattern.exec(key)?.[2]===info?.sha256);
  }
  return {entries,catalog,revision};
}
