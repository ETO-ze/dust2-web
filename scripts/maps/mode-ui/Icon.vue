<script setup>
defineProps({ name: String, size: { type: Number, default: 19 } });
const strokes = {
  play: 'm8 5 11 7-11 7Z',
  rooms:
    'M3 19v-1a5 5 0 0 1 10 0v1 M17 13a4 4 0 0 1 4 4v2 M11 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0 M16 4a3 3 0 0 1 0 6',
  equipment: 'm12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 9 8-4.5M12 12 4 7.5M12 12v9',
  settings: 'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h11m4 0h1 M13 3v6 M7 9v6 M15 15v6',
  layers: 'm3 8 9-5 9 5-9 5-9-5Zm1 5 8 4 8-4m-16 5 8 4 8-4',
  fast: 'm13 2-9 12h7l-1 8 10-13h-8l1-7Z',
  compare: 'M4 5h16v14H4z M12 3v18',
  map: 'm3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15',
  plus: 'M12 5v14M5 12h14',
  enter: 'M4 12h15m-6-6 6 6-6 6',
  key: 'M14 6a4 4 0 1 1 2 7.5L9 21H4v-5l6.5-6.5A4 4 0 0 1 14 6Z M16 9h.01',
  back: 'm14.5 5-7 7 7 7',
  next: 'm9.5 5 7 7-7 7',
  down: 'm6 9 6 6 6-6',
  check: 'm5 12 4.5 4.5L19 7',
  close: 'm6 6 12 12M18 6 6 18',
  target: 'M3 9V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5 M9 12h6m-3-3v6',
  audio: 'M9 18V6l11-2v12M9 18a3 2 0 1 1-6 0 3 2 0 0 1 6 0Zm11-2a3 2 0 1 1-6 0 3 2 0 0 1 6 0Z',
  agent: 'M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  glove: 'M8 21v-2L3.2 12q-.7-2 1.6-2l3.1 3V5a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v6q0 3-2 6v2z M8 18h10',
  skin: 'M4 6h12v7H4z M16 9h4v6l-8 2v4',
  disk: 'M4 6h16v12H4z M6 14h12 M16 16h1',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.1',
};
</script>
<template>
  <svg
    aria-hidden="true"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path :d="strokes[name]" />
  </svg>
</template>
