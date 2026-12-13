<script setup>
import {onMounted,onBeforeUnmount,ref,computed,defineAsyncComponent} from 'vue';
import {DuelRange,DRILLS,RANGE_SECONDS,SECTORS,trainRangeTick} from '../../../shared/duel-range.js';
import {drawRange} from './range-scene.js';
import {rangeAudio} from './range-audio.js';
import {createPreferenceStore} from '../../../client/persistence.js';
import {matchMouseDelta} from '../../../shared/cs2-settings.js';
import {normalizeTouch,touchLookDelta} from '../../../shared/touch-input.js';
import {matchVideoSettings} from '../../../shared/video-settings.js';
import {readTrainingHistory,saveTrainingSession,summarizeTraining,imitationProfile,TRAINING_HISTORY_KEY} from '../../../shared/training-history.js';
const ProReview=defineAsyncComponent(()=>import('./ProReview.vue'));
const emit=defineEmits(['challenge']);
const tab=ref('range'),arc=ref(360),headOnly=ref(false),stationary=ref(false),imitate=ref(false);
let storage;
try{storage=window.localStorage;}catch{}
const memoryStore=createPreferenceStore();
const openStore=()=>storage?createPreferenceStore(storage):memoryStore;
const history=ref(readTrainingHistory(openStore()));
const metrics=computed(()=>summarizeTraining(history.value));
const personal=computed(()=>imitationProfile(metrics.value));
const sens=ref(1),touchSens=ref(1);
const number=(value,unit='',places=0)=>value==null?'—':Number(value).toFixed(places)+unit;
const localTime=ts=>new Date(ts).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const recent=computed(()=>history.value.slice(-5).reverse().map(r=>({...r,summary:summarizeTraining([r])})));
function syncSettings(){
  const store=openStore(),settings=store.readJSON('dust2.cs-settings.v1');
  sens.value=Math.max(.05,Math.min(20,Number(settings.sensitivity)||1));
  touchSens.value=normalizeTouch(store.readJSON('dust2.touch.v1')).sensitivity;
  scene?.configure(matchVideoSettings(settings,true));
}
function changedStorage(event){if(!event.key||event.key===TRAINING_HISTORY_KEY)history.value=readTrainingHistory(openStore());syncSettings();}
function saveRound(immediate=false){
  if(!range||range.recorded||range.demonstration||!range.stats.shots)return;
  const s=range.stats,entry={id:range.sessionId,ended:Date.now(),mode:range.mode,arc:range.arc,seconds:range.time,
    shots:s.shots,hits:s.hits,kills:s.kills,heads:s.heads,deaths:s.deaths,samples:range.samples};
  range.recorded=true;
  const commit=()=>{
    const store=openStore();
    history.value=saveTrainingSession(store,entry);
    if(storage){
      try{if(storage.getItem(TRAINING_HISTORY_KEY)===store.getItem(TRAINING_HISTORY_KEY))return;}catch{}
      memoryStore.setItem(TRAINING_HISTORY_KEY,store.getItem(TRAINING_HISTORY_KEY));storage=null;
    }
  };
  if(!immediate&&navigator.locks?.request)navigator.locks.request(TRAINING_HISTORY_KEY,commit).catch(commit);else commit();
}
function leaving(event){pause();if(!event.persisted)saveRound(true);}
function selectTab(value){if(value!==tab.value){if(tab.value==='range')pause();tab.value=value;}}
async function captureMouse(){
  const el=canvas.value;
  try{await el.requestPointerLock({unadjustedMovement:true});}
  catch{if(stage.value==='live')try{await el.requestPointerLock();}catch{}}
}
const field=ref(),canvas=ref(),stage=ref('ready'),mode=ref('mixed'),error=ref(''),auto=ref(false),hud=ref({}),touch=ref(false);
const canFullscreen=!!document.fullscreenEnabled;
async function fullscreen(){
  try{if(document.fullscreenElement===field.value)await document.exitFullscreen();else await field.value?.requestFullscreen();}catch{}
}
const touchDevice=matchMedia('(pointer:coarse)').matches||navigator.maxTouchPoints>1;
const label=computed(()=>({ready:'开始训练',paused:'继续训练',done:'再练一轮'})[stage.value]||'');
let range,scene,sound,raf=0,last=0,acc=0,keys=new Set(),firing=false,drag=null,stick=null,movement={x:0,y:0},bot={},destroyed=false;
let profile=null;
const touchFire=ref(false);
function clearInput(){keys.clear();firing=false;touchFire.value=false;drag=stick=null;movement={x:0,y:0};}
function pause(){if(stage.value!=='live')return;stage.value='paused';clearInput();sound?.pause();if(document.pointerLockElement===canvas.value)document.exitPointerLock();}
function start(){
  if(!scene)return;
  try{sound??=rangeAudio();sound?.resume();}catch{}
  syncSettings();
  if(stage.value!=='paused'){
    range=new DuelRange({mode:mode.value,arc:arc.value,headOnly:headOnly.value,stationary:stationary.value,
      opponent:imitate.value&&!auto.value?personal.value:null});
    range.personal=imitate.value?personal.value:null;
    range.demonstration=auto.value;range.sessionId=globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random();
    bot={};sound?.reset();
  }
  clearInput();acc=0;last=performance.now();stage.value='live';
  if(!auto.value&&!touchDevice)captureMouse();
  canvas.value.focus({preventScroll:true});readHUD();
}
function newSession(){pause();saveRound();range=null;stage.value='ready';scene?.render(null);hud.value={};}
function look(dx,dy,isTouch=false){
  if(!range||auto.value)return;
  range.look(isTouch?touchLookDelta(dx,dy,Math.min(innerWidth,innerHeight),touchSens.value,90):matchMouseDelta(dx,dy,sens.value));
}
function mouse(e){if(stage.value==='live'&&document.pointerLockElement===canvas.value)look(e.movementX,e.movementY);}
function down(e){
  if(stage.value!=='live'||auto.value)return;
  if(e.pointerType==='mouse'&&e.button!==0)return;
  if(e.pointerType==='touch'){touch.value=true;drag={id:e.pointerId,x:e.clientX,y:e.clientY};}
  else {firing=true;range.fire();if(document.pointerLockElement!==canvas.value){drag={id:e.pointerId,x:e.clientX,y:e.clientY};captureMouse();}}
  try{canvas.value.setPointerCapture(e.pointerId);}catch{}
}
function move(e){if(!drag||drag.id!==e.pointerId||document.pointerLockElement===canvas.value)return;look(e.clientX-drag.x,e.clientY-drag.y,e.pointerType==='touch');drag={id:e.pointerId,x:e.clientX,y:e.clientY};}
function up(e){if(drag?.id===e.pointerId)drag=null;if(e.pointerType==='mouse')firing=false;}
function fireTouch(e){touchFire.value=true;range?.fire();e.target.setPointerCapture(e.pointerId);}
function key(e,held){if(stage.value!=='live'||!['KeyW','KeyA','KeyS','KeyD','ArrowLeft','ArrowRight','Space','Escape'].includes(e.code))return;e.preventDefault();
  if(e.code==='Escape'&&held){pause();return;}if(held){if(e.code==='Space'&&!keys.has(e.code)&&!auto.value)range.fire();keys.add(e.code);}else keys.delete(e.code);}
