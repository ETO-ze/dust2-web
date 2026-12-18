// Native SDK stays in a separate process. The parent exclusively supplies the
// address of a loopback-only, route-filtered game ingress. No arbitrary targets.
import {verifyPinggy,compatiblePinggy} from './pinggy-runtime.mjs';
import {shareProvider} from '../shared/share-endpoints.js';
const port=Number(process.argv[2]);
if(!process.connected||!Number.isInteger(port)||port<1024||port>65535||!compatiblePinggy())throw Error('Invalid relay process');
let tunnel,stopping=false;
async function stop(){
 if(stopping)return;
 stopping=true;
 const timer=setTimeout(()=>process.exit(0),1500);
 try{await tunnel?.stop();}finally{clearTimeout(timer);process.exit(0);}
}
process.once('disconnect',stop);
process.once('SIGINT',stop);
process.once('SIGTERM',stop);
process.on('message',msg=>{if(msg==='stop')void stop();});
try{
 const {pinggy}=await import(await verifyPinggy(process.env.DUSK_PINGGY_PATH||undefined));
 tunnel=await pinggy.createTunnel({forwarding:'http://127.0.0.1:'+port,autoReconnect:false});
 await tunnel.start();
 const addresses=await tunnel.urls();
 const origin=addresses.map(v=>new URL(v).origin).find(o=>shareProvider(o)==='pinggy');
 if(!origin)throw Error('Unknown temporary address');
 process.send({origin});
 const timer=setInterval(async()=>{
  if(stopping)return;
  try{if(!(await tunnel.urls()).some(v=>new URL(v).origin===origin))await stop();}
  catch{await stop();}
 },10000);
 timer.unref();
}catch{await stop();}
