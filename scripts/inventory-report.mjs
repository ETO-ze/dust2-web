/** A private, offline reconciliation report. Takes *metadata* JSON only.
 * Never imports artwork, binaries or audio into the game from another service.
 * Reference IDs are matched by weapon AND paint kit, agent definition or
 * audio directory. Similar translations are not reliable identifiers.
 */
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {GLOVES} from '../shared/gloves.js';
import {SKINS} from '../shared/skins.js';
import {AGENT_CATALOG} from '../shared/agents.js';
import {MUSIC_KITS} from '../shared/music-kits.js';
import {isPristine,PREFERRED_BLUE,exterior} from '../shared/finish-policy.js';
import {checkCues} from './audit-cosmetics.mjs';

const json=async file=>JSON.parse(await readFile(file,'utf8'));
const keyOf=skin=>'weapon_'+({
  pistol:'glock',usp:'usp_silencer',m4a1:'m4a1_silencer',m4a4:'m4a1',sg553:'sg556',
  knife:'knife_karambit'
}[skin.weapon]||skin.weapon);
const variants={'Factory New':'崭新出厂','Minimal Wear':'略有磨损','Field-Tested':'久经沙场',
  'Well-Worn':'破损不堪','Battle-Scarred':'战痕累累'};
const name=v=>String(v?.name||'').replace(/^(?:StatTrak™\s*)?(?:Music Kit|音乐盒)\s*\|\s*/i,'').trim();
const exists=(v,msg)=>{if(!v)throw Error(msg);return v;};

export function reconcile({catalog,definitions,music,localMusic,agents,localAgents,skins,localSkins,unavailable={}}){
  const rows=[];
  const index=list=>new Map(list.map(v=>[v.id,v]));
  const tracks=index(catalog.music),members=index(catalog.agents),gear=index(catalog.skins);
  const pairs=index(catalog.gloves||[]);
  const handPaint=new Map(GLOVES.map(g=>[g.family+'/'+g.paintkit,g]));
  const auth=new Map(AGENT_CATALOG.filter(a=>!a.isDefault).map(a=>[a.definition??({'ct-ava':5308,'t-miami':4726}[a.id]),a]));
  const paint=new Map(SKINS.filter(s=>s.paintkit).map(s=>[(s.modelKey||keyOf(s))+'/'+s.paintkit,s]));
  const aliases=new Map();
  for(const s of SKINS)for(const number of s.otherPaintkits||[]){
    const signature=s.modelKey+'/'+number;
    exists(!paint.has(signature)&&!aliases.has(signature),'Ambiguous model/finish '+signature);
    aliases.set(signature,s);
  }
  const found=(kind,item)=>{if(item)rows.push({kind,...item});};
  const localized=index(localMusic),localMember=index(localAgents),localPaint=index(localSkins);
  const audioSeen=new Set();
  for(const [def,slug] of Object.entries(definitions).sort((a,b)=>Number(a[0])-Number(b[0]))){
    exists(!audioSeen.has(slug),'Duplicate audio folder '+slug);
    audioSeen.add(slug);
    const opts=music.filter(r=>r.def_index===def);
    const item=opts.find(r=>!r.id.endsWith('_st'))||opts[0];
    const kit=tracks.get(slug);
    if(kit)checkCues(kit);
    const title=MUSIC_KITS[slug]||name(localized.get(item?.id))||name(item)||slug;
    found('音乐盒',{ref:def,local:slug,title,other:name(item),key:slug,
      state:kit?(kit.cues.menu?'已接入':'缺菜单曲'):'缺录音',
      detail:kit?(kit.cues.menu?'10 个局内事件 · 含菜单曲':'10 个局内事件 · 无菜单曲'):'无可用音频包',
      value:'',seed:''});
  }
  for(const key of tracks.keys())exists(audioSeen.has(key),'Unmatched music '+key);
  for(const agent of agents){
    const model=auth.get(Number(agent.def_index));
    if(model)exists(members.has(model.id),'Omitted agent '+model.id);
    found('探员',{ref:agent.def_index,local:model?.id||'',title:model?.name||name(localMember.get(agent.id))||name(agent),
      other:name(agent),key:agent.team.id==='counter-terrorists'?'CT':'T',state:model?'已接入':'缺模型',
      detail:model?'角色 · 手臂 · 预览':'缺完整角色包',value:'',seed:''});
  }
  for(const model of AGENT_CATALOG.filter(v=>v.isDefault)){
    exists(members.has(model.id),'Missing default '+model.id);
    found('探员',{ref:'原厂',local:model.id,title:model.name,other:model.englishName,key:model.team,state:'已接入',detail:'默认角色 · 手臂 · 预览',value:'',seed:''});
  }
  const visited=new Set();
  for(const entry of skins){
    if(entry.min_float==null)continue; // stock is accounted for separately
    const gloves=entry.category.id==='sfui_invpanel_filter_gloves';
    const model=entry.weapon.id,signature=model+'/'+entry.paint_index;
    exists(!visited.has(signature),'Duplicate paint index for '+model);
    visited.add(signature);
    const s=gloves?handPaint.get(signature):paint.get(signature)||aliases.get(signature);
    if(s)exists((gloves?pairs:gear).has(s.id)&&isPristine(s)&&s.wear===entry.min_float,'Bad minimum '+s.id);
    const wear=entry.min_float,seed=['44','1482','10060'].includes(entry.paint_index)?PREFERRED_BLUE[model]:'';
    const detail=variants[exterior(wear)]+' · '+(wear<.07?'':'最低 ')+wear+
      (s?.referenceSeed?' · 本地蓝色优先投影，参考 #'+s.referenceSeed:'')+
      (s?.maskSource==='geometry'?' · 模型推算遮罩':'')+
      (aliases.has(signature)?' · 同 #'+s.paintkit:'')+
      (!s?' · '+(unavailable[signature]||'无完整的本地素材'):'');
    found(gloves?'手套':'武器外观',{ref:entry.paint_index,local:s?.id||'',
      title:(name(localPaint.get(entry.id))||name(entry))+(entry.phase?' · '+entry.phase:''),other:name(entry),key:model,
      state:aliases.has(signature)?'共用外观':s?'已接入':gloves?(unavailable[signature]?.split(' · ')[0]||'缺完整手套'):
        model==='weapon_taser'?'无装备槽位':seed?'缺淬火成品':'缺完整外观',
      detail,seed:seed||'',value:wear});
  }
  for(const skin of SKINS.filter(s=>!s.paintkit)){
    exists(gear.has(skin.id),'Missing stock '+skin.id);
    found('武器外观',{ref:'原厂',local:skin.id,title:skin.name,other:skin.englishName||'',key:skin.weapon==='knife'?skin.animationFamily:keyOf(skin),state:'已接入',detail:'原厂 · 不计磨损',value:'',seed:''});
  }
  for(const [kind,source] of [['音乐盒',tracks],['探员',members],['武器外观',gear],['手套',pairs]]){
    const delivered=rows.filter(r=>r.kind===kind&&['已接入','缺菜单曲'].includes(r.state));
    exists(delivered.length===source.size&&new Set(delivered.map(r=>r.local)).size===source.size,'Mismatch '+kind);
  }
  return rows;
}

