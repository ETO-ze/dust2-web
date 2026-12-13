<script setup>
import { computed, defineAsyncComponent, nextTick, onMounted, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue';
import Icon from './Icon.vue';
import MapScene from './MapScene.vue';
import MapPool from './MapPool.vue';
import RoomForm from './RoomForm.vue';
import RoomDirectory from './RoomDirectory.vue';
import LocalShare from './LocalShare.vue';
const TrainingArena=defineAsyncComponent(()=>import('./TrainingArena.vue'));
import {
  isCode,
  isMap,
  isMode,
  readEntry,
  sceneMode,
  lobbyURL,
  matchURL,
  engineURL,
  toolNames,
} from './portal-state.js';
import { normalizeBotDifficulty } from '../../../shared/bot-difficulty.js';
import { requestGameFullscreen } from '../../../shared/mobile-fullscreen.js';
const storageKey = 'duskrain.map-graphics.v1';
function stored(key, fallback, json = true) {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : json ? (JSON.parse(value) ?? fallback) : value;
  } catch {
    return fallback;
  }
}
function save(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}
const initial = readEntry(new URL(location.href), stored(storageKey, {}));
const selected = ref(initial.map),
  preferred = ref(initial.mode),
  tab = ref(initial.tab),
  maps = shallowRef([]),
  images = shallowRef({});
const map = computed(() => maps.value.find((item) => item.id === selected.value)),
  graphics = computed(() => sceneMode(map.value, preferred.value));
const appName = { play: '对战中心', rooms: '联机大厅', training: '个人训练中心', equipment: '装备库' };
const nav = [
  ['play', 'target'],
  ['rooms', 'rooms'],
  ['training', 'play'],
  ['equipment', 'equipment'],
];
const tools = [
  ['loadout', 'equipment', '装备携带', '配置双方阵营的武器槽位'],
  ['skins', 'skin', '武器皮肤', '选择枪械、刀具的外观'],
  ['agents', 'agent', '探员仓库', '配置 CT 和 T 方角色'],
  ['music', 'audio', '音乐盒', '试听并装备对局音乐'],
];
const error = ref(''),
  notice = ref(''),
  counts = ref(null),
  lookingUp = ref(false);
const onlineLabel = computed(() => {
  if (!counts.value) return '联机大厅';
  if (counts.value.status === 'unavailable') return '大厅暂不可用';
  return (counts.value.status === 'partial' ? '部分地图 · ' : '') + counts.value.humans + ' 人在线';
});
const form = reactive({
  action: initial.code ? 'join' : 'create',
  name: stored('dust2.name', 'Player', false),
  code: initial.code,
  match: initial.match,
  bots: 9,
  difficulty: normalizeBotDifficulty(stored('dust2.cs-settings.v1', {}).botDifficulty),
  team: stored('dust2.starting-team.v1', 'T', false) === 'CT' ? 'CT' : 'T',
  primary: 'ak47',
});
watch(() => form.team, (side) => {
  save('dust2.starting-team.v1', side);
  if (form.primary !== 'awp') form.primary = side === 'CT' ? 'm4a1' : 'ak47';
}, { immediate: true });
watch(
  () => form.difficulty,
  (value) => {
    if (value === 'vitality') form.bots = Math.max(5, form.bots);
    const key = 'dust2.cs-settings.v1',
      settings = stored(key, {});
    if (settings.botDifficulty === value) return;
    const encoded = JSON.stringify({ ...settings, botDifficulty: value });
    save(key + '.backup', encoded);
    save(key, encoded);
  }
);
const overlay = shallowRef(null),
  loaded = ref(false),
  frame = ref(null),
  slow = ref(false),
  bootError = ref('');
let returnFocus,
  timer,
  lookup,
  catalogRequest,
  returning = false,
  pendingAuto = initial.autoJoin;
