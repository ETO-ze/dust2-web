<script setup>
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { defaultQuality, entryRenderQuality, saveRenderQuality } from '../../../client/map-style.js';
import { preferences } from '../../../client/persistence.js';
import Icon from './Icon.vue';
import { previewURL } from './portal-state.js';
const props = defineProps({ map: Object, images: Object, mode: String, position: Number, total: Number });
const emit = defineEmits(['mode']);
// Match links select a resource pack. The render tier stays personal.
const mapConfig = () => props.mode === 'quality' ? {graphicsMode: 'quality'} : {flatOnly: true};
const quality = ref('low');
function syncQuality() {
  const record = preferences.readJSON('dust2.cs-settings.v1');
  quality.value = entryRenderQuality(preferences.getItem('dust2.quality.v2'), mapConfig(),
    record.renderQualityByStyle, record.mapLighting === 'classic' ? 'low' : defaultQuality());
}
function setQuality(value) {
  quality.value = value;
  saveRenderQuality(value, mapConfig());
}
function changed(event) {
  if (!event.key || event.key === 'dust2.cs-settings.v1') syncQuality();
}
watch(() => props.mode, syncQuality, {immediate: true});
onMounted(() => window.addEventListener('storage', changed));
onBeforeUnmount(() => window.removeEventListener('storage', changed));
const compare = ref(false),
  split = ref(50),
  failed = ref(new Set());
const path = (key) => (failed.value.has(props.images?.[key]) ? '' : previewURL(props.images?.[key]));
const sceneKey = computed(() => ['cover','small',props.mode,'performance','tile'].find(key => path(key)));
const foreground = computed(() => sceneKey.value ? path(sceneKey.value) : '');
const pair = computed(() => Boolean(foreground.value && path('classic') && props.images?.cover));
const digits = (num) => String(num).padStart(2, '0');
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
    <picture v-if="foreground" :key="foreground">
      <source v-if="path('small')" media="(max-width: 960px), (pointer: coarse)" :srcset="path('small')" />
      <img
        class="scene-photo"
        :src="foreground"
        alt=""
        fetchpriority="high"
        @error="imageFailed($event.currentTarget.currentSrc.endsWith(path('small')) && path('small') ? 'small' : sceneKey)"
      />
    </picture>
    <img v-else class="scene-photo radar" :src="'/perf/radars/' + map.id + '.png'" alt="" />
    <img
      v-if="compare && pair"
      class="scene-photo comparison"
      :src="path('classic')"
      alt=""
      @error="imageFailed('classic')"
    />
    <div class="scene-gradient"></div>
    <header class="scene-top">
      <span v-if="compare" class="preview-type">高画质 &nbsp; / &nbsp; 低画质</span>
      <span v-else class="preview-type" aria-hidden="true">
        <Icon name="map" :size="17"/><b>{{ digits(position) }}</b> / {{ digits(total) }}
      </span>
      <button
        v-if="map.qualityURL && !compare"
        type="button"
        class="glass scene-compare scene-pack"
        aria-label="切换地图资源"
        :aria-pressed="mode === 'quality'"
        @click="emit('mode', mode === 'quality' ? 'performance' : 'quality')"
      ><Icon name="layers" :size="16"/>{{ mode === 'quality' ? '高清材质' : '标准包' }}</button>
      <button
        v-if="pair"
        type="button"
        class="glass scene-compare"
        :aria-pressed="compare"
        @click="compare = !compare"
      >
        <Icon name="compare" :size="16" />{{ compare ? '结束对比' : '光影对比' }}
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
      <div class="scene-name" aria-live="polite" aria-atomic="true">
        <span lang="en">{{ map.name }}</span>
        <h2>{{ map.nameZh }}</h2>
      </div>
      <fieldset class="glass graphics">
        <legend class="sr">画质</legend>
        <label v-for="item in [
            ['low','fast','低画质','原始平光，适合手机和低配置电脑'],
            ['high','layers','高画质','增强光影和材质反射'],
          ]"
          :key="item[0]" :class="{ current: item[0] === quality }" :title="item[3]">
          <input type="radio" name="render-quality" :value="item[0]"
            :checked="item[0] === quality" @change="setQuality(item[0])"/>
          <Icon :name="item[1]" :size="16" />{{ item[2] }}
        </label>
      </fieldset>
    </footer>
  </section>
</template>
