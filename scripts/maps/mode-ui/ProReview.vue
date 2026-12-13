<script setup>
import {ref,shallowRef,computed,watch,onBeforeUnmount} from 'vue';
import {PERFORMANCE_MAPS} from '../../../shared/performance-map-pool.js';
import {sampleTeamTrack} from '../../../shared/team-timeline.js';
import {radarFloor} from '../../../client/radar-view.js';
const emit=defineEmits(['challenge']);
const map=ref('de_dust2'),side=ref('T'),roundId=ref(0),book=shallowRef(null),overview=ref(null),error=ref(''),t=ref(0),playing=ref(false),who=ref('全队');
const tints=['#6ff3d0','#ffb965','#afacff','#94ceff','#ff9eac'];
const rounds=computed(()=>book.value?.rounds.filter(r=>r.side===side.value)||[]);
const round=computed(()=>rounds.value[roundId.value]);
const players=computed(()=>Object.entries(round.value?.tracks||{}).map(([name,track],i)=>({name,color:tints[i],p:sampleTeamTrack(track,t.value)})));
const eventNames={shot:'开火',throw:'投掷',plant:'下包',kill:'击杀'};
const grenades={smokegrenade:'烟雾弹',flashbang:'闪光弹',molotov:'燃烧瓶',incgrenade:'燃烧弹',hegrenade:'高爆手雷',decoy:'诱饵弹'};
const feed=computed(()=>round.value?.events.filter(e=>e[0]<=t.value&&(who.value==='全队'||e[2]===who.value)).slice(-4).reverse()||[]);
const clock=n=>Math.floor(n/60)+':'+String(Math.floor(n%60)).padStart(2,'0');
function spot(p){
  const o=overview.value,px=(p.x/.0254-o.pos_x)/o.scale,py=(o.pos_y+p.z/.0254)/o.scale;
  return {left:px/10.24+'%',top:py/10.24+'%'};
}
let job=0,raf=0,last=0,controller;
function pause(){playing.value=false;cancelAnimationFrame(raf);}
function frame(ms){
  if(!playing.value)return;
  t.value=Math.min(round.value.duration,t.value+Math.min(.2,(ms-last)/1000));last=ms;
  if(t.value>=round.value.duration)pause();else raf=requestAnimationFrame(frame);
}
function toggle(){if(playing.value){pause();return;}if(!round.value)return;if(t.value>=round.value.duration)t.value=0;playing.value=true;last=performance.now();raf=requestAnimationFrame(frame);}
function reset(){pause();t.value=0;who.value='全队';}
watch(side,()=>{roundId.value=0;reset();});watch(roundId,reset);
const get=async(url,signal)=>{const r=await fetch(url,{signal});if(!r.ok)throw Error('无法读取本地图的职业回合');return r.json();};
async function load(){
  const n=++job;controller?.abort();controller=new AbortController();const signal=controller.signal;
  reset();book.value=null;error.value='';roundId.value=0;
  try{
    const id=map.value,[data,transforms]=await Promise.all([get('/perf/assets/training-rounds/'+id+'.json',signal),get('/perf/radars/transforms.json',signal)]);
    if(n!==job)return;
    if(data.map!==id||!transforms[id]||!data.rounds?.length)throw Error('职业录像与地图不匹配');
    overview.value=transforms[id];book.value=data;
  }catch(e){if(n===job&&!signal.aborted)error.value=e.message;}
}
watch(map,load,{immediate:true});
onBeforeUnmount(()=>{++job;controller?.abort();pause();});
</script>
<template>
<section class="review">
  <div class="review-settings">
    <label>地图<select v-model="map"><option v-for="m in PERFORMANCE_MAPS" :key="m.id" :value="m.id">{{m.nameZh}}</option></select></label>
    <label>阵营<select v-model="side"><option>T</option><option>CT</option></select></label>
    <label v-if="rounds.length">录像回合<select v-model.number="roundId"><option v-for="(r,i) in rounds" :key="r.source+r.number" :value="i">第 {{r.number}} 回合{{r.site?' · '+r.site+' 点下包':''}}</option></select></label>
    <button @click="emit('challenge',map)">在此图挑战 Vitality</button>
  </div>
  <p v-if="!round" role="status">{{error||'正在读取回合…'}} <button v-if="error" @click="load">重试</button></p>
  <div v-else class="review-grid">
    <div class="review-map" role="img" :aria-label="'第 '+round.number+' 回合的五人站位'">
      <img :src="'/perf/radars/'+map+'.png'" alt="">
      <template v-for="member in players" :key="member.name"><span v-if="member.p" class="review-dot" :class="{muted:who!=='全队'&&who!==member.name}" :style="{...spot(member.p),'--dot':member.color}">
        <i :style="{transform:'rotate('+(-member.p.yaw)+'rad)'}"></i><b>{{member.name}}{{radarFloor(overview,member.p.y)==='lower'?' ↓':''}}</b>
      </span></template>
    </div>
    <div class="review-log">
      <h3>Vitality · {{side}}</h3>
      <div class="review-roster"><button v-for="name in ['全队',...players.map(p=>p.name)]" :aria-pressed="who===name" :key="name" @click="who=name">{{name}}</button></div>
      <p class="review-source">录像文件 {{round.source}}</p>
      <div class="review-time"><button @click="toggle">{{playing?'暂停复盘':'播放复盘'}}</button><output>{{clock(t)}} / {{clock(round.duration)}}</output></div>
      <input v-model.number="t" type="range" min="0" :max="round.duration" step=".125" aria-label="回合时间" @pointerdown="pause">
      <ol aria-label="最近回合事件"><li v-for="(e,i) in feed" :key="i"><time>{{e[0].toFixed(1)}} s</time> {{e[2]||'对手'}} · {{eventNames[e[1]]}} {{grenades[e[3]]||e[3]}}</li></ol>
      <a v-if="round.url" :href="round.url" target="_blank" rel="noreferrer">查看原始回合 ↗</a>
    </div>
  </div>