async function json(url, signal) {
  const r = await fetch(url, { cache: 'no-cache', signal });
  if (!r.ok) throw Error(String(r.status));
  return r.json();
}
function remember() {
  save(storageKey, JSON.stringify({ map: selected.value, mode: preferred.value }));
}
function currentLobby() {
  return lobbyURL(location.origin, {
    map: selected.value,
    mode: preferred.value,
    tab: tab.value,
    code: form.action === 'join' ? form.code.toUpperCase() : '',
  });
}
function setTab(value, push = true) {
  if (!appName[value] || overlay.value) return;
  const changed = tab.value !== value;
  tab.value = value;
  if (push && changed) {
    history.pushState(null, '', currentLobby());
    window.scrollTo({ top: 0, behavior: 'instant' });
  }
}
function pick(id) {
  if (!maps.value.some((m) => m.id === id)) return;
  selected.value = id;
  notice.value = '';
  remember();
  history.replaceState(null, '', currentLobby());
}
function chooseMode(value) {
  if (!isMode(value) || (value === 'quality' && !map.value?.qualityURL)) return;
  preferred.value = value;
  remember();
  history.replaceState(null, '', currentLobby());
}
function challengeTeam(id){
  if(!maps.value.some(m=>m.id===id))return;
  form.action='create';form.code='';form.difficulty='vitality';form.match='defuse';form.bots=Math.max(5,form.bots);
  pick(id);setTab('play');
}
function reset() {
  selected.value = maps.value.find((m) => m.id === 'de_dust2')?.id || maps.value[0].id;
  preferred.value = 'performance';
  remember();
  history.replaceState(null, '', currentLobby());
}
watch(
  tab,
  () => {
    document.title = appName[tab.value] + ' · DUSKRAIN';
  },
  { immediate: true }
);
async function catalog() {
  catalogRequest?.abort();
  const request = new AbortController();
  catalogRequest = request;
  error.value = '';
  try {
    const [pool, graphicsList, pictures] = await Promise.all([
      json('/perf/catalog.json', request.signal),
      json('/perf/graphics.json', request.signal),
      json('/perf/mode-previews/previews.json', request.signal).catch(() => ({ maps: {} })),
    ]);
    if (catalogRequest !== request) return;
    const routes = new Map(graphicsList.maps.map((item) => [item.id, item]));
    maps.value = pool.maps
      .filter((m) => isMap(m.id) && routes.get(m.id)?.performanceURL)
      .map((m) => ({ ...m, ...routes.get(m.id) }));
    if (!maps.value.length) throw Error('empty');
    images.value = pictures.maps || {};
    if (!map.value) selected.value = maps.value[0].id;
    if (!overlay.value && !returning && (location.pathname !== '/' || location.search)) {
      history.replaceState(null, '', currentLobby());
    }
    if (pendingAuto) {
      pendingAuto = false;
      start('join', true);
    }
  } catch (e) {
    if (e.name !== 'AbortError') error.value = '地图目录暂时无法读取。';
  } finally {
    if (catalogRequest === request) catalogRequest = null;
  }
}
function finish(message = '') {
  clearTimeout(timer);
  const prior = overlay.value;
  overlay.value = null;
  loaded.value = false;
  bootError.value = '';
  if (prior?.kind === 'tools')
    form.difficulty = normalizeBotDifficulty(stored('dust2.cs-settings.v1', {}).botDifficulty);
  if (message) notice.value = message;
  nextTick(() => {
    if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  });
}
function closePane(message = '') {
  if (!overlay.value) return;
  finish(message);
  if (history.state?.arenaPane) {
    returning = true;
    history.back();
  } else history.replaceState(null, '', currentLobby());
}
function handlePop() {
  lookup?.abort();
  if (overlay.value || returning) {
    if (overlay.value) finish();
    returning = false;
    history.replaceState(null, '', currentLobby());
    return;
  }
  const entry = readEntry(new URL(location.href), stored(storageKey, {}));
  if (!maps.value.length || maps.value.some((m) => m.id === entry.map)) selected.value = entry.map;
  preferred.value = entry.mode;
  tab.value = entry.tab;
  if (entry.code) {
    form.action = 'join';
    form.code = entry.code;
  }
  // A forward navigation to a room restores its invitation. Creating a match requires a new click.
  history.replaceState(null, '', currentLobby());
}
function pane(kind, src, target, title, intent) {
  if (overlay.value) return;
  returnFocus = document.activeElement;
  notice.value = '';
  bootError.value = '';
  slow.value = false;
  loaded.value = false;
  history.replaceState(null, '', currentLobby());
  history.pushState({ arenaPane: true }, '', target);
  overlay.value = { kind, src: src.href, title, intent };
  timer = setTimeout(() => {
    if (!loaded.value) slow.value = true;
  }, 15000);
}
function openTools(id) {
  if (!toolNames.includes(id)) return;
  const url = new URL('/perf/tools/', location.origin);
  url.searchParams.set('embedded', '1');
  url.searchParams.set('panel', id);
  url.searchParams.set('team', form.team);
  if (map.value) {
    url.searchParams.set('graphics', graphics.value);
    if (map.value.qualityURL) url.searchParams.set('dual', '1');
  }
  const target = currentLobby();
  target.searchParams.set('panel', id);
  const title =
    tools.find((item) => item[0] === id)?.[2] ||
    { settings: '游戏设置', offline: '本地资源', credits: '素材来源' }[id];
  pane('tools', url, target, title, null);
}
function fullscreen() {
  if (matchMedia('(pointer: coarse)').matches && stored('dust2.fullscreen.v1', {}).automatic !== false)
    requestGameFullscreen().catch(() => {});
}
function launch(target, action, code, match, team = form.team) {
  if (!target || overlay.value) return;
  const mode = sceneMode(target, preferred.value);
  const url = matchURL(location.origin, target.id, mode, code),
    engine = engineURL(location.origin, target.id, mode);
  if (isCode(code)) engine.searchParams.set('room', code);
  const name = form.name.trim().slice(0, 20) || 'Player';
  save('dust2.name', name);
  pane('match', engine, url, target.nameZh, {
    name,
    action,
    code,
    match,
    team,
    primary: form.primary,
    bots: form.bots,
    difficulty: form.difficulty,
  });
}
async function start(action, automatic = false) {
  if (overlay.value || lookingUp.value || !map.value) return;
  if (!automatic) fullscreen();
  if (action === 'create') {
    launch(map.value, action, '', form.match);
    return;
  }
  const code = form.code.trim().toUpperCase();
  if (!isCode(code)) return;
  const request = new AbortController();
  lookup = request;
  lookingUp.value = true;
  try {
    const data = await json(
      '/perf/rooms.json',
      AbortSignal.any([request.signal, AbortSignal.timeout(3500)])
    );
    if (request.signal.aborted) return;
    const rows =
      data.rooms?.filter((r) => r.code === code && maps.value.some((m) => m.id === r.mapId)) || [];
    const room = rows.find((r) => r.mapId === selected.value) || (rows.length === 1 ? rows[0] : null);
    if (!room && rows.length > 1) {
      setTab('rooms');
      notice.value = '多张地图使用了这个房间码，请在大厅选择房间。';
      return;
    }
    launch(
      maps.value.find((m) => m.id === room?.mapId) || map.value,
      'join',
      code,
      room?.mode || form.match, automatic ? 'auto' : form.team
    );
  } catch {
    if (!request.signal.aborted) launch(map.value, 'join', code, form.match, automatic ? 'auto' : form.team);
  } finally {
    lookingUp.value = false;
  }
}
function directoryJoin(room) {
  if (!isMap(room.mapId) || !isCode(room.code)) return;
  const target = maps.value.find((m) => m.id === room.mapId) || {
    id: room.mapId,
    nameZh: room.mapNameZh || room.mapId,
    qualityURL: room.qualityAvailable,
  };
  fullscreen();
  launch(target, 'join', room.code, room.mode, 'auto');
}
function messages(e) {
  const active = overlay.value;
  if (
    !active ||
    e.origin !== location.origin ||
    e.source !== frame.value?.contentWindow ||
    e.data?.channel !== 'duskrain.portal'
  )
    return;
  const { type, room, message } = e.data;
  if (
    type === 'graphics' &&
    active.kind === 'tools' &&
    isMode(e.data.mode) &&
    (e.data.mode !== 'quality' || map.value?.qualityURL)
  ) {
    preferred.value = e.data.mode;
    remember();
  }
  if (type === 'ready' && active.kind === 'match')
    e.source.postMessage(
      { channel: 'duskrain.portal', type: 'launch', intent: active.intent },
      location.origin
    );
  if (type === 'shown') {
    clearTimeout(timer);
    loaded.value = true;
    nextTick(() => {
      frame.value?.focus();
    });
  }
  if (type === 'failure') {
    clearTimeout(timer);
    bootError.value = String(message || '客户端启动失败。').slice(0, 180);
  }
  if (type === 'return') closePane(typeof message === 'string' ? message.slice(0, 180) : '');
  if (type === 'joined' && active.kind === 'match' && isCode(room)) {
    const url = new URL(location.href);
    url.searchParams.set('room', room);
    history.replaceState({ arenaPane: true }, '', url);
  }
}
onMounted(() => {
  window.addEventListener('popstate', handlePop);
  window.addEventListener('message', messages);
  const tool = new URL(location.href).searchParams.get('panel');
  catalog().then(() => {
    if (toolNames.includes(tool)) openTools(tool);
  });
});
onBeforeUnmount(() => {
  catalogRequest?.abort();
  lookup?.abort();
  clearTimeout(timer);
  window.removeEventListener('popstate', handlePop);
  window.removeEventListener('message', messages);
});
</script>