const keydown=e=>key(e,true),keyup=e=>key(e,false),vis=()=>{if(document.hidden)pause();};
let locked=false;
function lock(){const current=document.pointerLockElement===canvas.value;if(locked&&!current)pause();locked=current;}
function stickStart(e){stick={id:e.pointerId,x:e.clientX,y:e.clientY};e.target.setPointerCapture(e.pointerId);}
function stickMove(e){if(stick?.id!==e.pointerId)return;movement={x:Math.max(-1,Math.min(1,(e.clientX-stick.x)/26)),y:Math.max(-1,Math.min(1,(stick.y-e.clientY)/26))};}
function stickEnd(e){if(stick?.id===e.pointerId){stick=null;movement={x:0,y:0};}}
function readHUD(){
  const s=range.stats,sorted=[...s.reactions].sort((a,b)=>a-b);
  hud.value={secs:Math.max(0,Math.ceil(RANGE_SECONDS-range.time)),kills:s.kills,shots:s.shots,accuracy:s.shots?Math.round(100*s.hits/s.shots):0,
    hp:range.health,heads:s.heads,deaths:s.deaths,ms:sorted.length?Math.round(sorted[Math.floor((sorted.length-1)/2)]):null,
    sector:range.cue&&range.time-range.cue.time<1.65?SECTORS[range.cue.sector]:'',hurt:range.time-range.lastHurt<.18,hit:range.time-range.lastHit<.13};
}
function frame(now){
  if(destroyed)return;raf=requestAnimationFrame(frame);
  if(stage.value!=='live'||!range){last=now;return;}
  acc+=Math.min((now-last)/1000,.125);last=now;
  while(acc>=1/120&&!range.done){
    const dt=1/120;acc-=dt;
    range.aspect=scene.aspect;
    if(auto.value)trainRangeTick(range,bot,dt,profile,range.personal);
    else{
      const arrow=(Number(keys.has('ArrowLeft'))-Number(keys.has('ArrowRight')))*2.6*dt;
      if(arrow)range.look({yaw:arrow,pitch:0});
      range.tick(dt,{forward:Number(keys.has('KeyW'))-Number(keys.has('KeyS'))+movement.y,side:Number(keys.has('KeyD'))-Number(keys.has('KeyA'))+movement.x});
      if(firing||touchFire.value||keys.has('Space'))range.fire(false);
    }
  }
  scene.render(range);sound?.update(range);readHUD();
  if(range.done){saveRound();stage.value='done';clearInput();if(document.pointerLockElement===canvas.value)document.exitPointerLock();}
}
onMounted(()=>{
  touch.value=touchDevice;
  fetch('/perf/training-profile.json').then(r=>r.ok?r.json():null).then(v=>{if(!destroyed)profile=v;}).catch(()=>{});
  try{scene=drawRange(canvas.value);}catch{error.value='当前浏览器无法创建 WebGL 场景。';return;}
  syncSettings();window.addEventListener('focus',syncSettings);window.addEventListener('storage',changedStorage);window.addEventListener('pagehide',leaving);
  window.addEventListener('keydown',keydown);window.addEventListener('keyup',keyup);window.addEventListener('blur',pause);
  document.addEventListener('visibilitychange',vis);document.addEventListener('mousemove',mouse);document.addEventListener('pointerlockchange',lock);
  raf=requestAnimationFrame(frame);
});
onBeforeUnmount(()=>{
  saveRound();window.removeEventListener('focus',syncSettings);window.removeEventListener('storage',changedStorage);window.removeEventListener('pagehide',leaving);
  destroyed=true;cancelAnimationFrame(raf);clearInput();if(document.pointerLockElement===canvas.value)document.exitPointerLock();
  window.removeEventListener('keydown',keydown);window.removeEventListener('keyup',keyup);window.removeEventListener('blur',pause);
  document.removeEventListener('visibilitychange',vis);document.removeEventListener('mousemove',mouse);document.removeEventListener('pointerlockchange',lock);scene?.close();sound?.close();
});
</script>
<template>
  <section class="duel-range">
    <nav class="training-nav" aria-label="训练中心"><button v-for="item in [['range','对枪训练'],['history','我的记录'],['pro','Vitality 五人复盘']]" :key="item[0]" :aria-pressed="tab===item[0]" @click="selectTab(item[0])">{{item[1]}}</button></nav>
    <div v-show="tab==='range'">
    <div class="training-title"><h2>360° 对枪训练场</h2><small>每轮 60 秒 · 鼠标灵敏度 {{number(sens,'',2)}} · 触屏倍率 {{number(touchSens,'×',2)}}</small></div>
    <div class="range-heading">
      <label>训练科目 <select v-model="mode" :disabled="stage==='live'" @change="newSession"><option v-for="(title,id) in DRILLS" :key="id" :value="id">{{title}}</option></select></label>
      <label>开放角度 <select v-model.number="arc" :disabled="stage==='live'" @change="newSession"><option v-for="a in [90,180,360]" :key="a" :value="a">{{a}}°</option></select></label>
      <label><input v-model="headOnly" type="checkbox" :disabled="stage==='live'" @change="newSession"> 仅限爆头</label>
      <label><input v-model="stationary" type="checkbox" :disabled="stage==='live'" @change="newSession"> 静止目标</label>
      <label><input v-model="auto" type="checkbox" :disabled="stage==='live'" @change="newSession"> 人机示范</label>
      <label :title="personal?'使用我的反应、转速与首枪偏差':'完成 3 次看见目标后的首枪即可使用'"><input v-model="imitate" type="checkbox" :disabled="!personal||stage==='live'" @change="newSession"> 模仿我的陪练</label>
    </div>
    <div ref="field" class="range-field" :class="{hurt:hud.hurt&&stage==='live'}">
      <canvas ref="canvas" tabindex="0" aria-label="对枪训练场视角" @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @contextmenu.prevent></canvas>
      <template v-if="stage==='live'">
        <div class="range-hud"><b>{{hud.secs}} s</b><span>击杀 {{hud.kills}}</span><span>命中 {{hud.accuracy}}%</span><span>生命 {{hud.hp}}</span></div>
        <i class="range-reticle" :class="{confirmed:hud.hit}"></i>
        <span v-if="hud.sector" class="range-direction">{{hud.sector}}侧动静</span>
        <button class="range-pause" @click="pause">暂停</button>
        <div v-if="touch&&!auto" class="range-pad" @pointerdown.prevent="stickStart" @pointermove.prevent="stickMove" @pointerup="stickEnd" @pointercancel="stickEnd">移动</div>
        <button v-if="touch&&!auto" class="range-shoot" @pointerdown.prevent="fireTouch" @pointerup="touchFire=false" @pointercancel="touchFire=false">开火</button>
      </template>
      <div v-else class="range-overlay"><div>
        <h3>{{error||({ready:DRILLS[mode],paused:'训练已暂停',done:'训练结算'})[stage]}}</h3>
        <p v-if="stage==='done'">击杀 {{hud.kills}} · 爆头 {{hud.heads}} · 阵亡 {{hud.deaths}} · 命中率 {{hud.accuracy}}%<br>从目标露出到击杀的中位用时 {{hud.ms??'—'}} ms</p>
        <p v-else-if="!error">{{auto?'观看人机搜索目标、转向和短点射。':touch?'左侧移动，右侧滑动瞄准，按开火射击。':'WASD 移动，鼠标瞄准并开火，Esc 暂停。'}}</p>
        <button v-if="!error" class="range-start" @click="start">{{label}}</button>
        <button v-if="!error&&canFullscreen" @click="fullscreen">切换全屏</button>
        <button v-if="stage==='paused'" @click="newSession">结束本轮</button>
      </div></div>
    </div>
    </div>
    <section v-if="tab==='history'" class="training-history">
      <div class="training-title"><h2>我的记录</h2><small>此浏览器 · 最近 {{history.length}} 轮 · {{metrics.encounters}} 次首枪</small></div>
      <dl class="training-values">
        <div v-for="item in [['瞄准反应',number(metrics.reaction,' ms')],['首枪用时',number(metrics.firstShot,' ms')],['初始转角',number(metrics.angle,'°',1)],['首枪偏差',number(metrics.error,'°',1)],['转向速度',number(metrics.turn,'°/s')],['命中率',number(metrics.accuracy,'%',1)]]" :key="item[0]"><dt>{{item[0]}}</dt><dd>{{item[1]}}</dd></div>
      </dl>
      <p>从目标进入视野并露出时计时，记录第一次朝它移动准星和第一次主动开枪的时刻。时间和角度显示中位数。</p>
      <p v-if="!personal">个人陪练需要 3 次有效首枪，其中至少一次包含朝目标移动准星的动作。当前 {{metrics.encounters}} 次。</p>
      <p v-else>「模仿我的陪练」已可使用。陪练会参考你的反应延迟、转向速度、首枪偏差和射击时移动速度。</p>
      <table v-if="recent.length"><caption>最近训练</caption><thead><tr><th>时间</th><th>科目</th><th>首枪</th><th>命中</th><th>击杀</th></tr></thead><tbody><tr v-for="r in recent" :key="r.id"><td>{{localTime(r.ended)}}</td><td>{{DRILLS[r.mode]}} · {{r.arc}}°</td><td>{{number(r.summary.firstShot,' ms')}}</td><td>{{number(r.summary.accuracy,'%')}}</td><td>{{r.kills}}</td></tr></tbody></table>
    </section>
    <ProReview v-if="tab==='pro'" @challenge="id=>emit('challenge',id)" />
  </section>
