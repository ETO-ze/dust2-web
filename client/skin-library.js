import {SKINS} from '../shared/skins.js';
import {finishLabel} from '../shared/finish-policy.js';
import {getWeapon} from '../shared/weapons.js';

export function knifeFamily(s){
  return s.weapon==='knife'?(s.animationFamily||'karambit'):null;
}
export const knifeTypes=new Map(SKINS.filter(s=>s.animationFamily&&s.condition==='Vanilla')
  .map(s=>[s.animationFamily,s.vanillaWeaponName||s.name.split(' · ')[0]]));
export const skinCount=SKINS.reduce((counts,s)=>{
  counts[s.weapon]=(counts[s.weapon]||0)+1;
  return counts;
},Object.create(null));

const normalize=value=>String(value).toLowerCase().normalize('NFKC').replace(/[\s|·★#（）()_-]+/g,'');
const terms=new Map();
function searchable(s){
  if(!terms.has(s.id)){
    const label=knifeTypes.get(knifeFamily(s))||getWeapon(s.weapon).name;
    const phase={415:'Ruby',416:'Sapphire',417:'Black Pearl'}[s.paintkit]||'';
    const fields=[s.name,s.englishName,label,label+s.name,phase,finishLabel(s),s.patternSeed,s.referenceSeed,
      s.paintkit,...s.otherPaintkits??[]];
    terms.set(s.id,fields.filter(x=>x!=null).map(normalize).join(' '));
  }
  return terms.get(s.id);
}

export function filterSkins({weapon='all',category='all',family='all',query='',availability='all',downloaded=new Set(),loadout={}}={}){
  const words=String(query).trim().split(/\s+/).filter(Boolean);
  return SKINS.filter(s=>(weapon==='all'||s.weapon===weapon)&&(category==='all'||getWeapon(s.weapon).category===category)
    &&(family==='all'||knifeFamily(s)===family)
    &&words.every(word=>/^#\d+$/.test(word)
      ?[s.paintkit,...s.otherPaintkits??[],s.referenceSeed,s.patternSeed].includes(Number(word.slice(1)))
      :searchable(s).includes(normalize(word)))
    &&(availability==='all'||availability==='pristine'&&s.condition==='Factory New'
      ||availability==='minimum'&&s.wearMin>=.07||availability==='vanilla'&&s.condition==='Vanilla'
      ||availability==='popular'&&s.collection==='popular'||availability==='local'&&s.collection==='local'
      ||availability==='blue'&&(s.patternSeed!=null||s.projection==='local-blue')
      ||availability==='equipped'&&loadout[s.weapon]===s.id||availability==='saved'&&downloaded.has(s.id)));
}
