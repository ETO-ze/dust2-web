import {MUSIC_KITS as kits} from '../shared/music-kits.js';
import {preferences} from './persistence.js';
import {GameAudio} from './audio.js';
import {MatchAudio,cueNames} from './match-audio.js';
import {catalogPlan,checkCatalog,musicFiles,installCatalog} from './catalog-install.js';
import {savedCatalogAssets} from './loading.js';
import './music-shelf.css';

const palette=['#efac65','#8fb7ce','#d78e79','#e7cc84','#be9fe0','#7acdb8',
  '#87a7ee','#ee9162','#d17389','#7ac6e5','#91cc9c','#d19f80','#a29ee7','#a7b3be'];
const size=bytes=>(bytes/1048576).toFixed(1)+' MB';
const labels=id=>{
  const [artist,title]=kits[id].split(' · ');
  return {artist:title?artist:'不播放对局音乐',title:title||artist};
};
const ids=Object.keys(kits);
const number=id=>id==='none'?'—':String(ids.indexOf(id)+1).padStart(2,'0');
const tint=id=>palette[ids.indexOf(id)%palette.length];

export function mountMusicShelf(){
  const root=document.createElement('div');
  root.className='overlay music-shelf';
  root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');
  root.setAttribute('aria-labelledby','music-heading');
  root.innerHTML=`<section class="record-room">
    <header>
      <h2 id="music-heading">音乐盒</h2><span class="active-record"></span>
      <button type="button" class="record-close">完成 ×</button>
    </header>
    <div class="record-columns">
      <nav aria-label="音乐盒列表"></nav>
      <div class="record-desk">
        <div class="record-art">
          <div class="record-turntable" aria-hidden="true"><i></i></div>
          <div class="record-caption"><small></small><h3></h3><p></p></div>
        </div>
        <div class="record-controls">
          <div class="record-cues" role="group" aria-label="试听片段"></div>
          <div class="record-player">
            <button type="button" class="record-preview"></button>
            <label>音乐音量<input type="range" min="0" max="100" step="1" aria-label="音乐音量"><output></output></label>
          </div>
          <div class="record-progress"><span></span></div>
          <div class="record-actions">
            <div><strong></strong><p role="status"></p></div>
            <button type="button" class="record-install"></button>
          </div>
        </div>
      </div>
    </div>
  </section>`;
  const find=q=>root.querySelector(q);
  const nav=find('nav'),art=find('.record-art'),cues=find('.record-cues');
  const status=find('[role=status]'),details=find('.record-actions strong');
  const install=find('.record-install'),play=find('.record-preview'),volume=find('input');
  const audio=new GameAudio(),music=new MatchAudio(audio);
  audio.setVolume(Number(preferences.getItem('dust2.volume')??.6));
  const entries=new Map(),plans=new Map(),library=new Map();
  const controller=new AbortController();
  let current=music.kit,cue='mvp',playToken=0,playing=false,operation=null,closed=false,loading=true;
  function stop(){
    ++playToken;music.stop();playing=false;
  }
  function dismiss(){
    if(closed)return;
    closed=true;operation?.abort();controller.abort();stop();
    window.removeEventListener('pagehide',dismiss);
    audio.ctx?.close().catch(()=>{});
    root.hidden=true;
  }
  function list(){
    find('.active-record').textContent='已装备 · '+kits[music.kit];
    for(const [id,button] of entries){
      const plan=plans.get(id);
      button.setAttribute('aria-pressed',String(id===current));
      button.disabled=!!operation;
      const equipped=music.kit===id;
      button.classList.toggle('worn',equipped);
      button.querySelector('em').textContent=equipped?'使用中':
        id==='none'?'':!plan?(loading?'…':'重试'):!plan.bytes?'已下载':size(plan.bytes);
    }
  }
  function controls(){
    const empty=current==='none',plan=plans.get(current),ready=plan&&!plan.bytes;
    list();
    art.classList.toggle('spinning',playing);
    play.disabled=!plan||!!operation;play.hidden=empty;
    play.textContent=playing?'■  停止':'▶  试听';
    for(const item of cues.children){
      item.disabled=!!operation;item.setAttribute('aria-pressed',String(cue===item.dataset.cue));
    }
    install.disabled=!operation&&((!plan&&loading)||(ready&&current===music.kit));
    install.textContent=operation?'停止下载':!plan?(loading?'检查中':'重试加载'):
      !ready?(current===music.kit?'下载本套':'下载并装备'):current===music.kit?'已装备':empty?'关闭音乐':'装备音乐盒';
    details.textContent=empty?'保留游戏音效与语音':
      !plan?(loading?'正在检查本机文件':'未能加载此音乐盒'):
        plan.bytes?'还需下载 '+size(plan.bytes):'全部片段已就绪';
    if(!operation)find('.record-progress span').style.width=plan?.totalBytes?(100*(plan.totalBytes-plan.bytes)/plan.totalBytes)+'%':'0%';
  }
  function select(id,reset=true){
    if(operation||closed)return;
    if(reset){stop();status.textContent='';}
    current=id;
    const {title,artist}=labels(id),kit=library.get(id);
    art.style.setProperty('--record-tint',tint(id));
    find('.record-caption small').textContent=id==='none'?'SILENT':'DUSKRAIN   /   VOL. '+number(id);
    find('h3').textContent=title;find('.record-caption p').textContent=artist;
    find('.record-turntable i').textContent=number(id);
    const available=Object.keys(cueNames).filter(key=>kit?.cues[key]);
    if(!available.includes(cue))cue=available[0]||'mvp';
    cues.hidden=id==='none';
    cues.replaceChildren(...available.map(key=>{
      const button=document.createElement('button');
      button.type='button';button.textContent=cueNames[key];button.dataset.cue=key;
      button.onclick=()=>{stop();cue=key;status.textContent='';controls();};
      return button;
    }));
    controls();
  }

  async function inspect(){
    loading=true;controls();
    // One cache enumeration for the entire catalog. The two built-in records
    // share a small manifest. This never fetches a track.
    const signal=controller.signal;
    for(const id of ids){
      if(closed)return;
      if(library.has(id))continue;
      try{library.set(id,await music.kitInfo(id,signal));}
      catch{/* Keep the rest playable if the base manifest is unavailable. */}
    }
    if(closed)return;
    const files=[...library.values()].flatMap(musicFiles);
    const saved=await savedCatalogAssets(files,signal).catch(()=>new Set());
    if(closed)return;
    for(const [id,kit] of library)plans.set(id,catalogPlan(musicFiles(kit),saved));
    loading=false;select(current,false);
  }

  async function recheck(id){
    const plan=plans.get(id);
    if(!plan||closed)return;
    const fresh=await checkCatalog(plan.files,controller.signal).catch(()=>null);
    if(!fresh||closed)return;
    plans.set(id,fresh);
    controls();
  }

  play.onclick=async()=>{
    if(playing){
      stop();status.textContent='已停止';controls();return;
    }
    if(!music.volume||!audio.volume){
      status.textContent=music.volume?'请在设置中调高主音量':'请先调高音乐音量';return;
    }
    const token=++playToken,id=current,key=cue;
    playing=true;controls();status.textContent='载入 '+cueNames[key]+'…';
    try{
      await audio.resume();
      if(token!==playToken)return;
      const success=await music.play(key,id,()=>{
        if(token!==playToken)return;
        ++playToken;playing=false;controls();status.textContent='试听结束';
      },true);
      if(token!==playToken)return;
      playing=success;
      status.textContent=success?'正在试听 · '+cueNames[key]:'未能试听，请检查连接或音频权限';
      controls();void recheck(id);
    }catch{
      if(token===playToken){playing=false;controls();status.textContent='浏览器暂时无法播放音频';}
    }
  };

  install.onclick=async()=>{
    if(operation){operation.abort();return;}
    const id=current,plan=plans.get(id);
    if(!plan){void inspect();return;}
    stop();
    const op=operation=new AbortController(),signal=op.signal;
    controls();status.textContent='';
    try{
      await installCatalog(plan.files,{signal,onProgress:p=>{
        if(signal.aborted)return;
        status.textContent='已下载 '+size(p.loaded)+' / '+size(p.total);
        find('.record-progress span').style.width=(100*(plan.totalBytes-p.total+p.loaded)/plan.totalBytes)+'%';
      }});
      signal.throwIfAborted();
      music.setKit(id,{persistent:true});
      status.textContent=id==='none'?'已关闭对局音乐':'已保存，下次进入对局生效';
    }catch(error){status.textContent=signal.aborted?'已停止，已下载的片段会保留':error.message;}
    finally{
      if(!closed)await recheck(id);
      operation=null;if(!closed)controls();
    }
  };

  volume.value=Math.round(100*music.volume);
  find('output').textContent=volume.value+'%';
  volume.oninput=()=>{music.setVolume(Number(volume.value)/100);find('output').textContent=volume.value+'%';};
  for(const id of ids){
    const button=document.createElement('button'),{title,artist}=labels(id);
    button.type='button';button.dataset.record=id;
    button.innerHTML='<i></i><span><strong></strong><small></small></span><em></em>';
    button.style.setProperty('--record-tint',tint(id));
    button.querySelector('i').textContent=number(id);
    button.querySelector('strong').textContent=title;
    button.querySelector('small').textContent=artist;
    button.onclick=()=>select(id);entries.set(id,button);nav.append(button);
  }
  find('.record-close').onclick=dismiss;
  window.addEventListener('pagehide',dismiss);
  root.addEventListener('keydown',event=>{
    if(event.code==='Escape'){event.preventDefault();dismiss();}
  });
  document.body.append(root);select(current);void inspect();
  find('.record-close').focus({preventScroll:true});
  entries.get(current).scrollIntoView({block:'nearest'});
}
