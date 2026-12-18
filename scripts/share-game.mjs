import {once} from 'node:events';
import {WebSocket} from 'ws';
import {openGameIngress} from './relay-ingress.mjs';
import {shareProvider} from '../shared/share-endpoints.js';
import {compatiblePinggy,verifyPinggy} from './pinggy-runtime.mjs';
import {spawn,fork} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';

const release = '2026.12.0';
const windowsHash = 'd0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba';
export const validShareOrigin = value => !!shareProvider(value);
const live = pid => { if(!Number.isInteger(pid)||pid<=0)return false; try { process.kill(pid, 0); return true; } catch { return false; } };
const read = async file => { try {return JSON.parse(await fs.readFile(file, 'utf8'));} catch {return null;} };
const paths = (root, port) => {
  const prefix = path.join(root, '.runtime', 'share-' + port);
  return {state:prefix + '.json', lock:prefix + '.lock', stop:prefix + '.stop'};
};
export async function shareStatus(root, port) {
  const s = await read(paths(root, port).state);
  return s && validShareOrigin(s.origin) && Date.now() - s.updated < 30000 &&
    Number.isInteger(s.pid) && s.pid > 0 && live(s.pid) ? s.origin : null;
}
async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function run(command, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(command, args, {windowsHide:true, stdio:'ignore'});
    p.once('error', reject);
    p.once('exit', code => code === 0 ? resolve() : reject(Error(command + ' exited ' + code)));
  });
}
async function connector() {
  try { await run('cloudflared', ['--version']); return 'cloudflared'; } catch {}
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw Error('请先安装官方 cloudflared 并加入 PATH：https://developers.cloudflare.com/tunnel/downloads/');
  const cache = path.join(process.env.LOCALAPPDATA || os.tmpdir(), 'DuskRain', 'cloudflared', release);
  await fs.mkdir(cache, {recursive:true});
  const bin = path.join(cache, 'cloudflared.exe');
  if (await digest(bin).catch(()=>null) === windowsHash) return bin;
  const temp = bin + '.' + randomUUID() + '.part';
  console.log('正在首次下载并校验 Cloudflare 连接器…');
  try {
    try {
      await run('curl.exe', ['--fail','--location','--retry','2','--connect-timeout','15','--max-time','240',
        '--proto','=https','-o',temp,'https://github.com/cloudflare/cloudflared/releases/download/'+release+'/cloudflared-windows-amd64.exe']);
    } catch {
      // Windows web requests honor the user's configured Internet proxy. Verify the same pinned hash below.
      const source='https://api.github.com/repos/cloudflare/cloudflared/releases/assets/827679612?download='+Date.now();
      const psQuote=value=>"'"+value.replaceAll("'","''")+"'";
      try {
        await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',
          "Invoke-WebRequest -UseBasicParsing -ErrorAction Stop -TimeoutSec 120 -Headers @{Accept='application/octet-stream';'User-Agent'='Dust2-Web'} -Uri "+psQuote(source)+' -OutFile '+psQuote(temp)]);
      } catch {
        await run('gh', ['release','download',release,'--repo','cloudflare/cloudflared','--pattern','cloudflared-windows-amd64.exe','--output',temp,'--clobber'])
          .catch(()=>{throw Error('自动下载连接器失败。可从 Cloudflare 官方下载 cloudflared，加入 PATH 后重试。');});
      }
    }
    if (await digest(temp) !== windowsHash) throw Error('连接器 SHA-256 不匹配。');
    try { await fs.rename(temp,bin); } catch (e) { if (await digest(bin).catch(()=>null)!==windowsHash) throw e; }
  } finally { await fs.rm(temp,{force:true}); }
  return bin;
}
// A probe must not start Dust II when a large map owns the worker slot.
export function probeMap(health,catalog){
  const candidates=(health.workers||[]).filter(w=>/^de_[a-z0-9]+$/.test(w.id)&&
    catalog.maps.some(m=>m.id===w.id&&m.performanceURL==='/perf/play/'+w.id+'/'));
  return (candidates.find(w=>w.active)||candidates[0])?.id||'de_dust2';
}
async function probeSocket(origin,signal,map){
  const ws=new WebSocket(origin.replace(/^https:/,'wss:')+'/perf/play/'+map+'/ws',{
    origin,followRedirects:false,handshakeTimeout:9500,perMessageDeflate:false
  });
  ws.on('error',()=>{});
  try{
    await once(ws,'open',{signal});
    const pong=once(ws,'pong',{signal});
    ws.ping('DUSKRAIN');
    await pong;
  }finally{ws.terminate();}
}
async function validateGame(origin,instance,abort,healthOnly=false) {
  const deadline=AbortSignal.timeout(instance?12500:4500);
  const signal=abort?AbortSignal.any([deadline,abort]):deadline;
  const get = async leaf => {
    const response = await fetch(origin+'/perf/'+leaf, {redirect:'error',signal,cache:'no-store'});
    if (!response.ok) throw Error('HTTP '+response.status);
    if (leaf==='health'&&instance&&response.headers.get('x-duskrain-instance')!==instance)
      throw Object.assign(Error('公网地址指向了不同的服务。'),{code:'TUNNEL_IDENTITY'});
    return response.json();
  };
  const [health, catalog] = await Promise.all([get('health'),healthOnly?null:get('graphics.json')]);
  if (!health.ok || !Number.isInteger(health.maps) || health.maps < 1 ||
      !Array.isArray(health.workers) || (!healthOnly&&!catalog.maps?.some(m=>m.id==='de_dust2' && m.performanceURL==='/perf/play/de_dust2/')))
    throw Error('此端口的游戏网关尚未就绪。');
  if(instance&&!healthOnly)await probeSocket(origin,signal,probeMap(health,catalog));
}
export async function shareActivity(root, port) {
  const files = paths(root, port);
  const [origin, lock, stop] = await Promise.all([shareStatus(root, port), read(files.lock), read(files.stop)]);
  if (lock && live(lock.pid) && stop?.id === lock.id) return {phase:'stopping', origin:null};
  if (origin) return {phase:'ready', origin};
  if(!lock||!live(lock.pid))return {phase:'off',origin:null};
  const progress=await read(files.state);
  return {phase:'starting',origin:null,...(progress?.id===lock.id&&progress.provider==='pinggy'?{provider:'pinggy'}:{})};
}
export async function requestShareStop(root, port) {
  const files = paths(root, port), lock = await read(files.lock);
  if (!lock || !live(lock.pid)) return false;
  await fs.writeFile(files.stop, JSON.stringify({id:lock.id}));
  return true;
}

