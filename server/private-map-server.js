/** Run one map per process. No imports of GameRoom/index before MAP bootstrap. */
import {loadPrivateMapRuntime} from './private-map-runtime.js';
const directory=process.env.DUSTII_PRIVATE_MAP_DIRECTORY;
if(!directory)throw Error('DUSTII_PRIVATE_MAP_DIRECTORY is required');
const privateMap=loadPrivateMapRuntime(directory,{id:process.env.DUSTII_PRIVATE_MAP_ID,libraryUrl:process.env.DUSTII_PRIVATE_LIBRARY_URL||''});
const {startGameServer}=await import('./index.js');
const service=await startGameServer({port:Number(process.env.PORT||3012),host:process.env.HOST||'127.0.0.1',privateMap,indexFile:'private.html',
  roomsPerMap:Number(process.env.DUSK_ROOMS_PER_MAP||1),
  performanceDirectory:process.env.DUSTII_PERFORMANCE_DIRECTORY==='1',
  onRoomRoute(code,mode,open){
    if(process.connected&&process.send)process.send({type:'roomRoute',code,mode,open},()=>{});
  }});
console.log(JSON.stringify({service:'dust2-private-game',mapId:privateMap.mapId,mapSignature:privateMap.mapSignature,port:service.port,rssMiB:Math.round(process.memoryUsage().rss/1048576),maxRooms:service.maxRooms}));
let closing=false;
async function shutdown(){
  if(closing)return;
  closing=true;
  await service.close();
  process.exit(0);
}
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,shutdown);
// The gateway owns this child. A force-closed Windows console can tear down
// its IPC channel even while players still have an upgraded socket open.
if(process.send){
  process.once('disconnect',shutdown);
  if(!process.connected)await shutdown();
}