<template>
  <div class="lobby-shell" :inert="!!overlay" v-show="overlay?.kind !== 'match'">
    <header class="top-bar">
      <div class="top-inner">
        <a class="brand" href="/" aria-label="DUSKRAIN 对战中心" @click.prevent="setTab('play')"
          ><span class="brand-mark" aria-hidden="true"
            ><svg viewBox="0 0 32 32" fill="none">
              <path d="m8 7 9 0 7 8-9 10H6l9-10-7-8Z" fill="currentColor" />
              <path
                d="m21 6 6 7"
                stroke="#FFBF65"
                stroke-width="3.2"
                stroke-linecap="round"
              /></svg></span
          ><strong>DUSKRAIN</strong></a
        >
        <nav class="nav-tabs" aria-label="平台导航">
          <button
            v-for="[id, icon] in nav"
            :key="id"
            :aria-current="tab === id ? 'page' : null"
            @click="setTab(id)"
          >
            <Icon :name="icon" :size="17" />{{ appName[id] }}
          </button>
        </nav>
        <button class="settings-link" @click="openTools('settings')">
          <Icon name="settings" :size="18" /><span>设置</span>
        </button>
      </div>
    </header>
    <main class="content">
      <header class="page-title">
        <h1>{{ appName[tab] }}</h1>
        <button v-if="tab !== 'rooms'" class="online-link" @click="setTab('rooms')">
          <i :class="{ unknown: counts?.status !== 'online' }"></i>{{ onlineLabel
          }}<Icon name="next" :size="13" />
        </button>
      </header>
      <p v-if="notice" role="status" class="notice">{{ notice }}</p>
      <div v-if="tab === 'play' && !map" class="surface state" role="status">
        {{ error || '正在读取地图池…' }} <button v-if="error" @click="catalog">重新加载</button>
      </div>
      <div v-show="tab === 'play'" v-if="map" class="play-layout">
        <div class="play-grid">
          <MapScene :map="map" :images="images[map.id]" :mode="graphics" @mode="chooseMode" />
          <MapPool :maps="maps" :images="images" :selected="selected" @pick="pick" />
          <RoomForm :form="form" :busy="lookingUp" @launch="start" />
        </div>
      </div>
      <LocalShare v-if="tab === 'rooms' && !overlay" />
      <TrainingArena v-if="tab === 'training' && !overlay" @challenge="challengeTeam" />
      <RoomDirectory
        v-show="tab === 'rooms'"
        :visible="!overlay"
        :preferred="preferred"
        @count="counts = $event"
        @join="directoryJoin"
      />
      <section v-if="tab === 'equipment'" class="equipment-grid">
        <button
          v-for="[id, icon, label, hint] in tools"
          :key="id"
          class="tool-card"
          @click="openTools(id)"
        >
          <span class="tool-icon"><Icon :name="icon" :size="25" /></span
          ><span
            ><strong>{{ label }}</strong
            ><small>{{ hint }}</small></span
          ><Icon name="next" :size="16" />
        </button>
      </section>
      <footer class="shell-footer">
        <span>DUSKRAIN <i>/</i> 对战平台</span>
        <div>
          <button v-if="tab === 'play' && map" @click="reset">恢复默认地图与画质</button
          ><button @click="openTools('offline')">本地资源</button
          ><button @click="openTools('credits')">素材来源</button>
        </div>
      </footer>
    </main>
  </div>
  <section
    v-if="overlay"
    class="engine-layer"
    :class="{ tools: overlay.kind === 'tools' }"
    :aria-label="overlay.title"
  >
    <div v-if="!loaded || bootError" class="engine-wait" role="status">
      <i v-if="!bootError"></i>
      <h2>{{ overlay.title }}</h2>
      <p>
        {{
          bootError ||
          (slow
            ? '资源仍在准备，可以继续等待。'
            : overlay.kind === 'match'
              ? '正在准备对局…'
              : '正在打开…')
        }}
      </p>
      <button @click="closePane()">返回大厅</button>
    </div>
    <iframe
      v-if="!bootError"
      ref="frame"
      :src="overlay.src"
      :title="overlay.title"
      :class="{ ready: loaded }"
      allow="fullscreen; autoplay; accelerometer; gyroscope; clipboard-write"
    ></iframe>
  </section>
</template>
