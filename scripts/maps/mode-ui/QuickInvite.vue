<script setup>
import {ref,computed} from 'vue';
import Icon from './Icon.vue';
import {readHostInvite} from '../../../shared/host-invite.js';
import {openHostInvite} from './lobby-entry.js';

defineProps({ready:Boolean,error:String});
const emit=defineEmits(['editing','close','retry']);
const value=ref(''),busy=ref(false),message=ref('');
const preview=computed(()=>{
  try{return readHostInvite(value.value,location.origin);}
  catch{return null;}
});
async function enter(){
  if(busy.value)return;
  busy.value=true;
  message.value='';
  emit('editing');
  try{await openHostInvite(value.value);}
  catch(e){message.value=e.message||'邀请链接不可用';}
  finally{busy.value=false;}
}
</script>

<template>
  <section class="surface quick-invite" aria-labelledby="invite-title">
    <div class="quick-connection">
      <span role="status" :class="{unavailable:!!error}">{{ ready?'地图已就绪':error||'正在读取地图池…' }}</span>
      <button v-if="ready" @click="emit('close')">返回地图池</button>
      <button v-else-if="error" @click="emit('retry')">重新连接大厅</button>
    </div>
    <form novalidate @submit.prevent="enter">
      <h2 id="invite-title"><Icon name="key" :size="19" />加入电脑房间</h2>
      <p>已有房主的邀请链接？无需等待大厅，直接加入。</p>
      <div class="quick-input">
        <input v-model="value" type="url" maxlength="512" aria-label="电脑邀请链接" placeholder="粘贴 HTTPS 房间邀请链接"
          autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="go"
          @focus="emit('editing')" @input="message=''" />
        <button type="submit" :disabled="busy||!value.trim()">{{ busy?'正在打开…':'打开邀请' }}</button>
      </div>
      <p v-if="message" role="alert" class="quick-alert">{{ message }}</p>
      <p v-else-if="preview" class="quick-target" role="status">{{ preview.host }}<span v-if="preview.code"> · 房间 {{ preview.code }}</span></p>
    </form>
  </section>
</template>

<style scoped>
.quick-invite{padding:0;overflow:hidden}
.quick-connection{display:flex;gap:15px;align-items:center;justify-content:space-between;padding:8px 20px;
 border-bottom:1px solid var(--line);color:var(--muted);font-size:13px;min-height:47px}
.quick-connection span{display:flex;align-items:center;gap:9px}
.quick-connection span::before{content:'';height:7px;width:7px;border-radius:50%;background:#78d8c3}
.quick-connection .unavailable::before{background:var(--accent)}
.quick-connection button{color:var(--accent);background:none;min-height:34px;font-weight:600}
.quick-invite form{padding:clamp(16px,3vw,32px);max-width:780px;margin:auto}
.quick-invite h2{display:flex;align-items:center;gap:10px;font-size:19px;margin:0}
.quick-invite h2 svg{color:var(--accent)}
.quick-invite p{margin:6px 0 0;color:var(--muted);font-size:13px;line-height:1.5;overflow-wrap:anywhere}
.quick-input{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}
.quick-input input{background:#0f1920;border:1px solid #536576;min-width:0;flex:1 0 min(100%,230px);border-radius:8px;
 color:#fff;padding:0 14px;min-height:46px;font:inherit;font-size:16px}
.quick-input input:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.quick-input button{flex:0 1 130px;border-radius:8px;min-height:46px;font-weight:700;color:#212426;background:var(--accent)}
.quick-input button:disabled{opacity:.56}
.quick-invite .quick-alert{color:#ffc0ae}
.quick-invite .quick-target{color:#b6e4d6}
@media (max-height:420px){.quick-invite form{padding:12px 20px}.quick-input{margin-top:10px}.quick-connection{padding:5px 20px}}
@media (max-width:450px){.quick-input button{flex:1 0 100%}}
</style>
