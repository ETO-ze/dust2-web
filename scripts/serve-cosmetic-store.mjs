/**
 * Optional standalone origin behind a TLS reverse proxy. Only a verified
 * snapshot is addressable. The room service never needs storage credentials.
 */
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {startCosmeticOrigin,localEquipmentSource} from '../server/cosmetic-store.js';
export {readSnapshot,startCosmeticOrigin} from '../server/cosmetic-store.js';

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [directory,port='8096',revision]=process.argv.slice(2);
  if(!directory)throw Error('Usage: node serve-cosmetic-store.mjs <directory|store.zip> [port] [revision]');
  const source=await localEquipmentSource(directory);
  const origin=await startCosmeticOrigin({...source,revision:revision||source.revision,port:Number(port)});
  console.log(JSON.stringify({listening:origin.server.address(),revision:origin.revision,objects:origin.count}));
  for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>origin.server.close());
}
