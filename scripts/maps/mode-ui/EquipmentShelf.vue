<script setup>
import { computed, ref, shallowRef, onMounted, onBeforeUnmount, watch } from 'vue';
import Icon from './Icon.vue';
import { AGENT_ASSETS } from '../../../shared/agent-assets.js';
import { AGENT_CATALOG, getAgent } from '../../../shared/agents.js';
import { GLOVES, getGlove } from '../../../shared/gloves.js';
import { SKINS, getSkin } from '../../../shared/skins.js';
import { MUSIC_KITS } from '../../../shared/music-kits.js';
import { currentGear, readPresets, applyGear, updatePreset, GEAR_KEYS, PRESET_KEY } from '../../../client/gear-profiles.js';
import { preferences } from '../../../client/persistence.js';
import { initDownloadOrigin } from '../../../client/download-origin.js';
import { MenuPreviews } from '../../../client/skin-preview.js';

const previews=new MenuPreviews();
const vPreview=(image,{value})=>{if(value)void previews.show(image,value);};

const props=defineProps({tools:Array,covered:Boolean});
const emit=defineEmits(['open']);
const gear=shallowRef(currentGear()),slots=shallowRef(readPresets()),undo=shallowRef(null);
const notice=ref(''),ready=ref(false),plan=shallowRef(null),busy=ref(false),done=ref(0),problem=ref('');
const editor=ref(null),name=ref(''),editing=ref(0),formError=ref('');
const sizes=n=>(n/1048576).toFixed(1)+' MB';
const keyOf=p=>JSON.stringify(p);
const same=p=>keyOf(gear.value)===keyOf(p);
const savedIndex=computed(()=>slots.value.findIndex(x=>x&&same(x.gear)));
const activeName=computed(()=>slots.value[savedIndex.value]?.name||'当前搭配');
const currentTitle=computed(()=>MUSIC_KITS[gear.value.music]);
const counts=computed(()=>({loadout:'15 × 2',skins:SKINS.length,gloves:GLOVES.length,agents:AGENT_CATALOG.length,music:Object.keys(MUSIC_KITS).length-1}));
const allBytes=computed(()=>plan.value?.totalBytes||0);
const stored=computed(()=>Math.max(0,allBytes.value-(plan.value?.bytes||0)+done.value));
const teamCards=computed(()=>['CT','T'].map(team=>{
  const agent=getAgent(gear.value.agents[team]),preview=AGENT_ASSETS[agent.id].preview;
  const id=gear.value.loadout[team].rifles[1],skin=getSkin(gear.value.skins[id]);
  return {team,agent,skin,glove:getGlove(gear.value.gloves[team]),
    art:ready.value&&preview,
    paint:ready.value&&skin?.preview&&skin};
}));
const info=computed(()=>problem.value||(!plan.value?'正在检查本机文件':busy.value
  ?'正在下载 · '+sizes(done.value)+' / '+sizes(plan.value.bytes)
  :plan.value.bytes?'还需下载 '+sizes(plan.value.bytes):'已缓存全部 '+plan.value.files.length+' 个文件'));
let controller=null,refreshTimer,disposed=false;
function invalidate(){
  for(const k of [...Object.values(GEAR_KEYS),PRESET_KEY])preferences.invalidate(k);
}
async function inspect(){
  if(disposed||props.covered||busy.value)return;
  controller?.abort();
  const op=controller=new AbortController();
  invalidate();gear.value=currentGear();slots.value=readPresets();done.value=0;plan.value=null;problem.value='';
  try{
    const [api]=await Promise.all([import('../../../client/saved-gear.js'),
      initDownloadOrigin({configURL:'/perf/download-config.json',pageURL:document.baseURI,signal:op.signal})]);
    op.signal.throwIfAborted();ready.value=true;
    const selection=await api.selectedGear(op.signal,gear.value);
    op.signal.throwIfAborted();
    plan.value=selection;
  }catch(e){
    if(!op.signal.aborted){ready.value=true;problem.value='未能检查缓存 · '+e.message;}
  }finally{if(op===controller)controller=null;}
}
async function prepare(){
  if(busy.value){controller?.abort();return;}
  if(!plan.value){await inspect();return;}
  if(!plan.value.bytes)return;
  controller?.abort();
  const op=controller=new AbortController();
  const batch=plan.value;
  busy.value=true;done.value=0;problem.value='';notice.value='';
  try{
    const api=await import('../../../client/saved-gear.js');
    const count=await api.saveGear(batch,{signal:op.signal,onProgress:p=>{if(!op.signal.aborted)done.value=p.bytes;}});
    notice.value='已保存 '+count+' 个文件，下次进房可直接读取。';
  }catch(e){
    notice.value=op.signal.aborted?'已停止，已完成的文件会保留。':'下载未完成 · '+e.message;
  }finally{
    busy.value=false;controller=null;
    if(!disposed&&!props.covered)await inspect();
  }
}
function showSave(i){
  editing.value=i;name.value=slots.value[i]?.name||'方案 '+(i+1);
  formError.value='';editor.value.showModal();editor.value.querySelector('input').select();
}
function save(remove=false){
  try{
    slots.value=updatePreset(editing.value,remove?null:{name:name.value,gear:gear.value});
    notice.value=remove?'方案已移除，装备和缓存保留。':'已保存到本机，可随设置一起备份。';
    editor.value.close();
  }catch(e){formError.value=e.message;}
}
function wear(next,back=false){
  try{
    const previous=gear.value;
    gear.value=applyGear(next);undo.value=back?null:previous;
    notice.value=back?'已恢复上次搭配。':'双方装备和音乐盒已更新，下次进房生效。';
    void inspect();
  }catch(e){notice.value=e.message;}
}
function changed(e){
  if(e.key!=null&&![PRESET_KEY,...Object.values(GEAR_KEYS)].includes(e.key))return;
  clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{if(!props.covered){undo.value=null;void inspect();}},80);
}
watch(()=>props.covered,covered=>{
  if(covered){controller?.abort();ready.value=false;previews.clear();notice.value='';undo.value=null;}
  else void inspect();
});
onMounted(()=>{window.addEventListener('storage',changed);void inspect();});
onBeforeUnmount(()=>{disposed=true;previews.clear();controller?.abort();clearTimeout(refreshTimer);window.removeEventListener('storage',changed);});
</script>

