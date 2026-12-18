import {GloveMenu} from './glove-menu.js';
import {preferences} from './persistence.js';
import { SKINS, DEFAULT_SKINS, getSkin, normalizeSkinLoadout } from '../shared/skins.js';
import { getWeapon } from '../shared/weapons.js';
import {checkCatalog,installCatalog} from './catalog-install.js';
import './skins.css';
import {skinPreviewURL} from './skin-preview.js';
import {finishLabel} from '../shared/finish-policy.js';
import {filterSkins,knifeFamily,knifeTypes,skinCount} from './skin-library.js';
import {savedCatalogAssets} from './loading.js';
import {cachedPreview} from './asset-cache.js';

const pageSize=24;
const catalogFiles=SKINS.flatMap(skin=>skin.animation?[skin,skin.animation]:[skin]);

export function readSkinLoadout(){
  const key='dust2.skins.v1',saved=preferences.readJSON(key);
  const loadout=normalizeSkinLoadout(saved);
  if(Object.keys(saved).some(weapon=>saved[weapon]!==loadout[weapon]))
    preferences.setItem(key,JSON.stringify(loadout));
  return loadout;
}
export class SkinMenu{
  constructor({onEquip,onLoadout=()=>{},loadSkin,loadGlove,onGloveEquip,getTeam=()=> 'CT'}){
    this.gloves=new GloveMenu({loadGlove,onEquip:onGloveEquip});
    this.loadSkin=loadSkin;this.family='all';this.downloadOnly=false;this.blobs=new Set();
    this.loadout=readSkinLoadout();this.weapon='all';this.category='all';this.query='';this.availability='all';this.onEquip=onEquip;this.busy=false;this.downloaded=new Set();this.scan=null;this.limit=pageSize;
    const modal=document.createElement('div');modal.className='overlay';modal.id='skin-menu';modal.hidden=true;
    modal.innerHTML=`<section class="skin-card"><header><div><span class="eyebrow">INVENTORY</span><h2>皮肤库</h2></div><div class="skin-tabs"><button data-open-loadout>装备携带</button><button class="selected" aria-current="page">皮肤库</button></div><button id="close-skins">返回 ×</button></header><div class="skin-toolbar"><input type="search" placeholder="搜索名称、刀型或 #编号" aria-label="搜索皮肤"><select aria-label="武器分类" data-skin-category><option value="all">全部分类</option><option value="pistols">手枪</option><option value="mid">中级</option><option value="rifles">步枪</option><option value="melee">近战武器</option></select><select aria-label="皮肤筛选" data-skin-availability><option value="all">全部皮肤</option><option value="pristine">崭新出厂</option><option value="minimum">无崭新 · 最低磨损</option><option value="vanilla">原厂外观</option><option value="local">本地复原</option><option value="blue">表面淬火</option><option value="popular">热门涂装</option><option value="equipped">已装备</option><option value="saved">已下载</option></select><span class="skin-count"></span></div><div class="skin-body"><nav aria-label="武器筛选"><button data-skin-weapon="all">全部武器</button>${Object.keys(DEFAULT_SKINS).map(id=>`<button data-skin-weapon="${id}">${id==='knife'?'刀具':getWeapon(id).name}<span>${skinCount[id]}</span></button>`).join('')}</nav><div class="skin-results"><div class="knife-filters" hidden><select aria-label="选择刀型"><option value="all">全部刀型</option></select></div><button type="button" class="glove-label"></button><div id="skin-grid" class="skin-grid"></div></div></div><footer><label class="download-only"><input type="checkbox" data-keep-gear> 只下载，不装备</label><span> <a class="full-skin-list" href="assets/weapons/cs2-skins/library/index.html" target="_blank" rel="noopener">完整清单 ↗</a></span><div class="skin-status" role="status"></div><button type="button" data-stop hidden>取消下载</button></footer></section>`;
    document.body.append(modal);this.element=modal;
    this.types=modal.querySelector('.knife-filters');
    const family=this.types.querySelector('select');
    for(const [id,title] of knifeTypes)family.add(new Option(title,id));
    family.onchange=()=>{this.family=family.value;this.resetPage();};
    const keep=modal.querySelector('[data-keep-gear]');
    keep.onchange=()=>{this.downloadOnly=keep.checked;this.status('');this.render();};
    this.grid=modal.querySelector('#skin-grid');
    if(typeof IntersectionObserver==='function'){
      this.images=new IntersectionObserver(changes=>{
        for(const e of changes)if(e.isIntersecting){
          this.images.unobserve(e.target);void this.preview(e.target);
        }
      },{root:modal.querySelector('.skin-results'),rootMargin:'240px'});
    }
    this.stop=modal.querySelector('[data-stop]');this.stop.onclick=()=>this.download?.abort();
    this.more=document.createElement('button');this.more.type='button';this.more.dataset.moreSkins='';this.more.textContent='显示更多皮肤';this.more.hidden=true;
    this.grid.after(this.more);
    const showMore=()=>{if(!this.element.hidden&&!this.more.hidden){this.limit+=pageSize;this.render();}};
    this.more.onclick=showMore;
    if(typeof IntersectionObserver==='function'){
      this.pages=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))showMore();},{root:modal.querySelector('.skin-results'),rootMargin:'80px'});
    }
    modal.querySelector('.glove-label').onclick=()=>{this.close();this.gloves.open(getTeam(),()=>this.open());};
    modal.querySelector('#close-skins').onclick=()=>this.close();
    modal.querySelector('[data-open-loadout]').onclick=()=>{this.close();onLoadout();};
    modal.querySelector('input[type=search]').oninput=e=>{this.query=e.target.value;this.resetPage();};
    modal.querySelector('[data-skin-category]').onchange=e=>{this.category=e.target.value;this.family=family.value='all';this.weapon='all';this.resetPage();};
    modal.querySelector('[data-skin-availability]').onchange=e=>{this.availability=e.target.value;this.resetPage();};
    modal.addEventListener('keydown',e=>{if(e.code==='Escape'){this.close();e.preventDefault();}});
    modal.querySelectorAll('[data-skin-weapon]').forEach(b=>b.onclick=()=>{this.weapon=b.dataset.skinWeapon;this.family=family.value='all';this.category='all';modal.querySelector('[data-skin-category]').value='all';this.resetPage();});
  }
  resetPage(){this.limit=pageSize;this.element.querySelector('.skin-results').scrollTop=0;this.render();}
  open(){this.element.querySelector('.glove-label').textContent=this.gloves.label();this.element.hidden=false;this.resetPage();this.pages?.observe(this.more);this.refreshDownloads();this.element.querySelector('#close-skins').focus();}
  async refreshDownloads(){
    this.scan?.abort();
    const scan=new AbortController();this.scan=scan;
    const addedWhileScanning=new Set();this.addedWhileScanning=addedWhileScanning;
    try{
      const hashes=await savedCatalogAssets(catalogFiles,scan.signal);
      if(scan.signal.aborted)return;
      const saved=new Set(SKINS.filter(skin=>hashes.has(skin.sha256)&&(!skin.animation||hashes.has(skin.animation.sha256))).map(skin=>skin.id));
      for(const id of addedWhileScanning)saved.add(id);
      this.downloaded=saved;
      this.render();
    }catch{/* Keep the previous download state when the installed manifest is unavailable. */}
    finally{if(this.scan===scan){this.scan=null;this.addedWhileScanning=null;}}
  }
  close(){
    this.element.hidden=true;this.scan?.abort();this.download?.abort();this.pages?.disconnect();this.images?.disconnect();
    for(const url of this.blobs)URL.revokeObjectURL(url);
    this.blobs.clear();this.grid.replaceChildren();
  }
  async preview(image){
    const skin=getSkin(image.dataset.preview);
    if(!skin)return;
    const blob=await cachedPreview(skin.previewSha256,skin.previewBytes);
    if(!this.grid.contains(image))return;
    if(blob){
      const url=URL.createObjectURL(blob);
      this.blobs.add(url);image.src=url;
    }else image.src=skinPreviewURL(skin);
  }
  discard(button){
    const image=button.querySelector('img');
    if(image){
      this.images?.unobserve(image);
      if(this.blobs.delete(image.src))URL.revokeObjectURL(image.src);
    }
    button.remove();
  }
  status(text){this.element.querySelector('.skin-status').textContent=text;}
  card(skin){
      const button=document.createElement('button');button.className='skin-item';button.type='button';
      const image=document.createElement('img');image.loading='lazy';image.decoding='async';image.alt=skin.name;image.dataset.preview=skin.id;
      if(this.images)this.images.observe(image);else void this.preview(image);
      const weapon=document.createElement('span');weapon.className='skin-weapon-name';const type=knifeTypes.get(knifeFamily(skin))||getWeapon(skin.weapon).name;
      weapon.textContent=type+(skin.paintkit?' · #'+skin.paintkit:'');
      const name=document.createElement('b');name.textContent=skin.name.startsWith(type+' · ')?skin.name.slice(type.length+3):skin.name;
      const condition=document.createElement('span');condition.className='skin-condition';condition.textContent=finishLabel(skin)+(skin.referenceSeed?' · 蓝色优先，参考 #'+skin.referenceSeed:'');
      button.title=[skin.englishName,condition.textContent,skin.paintkit?'涂装编号 '+skin.paintkit:'',
        skin.patternSeed!=null?'模板 #'+skin.patternSeed:'',skin.collection==='local'?'本地材质复原':'',
        skin.referenceSeed?'项目投影，与原版模板可能有差异':'',skin.otherPaintkits?.length?'同款编号 '+skin.otherPaintkits.join(' / '):''].filter(Boolean).join(' · ');
      const label=document.createElement('small');
      button.dataset.skinId=skin.id;button.append(image,weapon,name,condition,label);button.onclick=()=>this.equip(skin);return button;
  }
  render(){
    if(this.element.hidden)return;
    this.element.querySelectorAll('[data-skin-weapon]').forEach(b=>{
      b.classList.toggle('selected',b.dataset.skinWeapon===this.weapon);
      b.hidden=b.dataset.skinWeapon!=='all'&&this.category!=='all'&&getWeapon(b.dataset.skinWeapon).category!==this.category;
    });
    this.element.querySelector('[data-keep-gear]').disabled=this.busy;
    this.types.hidden=this.weapon!=='knife'&&this.category!=='melee';
    const visible=filterSkins(this);
    this.element.querySelector('.skin-count').textContent=`${visible.length} / ${SKINS.length}`;
    this.more.hidden=visible.length<=this.limit;
    if(!visible.length){
      if(!this.grid.querySelector('.skin-empty')){
        for(const b of [...this.grid.children])this.discard(b);
        const empty=document.createElement('p');empty.className='skin-empty';empty.textContent='没有符合筛选条件的皮肤';this.grid.replaceChildren(empty);
      }
      return;
    }
    const shown=visible.slice(0,this.limit);
    const ids=new Set(shown.map(skin=>skin.id)),cards=new Map();
    for(const button of Array.from(this.grid.children)){
      if(ids.has(button.dataset.skinId))cards.set(button.dataset.skinId,button);
      else this.discard(button);
    }
    let cursor=this.grid.firstChild;
    for(const skin of shown){
      const button=cards.get(skin.id)||this.card(skin);
      if(button!==cursor)this.grid.insertBefore(button,cursor);
      cursor=button.nextSibling;
      const selected=this.loadout[skin.weapon]===skin.id;
      button.classList.toggle('selected',selected);
      if(button.disabled!==this.busy)button.disabled=this.busy;
      if(button.getAttribute('aria-pressed')!==String(selected))button.setAttribute('aria-pressed',String(selected));
      const text=this.downloadOnly?(this.downloaded.has(skin.id)?'已下载':'仅下载 · '+((skin.bytes+(skin.animation?.bytes||0))/1048576).toFixed(1)+' MB'):selected?(this.downloaded.has(skin.id)?'已装备 · 已下载':'已装备 · 待缓存'):this.downloaded.has(skin.id)?'已下载 · 装备':`下载并装备 · ${((skin.bytes+(skin.animation?.bytes||0))/1048576).toFixed(1)} MB`;
      if(button.lastElementChild.textContent!==text)button.lastElementChild.textContent=text;
    }
  }
  markSaved(id){this.downloaded.add(id);this.addedWhileScanning?.add(id);}
  async equip(skin){
    if(this.busy)return;
    const op=this.download=new AbortController(),signal=op.signal;
    this.busy=true;this.stop.hidden=false;this.render();
    this.status(`准备 ${skin.name}…`);
    const files=[skin,skin.animation].filter(Boolean);
    const onProgress=p=>{
      if(signal.aborted)return;
      const bytes=typeof p==='number'?p:p.loaded||p.bytes||0;
      const percent=Math.round(100*bytes/(p.total||skin.bytes));
      this.status(`${p.cached?'读取缓存':'下载'} ${skin.name} · ${Math.min(100,percent)}%`);
    };
    try{
      if(this.loadSkin&&!this.downloadOnly)await this.loadSkin(skin.id,{onProgress,signal});
      else await installCatalog(files,{signal,onProgress});
      if(this.downloadOnly||!this.loadSkin||!(await checkCatalog(files,signal)).bytes)this.markSaved(skin.id);
      signal.throwIfAborted();
      this.stop.hidden=true;this.download=null;
      if(this.downloadOnly){this.status('已缓存 '+skin.name+'，当前搭配不变。');return;}
      const next={...this.loadout,[skin.weapon]:skin.id};
      await this.onEquip(skin,next);
      const saved=this.loadSkin?preferences.setItem('dust2.skins.v1',JSON.stringify(next)):preferences.commit([['dust2.skins.v1',JSON.stringify(next)]]);
      if(!saved&&!this.loadSkin)throw Error('本机未能保存外观选择');
      this.loadout=next;
      this.status(saved?`已装备 ${skin.name}，下次进入继续使用。`:`已临时装备 ${skin.name}，本机未能保存选择。`);
    }catch(error){
      this.status(signal.aborted?'下载已取消，当前外观已保留。':`${this.downloadOnly?'下载失败':'未能装备'}，${error.message}。点击皮肤可重试。`);
    }finally{
      this.download=null;this.stop.hidden=true;this.busy=false;this.render();
    }
  }
}
