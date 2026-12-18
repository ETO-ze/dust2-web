import {shareProvider} from '../shared/share-endpoints.js';
import {roomInvite} from './room-invite.js';

export function shouldStartSharing(state, created) {
  return created === true && state?.canManage === true && state.autoShare === true &&
    !!state.key && (state.phase === 'off' || state.phase === 'error');
}

const hosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
export function isLocalSharePage(url) {
  const page = new URL(url);
  return page.protocol === 'http:' && hosts.has(page.hostname) && (page.pathname==='/' || page.pathname.startsWith('/perf/'));
}

export function mountLocalShare(container, {lobby=false} = {}) {
  container.hidden = true;
  if (!isLocalSharePage(location.href)) return {show(){}, hide(){}};
  const button = document.createElement('button'), copy = document.createElement('button');
  const message = document.createElement('span');
  button.type = copy.type = 'button';
  copy.textContent = '复制大厅链接';
  message.className = 'local-share-message';
  message.setAttribute('role', 'status');
  container.classList.add('local-share');
  container.append(message, button);
  if (lobby) container.append(copy);
  const panel = document.createElement('div');
  panel.className = 'share-invitation';
  panel.hidden = true;
  if (!lobby) container.append(panel);
  let room, mode, shownLink, autoRequested = false, generation = 0;
  function clearInvitation() {
    generation++;
    shownLink = '';
    panel.hidden = true;
    panel.replaceChildren();
  }
  async function displayInvitation() {
    const origin=state?.origin;
    if (lobby || !room || state?.phase !== 'ready' || !state.canManage || !shareProvider(origin)) {
      clearInvitation();
      return;
    }
    const current = ++generation;
    try {
      const link=await roomInvite({page:location.href,room,mode,
        loadStatus:async()=>({ok:true,json:async()=>({origin})})});
      if (!visible || generation!==current || link===shownLink) return;
      if (new URL(link).origin!==origin || !new URL(link).searchParams.has('join')) return clearInvitation();
      const {paintInvitation}=await import('./room-qr.js');
      if (!visible || generation!==current) return;
      const canvas=document.createElement('canvas');
      canvas.setAttribute('role','img');
      canvas.setAttribute('aria-label','本房间的跨网加入二维码');
      paintInvitation(canvas,link);
      const details=document.createElement('div'), heading=document.createElement('strong');
      heading.textContent='手机扫码加入同一局';
      const input=document.createElement('input');
      input.readOnly=true;
      input.setAttribute('aria-label','本房间公网邀请链接');
      input.value=link;
      input.addEventListener('click',()=>input.select());
      const help=document.createElement('small');
      help.textContent='也可把链接发给好友，在浏览器打开或粘贴到 App。'+
        (shareProvider(origin)==='pinggy'?'首次访问可能需要在提示页确认。':'');
      details.append(heading,input,help);
      panel.replaceChildren(canvas,details);
      panel.hidden=false;
      shownLink=link;
    } catch {
      if (current===generation) clearInvitation();
    }
  }
  let state, timer, epoch=0, visible=false, updating=false;
  const active = phase => phase === 'starting' || phase === 'ready' || phase === 'stopping';
  function draw() {
    const phase = state.phase;
    container.dataset.phase = phase;
    container.hidden = !state.canManage;
    button.textContent = phase === 'ready' ? '关闭分享' : phase === 'starting' ? '取消开启' : phase === 'stopping' ? '正在关闭…' : '开启公网邀请';
    button.disabled = updating || phase === 'stopping';
    copy.hidden = phase !== 'ready' || !shareProvider(state.origin);
    void displayInvitation();
    message.textContent = phase === 'ready' ? '公网邀请已就绪' : phase === 'starting' ? (state.provider==='pinggy'?'正在通过备用线路验证公网邀请…':'正在连接并验证公网地址…') : phase === 'stopping' ? '正在关闭公网邀请…' : phase === 'error' ? state.error : '与异地好友联机';
  }
  async function update(action) {
    const current = ++epoch;
    clearTimeout(timer);
    if (action) { updating = true; button.disabled = true; }
    try {
      const res = await fetch(action ? '/perf/share/' + action : '/perf/share.json', {
        method:action ? 'POST' : 'GET', cache:'no-store', signal:AbortSignal.timeout(6000),
        ...(action ? {headers:{'X-Dust2-Share':state.key}} : {}),
      });
      if (!res.ok) throw Error('无法连接开服程序。');
      const next = await res.json();
      if (current !== epoch) return;
      state = next;
      updating = false;
      draw();
      if (!action && autoRequested) {
        autoRequested=false;
        if (shouldStartSharing(state,true)) return update('start');
      }
    } catch {
      if (current !== epoch) return;
      updating = false;
      clearInvitation();
      if (state?.canManage) {
        button.disabled = false;
        message.textContent = '连接中断，正在重新读取分享状态…';
      }
    } finally {
      if (visible && current === epoch && state?.canManage && !container.closest('[hidden]')) {
        timer = setTimeout(update, state.phase === 'starting' || state.phase === 'stopping' ? 950 : 6500);
      }
    }
  }
  button.onclick = () => {
    autoRequested = false;
    if (state?.canManage && !updating) void update(active(state.phase) ? 'stop' : 'start');
  };
  copy.onclick = async () => {
    if (state?.phase !== 'ready' || !shareProvider(state.origin)) return;
    const url = state.origin + '/';
    try { await navigator.clipboard.writeText(url); message.textContent = '大厅链接已复制'; }
    catch { window.prompt('复制大厅邀请链接', url); }
  };
  return {
    show(context) {
      visible = true;
      if (context) {
        room=context.room;
        mode=context.mode;
        clearInvitation();
        autoRequested=!lobby && context.created === true;
      }
      void update();
    },
    hide() { visible = false; ++epoch; autoRequested=false; updating=false; clearTimeout(timer); clearInvitation(); },
  };
}