</section>
</template>
<style scoped>
.review-settings,.review-roster,.review-time{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.review-settings{margin-bottom:14px}.review-settings label{font-size:13px;display:flex;align-items:center;gap:5px}.review button,.review select{font:inherit;color:inherit;background:transparent;border:1px solid var(--portal-line,#b4c0b8);border-radius:8px;padding:7px 10px;cursor:pointer}.review button[aria-pressed=true],.review-time button{color:white;background:#29574c}.review-grid{display:grid;grid-template-columns:minmax(200px,1fr) minmax(220px,.8fr);gap:22px}.review-map{position:relative;aspect-ratio:1;background:#1c2929;border-radius:14px;overflow:hidden}.review-map img{display:block;width:100%;height:100%;object-fit:contain}.review-dot{position:absolute;width:10px;height:10px;border-radius:50%;background:var(--dot);transform:translate(-50%,-50%);box-shadow:0 0 0 2px #132324}.review-dot.muted{opacity:.25}.review-dot b{position:absolute;top:9px;left:6px;font:600 11px/1.4 system-ui;color:white;background:#152123c9;padding:0 3px;border-radius:3px}.review-dot i{position:absolute;left:3px;bottom:6px;transform-origin:50% 100%;border-left:2px solid transparent;border-right:2px solid transparent;border-bottom:8px solid var(--dot)}.review-log h3{margin:0 0 10px}.review-source{overflow-wrap:anywhere;font-size:12px}.review-log input{width:100%;accent-color:#366554}.review-time{justify-content:space-between;margin:16px 0 6px;font-variant-numeric:tabular-nums}.review-log ol{list-style:none;padding:0}.review-log li{padding:6px 0;border-bottom:1px solid var(--portal-line,#d0d7d2)}.review-log time{font-variant-numeric:tabular-nums;font-size:12px}.review-log a{color:inherit}@media(max-width:640px){.review-grid{grid-template-columns:1fr}}
</style>
