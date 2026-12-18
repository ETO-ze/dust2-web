const playPath = /^\/perf\/(quality\/)?play\/(de_[a-z0-9_]+)\/$/;
const tabs = ['play', 'rooms', 'training', 'equipment'];
export const isMap = (value) => typeof value === 'string' && /^de_[a-z0-9_]+$/.test(value);
export const isMode = (value) => ['quality', 'performance'].includes(value);
export const isCode = (value) => typeof value === 'string' && /^[A-Z0-9]{4,12}$/.test(value);
export const toolNames = ['loadout', 'skins', 'agents', 'music', 'gloves', 'settings', 'offline', 'credits'];

export function readEntry(url, saved = {}) {
  const path = playPath.exec(url.pathname),
    params = url.searchParams;
  const code = (params.get('room') || '').toUpperCase();
  const mode = path ? (path[1] ? 'quality' : 'performance') : params.get('mode');
  const tab = params.get('tab') || (url.hash === '#onlineRooms' ? 'rooms' : 'play');
  return {
    map: [path?.[2], params.get('map'), saved.map].find(isMap) || 'de_dust2',
    mode: [mode, saved.mode].find(isMode) || 'performance',
    tab: tabs.includes(tab) ? tab : 'play',
    code: isCode(code) ? code : '',
    match: params.get('matchMode') === 'deathmatch' ? 'deathmatch' : 'defuse',
    autoJoin: Boolean(
      (path || url.pathname === '/') &&
        isCode(code) &&
        params.get('join') === '1' &&
        ['defuse', 'deathmatch'].includes(params.get('matchMode'))
    ),
  };
}

export function sceneMode(map, preferred) {
  return preferred === 'quality' && map?.qualityURL ? 'quality' : 'performance';
}

export function lobbyURL(origin, { map, mode, tab, code }) {
  const url = new URL('/', origin);
  if (isMap(map)) url.searchParams.set('map', map);
  if (isMode(mode)) url.searchParams.set('mode', mode);
  if (tabs.includes(tab) && tab !== 'play') url.searchParams.set('tab', tab);
  if (isCode(code)) url.searchParams.set('room', code);
  return url;
}

// The public URL can be shared. The embedded engine marker never goes into an invitation.
export function matchURL(origin, map, graphics, code) {
  if (!isMap(map) || !isMode(graphics)) throw new Error('地图入口无效');
  return lobbyURL(origin, {map, mode:graphics, code});
}

export function engineURL(origin, map, graphics) {
  if (!isMap(map) || !isMode(graphics)) throw new Error('地图入口无效');
  const url = new URL(
    '/perf/' + (graphics === 'quality' ? 'quality/' : '') + 'play/' + map + '/',
    origin
  );
  url.searchParams.set('engine', '1');
  return url;
}

export function previewURL(file) {
  return typeof file === 'string' && /^[a-z0-9][a-z0-9_.-]*\.(?:webp|avif|jpe?g|png)$/i.test(file)
    ? '/perf/mode-previews/' + file
    : '';
}