</template>
<style scoped>
.range-field:fullscreen{width:100vw;height:100dvh;max-height:none;border:0;border-radius:0}
.duel-range{color:var(--portal-ink,#efefe9)}.range-heading{display:flex;align-items:center;gap:22px;flex-wrap:wrap;margin:0 0 14px}.range-heading>div{flex:1 1 300px}.range-heading h2,.range-overlay h3{margin:0;font-size:clamp(21px,2.3vw,33px)}.range-heading p,.range-overlay p{line-height:1.6;margin:6px 0;color:var(--portal-muted,#acb7b5)}.range-heading label{font-size:14px;white-space:nowrap}.range-heading select,.duel-range button{font:inherit;border-radius:8px;border:1px solid #596469;background:#283337;color:#f1f2ed;padding:8px 12px}.range-field{position:relative;isolation:isolate;height:min(62vh,620px);min-height:265px;background:#233038;overflow:hidden;border:1px solid #566166;border-radius:13px}.range-field canvas{width:100%;height:100%;display:block;touch-action:none;outline:0}.range-field.hurt:after{content:'';position:absolute;inset:0;box-shadow:inset 0 0 45px #b24f46;pointer-events:none}.range-overlay{position:absolute;inset:0;display:grid;place-items:center;background:#10191e66;text-align:center}.range-overlay>div{max-width:94%;background:#152126ed;color:#f2f1e6;padding:22px 28px;border:1px solid #687875;border-radius:12px}.range-overlay .range-start{background:#edc16d;color:#152126;font-weight:700;margin:7px}.range-hud,.range-direction,.range-pause,.range-pad,.range-shoot{position:absolute;background:#162126dc;color:#f1f2ed;border-radius:8px}.range-hud{display:flex;gap:14px;top:12px;left:12px;padding:9px 12px;font-variant-numeric:tabular-nums;pointer-events:none}.range-pause{right:12px;top:12px}.range-direction{bottom:12%;left:50%;transform:translateX(-50%);padding:4px 12px;pointer-events:none}.range-reticle{position:absolute;left:50%;top:50%;width:3px;height:3px;background:#b5ffe7;box-shadow:0 0 2px #183838;transform:translate(-50%,-50%);pointer-events:none}.range-reticle.confirmed{outline:2px solid #f1c468;outline-offset:5px}.range-pad,.range-shoot{bottom:12px;touch-action:none;user-select:none;display:grid;place-items:center;min-width:58px;min-height:58px}.range-pad{left:12px}.range-shoot{right:12px}@media(max-width:650px){.range-heading{gap:8px 14px}.range-hud{top:6px;left:6px;font-size:12px;gap:7px}.range-pause{top:6px;right:6px}.range-heading p{font-size:13px}}
</style>
<style scoped>
.training-nav{display:flex;gap:4px;flex-wrap:wrap;padding-bottom:15px;border-bottom:1px solid var(--portal-line,#cdd2ce);margin-bottom:20px}.training-nav button{color:inherit;border:0;background:transparent;font-weight:600}.training-nav button[aria-pressed=true]{background:#24463e;color:#fff}.training-title{display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;margin:0 0 17px}.training-title h2{font-size:22px;margin:0}.training-title small,.training-history p,.training-values dt{color:var(--portal-muted,#52615a)}.range-heading label{display:flex;align-items:center;gap:6px}.range-heading input{accent-color:#245649}.range-field{display:grid;place-items:center;background:#10191d}.range-field canvas{grid-area:1/1}.training-values{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:10px}.training-values div{border:1px solid var(--portal-line,#ccd5ce);border-radius:12px;padding:14px}.training-values dt{font-size:13px}.training-values dd{font-variant-numeric:tabular-nums;font-size:24px;margin:6px 0 0}.training-history table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}.training-history td,.training-history th{border-bottom:1px solid var(--portal-line,#ccd5ce);padding:9px 4px;text-align:left}.training-history caption{font-weight:700;text-align:left;padding:12px 0}.training-history p{font-size:14px;line-height:1.65}
</style>
