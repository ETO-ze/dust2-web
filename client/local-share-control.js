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
  let state, timer, epoch=0, visible=false, updating=false;
  const active = phase => phase === 'starting' || phase === 'ready' || phase === 'stopping';
  function draw() {
    const phase = state.phase;
    container.dataset.phase = phase;
    container.hidden = !state.canManage;
    button.textContent = phase === 'ready' ? '关闭分享' : phase === 'starting' ? '取消开启' : phase === 'stopping' ? '正在关闭…' : '开启公网邀请';
    button.disabled = updating || phase === 'stopping';
    copy.hidden = phase !== 'ready';
    message.textContent = phase === 'ready' ? '公网邀请已就绪' : phase === 'starting' ? '正在连接并验证公网地址…' : phase === 'stopping' ? '正在关闭公网邀请…' : phase === 'error' ? state.error : '与异地好友联机';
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
    } catch {
      if (current !== epoch) return;
      updating = false;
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
    if (state?.canManage && !updating) void update(active(state.phase) ? 'stop' : 'start');
  };
  copy.onclick = async () => {
    if (state?.phase !== 'ready' || !state.origin) return;
    const url = state.origin + '/';
    try { await navigator.clipboard.writeText(url); message.textContent = '大厅链接已复制'; }
    catch { window.prompt('复制大厅邀请链接', url); }
  };
  return {
    show() { visible = true; void update(); },
    hide() { visible = false; ++epoch; updating=false; clearTimeout(timer); },
  };
}

