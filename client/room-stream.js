import {isMusicKit} from '../shared/music-kits.js';
import {getGlove} from '../shared/gloves.js';
import {boundedRead} from './io-timeout.js';
import {getSkin,DEFAULT_SKINS} from '../shared/skins.js';
import {getAgent,DEFAULT_AGENT_IDS} from '../shared/agents.js';
import {AGENT_ASSETS} from '../shared/agent-assets.js';
import {AGENT_ARM_ASSETS} from '../shared/agent-arm-assets.js';
import {UTILITY_ASSETS} from '../shared/utility-assets.js';
import {customSlotSkins,skinResources} from '../shared/room-cosmetics.js';
import {preloadRoomSkins,readRoomAppearance} from './room-skin-preload.js';

const MiB=1024*1024;
const unique=values=>[...new Set(values.filter(Boolean))];
export function filesForSkins(ids) {
  return [...skinResources(ids),...unique(ids).filter(id=>Object.hasOwn(UTILITY_ASSETS,id)).map(id=>UTILITY_ASSETS[id])];
}
export function selectBundles(ids,readyHashes,limit){
  // Only admit complete bundles. An animation shared by several finishes
  // consumes download budget once. No reserve ever enters the GLTF decoder.
  const hashes=new Set(readyHashes),items=[];
  let bytes=0,deferred=0;
  for(const id of unique(ids)){
    const files=filesForSkins([id]).filter(f=>!hashes.has(f.sha256));
    const size=files.reduce((n,f)=>n+f.bytes,0);
    if(bytes+size>limit){deferred++;continue;}
    for(const f of files){items.push(f);hashes.add(f.sha256);}
    bytes+=size;
  }
  return {items,bytes,deferred};
}

export function arrivalPlan({appearance,preparedRevision,ownAgents,ownGloves=[],ownActive,ownReserve,skins,loadout,sides,primary,deathmatch}){
  // An active refresh is only a delta when the previous preparation
  // completed against exactly this manifest. It never skips the first pass.
  if(appearance.activeRefresh&&appearance.revision&&appearance.revision===preparedRevision){
    const active=unique(appearance.activeSkinIds);
    return {swapOnly:true,active,agents:[],gloves:[],required:filesForSkins(active),preferred:[]};
  }
  const active=unique([...ownActive,...appearance.activeSkinIds,...ownReserve]);
  const agents=unique([...ownAgents,...appearance.agentIds]);
  const gloves=unique([...ownGloves,...appearance.gloveIds??[]]).filter(getGlove);
  const equipment=deathmatch?[]:['c4','smokegrenade','flashbang','hegrenade','molotov','incgrenade'];
  // Preserve priority even on a single connection. Opponent arms never
  // render in the local viewmodel, only their full body is needed.
  const resources=[...filesForSkins(active),...agents.map(id=>AGENT_ASSETS[id]),
    ...unique(ownAgents).map(id=>AGENT_ARM_ASSETS[id]),...gloves.map(getGlove),...filesForSkins(appearance.skinIds)];
  const required=[...new Map(resources.filter(Boolean).map(f=>[f.sha256,f])).values()];
  const preferred=unique([...appearance.reserveSkinIds,...customSlotSkins(skins,loadout,sides),
    skins?.[primary],...sides.map(s=>skins?.[s==='CT'?'m4a1':'ak47']),...equipment,
    DEFAULT_SKINS.ak47,DEFAULT_SKINS.m4a1,DEFAULT_SKINS.awp]);
  return {swapOnly:false,active,agents,gloves,required,preferred};
}

