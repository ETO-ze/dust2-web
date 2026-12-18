// Prices: user-requested CS buy panel and the local CS2 scripts/weapons.vdata_c.
// Projectile/flash/smoke simulation is a bounded browser approximation, not Source 2.
const both = Object.freeze(['T', 'CT']);
const item = data => Object.freeze({ category: 'equipment', teams: both, slot: 0, ...data });
const grenade = data => item({ category: 'grenades', slot: 4, magazine: 1, reserve: 0,
  reloadTime: 0, fireInterval: 1, automatic: false, damage: 0, headMultiplier: 1,
  range: 0, spread: 0, movingSpread: 0, recoil: 0, skin: '原厂', zoomFovs: Object.freeze([90]),
  throwSpeed: 750 * 0.0254, gravity: 8.128, bounce: 0.45, fuse: 1.5, maxCount: 1, ...data });

export const EQUIPMENT = Object.freeze({
  c4: item({id:'c4',name:'C4 炸弹',skin:'原厂',slot:5,price:0,purchasable:false,teams:Object.freeze(['T']),magazine:0,reserve:0,reloadTime:0,fireInterval:1,automatic:false,damage:0,range:0,spread:0,movingSpread:0,recoil:0,zoomFovs:Object.freeze([90]),maxSpeed:6.35}),
  armor: item({ id: 'armor', name: '防弹背心', price: 650 }),
  helmet: item({ id: 'helmet', name: '防弹背心 + 头盔', price: 1000 }),
  defusekit: item({ id: 'defusekit', name: '拆弹工具', price: 400, teams: Object.freeze(['CT']) }),
  hegrenade: grenade({ id: 'hegrenade', name: '高爆手雷', price: 300, damage: 99, radius: 8.9, color: '#929c49' }),
  flashbang: grenade({ id: 'flashbang', name: '闪光弹', price: 200, maxCount: 2, radius: 30, duration: 4.5, color: '#ece3c4' }),
  smokegrenade: grenade({ id: 'smokegrenade', name: '烟雾弹', price: 300, fuse: 2, radius: 4.5, duration: 18, color: '#a7b4a6' }),
  molotov: grenade({id:'molotov',name:'燃烧瓶',price:400,teams:Object.freeze(['T']),effect:'fire',fuse:3.5,radius:3.4,duration:7,damage:8,color:'#88532b'}),
  incgrenade: grenade({id:'incgrenade',name:'燃烧弹',price:500,teams:Object.freeze(['CT']),effect:'fire',fuse:3.5,radius:2.8,duration:5.5,damage:8,color:'#c63832'}),
  decoy: grenade({id:'decoy',name:'诱饵弹',price:50,effect:'decoy',fuse:2,radius:2,damage:5,duration:15,color:'#527947'}),
});
export const UTILITY_IDS = Object.freeze(['hegrenade', 'flashbang', 'smokegrenade','molotov','incgrenade','decoy']);
export const teamUtilities = team => UTILITY_IDS.filter(id=>EQUIPMENT[id].teams.includes(team));
export const MAX_GRENADES = 4;
const aliases = Object.freeze({ kevlar: 'armor', vest: 'armor', vesthelm: 'helmet', armorhelmet: 'helmet', kit: 'defusekit', defuser: 'defusekit', he: 'hegrenade', flash: 'flashbang', smoke: 'smokegrenade' });
export function normalizeEquipment(id) { return typeof id === 'string' ? aliases[id.toLowerCase()] || id.toLowerCase() : ''; }
export function getEquipment(id) { const key=normalizeEquipment(id);return Object.hasOwn(EQUIPMENT,key)?EQUIPMENT[key]:null; }
export function canTeamBuyEquipment(team, id) { return getEquipment(id)?.purchasable!==false&&getEquipment(id)?.teams.includes(team) === true; }
export function equipmentPrice(id, player = {}) {
  const equipment = getEquipment(id); if (!equipment) return Infinity;
  if (equipment.id === 'helmet' && player.armor >= 100) return player.helmet ? 0 : 350;
  if (equipment.id === 'helmet' && player.helmet) return 650;
  return equipment.price;
}
// The carrying rule is shared by shop quotes, world pickups and the HUD.
// Different bank-specific fire items share a single inventory allowance.
export function canCarryUtility(id,counts={}){
  if(!UTILITY_IDS.includes(id))return false;
  const amount=key=>Math.max(0,Number(counts[key]?.ammo??counts[key])||0);
  if((id==='molotov'||id==='incgrenade')&&(amount('molotov')+amount('incgrenade'))>=1)return false;
  return amount(id)<EQUIPMENT[id].maxCount&&
    UTILITY_IDS.reduce((total,key)=>total+amount(key),0)<MAX_GRENADES;
}
export function grenadeCount(inventory = {}) { return UTILITY_IDS.reduce((sum, id) => sum + Math.max(0, Number(inventory[id]?.ammo) || 0), 0); }
