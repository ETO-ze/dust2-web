<script setup>
import { computed, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { previewURL } from './portal-state.js';
const props = defineProps({ map: Object, images: Object, mode: String });
const emit = defineEmits(['mode']);
const compare = ref(false),
  split = ref(50),
  failed = ref(new Set());
const path = (key) => (failed.value.has(props.images?.[key]) ? '' : previewURL(props.images?.[key]));
const pair = computed(() =>
  Boolean(props.map.qualityURL && props.images?.aligned && path('quality') && path('performance'))
);
const foreground = computed(() => path(compare.value ? 'quality' : props.mode));
function imageFailed(key) {
  failed.value = new Set([...failed.value, props.images[key]]);
  compare.value = false;
}
watch(
  () => [props.map.id, props.mode],
  () => {
    compare.value = false;
    split.value = 50;
  }
);
</script>
<template>
  <section class="map-scene" :aria-label="map.nameZh + '场景预览'" :style="{ '--split': split + '%' }">
    <img
      v-if="foreground"
      class="scene-photo"
      :src="foreground"
      alt=""
      fetchpriority="high"
      @error="imageFailed(compare ? 'quality' : mode)"
    />
    <img v-else class="scene-photo radar" :src="'/perf/radars/' + map.id + '.png'" alt="" />
    <img
      v-if="compare && pair"
      class="scene-photo comparison"
      :src="path('performance')"
      alt=""
      @error="imageFailed('performance')"
    />
    <div class="scene-gradient"></div>
    <header class="scene-top">
      <span class="preview-type"
        ><i></i>{{ compare ? '同视角对比' : map.qualityURL ? '地图预览' : '仅提供高帧率' }}</span
      >
      <button
        v-if="pair"
        type="button"
        class="glass scene-compare"
        :aria-pressed="compare"
        @click="compare = !compare"
      >
        <Icon name="compare" :size="16" />{{ compare ? '结束对比' : '画面对比' }}
      </button>
    </header>
    <div v-if="compare" class="scene-divider"><i></i></div>
    <input
      v-if="compare"
      class="scene-range"
      type="range"
      min="0"
      max="100"
      v-model="split"
      aria-label="高画质画面占比"
      :aria-valuetext="split + '%'"
    />
    <footer class="scene-bottom">
      <div class="scene-name">
        <span lang="en">{{ map.name }}</span>
        <h2>{{ map.nameZh }}</h2>
      </div>
      <fieldset class="glass graphics">
        <legend class="sr">地图画面模式</legend>
        <label
          v-for="item in [
            ['performance', 'fast', '高帧率'],
            ['quality', 'layers', '高画质'],
          ]"
          :key="item[0]"
          :class="{ current: item[0] === mode, unavailable: item[0] === 'quality' && !map.qualityURL }"
          :title="item[0] === 'quality' && !map.qualityURL ? '此地图只提供高帧率资源' : item[2]"
        >
          <input
            type="radio"
            name="graphics"
            :value="item[0]"
            :checked="item[0] === mode"
            :disabled="item[0] === 'quality' && !map.qualityURL"
            @change="emit('mode', item[0])"
          /><Icon :name="item[1]" :size="16" />{{ item[2] }}
        </label>
      </fieldset>
    </footer>
  </section>
</template>
