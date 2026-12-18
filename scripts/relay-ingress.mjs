/** A separate loopback listener for temporary game links.
 * The provider never points at the local management port. Rebuild requests for
 * the game and do not forward cookies, forwarding headers or host credentials.
 */
import http from 'node:http';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {pipeline} from 'node:stream';

const headersAllowed = [
  'accept','accept-encoding','accept-language','content-type','if-none-match',
  'if-modified-since','range','if-range','sec-fetch-site','sec-fetch-dest',
  'sec-websocket-key','sec-websocket-version','sec-websocket-protocol','sec-websocket-extensions'
];
const rootFiles = /^\/(?:index\.html|sw\.js|manifest\.webmanifest|icons\/icon-(?:192|512)\.png)?$/;
const socketPath = /^\/perf\/(?:quality\/)?play\/de_[a-z0-9]+\/ws$/;
export function allowedGamePath(method,path,isSocket=false) {
  if (typeof path!=='string'||path.length>4096||!path.startsWith('/')||/[\x00-\x20\\#]/.test(path))return false;
  const requestPath=path.split('?')[0];
  if (requestPath.includes('//')||/(?:^|\/)\.{1,2}(?:\/|$)|%(?:2f|25|2e|5c|00)/i.test(requestPath))return false;
  if (isSocket)return method==='GET'&&socketPath.test(path);
  if (method==='POST')return path==='/perf/room-route';
  if (method!=='GET'&&method!=='HEAD')return false;
  return rootFiles.test(requestPath)||/^\/play\/de_[a-z0-9]+\/?$/.test(requestPath)||
   /^\/perf\/(?:health|graphics\.json|download-config(?:-1\.3\.0)?\.json|catalog\.json|training-profile\.json|rooms\.json|(?:tools|assets|icons|maps|quality|ui|mode-previews|radars|previews|play|equipment)\/.*)$/.test(requestPath);
}
export async function openGameIngress(port,{listen=0,observe}={}) {
 if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid game port');
 const instance=randomBytes(16).toString('hex'),connections=new Set();
 let host='',origin='';
 const allowed=(req,upgrade=false)=>{
  observe?.({host:req.headers.host,method:req.method,path:req.url.split('?')[0].slice(0,96),protocol:req.headers['x-forwarded-proto'],upgrade});
  if(!host||![host,host+':443'].includes(req.headers.host?.toLowerCase()))return false;
  if(req.headers.origin&&req.headers.origin!==origin)return false;
  const protocol=req.headers['x-forwarded-proto'];
  if(protocol&&protocol.split(',').pop().trim()!=='https')return false;
  return allowedGamePath(req.method,req.url,upgrade);
 };
 const upstream=(req,upgrade=false)=>{
  const headers={host,'x-forwarded-proto':'https'};
  for(const name of headersAllowed)if(req.headers[name]!==undefined)headers[name]=req.headers[name];
  if(req.method==='POST'&&req.headers['content-length'])headers['content-length']=req.headers['content-length'];
  if(upgrade){headers.connection='Upgrade';headers.upgrade='websocket';headers.origin=origin;}
  return http.request({method:req.method,host:'127.0.0.1',port,path:req.url,headers,agent:false});
 };
 const service=http.createServer({headersTimeout:10000,requestTimeout:30000},(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','same-origin');
  res.setHeader('X-Content-Type-Options','nosniff');
  if(!allowed(req))return res.writeHead(404).end();
  if(req.method==='POST'&&Number(req.headers['content-length'])>96)return res.writeHead(413).end();
  const target=upstream(req);
  const fail=()=>{if(!res.headersSent)res.writeHead(502).end();else res.destroy();};
  target.on('error',fail);
  req.on('aborted',()=>target.destroy());
  res.on('close',()=>{if(!res.writableFinished)target.destroy();});
  target.on('response',response=>{
   if(response.statusCode>=500){
    response.resume();
    const retry=response.headers['retry-after'];
    if(response.statusCode===503&&/^(?:[1-9]|1[0-5])$/.test(retry)&&
       /^\/perf\/(?:quality\/)?play\/de_[a-z0-9]+\/private-map\.json$/.test(req.url))
      return res.writeHead(503,{'Retry-After':retry}).end();
    return fail();
   }
   const headers={...response.headers};
   for(const name of ['connection','transfer-encoding','set-cookie','keep-alive','upgrade','proxy-authenticate'])delete headers[name];
   if(req.url.split('?')[0]==='/perf/health')headers['x-duskrain-instance']=instance;
   res.writeHead(response.statusCode,headers);pipeline(response,res,()=>{});
  });
  req.pipe(target);
 });
 service.on('connection',socket=>{
  connections.add(socket);socket.once('close',()=>connections.delete(socket));
  socket.on('error',()=>socket.destroy());
 });
 service.on('upgrade',(req,socket,head)=>{
  if(!allowed(req,true)||req.headers.upgrade?.toLowerCase()!=='websocket')return socket.destroy();
  const target=upstream(req,true);
  target.on('error',()=>socket.destroy());
  target.on('response',response=>{response.resume();socket.destroy();});
  socket.once('close',()=>target.destroy());
  target.once('upgrade',(res,peer,left)=>{
   if(socket.destroyed)return peer.destroy();
   const response=['HTTP/1.1 101 Switching Protocols','Upgrade: websocket','Connection: Upgrade'];
   for(const name of ['sec-websocket-accept','sec-websocket-protocol','sec-websocket-extensions'])if(res.headers[name])response.push(name+': '+res.headers[name]);
   socket.write(response.join('\r\n')+'\r\n\r\n');
   peer.once('error',()=>socket.destroy());peer.once('close',()=>socket.destroy());
   socket.once('close',()=>peer.destroy());
   if(left?.length)socket.write(left);
   if(head.length)peer.write(head);
   socket.pipe(peer).pipe(socket);
  });
  target.end();
 });
 service.listen(listen,'127.0.0.1');
 await once(service,'listening');
 return {port:service.address().port,instance,
   setOrigin(value){
    const url=new URL(value);
    if(url.protocol!=='https:'||value!==url.origin||url.port||!url.hostname.includes('.')||!/^[a-z0-9.-]+$/.test(url.host))throw Error('Invalid public origin');
    host=url.host;origin=value;
   },
   close(){host='';service.close();for(const socket of connections)socket.destroy();}
 };
}
