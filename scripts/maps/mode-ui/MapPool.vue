<script setup>
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import Icon from './Icon.vue';
import { previewURL } from './portal-state.js';
const props = defineProps({ maps: Array, images: Object, selected: String });
const emit = defineEmits(['pick']);
const rail = ref(null),
  pairsOnly = ref(false),
  left = ref(false),
  right = ref(false);
const filtered = computed(() => (pairsOnly.value ? props.maps.filter((m) => m.qualityURL) : props.maps));
let observer;
function bounds() {
  const el = rail.value;
  if (el) {
    left.value = el.scrollLeft > 2;
    right.value = el.scrollLeft < el.scrollWidth - el.clientWidth - 2;
  }
}
function step(sign) {
  rail.value.scrollBy({
    left: sign * Math.max(185, rail.value.clientWidth * 0.78),
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
}
async function reveal() {
  await nextTick();
  const el = rail.value,
    card = el?.querySelector('[aria-pressed=true]');
  if (!card) return;
  const offset = card.offsetLeft;
  if (offset < el.scrollLeft) el.scrollLeft = offset;
  else if (offset + card.offsetWidth > el.scrollLeft + el.clientWidth)
    el.scrollLeft = offset + card.offsetWidth - el.clientWidth;
  bounds();
}
watch(pairsOnly, () => {
  if (!filtered.value.some((m) => m.id === props.selected) && filtered.value[0])
    emit('pick', filtered.value[0].id);
  reveal();
});
watch(
  () => props.selected,
  () => {
    if (pairsOnly.value && !filtered.value.some((m) => m.id === props.selected)) pairsOnly.value = false;
    reveal();
  }
);
onMounted(() => {
  observer = new ResizeObserver(bounds);
  observer.observe(rail.value);
  reveal();
});
onBeforeUnmount(() => observer?.disconnect());
function fallback(e, id) {
  const url = '/perf/radars/' + id + '.png';
  if (e.target.getAttribute('src') !== url) e.target.src = url;
}
</script>
<template>
  <section class="map-pool">
    <header class="section-title">
      <div>
        <h2>选择地图</h2>
        <span class="count">{{ filtered.length }}</span>
      </div>
      <div class="rail-controls" :class="{ fixed: !left && !right }">
        <label class="filter" v-if="maps.some(m => m.qualityURL) && maps.some(m => !m.qualityURL)"><input type="checkbox" v-model="pairsOnly" /><i></i>有高清材质</label>
        <button
          type="button"
          class="round"
          :disabled="!left"
          aria-label="向左浏览地图"
          @click="step(-1)"
        >
          <Icon name="back" :size="16" />
        </button>
        <button
          type="button"
          class="round"
          :disabled="!right"
          aria-label="向右浏览地图"
          @click="step(1)"
        >
          <Icon name="next" :size="16" />
        </button>
      </div>
    </header>
    <div class="map-rail" ref="rail" @scroll.passive="bounds" role="group" aria-label="选择对战地图">
      <button
        v-for="map in filtered"
        type="button" :key="map.id"
        class="map-card"
        :data-map="map.id"
        :aria-pressed="selected === map.id"
        @click="emit('pick', map.id)"
      >
        <span class="card-photo"
          ><img
            :src="previewURL(images[map.id]?.tile) || previewURL(images[map.id]?.thumbnail) || '/perf/radars/' + map.id + '.png'"
            alt=""
            loading="lazy"
            @error="fallback($event, map.id)" /><i v-if="selected === map.id"
            ><Icon name="check" :size="13" /></i
        ></span>
        <span class="card-copy"
          ><strong>{{ map.nameZh }}</strong
          ><small lang="en">{{ map.name }}</small></span
        >
      </button>
    </div>
  </section>
</template>
