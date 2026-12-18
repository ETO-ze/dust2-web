<script setup>
import { computed, ref } from 'vue';
import Icon from './Icon.vue';
import {openHostInvite} from './lobby-entry.js';
import { isCode } from './portal-state.js';
import { BOT_DIFFICULTIES, botDifficultyName } from '../../../shared/bot-difficulty.js';
const props = defineProps({ form: Object, busy: Boolean });
const emit = defineEmits(['launch']);
const dialog = ref(null),
  error = ref(''),
  codeInput = ref(null);
const invite = ref('');
const difficultyHelp = {
  easy: '给自己留出反应时间，适合热身。',
  normal: '标准节奏，适合熟悉地图和团队配合。',
  hard: '对手反应更快，适合高强度练习。',
  vitality: '挑战 Vitality 全队，至少需要 5 名人机。',
};
const joining = computed(() => props.form.action === 'join');
const advancedLabel = computed(() => [
  props.form.primary === 'awp' && 'AWP',
  !joining.value && props.form.classicFeel && '经典手感',
].filter(Boolean).join(' · '));
// A code join should work with two players on their first launch. Preserve the
// creator's preferred side independently of a one-off seat choice.
const sideChoice = computed({
  get: () => props.form.action === 'join' ? props.form.joinTeam : props.form.team,
  set: (value) => {
    if (props.form.action === 'join') props.form.joinTeam = value;
    else props.form.team = value;
  },
});
const primaryChoice = computed({
  get: () => props.form.primary === 'awp' ? 'awp' : 'standard',
  set: (value) => { props.form.primary = value === 'awp' ? 'awp' : sideChoice.value === 'CT' ? 'm4a1' : 'ak47'; },
});
function entered(value){
  error.value='';
  if(/^[a-z0-9]{0,12}$/i.test(value.trim())){
    invite.value='';
    props.form.code=value.trim().toUpperCase();
  }else{
    props.form.code='';
    invite.value=value;
  }
}
async function launch() {
  if(props.form.action==='join'&&invite.value){
    try{
      await openHostInvite(invite.value);
    }catch(err){
      error.value=err.message||'邀请链接不可用';
      codeInput.value?.focus();
    }
    return;
  }
  if (props.form.action === 'join' && !isCode(props.form.code.trim().toUpperCase())) {
    error.value = '请输入 4 至 12 位字母或数字房间码。';
    codeInput.value?.focus();
    return;
  }
  error.value = '';
  emit('launch', props.form.action);
}
</script>
<template>
  <form class="room-form surface" @submit.prevent="launch" aria-labelledby="room-heading">
    <h2 class="sr" id="room-heading">房间设置</h2>
    <div class="segments" role="group" aria-label="进入方式">
      <button v-for="[id, icon, title] in [['create','plus','创建房间'], ['join','key','加入房间']]"
        type="button" :key="id" :aria-pressed="form.action === id" @click="form.action = id; error = ''">
        <Icon :name="icon" :size="18" />{{ title }}
      </button>
    </div>
    <div class="setup-fields" :class="{ joining }">
      <label class="field player-name">
        玩家昵称
        <span class="input-icon"><Icon name="agent" :size="17" /><input v-model="form.name" maxlength="20"
          placeholder="Player" autocomplete="nickname" /></span>
      </label>
      <template v-if="!joining">
        <fieldset class="mode-choice">
          <legend>游戏模式</legend>
          <div class="choice-list">
            <label v-for="[id, icon, title] in [['defuse','target','竞技爆破'], ['deathmatch','rooms','团队死斗']]" :key="id">
              <input type="radio" name="game-mode" :value="id" v-model="form.match" />
              <span><Icon :name="icon" :size="18" />{{ title }}</span>
            </label>
          </div>
        </fieldset>
        <div class="bot-options">
          <div class="bot-label">
            <b id="skill-caption">人机难度</b>
            <label class="bot-count">
              人机数量
              <select v-model.number="form.bots" aria-label="人机数量">
                <option v-for="n in 10" :key="n" :value="n - 1" :disabled="form.difficulty === 'vitality' && n < 6">
                  {{ n === 1 ? '关闭' : n - 1 + ' 名' }}
                </option>
              </select>
            </label>
          </div>
          <div class="choice-list levels" role="radiogroup" aria-labelledby="skill-caption" aria-describedby="skill-help">
            <label v-for="(d, i) in BOT_DIFFICULTIES" :key="d" :title="botDifficultyName(d)">
              <input type="radio" name="skill" v-model="form.difficulty" :value="d" :aria-label="botDifficultyName(d)" />
              <span>
                <span class="bars" aria-hidden="true"><i v-for="j in 4" :key="j" :class="{on:j <= i+1}"></i></span>
                {{ d === 'vitality' ? '挑战' : botDifficultyName(d) }}
              </span>
            </label>
          </div>
          <p id="skill-help" class="hint" aria-live="polite">
            {{ form.bots ? difficultyHelp[form.difficulty] : '已关闭人机，开房后可邀请好友。' }}
          </p>
        </div>
      </template>
      <div v-else class="join-fields">
        <label class="field">房间码或电脑邀请链接
          <input ref="codeInput" :value="invite || form.code" @input="entered($event.target.value)" maxlength="512"
            autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="输入房间码或粘贴 HTTPS 邀请链接"/>
        </label>
        <p class="hint">房间码适用于当前服务器。跨网络加入时，请粘贴房主发来的完整链接。</p>
      </div>
      <fieldset class="team-choice">
        <legend>开局阵营</legend>
        <div class="choice-list">
          <label v-for="side in joining ? ['auto', 'T', 'CT'] : ['T', 'CT']" :key="side" :class="side">
            <input type="radio" name="starting-team" :value="side" v-model="sideChoice" />
            <span><b v-if="side !== 'auto'" lang="en">{{ side }}</b>
              {{ side === 'auto' ? '自动' : side === 'T' ? '进攻方' : '防守方' }}</span>
          </label>
        </div>
      </fieldset>
    </div>
    <div class="setup-actions">
      <button type="button" aria-haspopup="dialog" aria-controls="more-room-options" class="more-settings"
        @click="dialog.showModal()">
        <Icon name="settings" :size="17" />更多开局选项<small>{{ advancedLabel }}</small><Icon name="next" :size="17" />
      </button>
      <p v-if="error" role="alert" class="form-error">{{ error }}</p>
      <button type="submit" class="primary-action" :disabled="busy">
        <span>{{ busy ? '正在查找房间…' : joining ? (invite ? '打开邀请' : '加入房间') : '创建并进入' }}</span>
        <Icon name="enter" :size="24" />
      </button>
    </div>
  </form>
  <dialog ref="dialog" id="more-room-options" class="extra-fields" aria-labelledby="options-heading"
    @click.self="dialog.close()">
    <form method="dialog">
      <header><h2 id="options-heading">更多开局选项</h2>
        <button type="button" aria-label="关闭选项" @click="dialog.close()"><Icon name="close" /></button>
      </header>
      <label class="field">开局主武器
        <select v-model="primaryChoice">
          <option value="standard">{{ sideChoice === 'auto' ? '按阵营分配' : sideChoice === 'T' ? 'AK-47' : 'M4A1-S' }}</option>
          <option value="awp">AWP</option>
        </select>
      </label>
      <label v-if="!joining" class="feel-choice">
        <span><b>经典手感 · 加强版</b><small>改变连发轨迹与停顿回落，全房生效</small></span>
        <input type="checkbox" v-model="form.classicFeel" role="switch" />
      </label>
      <button class="primary-action">完成</button>
    </form>
  </dialog>
</template>
