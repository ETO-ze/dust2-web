import './style.css';
import './controls.css';
import './interface.css';
import './mobile-layout.css';
import './portal-controls.css';
import { viewportSize } from '../shared/video-settings.js';
import { preferences } from './persistence.js';
import { initDownloadOrigin } from './download-origin.js';
import { notifyPortal } from './portal-bridge.js';
import { savedResolution } from '../shared/render-quality.js';
import { defaultQuality, entryRenderQuality, saveRenderQuality } from './map-style.js';

const query = new URLSearchParams(location.search);
const active = query.get('panel');
const team = query.get('team') === 'T' ? 'T' : 'CT';
const done = () => {
  if (window.parent === window) location.assign('/perf/');
  else notifyPortal('return');
};

// Existing inventory and settings modules work against the same preference keys as the match.
// No map, room worker, WebGL context or game loop is created by this entry point.
async function inventory(panel) {
  const [{ SkinMenu }, { LoadoutMenu }] = await Promise.all([
    import('./skin-menu.js'),
    import('./loadout-menu.js'),
  ]);
  const skins = new SkinMenu({ getTeam: () => team, onEquip: async () => {}, onLoadout: () => armory.open() });
  const armory = new LoadoutMenu({
    getSkins: () => skins.loadout,
    onSaved: () => {},
    openSkins: () => skins.open(),
    canEdit: () => true,
    onApply: async () => {},
  });
  if (panel === 'gloves') skins.gloves.open(team);
  else (panel === 'skins' ? skins : armory).open();
}
async function settings() {
  const [
    { GameControls },
    { mountSettings },
    { GameAudio },
    { MatchAudio, mountMusicSettings },
    { mountFrameSettings },
    { mountBotSettings },
    { normalizeBotDifficulty },
    { savedCrosshair, normalizeViewmodel },
    { TouchControls, mountTouchSettings },
    { MobileAim, mountMobileAimSettings },
  ] = await Promise.all([
    import('./controls.js'),
    import('./settings-ui.js'),
    import('./audio.js'),
    import('./match-audio.js'),
    import('./frame-settings.js'),
    import('./bot-settings.js'),
    import('../shared/bot-difficulty.js'),
    import('../shared/cs2-settings.js'),
    import('./touch-controls.js'),
    import('./mobile-aim.js'),
  ]);
  const controls = new GameControls({ target: window, storage: preferences, enabled: () => false });
  const record = preferences.readJSON('dust2.cs-settings.v1');
  let mode = query.get('graphics') === 'quality' ? 'quality' : 'performance';
  const mapConfig = () => (mode === 'quality' ? { graphicsMode: 'quality' } : { flatOnly: true });
  const renderDetail = () =>
    entryRenderQuality(
      preferences.getItem('dust2.quality.v2'),
      mapConfig(),
      preferences.readJSON('dust2.cs-settings.v1').renderQualityByStyle,
      record.mapLighting === 'classic' ? 'low' : defaultQuality()
    );
  const current = {
    sensitivity: 1,
    zoomSensitivity: 1,
    flatRenderScale: 1,
    mobileClarity: 'clear',
    ...record,
    aspect: '4:3',
    display: 'stretch',
    ...record.privateVideo,
    crosshair: savedCrosshair(record.crosshair),
    viewmodel: normalizeViewmodel(record.viewmodel),
    quality: renderDetail(),
    resolution: savedResolution(record),
    brightness: Number(preferences.getItem('dust2.brightness') || 100),
    botDifficulty: normalizeBotDifficulty(record.botDifficulty),
  };
  function save(values) {
    Object.assign(current, values);
    if ('quality' in values) saveRenderQuality(current.quality, mapConfig());
    const next = { ...preferences.readJSON('dust2.cs-settings.v1'), ...values };
    if ('aspect' in values || 'display' in values)
      next.privateVideo = { aspect: current.aspect, display: current.display };
    if ('brightness' in values) preferences.setItem('dust2.brightness', String(current.brightness));
    preferences.setItem('dust2.cs-settings.v1', JSON.stringify(next));
  }
  const ui = mountSettings({
    controls,
    crosshair: { getViewport: () => viewportSize(innerWidth,innerHeight,current) },
    videoDefaults: { aspect: '4:3', display: 'stretch' },
    usesFlatMap: () => mode === 'performance',
    defaultQuality,
    getSettings: () => current,
    onSettings: save,
  });
  if (query.get('dual') === '1') {
    const row = document.createElement('label');
    row.className = 'config-row';
    row.innerHTML =
      '地图资源<select aria-label="地图资源"><option value="performance">标准包</option><option value="quality">高清材质包</option></select>';
    const select = row.querySelector('select');
    select.value = mode;
    ui.element.querySelector('.quality-hint').after(row);
    select.onchange = () => {
      mode = select.value;
      current.quality = renderDetail();
      ui.videoRefresh();
      notifyPortal('graphics', { mode });
    };
  }
  mountBotSettings(ui, {
    getState: () => ({ connected: false, value: current.botDifficulty }),
    onChange: (value) => save({ botDifficulty: value }),
  });
  const audio = new GameAudio(),
    music = new MatchAudio(audio);
  audio.setVolume(Number(preferences.getItem('dust2.volume') ?? 0.6));
  mountMusicSettings(ui, music, audio);
  mountFrameSettings(ui);
  const touch = new TouchControls({
    controls,
    storage: preferences,
    getFov: () => 90,
    onLook: () => {},
    onMode: () => {},
    onCancel: () => {},
    onRoom: () => {},
    onFullscreen: () => {},
  });
  mountTouchSettings(ui, touch);
  const aim = new MobileAim({ storage: preferences, raycast: () => null });
  mountMobileAimSettings(ui, aim);
  const { mountMobileShell } = await import('./mobile-shell.js');
  mountMobileShell({ settingsUI: ui, storage: preferences });
  ui.open();
  ui.element.querySelector('[data-tab="video"]').click();
}
async function open() {
  if (active !== 'credits')
    await initDownloadOrigin({ configURL: '/perf/download-config.json', pageURL: document.baseURI });
  if (active === 'loadout' || active === 'skins' || active === 'gloves') await inventory(active);
  else if (active === 'settings') await settings();
  else if (active === 'music') {
    const { mountMusicShelf } = await import('./music-shelf.js');
    mountMusicShelf();
  }
  else if (active === 'agents') {
    const { AgentMenu } = await import('./agent-menu.js');
    new AgentMenu().open(team);
  } else if (active === 'offline') {
    const { mountOfflineMenu } = await import('./offline-menu.js');
    const panel = mountOfflineMenu();
    panel.element.querySelector('#install-game').hidden = true;
    panel.element.querySelector('.config-card>p').textContent =
      '九张地图按需加载。共用装备、声音和个人设置可以在此保存。';
    panel.element.querySelector('#save-base-assets').textContent = '保存共用装备与声音';
    panel.open().catch((error) => {
      panel.element.querySelector('#cache-status').textContent = error.message;
    });
  } else if (active === 'credits') {
    const { default: html } = await import('./portal-credits.html?raw');
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    document.body.append(tpl.content);
    const credits = document.getElementById('credits');
    credits.hidden = false;
    document.getElementById('close-credits').onclick = done;
  } else {
    done();
    return;
  }
  notifyPortal('shown');
  // Inventory can pass focus to another inventory or the touch layout editor in the same task.
  const observer = new MutationObserver(() => {
    if (!document.querySelector('.overlay:not([hidden]),#touch-layout-editor:not([hidden])')) {
      observer.disconnect();
      done();
    }
  });
  observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('keydown', (event) => {
    if (
      event.code === 'Escape' &&
      !event.defaultPrevented &&
      !document.querySelector('#touch-layout-editor:not([hidden])')
    )
      done();
  });
}
open().catch((error) => notifyPortal('failure', { message: error.message }));
