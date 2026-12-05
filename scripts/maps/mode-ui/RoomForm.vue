<script setup>
import { ref } from 'vue';
import Icon from './Icon.vue';
import { isCode } from './portal-state.js';
import { BOT_DIFFICULTIES, botDifficultyName } from '../../../shared/bot-difficulty.js';
const props = defineProps({ form: Object, busy: Boolean });
const emit = defineEmits(['launch']);
const expanded = ref(false),
  error = ref(''),
  codeInput = ref(null);
function launch() {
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
    <h2 id="room-heading">房间设置</h2>
    <div class="segments" role="group" aria-label="进入方式">
      <button
        v-for="item in [
          ['create', 'plus', '创建房间'],
          ['join', 'key', '凭码加入'],
        ]"
        :key="item[0]"
        type="button"
        :aria-pressed="form.action === item[0]"
        @click="
          form.action = item[0];
          error = '';
        "
      >
        <Icon :name="item[1]" :size="16" />{{ item[2] }}
      </button>
    </div>
    <label class="field"
      >玩家昵称<input v-model="form.name" maxlength="20" placeholder="Player" autocomplete="nickname"
    /></label>
    <div v-if="form.action === 'create'" class="field-pair">
      <label class="field"
        >游戏模式<select v-model="form.match">
          <option value="defuse">竞技爆破</option>
          <option value="deathmatch">团队死斗</option>
        </select></label
      >
      <label class="field"
        >人机数量<select v-model.number="form.bots">
          <option
            v-for="n in 10"
            :key="n"
            :value="n - 1"
            :disabled="form.difficulty === 'vitality' && n < 6"
          >
            {{ n - 1 }} 名
          </option>
        </select></label
      >
    </div>
    <label v-else class="field"
      >房间码<input
        ref="codeInput"
        :value="form.code"
        @input="
          form.code = $event.target.value.toUpperCase();
          error = '';
        "
        maxlength="12"
        autocapitalize="characters"
        spellcheck="false"
        placeholder="输入好友分享的房间码"
    /></label>
    <button
      type="button"
      :aria-expanded="expanded"
      aria-controls="more-room-options"
      class="more-settings"
      @click="expanded = !expanded"
    >
      <Icon name="settings" :size="15" />阵营与开局配置<Icon
        name="down"
        :size="15"
        :class="{ turned: expanded }"
      />
    </button>
    <div v-show="expanded" class="extra-fields" id="more-room-options">
      <fieldset class="field team-choice">
        <legend>开局阵营</legend>
        <div>
          <label v-for="side in ['T', 'CT']" :key="side" :class="side">
            <input type="radio" name="starting-team" :value="side" v-model="form.team" />
            <span>{{ side }}</span>
          </label>
        </div>
      </fieldset>
      <label class="field"
        >开局主武器<select v-model="form.primary">
          <option v-if="form.team === 'T'" value="ak47">AK-47</option>
          <option v-if="form.team === 'CT'" value="m4a1">M4A1-S</option>
          <option value="awp">AWP</option>
        </select></label
      >
      <label v-if="form.action === 'create'" class="field wide"
        >人机难度<select v-model="form.difficulty">
          <option v-for="d in BOT_DIFFICULTIES" :key="d" :value="d">{{ botDifficultyName(d) }}</option>
        </select></label
      >
    </div>
    <p v-if="error" role="alert" class="form-error">{{ error }}</p>
    <button type="submit" class="primary-action" :disabled="busy">
      <span>{{ form.action === 'join' ? '加入房间' : '创建并进入' }}</span
      ><Icon name="enter" />
    </button>
  </form>
</template>
