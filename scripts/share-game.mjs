import {spawn} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {createReadStream, promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const release = '2026.12.0';
const windowsHash = 'd0e5ea55d46d0d28e5b55029f5a960b08751594634eb75e43652aeeb0082bcba';
const quick = /^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.trycloudflare\.com$/;
export const validShareOrigin = value => typeof value === 'string' && quick.test(value);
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
async function validateGame(origin) {
  const get = async leaf => {
    const response = await fetch(origin+'/perf/'+leaf, {redirect:'error', signal:AbortSignal.timeout(4500)});
    if (!response.ok) throw Error('HTTP '+response.status);
    return response.json();
  };
  const [health, catalog] = await Promise.all([get('health'),get('graphics.json')]);
  if (!health.ok || !Number.isInteger(health.maps) || health.maps < 1 ||
      !Array.isArray(health.workers) || !catalog.maps?.some(m=>m.id==='de_dust2' && m.performanceURL==='/perf/play/de_dust2/'))
    throw Error('该端口没有运行 Dust2 Web 九图网关。');
}
export async function shareActivity(root, port) {
  const files = paths(root, port);
  const [origin, lock, stop] = await Promise.all([shareStatus(root, port), read(files.lock), read(files.stop)]);
  if (lock && live(lock.pid) && stop?.id === lock.id) return {phase:'stopping', origin:null};
  if (origin) return {phase:'ready', origin};
  return {phase:lock && live(lock.pid) ? 'starting' : 'off', origin:null};
}
export async function requestShareStop(root, port) {
  const files = paths(root, port), lock = await read(files.lock);
  if (!lock || !live(lock.pid)) return false;
  await fs.writeFile(files.stop, JSON.stringify({id:lock.id}));
  return true;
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
  let child,stopping=false,origin='',published=false,closed=false;
  const stop=()=>{stopping=true;child?.kill();};
  const publish=async()=>{
    const tmp=files.state+'.'+id+'.tmp';
    await fs.writeFile(tmp,JSON.stringify({id,pid:process.pid,updated:Date.now(),origin}));
    await fs.rename(tmp,files.state);
  };
  if (signal) {
    signal.addEventListener('abort', stop, {once:true});
    if (signal.aborted) stop();
  } else { process.once('SIGTERM',stop);process.once('SIGINT',stop); }
  try {
    await owner.writeFile(JSON.stringify({id,pid:process.pid}));await owner.close();
    await fs.rm(files.state,{force:true});
    const exe=await connector();
    if(stopping || (await read(files.stop))?.id===id) return;
    child=spawn(exe,['tunnel','--no-autoupdate','--protocol','http2','--url',local],
      {windowsHide:true,stdio:['ignore','pipe','pipe']});
    let buffer='',reason='';
    const startupError = message => Object.assign(Error(message), {code:published ? 'TUNNEL_CLOSED' : 'TUNNEL_START_TRANSIENT'});
    const inspect=data=>{
      buffer=(buffer+data.toString()).slice(-8192);
      const match=buffer.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s|])/);
      if(match&&validShareOrigin(match[0])) origin=match[0];
      if(/failed to request quick tunnel|failed to unmarshal|rate limit|429/i.test(buffer))reason='Cloudflare 临时隧道服务未能分配地址，可稍后重试。';
      else if(/timeout|no such host|resolve|connection reset/i.test(buffer))reason='连接 Cloudflare 超时，请检查开服电脑的网络后重试。';
    };
    child.stdout.on('data',inspect);child.stderr.on('data',inspect);
    child.once('error',e=>{reason=e.message;closed=true;});child.once('exit',()=>{closed=true;});
    const deadline=Date.now()+100000;
    console.log('正在建立 HTTPS 隧道并从公网核对游戏入口…');
    while(!closed&&!stopping) {
      if ((await read(files.stop))?.id===id) {stop();break;}
      if(!published && Date.now()>deadline) throw startupError(reason || '公网健康检查超时，请检查 DNS、出站网络或稍后重试。');
      if(origin&&!published) {
        try { await validateGame(origin); published=true; } catch {}
        if(published) console.log('好友大厅 '+origin+'/perf/\n房主可从此地址开房，在房间面板复制邀请链接。按 Ctrl+C 停止分享。');
      }
      if(published) await publish();
      await delay(published?2000:600);
    }
    if(!stopping) throw startupError(reason||'Cloudflare 连接器已退出，可以重新开启分享。');
  } finally {
    stop();await owner.close().catch(()=>{});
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
  if(action==='status'){const origin=await shareStatus(root,port);console.log(origin?origin+'/perf/':'暂无可用邀请链接');return;}
  if(await requestShareStop(root,port)) console.log('已请求关闭此游戏的临时分享。');
  else console.log('此端口没有正在运行的分享任务。');
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)
  main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
