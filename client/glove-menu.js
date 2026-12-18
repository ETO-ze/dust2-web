import {GLOVES,getGlove,normalizeGloveLoadout} from '../shared/gloves.js';
import {preferences} from './persistence.js';
import {GEAR_KEYS} from './gear-profiles.js';
import {MenuPreviews} from './skin-preview.js';
import {installCatalog} from './catalog-install.js';
import {savedCatalogAssets} from './loading.js';
import './gloves.css';

const size=value=>(value/1048576).toFixed(1)+' MB';
const sides=['CT','T'];
const current=()=>normalizeGloveLoadout(preferences.readJSON(GEAR_KEYS.gloves));

export class GloveMenu {
  constructor({loadGlove,onEquip=async()=>{}}={}){
    this.loadGlove=loadGlove;
    this.onEquip=onEquip;
    this.loadout=current();
    this.downloaded=new Set();
    this.previews=new MenuPreviews();
    const el=this.element=document.createElement('div');
    el.className='overlay';el.id='glove-menu';el.hidden=true;
    el.innerHTML=`<section class="glove-panel" role="dialog" aria-modal="true" aria-labelledby="glove-title">
      <header><div><div class="glove-caption">INVENTORY &nbsp; / &nbsp; GLOVES</div>
        <h2 id="glove-title">手套库 <span>${GLOVES.length} 双</span></h2></div>
        <div class="glove-sides" role="group" aria-label="选择阵营">
          ${sides.map(t=>`<button data-side="${t}"><strong>${t} 方</strong><span></span></button>`).join('')}
        </div>
        <button data-exit aria-label="返回">返回 <b>×</b></button>
      </header>
      <div class="glove-content">
        <div class="glove-options" role="group" aria-label="手套款式">
          ${GLOVES.map(g=>`<button data-pair="${g.id}" aria-label="${g.familyName} · ${g.name}">
            <em></em><img alt=""><small>${g.familyName}</small><strong>${g.name}</strong><span></span>
          </button>`).join('')}
        </div>
        <section class="glove-view">
          <div class="glove-photo"><img alt=""></div>
          <div class="glove-info">
            <div class="glove-caption" data-family></div>
            <h3></h3>
            <div class="glove-details"></div>
            <div class="glove-actions"><button data-apply></button><button data-save>仅下载</button><button data-cancel hidden>取消下载</button></div>
            <div class="glove-status" role="status"></div>
          </div>
        </section>
      </div>
    </section>`;
    document.body.append(el);
    const q=this.q=s=>el.querySelector(s);
    this.status=q('.glove-status');
    this.cards=[...el.querySelectorAll('[data-pair]')];
    this.buttons=[...el.querySelectorAll('[data-side]')];
    for(const b of this.buttons)b.onclick=()=>this.select(b.dataset.side);
    for(const b of this.cards)b.onclick=()=>this.select(this.team,b.dataset.pair);
    q('[data-save]').onclick=()=>this.apply(false);
    q('[data-apply]').onclick=()=>this.apply(true);
    q('[data-cancel]').onclick=()=>this.download?.abort();
    q('[data-exit]').onclick=()=>this.close(true);
    el.addEventListener('keydown',event=>{
      if(event.key==='Escape'){event.preventDefault();event.stopPropagation();this.close(true);}
    });
  }
  label(){
    return '手套　'+sides.map(t=>t+' · '+getGlove(this.loadout[t]).name).join('　/　')+'　更换 ›';
  }
  open(team='CT',back){
    this.back=back;
    this.element.hidden=false;
    this.scan?.abort();
    this.scan=new AbortController();
    const {signal}=this.scan;
    this.select(team==='T'?'T':'CT');
    this.q('[data-exit]').focus();
    savedCatalogAssets(GLOVES,signal).then(hashes=>{
      if(!signal.aborted){this.downloaded=hashes;this.draw();}
    }).catch(()=>{});
  }
  close(returning=false){
    if(returning&&this.committing)return;
    this.download?.abort();this.scan?.abort();this.previews.clear();
    this.element.hidden=true;
    const back=this.back;
    this.back=null;
    if(returning)back?.();
  }
  select(team,id=this.loadout[team]){
    this.team=team;this.item=getGlove(id);
    this.status.textContent='';
    this.draw();
  }
  draw(){
    const {team,item,q}=this;
    const busy=!!this.download;
    for(const b of this.buttons){
      b.disabled=busy;
      b.setAttribute('aria-pressed',String(team===b.dataset.side));
      b.querySelector('span').textContent=getGlove(this.loadout[b.dataset.side]).name;
    }
    for(const card of this.cards){
      const g=getGlove(card.dataset.pair);
      card.disabled=busy;
      card.setAttribute('aria-pressed',String(g===item));
      const inUse=sides.filter(t=>this.loadout[t]===g.id);
      const tag=card.querySelector('em');
      tag.hidden=!inUse.length;tag.textContent=inUse.join(' / ')+' 已装备';
      card.querySelector('span').textContent=this.downloaded.has(g.sha256)?'✓ 已下载':size(g.bytes);
      void this.previews.show(card.querySelector('img'),g);
    }
    const equipped=this.loadout[team]===item.id,saved=this.downloaded.has(item.sha256);
    const image=q('.glove-photo img');
    image.alt=item.familyName+' · '+item.name;
    void this.previews.show(image,item);
    q('[data-family]').textContent=item.familyName+'　/　#'+item.paintkit;
    q('h3').textContent=item.name;
    q('.glove-details').textContent='崭新出厂　·　磨损 '+Number(item.wear).toFixed(2)+'　·　'+size(item.bytes);
    const apply=q('[data-apply]');
    apply.disabled=busy||equipped;
    apply.textContent=equipped?team+' 方已装备':(saved?'装备到 ':'下载并装备到 ')+team+' 方';
    q('[data-save]').disabled=busy||saved;
    q('[data-save]').textContent=saved?'✓ 已下载':'仅下载';
    q('[data-save]').hidden=busy;
    q('[data-cancel]').hidden=!busy||!!this.committing;
    q('[data-exit]').disabled=!!this.committing;
  }
  async apply(equip){
    if(this.download)return;
    this.scan?.abort();
    const {item,team}=this;
    const {signal}=this.download=new AbortController();
    this.status.textContent='正在检查本地文件…';this.draw();
    try{
      await installCatalog([item],{signal,onProgress:p=>{
        this.status.textContent='下载中　'+size(p.loaded)+' / '+size(p.total);
      }});
      signal.throwIfAborted();
      this.downloaded.add(item.sha256);
      if(!equip){this.status.textContent='已保存 '+item.name+'，当前装备保持不变。';return;}
      this.status.textContent='正在装备…';
      await this.loadGlove?.(item.id,{signal});
      signal.throwIfAborted();
      this.committing=true;this.draw();
      await this.onEquip(item,team);
      this.loadout={...this.loadout,[team]:item.id};
      const ok=preferences.commit([[GEAR_KEYS.gloves,JSON.stringify(this.loadout)]]);
      this.status.textContent=ok?team+' 方已装备 '+item.name:'本机存储不可用，选择仅本次有效。';
    }catch(error){
      this.status.textContent=signal.aborted?'已取消，当前装备保持不变。':error.message||'下载未完成，请重试。';
    }finally{
      this.download=null;this.committing=false;
      if(!this.element.hidden)this.draw();
    }
  }
}
