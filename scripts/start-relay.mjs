/** Entry point for a private, packaged host. Never create a tunnel on launch. */
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {CLIENT_BUILD} from '../shared/online-build.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const relative=(...args)=>path.resolve(root,...args);
const args=process.argv.slice(2);
const [major,minor]=process.versions.node.split('.').map(Number);
if(major<22||major===22&&minor<12)throw Error('需要 Node.js 22.12 或更高版本');
const release=JSON.parse(await readFile(relative('relay-release.json'),'utf8'));
if(release.version!==CLIENT_BUILD||!/^[0-9a-f]{64}$/.test(release.revision))throw Error('主机版本不一致');
const env=process.env;
const publicRooms=args.includes('--public-rooms')&&!args.includes('--local');
env.DUSK_AUTO_SHARE=publicRooms?'1':'0';
// Local mode disables auto-start only. A manual invite can use the bundled fallback.
env.DUSK_SHARE_FALLBACK??='pinggy';
const archive='DUSKRAIN-Equipment.zip';
const date=path.basename(root).match(/^DUSKRAIN-(?:Relay|Online)-(\d{8})(?:-r\d+)?$/)?.[1];
if(env.DUSK_EQUIPMENT_DIRECTORY&&env.DUSK_EQUIPMENT_ARCHIVE)throw Error('请只指定一种装备来源');
const store=env.DUSK_EQUIPMENT_DIRECTORY||env.DUSK_EQUIPMENT_ARCHIVE||[
  relative(archive),relative('..',archive),date&&relative('..','DUSKRAIN-Equipment-'+date,archive)
].find(file=>file&&existsSync(file));
if(!store)throw Error('请把 DUSKRAIN-Equipment.zip 放到启动文件旁边，或设置 DUSK_EQUIPMENT_ARCHIVE');
env.DUSK_PREVIEW_REVISION=release.revision;
// Keep a previous running preview and local-only launches on separate origins.
env.DUSK_PREVIEW_PORT||=publicRooms?'33469':'33470';
env.DUSK_LAUNCH_MODE=publicRooms?'public-rooms':'local';
env.DUSK_ROOMS_PER_MAP||='2';
if(!['1','2'].includes(env.DUSK_ROOMS_PER_MAP))throw Error('DUSK_ROOMS_PER_MAP 请填 1 或 2');
const options=['--lobby','--same-origin'];
if(!args.includes('--verify-all'))options.push('--fast-start');
if(args.includes('--open')&&!args.includes('--no-open'))options.push('--open');
process.argv=[process.execPath,relative('scripts/preview-equipment.mjs'),path.resolve(store),relative('dist'),relative('maps-v1'),...options];
console.log('DUSKRAIN '+CLIENT_BUILD+(publicRooms?' · 电脑创建联机房间时自动申请临时公网链接，可随时关闭。':' · 本机模式，保留窗口可继续开房。'));
await import('./preview-equipment.mjs');
