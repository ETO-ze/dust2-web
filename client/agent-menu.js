import {preferences} from './persistence.js';
import { AGENT_CATALOG, DEFAULT_AGENT_IDS, getAgent, normalizeAgentLoadout } from '../shared/agents.js';
import { AGENT_ASSETS } from '../shared/agent-assets.js';
import {AGENT_ARM_ASSETS} from '../shared/agent-arm-assets.js';
import {catalogPlan,installCatalog} from './catalog-install.js';
import {savedCatalogAssets} from './loading.js';
import './agents.css';
import {MenuPreviews} from './skin-preview.js';

const STORAGE_KEY='dust2.agents.v1';
const TEAMS=[['CT','反恐精英'],['T','恐怖分子']];

export function readAgentLoadout(){
  try{return normalizeAgentLoadout(JSON.parse(preferences.getItem(STORAGE_KEY)||'{}'));}
  catch{return {...DEFAULT_AGENT_IDS};}
}

/** Loading happens only after selecting a card, before the server equip callback. */
export class AgentMenu {
  constructor({onEquip=async()=>{},loadAgent,loadArms}={}){
    this.loadout=readAgentLoadout();this.onEquip=onEquip;this.loadAgent=loadAgent;this.loadArms=loadArms;
    this.previews=new MenuPreviews();this.cached=new Set();this.busy=false;this.destroyed=false;this.activeTeam='CT';
    const modal=document.createElement('div');modal.id='agent-menu';modal.className='overlay';modal.hidden=true;
    modal.setAttribute('role','dialog');modal.setAttribute('aria-modal','true');
    modal.setAttribute('aria-labelledby','agent-menu-title');modal.setAttribute('aria-describedby','agent-menu-description');
    modal.innerHTML=`<section class="agent-card"><header><div><span class="eyebrow">AGENT LOADOUT</span><h2 id="agent-menu-title">探员仓库</h2></div><button class="agent-close" type="button" aria-label="关闭探员仓库">完成 ×</button></header><p id="agent-menu-description">两个阵营分别选择探员。点击装备时下载，已下载的探员保存在本机，下次可继续使用。</p><div class="agent-teams"></div><footer><p>探员只改变外观，战斗属性保持一致。</p><progress class="agent-progress" max="100" hidden aria-label="探员下载进度"></progress><button type="button" data-stop hidden>取消下载</button><div class="agent-status" role="status" aria-live="polite"></div></footer></section>`;
    document.body.append(modal);this.element=modal;
    this.stop=modal.querySelector('[data-stop]');this.stop.onclick=()=>this.download?.abort();
    modal.querySelector('.agent-close').onclick=()=>this.close();
    modal.addEventListener('keydown',event=>{
      if(event.code==='Escape'){event.preventDefault();event.stopPropagation();this.close();return;}
      if(event.code!=='Tab')return;
      const buttons=[...modal.querySelectorAll('button:not(:disabled)')];
      const first=buttons[0],last=buttons.at(-1);
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
    });
  }

  open(team){
    if(this.destroyed)return;
    if(TEAMS.some(([id])=>id===team))this.activeTeam=team;
    this.previousFocus=document.activeElement;this.element.hidden=false;this.render();
    this.element.querySelector('.agent-close').focus();
    void this.checkCache();
  }

  async checkCache(){
    this.scan?.abort();
    const op=this.scan=new AbortController();
    try{
      const hashes=await savedCatalogAssets([...Object.values(AGENT_ASSETS),...Object.values(AGENT_ARM_ASSETS)],op.signal);
      if(!op.signal.aborted){this.cached=hashes;this.render();}
    }catch{/* Missing browser storage leaves a downloadable selection. */}
  }

  close(){
    this.download?.abort();this.scan?.abort();
    this.element.hidden=true;this.previews.clear();
    if(this.previousFocus?.isConnected&&!this.previousFocus.closest('[hidden]'))this.previousFocus.focus?.({preventScroll:true});
  }

  status(text){this.element.querySelector('.agent-status').textContent=text;}

  setLoadout(loadout){this.loadout=normalizeAgentLoadout(loadout);this.render();}

