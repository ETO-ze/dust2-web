import {isPerformanceMap} from './performance-map-pool.js';

const codePattern=/^[A-Z0-9]{4,12}$/;
const hostPattern=/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const allowed=new Set(['room','map','matchMode','mode','join']);
const invalid=()=>{throw new Error('请粘贴房主分享的 HTTPS 大厅或房间链接。');};

// No player data, credentials, opaque redirects or socket parameters cross
// servers. A guest URL is rebuilt from the public invitation fields only.
export function readHostInvite(value,origin){
 const raw=typeof value==='string'?value.trim():'';
 if(!raw||raw.length>512||/[^\x21-\x7E]|[%\\#@]/.test(raw))invalid();
 const authority=/^https:\/\/([A-Za-z0-9.-]+)(?::([0-9]{1,5}))?(?:\/(?:\?[^?#]*)?)?$/.exec(raw);
 if(!authority)invalid();
 let url;
 try{url=new URL(raw);}catch{invalid();}
 if(!hostPattern.test(url.hostname)||url.hostname.length>253||url.hostname!==authority[1].toLowerCase()||
    url.username||url.password||url.port==='0'||url.hostname.endsWith('.local')||url.hostname.endsWith('.localhost'))invalid();
 const q=url.searchParams;
 for(const [k] of q)if(!allowed.has(k)||q.getAll(k).length!==1)invalid();
 const code=(q.get('room')||'').toUpperCase();
 const map=q.get('map'),mode=q.get('mode'),match=q.get('matchMode');
 if(q.has('room')&&!codePattern.test(code)||q.has('map')&&!isPerformanceMap(map)||
    q.has('mode')&&!['performance','quality'].includes(mode)||
    q.has('matchMode')&&!['defuse','deathmatch'].includes(match)||
    q.has('join')&&(!code||q.get('join')!=='1'))invalid();
 const dest=new URL('/',url.origin);
 if(map)dest.searchParams.set('map',map);
 if(mode)dest.searchParams.set('mode',mode);
 if(code){
  dest.searchParams.set('room',code);
  if(map&&match)dest.searchParams.set('join','1');
  if(match)dest.searchParams.set('matchMode',match);
 }
 return {url:dest.href,host:dest.host,sameOrigin:dest.origin===origin,code,map,mode,match};
}