const columns=['kind','ref','title','other','key','state','detail','value','seed','local'];
const csvField=v=>{
  let s=String(v??'');
  if(/^[\s]*[=+\-@\t\r\n]/.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
};
export const csv=rows=>'\uFEFF'+['类别,定义或涂装编号,名称,英文名,型号或音频目录,项目状态,说明,目标磨损,淬火参考编号,本地编号',
  ...rows.map(r=>columns.map(k=>csvField(r[k])).join(','))].join('\r\n')+'\r\n';
export async function writeReport(input,store,to,plan){
  const read=k=>json(join(input,k+'.json'));
  const catalog=await json(join(store,'catalog.json'));
  const unavailable=plan?(await json(plan)).unavailable:{};
  const rows=reconcile({catalog,unavailable,definitions:await read('live-ids'),music:await read('music_kits-en'),
    localMusic:await read('music_kits-zh-CN'),agents:await read('agents-en'),localAgents:await read('agents-zh-CN'),
    skins:await read('skins-en'),localSkins:await read('skins-zh-CN')});
  const template=await readFile(new URL('./inventory-report.html',import.meta.url),'utf8');
  const report={revision:catalog.revision,rows};
  const html=template.replace('/*DATA*/null',()=>JSON.stringify(report).replaceAll('<','\\u003c'));
  await mkdir(to,{recursive:true});
  await writeFile(join(to,'index.html'),html);
  await writeFile(join(to,'gloves.csv'),csv(rows.filter(r=>r.kind==='手套')));
  await writeFile(join(to,'music.csv'),csv(rows.filter(r=>r.kind==='音乐盒')));
  await writeFile(join(to,'missing.csv'),csv(rows.filter(r=>!['已接入','共用外观'].includes(r.state))));
  await writeFile(join(to,'patterns.csv'),csv(rows.filter(r=>r.seed)));
  await writeFile(join(to,'all.csv'),csv(rows));
  return Object.fromEntries([...new Set(rows.map(x=>x.kind))].map(k=>[
    k,rows.filter(r=>r.kind===k).reduce((a,r)=>(a[r.state]=(a[r.state]||0)+1,a),{})
  ]));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [metadata,store,output,plan]=process.argv.slice(2);
  if(!output)throw Error('Expected: <metadata-directory> <verified-store> <report-directory>');
  console.log(await writeReport(metadata,store,output,plan));
}