  render(){
    if(this.destroyed)return;
    const focusedAgent=this.element.contains(document.activeElement)?document.activeElement?.dataset?.agent:null;
    const teams=this.element.querySelector('.agent-teams');teams.replaceChildren();teams.setAttribute('aria-busy',String(this.busy));
    for(const [team,label]of TEAMS){
      const section=document.createElement('section');section.className='agent-team';section.dataset.team=team;
      section.classList.toggle('current-team',team===this.activeTeam);
      const heading=document.createElement('h3');heading.id=`agent-team-${team}`;heading.textContent=`${team} · ${label}`;
      section.setAttribute('aria-labelledby',heading.id);
      const grid=document.createElement('div');grid.className='agent-grid';
      for(const source of AGENT_CATALOG.filter(agent=>agent.team===team)){
        const agent={...source,...AGENT_ASSETS[source.id]},selected=this.loadout[team]===agent.id;
        const button=document.createElement('button');button.type='button';button.className='agent-item';button.dataset.agent=agent.id;
        button.classList.toggle('selected',selected);button.disabled=this.busy;button.setAttribute('aria-pressed',String(selected));
        const visual=document.createElement('div');visual.className='agent-visual';
        const fallback=document.createElement('div');fallback.className='agent-placeholder';fallback.setAttribute('aria-hidden','true');
        const letters=document.createElement('strong');letters.textContent=team;
        const unit=document.createElement('span');unit.textContent=agent.englishName||agent.name;
        fallback.append(letters,unit);visual.append(fallback);
        // Use only a real catalog asset; a missing preview remains a text card.
        const preview=typeof agent.preview==='string'?agent.preview:agent.preview?.file;
        if(preview){
          const image=document.createElement('img');image.alt='';image.loading='lazy';image.decoding='async';
          image.onload=()=>{fallback.hidden=true;};image.onerror=()=>{image.remove();fallback.hidden=false;};
          void this.previews.show(image,typeof agent.preview==='string'?{file:preview}:agent.preview);visual.append(image);
        }
        if(agent.isDefault){const badge=document.createElement('span');badge.className='agent-default';badge.textContent='默认';visual.append(badge);}
        const name=document.createElement('b');name.className='agent-name';name.textContent=agent.name;
        const english=document.createElement('span');english.className='agent-english';english.textContent=agent.englishName||'';
        const note=document.createElement('small');note.className='agent-item-state';
        const plan=catalogPlan([agent,AGENT_ARM_ASSETS[agent.id]],this.cached);
        const hint=plan.bytes?`${(plan.bytes/1048576).toFixed(1)} MB`:'已下载';
        note.textContent=selected?'✓ 已装备 · '+(plan.bytes?'待缓存 ':'')+hint:plan.bytes?'下载并装备 · '+hint:'已下载 · 装备';
        button.setAttribute('aria-label',label+' · '+agent.name+' · '+note.textContent);
        button.append(visual,name,english,note);button.onclick=()=>this.equip(agent);grid.append(button);
      }
      section.append(heading,grid);teams.append(section);
    }
    if(focusedAgent){
      const replacement=[...teams.querySelectorAll('[data-agent]')].find(button=>button.dataset.agent===focusedAgent&&!button.disabled);
      (replacement||this.element.querySelector('.agent-close')).focus({preventScroll:true});
    }
  }

  async equip(value){
    const source=getAgent(typeof value==='string'?value:value?.id);
    if(this.busy||this.destroyed||!source)return;
    const agent={...source,...AGENT_ASSETS[source.id]};this.busy=true;this.activeTeam=agent.team;this.render();
    const progress=this.element.querySelector('.agent-progress');progress.hidden=false;progress.removeAttribute('value');
    this.status(`准备 ${agent.name}…`);
    const op=this.download=new AbortController(),signal=op.signal;this.stop.hidden=false;
    try{
      const arms=AGENT_ARM_ASSETS[agent.id];
      const total=agent.bytes+arms.bytes;
      const report=(previous,limit,label)=>update=>{
        if(this.destroyed)return;
        const received=typeof update==='number'?update:Number(update?.bytes??update?.loaded)||0;
        const percent=Math.round(100*(previous+Math.max(0,Math.min(limit,received)))/total);
        progress.value=percent;
        this.status(`${update?.cached?'读取本机缓存':'准备'}${label} · ${percent}%`);
      };
      if(this.loadAgent){
        await this.loadAgent(agent.id,{signal,onProgress:report(0,agent.bytes,'探员模型')});
        signal.throwIfAborted();
        await this.loadArms(agent.id,{signal,onProgress:report(agent.bytes,arms.bytes,'第一人称手臂')});
      }else{
        await installCatalog([agent,arms],{signal,onProgress:p=>{
          progress.value=Math.round(100*p.loaded/p.total);
          this.status(`正在下载 ${agent.name} · ${progress.value}%`);
        }});
      }
      signal.throwIfAborted();
      this.stop.hidden=true;this.download=null;
      progress.value=100;this.status(`正在装备 ${agent.name}…`);
      const next=normalizeAgentLoadout({...this.loadout,[agent.team]:agent.id});
      await this.onEquip(agent,next);
      if(this.destroyed)return;
      const saved=this.loadAgent?preferences.setItem(STORAGE_KEY,JSON.stringify(next)):preferences.commit([[STORAGE_KEY,JSON.stringify(next)]]);
      if(!saved&&!this.loadAgent)throw Error('本机未能保存探员选择');
      this.loadout=next;
      this.status(saved?`已装备 ${agent.name}。下次进入继续使用。`:`已装备 ${agent.name}。浏览器未能保存选择，下次进入需重新选择。`);
    }catch(error){
      if(!this.destroyed)this.status(signal.aborted?'已取消下载，原探员已保留。':`未能装备：${error?.message||'下载或连接失败'}。点击探员可重试。`);
    }finally{
      this.download=null;this.stop.hidden=true;this.busy=false;progress.hidden=true;
      if(!this.destroyed&&!this.element.hidden){this.render();void this.checkCache();}
    }
  }

  destroy(){this.download?.abort();this.scan?.abort();this.destroyed=true;this.previews.clear();this.element.remove();}
}