// Switching providers is independent of automatic sharing. No tunnel is opened
// without a share request, and the optional local SDK is verified before use.
let cloudflareRetryAt=0;
export function providerOrder({fallback,preferred,limited}){
  if(!fallback)return ['cloudflare'];
  return preferred==='pinggy'||limited?['pinggy']:['cloudflare','pinggy'];
}
export async function serve(root, port, signal) {
  const local = 'http://127.0.0.1:'+port;
  try { await validateGame(local); } catch (e) { throw Error('请先启动本机九图服务，核对端口 '+port+'。'+e.message); }
  if (signal?.aborted) return;
  const files=paths(root,port), id=randomUUID();
  await fs.mkdir(path.dirname(files.lock),{recursive:true});
  let owner;
  try { owner=await fs.open(files.lock,'wx'); } catch(e) {
    if (e.code!=='EEXIST') throw e;
    const prior=await read(files.lock);
    if (prior && live(prior.pid)) throw Error('此端口已有分享任务。使用 status 查看地址，或使用 stop 关闭。');
    // Do not unlink a lock a second process is still initializing.
    if (Date.now()-(await fs.stat(files.lock)).mtimeMs<3000) throw Error('另一分享任务正在启动。');
    await fs.unlink(files.lock); owner=await fs.open(files.lock,'wx');
  }
  const exit=new AbortController();
  let child,ingress,origin='',published=false;
  const stopChild=()=>{
    const current=child;
    child=null;
    if(!current||current.exitCode!==null||current.signalCode!==null)return;
    if(current.connected){
      current.send('stop',()=>{});
      const hold=setTimeout(()=>current.kill(),2000);
      hold.unref();current.once('exit',()=>clearTimeout(hold));
    }else current.kill();
  };
  const stop=()=>{exit.abort();stopChild();};
  const publish=async(provider)=>{
    const tmp=files.state+'.'+id+'.tmp';
    await fs.writeFile(tmp,JSON.stringify({id,pid:process.pid,updated:Date.now(),origin:provider?'':origin,provider}));
    await fs.rename(tmp,files.state);
  };
  if (signal) {
    signal.addEventListener('abort', stop, {once:true});
    if (signal.aborted) stop();
  } else { process.once('SIGTERM',stop);process.once('SIGINT',stop); }
  const monitor=setInterval(async()=>{
    if((await read(files.stop))?.id===id)stop();
  },600);
  try {
    await owner.writeFile(JSON.stringify({id,pid:process.pid}));await owner.close();
    await fs.rm(files.state,{force:true});
    const setting=process.env.DUSK_SHARE_FALLBACK;
    const enabled=(setting===undefined||setting==='pinggy')&&compatiblePinggy();
    const fallback=enabled&&await verifyPinggy(process.env.DUSK_PINGGY_PATH||undefined).then(()=>true,()=>false);
    const preferred=process.env.DUSK_SHARE_PROVIDER;
    const order=providerOrder({fallback,preferred,limited:Date.now()<cloudflareRetryAt});
    if(preferred==='pinggy'&&!fallback)throw Error('请检查已安装的备用连接器和 Node.js 22 x64。');
    let lastError='';
    for(const provider of order){
      if(exit.signal.aborted)return;
      origin='';
      let closed=false,reason='',limited=false;
      const name=provider==='pinggy'?'Pinggy':'Cloudflare';
      console.log('正在通过 '+name+' 建立临时 HTTPS 和实时连接…');
      try{
        await publish(provider);
        ingress=await openGameIngress(port);
        const accept=value=>{
          if(!origin&&shareProvider(value)===provider&&!exit.signal.aborted){
            origin=value;
            ingress.setOrigin(value);
          }
        };
        if(provider==='pinggy'){
          await verifyPinggy(process.env.DUSK_PINGGY_PATH||undefined);
          if(exit.signal.aborted)return;
          child=fork(fileURLToPath(new URL('./pinggy-forward.mjs',import.meta.url)),[String(ingress.port)],{
            windowsHide:true,execArgv:[],stdio:['ignore','ignore','ignore','ipc']
          });
          child.on('message',msg=>accept(msg?.origin));
        }else{
          const exe=await connector();
          if(exit.signal.aborted)return;
          child=spawn(exe,['tunnel','--no-autoupdate','--protocol','http2','--url','http://127.0.0.1:'+ingress.port],
            {windowsHide:true,stdio:['ignore','pipe','pipe']});
          let buffer='';
          const inspect=data=>{
            buffer=(buffer+data.toString()).slice(-8192);
            const match=buffer.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s|])/);
            if(match)accept(match[0]);
            if(!origin&&/rate limit|\b429\b/i.test(buffer)){
              limited=true;cloudflareRetryAt=Date.now()+60000;
              reason='Cloudflare 暂时限制了新地址的分配。';
            }
            else if(/failed to request quick tunnel|failed to unmarshal/i.test(buffer))reason='Cloudflare 临时隧道未能分配地址。';
            else if(/timeout|no such host|resolve|connection reset/i.test(buffer))reason='连接 Cloudflare 超时。';
          };
          child.stdout.on('data',inspect);child.stderr.on('data',inspect);
        }
        child.once('error',()=>{reason=name+' 连接器启动失败。';closed=true;});
        child.once('exit',()=>{closed=true;});
        const deadline=Date.now()+65000;
        let verifiedAt=0,failed=0;
        while(!closed&&!exit.signal.aborted) {
          if(!published&&(limited||Date.now()>deadline))break;
          if(origin&&(!published||Date.now()-verifiedAt>21000)){
            try{
              await validateGame(origin,ingress.instance,exit.signal,published);
              if(closed||exit.signal.aborted)break;
              verifiedAt=Date.now();failed=0;
              if(!published)console.log('临时公网连接已验证。房主可在房间内复制链接或扫码，关闭分享后链接失效。');
              published=true;
            }catch(error){
              if(error.code==='TUNNEL_IDENTITY'){reason=error.message;break;}
              // Allow the same 21s gap after a timeout as after a healthy probe.
              // Back-to-back checks can tear down a working but saturated link
              // while mobile players are downloading the initial assets.
              if(published){
                verifiedAt=Date.now();
                if(++failed>=3){reason='公网连接已中断。请重新开启邀请。';break;}
              }
              if(!published)await delay(900,undefined,{signal:exit.signal});
            }
          }
          if(published)await publish();
          await delay(published?1950:450,undefined,{signal:exit.signal});
        }
        lastError=reason||name+' 未能保持公网连接。';
      }catch(error){
        if(!exit.signal.aborted)lastError=error.code==='ENOENT'?'请先安装经过校验的备用连接器。':error.message;
      }finally{
        stopChild();ingress?.close();ingress=null;
      }
      if(exit.signal.aborted)return;
      if(published)throw Object.assign(Error(lastError),{code:'TUNNEL_CLOSED'});
      if(limited&&order.length===1){
        const hint=enabled?'请检查主机包的备用连接器，或稍后重试。':'请稍后重试，或使用带备用线路的 Windows 主机包。';
        throw Object.assign(Error(lastError+hint),{code:'TUNNEL_LIMITED'});
      }
      if(provider!==order.at(-1))console.log(lastError+' 正在切换备用线路。');
    }
    if(!exit.signal.aborted)throw Object.assign(Error(lastError||'连接失败，请稍后重试。'),{code:fallback?'TUNNEL_UNAVAILABLE':'TUNNEL_START_TRANSIENT'});
  } finally {
    clearInterval(monitor);stop();await owner.close().catch(()=>{});
    if((await read(files.lock))?.id===id) {
      await fs.rm(files.state,{force:true});await fs.rm(files.stop,{force:true});await fs.rm(files.lock,{force:true});
    }
    if (signal) signal.removeEventListener('abort', stop);
    else { process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop); }
  }
}
export async function main(args) {
  const [action='start',portArg='33440']=args,port=Number(portArg),root=process.cwd();
  if(!Number.isInteger(port)||port<1024||port>65535||!['start','stop','status'].includes(action))
    throw Error('用法：node scripts/share-game.mjs start|status|stop [九图端口]');
  if(action==='start')return serve(root,port);
  if(action==='status'){const origin=await shareStatus(root,port);console.log(origin?origin+'/':'暂无可用邀请链接');return;}
  if(await requestShareStop(root,port)) console.log('已请求关闭此游戏的临时分享。');
  else console.log('此端口没有正在运行的分享任务。');
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)
  main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