// One scope per attempt to enter a room, retained until the socket closes.
// A losing optional request never cancels required files or another client's join.
export class RoomStream {
  constructor({signal,mobile=false,relay=false,idleMs=relay?65000:24000,prepareAudio,saveData=!!globalThis.navigator?.connection?.saveData,preload=preloadRoomSkins}={}){
    this.signal=signal;
    this.mobile=mobile;
    this.idleMs=idleMs;
    this.firstReadTimeout=relay?45000:15000;
    this.saveData=saveData;
    this.preload=preload;
    this.prepareAudio=prepareAudio;
    this.announcedMusic=null;
    this.ready=new Set();
    this.failed=new Set();
    this.reserveRemaining=saveData?0:(mobile?20:48)*MiB;
    this.hints=null;
    this.stats={files:0,downloadBytes:0,cached:0,deferred:0,failed:0};
  }
  async fetch(items,{onProgress,concurrency=1,timeout=15000,onActivity,remember=true,signal=this.signal}={}){
    this.signal.throwIfAborted();
    const pending=items.filter(f=>!this.ready.has(f.sha256));
    if(!pending.length)return;
    const complete=file=>{
      this.ready.add(file.sha256);this.failed.delete(file.sha256);
    };
    const report=await this.preload([],{
      signal,resources:pending,concurrency,onProgress,timeout,remember,
      completed:file=>{complete(file);onActivity?.();},onFileProgress:onActivity,
      recover:file=>this.failed.add(file.sha256),
    });
    this.stats.files+=report.done;
    this.stats.cached+=report.cached;
    this.stats.downloadBytes+=report.downloadBytes;
    this.stats.failed=this.failed.size;
    return report;
  }
  async prepare(plan,onProgress) {
    this.signal.throwIfAborted();
    const scope=new AbortController();
    const close=()=>scope.abort(this.signal.reason);
    let alarm,next=0;
    // Slow connections still get to finish. Cut off a whole queue of
    // unresponsive objects if not a single byte or file is making progress.
    const activity=()=>{
      const now=performance.now();
      if(now<next)return;
      next=now+Math.min(250,this.idleMs/10);
      clearTimeout(alarm);
      alarm=setTimeout(()=>scope.abort(new DOMException('房间装备下载停滞','TimeoutError')),this.idleMs);
    };
    this.signal.addEventListener('abort',close,{once:true});
    try{
      activity();
      await this.fetch(plan.required,{onProgress,signal:scope.signal,timeout:this.firstReadTimeout,onActivity:activity,concurrency:this.mobile?1:2});
    }catch(error){
      this.signal.throwIfAborted();
      if(!scope.signal.aborted||scope.signal.reason?.name!=='TimeoutError')throw error;
      for(const item of plan.required)if(!this.ready.has(item.sha256))this.failed.add(item.sha256);
      this.stats.failed=this.failed.size;
      this.reserveRemaining=0;
    }finally{
      clearTimeout(alarm);
      this.signal.removeEventListener('abort',close);
    }
  }
  async agent(id,arms,load,onFallback){
    const asset=(arms?AGENT_ARM_ASSETS:AGENT_ASSETS)[id];
    const fallback=DEFAULT_AGENT_IDS[getAgent(id)?.team];
    const warm=(key,signal)=>load(key,{signal});
    return warmCandidate(id,fallback,this.signal,warm,onFallback,this.failed.has(asset?.sha256));
  }
  async music(ids=[],bots=false){
    if(!this.prepareAudio)return;
    this.signal.throwIfAborted();
    const fresh=unique(ids).filter(id=>isMusicKit(id)&&id!=='none'&&!this.announcedMusic?.has(id));
    if(this.announcedMusic&&!fresh.length)return;
    await this.prepareAudio(fresh,bots,this.signal,!!this.announcedMusic);
    this.signal.throwIfAborted();
    this.announcedMusic??=new Set();
    for(const id of fresh)this.announcedMusic.add(id);
    if(bots)this.announcedMusic.add('valve_cs2_01');
  }
  async reserves(ids,onProgress) {
    if(!this.reserveRemaining)return;
    // Avoid saturating storage on constrained devices and leave room for map updates.
    let budget=this.reserveRemaining;
    try{
      const usage=await globalThis.navigator?.storage?.estimate?.();
      if(usage?.quota>0&&Number.isFinite(usage.usage))budget=Math.min(budget,Math.max(0,usage.quota-usage.usage-32*MiB));
    }catch{/* Some private browsing contexts lack a storage estimate. */}
    const viable=ids.filter(id=>filesForSkins([id]).every(f=>!this.failed.has(f.sha256)));
    const {items,bytes,deferred}=selectBundles(viable,this.ready,budget);
    this.stats.deferred+=deferred;
    this.reserveRemaining-=bytes;
    if(!items.length)return;
    try{
      await boundedRead(this.signal,4200,signal=>this.fetch(items,{onProgress,
        concurrency:this.mobile?1:2,timeout:4000,remember:false,signal}));
    }catch(error){
      this.signal.throwIfAborted();
      if(error.name!=='TimeoutError')throw error;
      this.stats.deferred+=items.filter(f=>!this.ready.has(f.sha256)).length;
    }
  }
  // Deltas never compile models in the animation loop. Coalesce hints that
  // arrive while a previous update is in flight and cap total speculative I/O.
  hint(message){
    this.hints=readRoomAppearance(message);
    if(this.running)return this.running;
    this.running=(async()=>{
      while(this.hints&&!this.signal.aborted){
        const latest=this.hints;this.hints=null;
        const files=[...latest.agentIds.map(id=>AGENT_ASSETS[id]),...(latest.gloveIds??[]).map(getGlove)].filter(Boolean);
        await this.fetch(files,{timeout:5000,remember:false});
        if(!this.saveData)await this.music(latest.musicKitIds);
        await this.reserves(latest.reserveSkinIds);
      }
    })().finally(()=>{this.running=null;});
    return this.running;
  }
}

export async function warmWithFallback(id,signal,warm,onFallback,failed){
  const skin=getSkin(id);
  const unavailable=failed&&filesForSkins([id]).some(f=>failed.has(f.sha256));
  return warmCandidate(id,skin&&DEFAULT_SKINS[skin.weapon],signal,warm,onFallback,unavailable);
}

async function warmCandidate(id,fallback,signal,warm,onFallback,unavailable){
  signal.throwIfAborted();
  if(!unavailable||!fallback||fallback===id){
    try {await boundedRead(signal,12000,s=>warm(id,s));return;}
    catch(error){
      signal.throwIfAborted();
      if(!fallback||fallback===id)throw error;
    }
  }
  await boundedRead(signal,12000,s=>warm(fallback,s));
  onFallback?.(id,fallback);
}
