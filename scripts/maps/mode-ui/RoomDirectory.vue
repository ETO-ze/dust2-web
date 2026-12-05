<script setup>
import { onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { mountRoomDirectory } from './room-directory.js';
const props = defineProps({ preferred: String, visible: Boolean });
const emit = defineEmits(['join', 'count']);
const container = ref(null);
let directory;
onMounted(() => {
  directory = mountRoomDirectory(container.value, {
    graphics: () => props.preferred,
    visible: () => props.visible,
    lastSession: () => {
      try {
        return JSON.parse(localStorage.getItem('dust2.last-session'));
      } catch {
        return null;
      }
    },
    onCount: (rooms, humans, status) => emit('count', { rooms, humans, status }),
    onJoin: (event, room) => {
      event.preventDefault();
      emit('join', room);
    },
  });
});
watch(
  () => props.preferred,
  () => directory?.render()
);
watch(
  () => props.visible,
  () => directory?.syncVisibility()
);
onBeforeUnmount(() => directory?.dispose());
</script>
<template>
  <section
    class="room-directory surface"
    ref="container"
    id="onlineRooms"
    aria-label="全部地图在线房间"
  ></section>
</template>
