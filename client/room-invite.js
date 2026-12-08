export async function roomInvite({page, base, room, mode, loadStatus = () => fetch('/perf/share.json', {
  cache: 'no-store', signal: AbortSignal.timeout(2500)
})}) {
  const url = new URL(base || page);
  url.searchParams.delete('engine');
  url.searchParams.set('room', room);
  const game=/^\/perf\/(quality\/)?play\/(de_[a-z0-9_]+)\/$/.exec(url.pathname);
  if (game || url.pathname==='/' && /^de_[a-z0-9_]+$/.test(url.searchParams.get('map')||'')) {
    if(game){url.pathname='/';url.searchParams.set('map',game[2]);url.searchParams.set('mode',game[1]?'quality':'performance');}
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (loopback) {
      const response = await loadStatus();
      const share = response.ok && (await response.json()).origin;
      if (typeof share !== 'string' || !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(share))
        throw Object.assign(Error('在本机房间面板点「开启公网邀请」，就绪后再复制链接。'), {code:'LOCAL_SHARE_REQUIRED'});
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
