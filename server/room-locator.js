// A room code is an invitation. Don't put it into gateway access logs,
// the public directory, analytics URLs, redirects or static caches.
const permitted=code=>typeof code==='string'&&/^[A-Z0-9]{4,12}$/.test(code);

export function trackWorker(worker){
 const rooms=new Map();
 worker.child.on('message',msg=>{
  if(msg?.type!=='roomRoute'||!permitted(msg.code))return;
  if(msg.open===false)rooms.delete(msg.code);
  else if(msg.open===true&&['defuse','deathmatch'].includes(msg.mode))rooms.set(msg.code,msg.mode);
  worker.directoryRead=null;
 });
 worker.child.once('exit',()=>rooms.clear());
 return rooms;
}

export function locateRoom(workers,code){
 const routes=[];
 if(!permitted(code))return routes;
 for(const [mapId,worker] of workers){
  if(!worker.connections||worker.retiring||worker.child.killed||worker.child.exitCode!==null)continue;
  const mode=worker.routes.get(code);
  if(mode)routes.push({mapId,mode});
 }
 return routes;
}

// Forwarded headers can be supplied by clients. No trusted-proxy assumption is
// needed for the small burst limit shared by clients behind each ingress.
export function locatorEndpoint(workers,clock=Date.now){
 const buckets=new Map();
 function allow(key){
  const now=clock(),b=buckets.get(key)||{time:now,tokens:60};
  b.tokens=Math.min(60,b.tokens+Math.max(0,now-b.time)/250);b.time=now;
  if(b.tokens<1)return false;
  b.tokens--;
  if(buckets.size>=2048&&!buckets.has(key))buckets.delete(buckets.keys().next().value);
  buckets.set(key,b);
  return true;
 }
 return async function resolve(req,res){
  const respond=(code,routes=[])=>{
   res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
   res.end(JSON.stringify({routes}));
  };
  if(req.method!=='POST')return respond(405);
  if(req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')return respond(403);
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))return respond(415);
  if(!allow(req.socket.remoteAddress))return respond(429);
  if(Number(req.headers['content-length'])>96)return respond(413);
  let data='';
  for await(const chunk of req){
   data+=chunk;
   if(data.length>96)return respond(413);
  }
  let code;
  try{code=JSON.parse(data)?.code;}catch{ return respond(400); }
  if(!permitted(code))return respond(400);
  return respond(200,locateRoom(workers,code));
 };
}
