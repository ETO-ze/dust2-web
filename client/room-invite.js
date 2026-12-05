export async function roomInvite({page, base, room, mode, loadStatus = () => fetch('/perf/share.json', {
  cache: 'no-store', signal: AbortSignal.timeout(2500)
})}) {
  const url = new URL(base || page);
  url.searchParams.delete('engine');
  url.searchParams.set('room', room);
  if (/^\/perf\/(quality\/)?play\/de_[a-z0-9_]+\/$/.test(url.pathname)) {
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (loopback) {
      const response = await loadStatus();
      const share = response.ok && (await response.json()).origin;
      if (typeof share !== 'string' || !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(share))
        throw Error('请先在开服电脑上启动「与好友联机」，再复制公网邀请。');
      const host = new URL(share);
      url.protocol = host.protocol;
      url.host = host.host;
      url.port = '';
    }
    url.searchParams.set('join', '1');
    url.searchParams.set('matchMode', mode === 'deathmatch' ? mode : 'defuse');
  }
  return url.href;
}