<template>
  <section class="gear-shelf" aria-label="个人装备">
    <div class="gear-preview">
      <div class="team-preview" v-for="c of teamCards" :key="c.team" :class="c.team">
        <button class="gear-agent" :disabled="busy" @click="emit('open','agents',c.team)" :aria-label="'更换 '+c.team+' 探员'">
          <span>{{ c.team }}</span><img v-if="c.art" v-preview="c.art" alt="" @error="$event.target.hidden=true"/>
          <strong>{{ c.agent.name.split(/\s*[|·]\s*/)[0] }}</strong>
        </button>
        <button class="gear-paint" :disabled="busy" @click="emit('open','skins',c.team)" :aria-label="'更换 '+c.team+' 皮肤'">
          <img v-if="c.paint" v-preview="c.paint" alt="" @error="$event.target.hidden=true"/>
          <strong>{{ c.skin?.name }}</strong>
        </button>
        <button class="gear-glove" :disabled="busy" @click="emit('open','gloves',c.team)" :aria-label="'更换 '+c.team+' 手套 · '+c.glove.name">
          <img v-if="ready" v-preview="c.glove" alt="" @error="$event.target.hidden=true"/>
          <strong>{{ c.glove.name }}</strong>
        </button>
      </div>
      <section class="gear-cache">
        <div class="gear-cache-head"><h2>{{ activeName }}</h2>
          <button class="gear-more" :disabled="busy" @click="emit('open','offline')">管理文件<Icon name="next" :size="13"/></button></div>
        <button class="music-choice" :disabled="busy" @click="emit('open','music')">
          <Icon name="audio" :size="16"/><span>{{ currentTitle }}</span>
        </button>
        <progress :value="stored" :max="allBytes||1" aria-label="本套装备已缓存比例"></progress>
        <div class="gear-detail" role="status">{{ info }}</div>
        <button class="gear-download" :class="{stop:busy}" @click="prepare" :disabled="!busy&&!problem&&!plan?.bytes">
          <Icon :name="busy?'close':plan&&!plan.bytes?'check':'disk'" :size="16"/>
          {{ busy?'停止下载':problem?'重新检查':plan&&!plan.bytes?'本套已就绪':'缓存本套装备' }}
        </button>
      </section>
    </div>
    <div class="equipment-grid">
      <button v-for="[id,icon,label,hint] in tools" :key="id" class="tool-card" :disabled="busy" @click="emit('open',id)">
        <span class="tool-icon"><Icon :name="icon" :size="22"/></span>
        <span><strong>{{label}} <i>{{counts[id]}}</i></strong><small>{{hint}}</small></span>
        <Icon name="next" :size="16"/>
      </button>
    </div>
    <div class="scheme-head">
      <h2>我的方案</h2><span role="status">{{notice||'保存两个阵营的槽位、皮肤、手套、探员和音乐盒'}}</span>
      <button v-if="undo" :disabled="busy" @click="wear(undo,true)">撤销切换</button>
    </div>
    <div class="scheme-row">
      <div v-for="(slot,i) in slots" :key="i" class="scheme" :class="{worn:slot&&same(slot.gear)}">
        <span class="scheme-number">0{{i+1}}</span>
        <template v-if="slot">
          <div><strong>{{slot.name}}</strong><small>{{MUSIC_KITS[slot.gear.music]}}</small></div>
          <button class="scheme-use" :disabled="busy||same(slot.gear)" @click="wear(slot.gear)">{{same(slot.gear)?'使用中':'切换'}}</button>
          <button :disabled="busy" :aria-label="'编辑方案 '+(i+1)" @click="showSave(i)"><Icon name="settings" :size="18"/></button>
        </template>
        <button v-else :disabled="busy" class="scheme-add" @click="showSave(i)"><Icon name="plus" :size="16"/>保存当前搭配</button>
      </div>
    </div>
    <dialog ref="editor" class="gear-editor" aria-labelledby="gear-editor-title">
      <form @submit.prevent="save()">
        <h2 id="gear-editor-title">保存当前搭配</h2>
        <label>方案名称<input v-model="name" maxlength="18" autocomplete="off" required/></label>
        <p v-if="slots[editing]">将替换「{{ slots[editing].name }}」中的装备和音乐盒选择。</p>
        <p v-if="formError" role="alert">{{formError}}</p>
        <div>
          <button v-if="slots[editing]" type="button" class="remove" @click="save(true)">移除方案</button>
          <button type="button" @click="editor.close()">取消</button>
          <button class="save" type="submit">{{ slots[editing]?'确认替换':'保存' }}</button>
        </div>
      </form>
    </dialog>
  </section>
</template>
<style src="./equipment-shelf.css"></style>
