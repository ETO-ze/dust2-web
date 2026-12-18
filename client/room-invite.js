import {shareProvider} from '../shared/share-endpoints.js';
export async function roomInvite({page, base, room, mode, loadStatus = () => fetch('/perf/share.json', {
  cache: 'no-store', signal: AbortSignal.timeout(2500)
})}) {
  const url = new URL(base || page);
  // Never share engine flags, nicknames, UI preferences, credentials or fragments.
  const map=url.searchParams.get('map'),graphics=url.searchParams.get('mode');
  url.username='';url.password='';url.search='';url.hash='';
  const game=/^\/perf\/(quality\/)?play\/(de_[a-z0-9_]+)\/$/.exec(url.pathname);
  if (game || url.pathname==='/' && /^de_[a-z0-9_]+$/.test(map||'')) {
    if(game){url.pathname='/';url.searchParams.set('map',game[2]);url.searchParams.set('mode',game[1]?'quality':'performance');}
    else{
      url.searchParams.set('map',map);
      url.searchParams.set('mode',graphics==='quality'?'quality':'performance');
    }
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (loopback) {
      const response = await loadStatus();
      const share = response.ok && (await response.json()).origin;
      if (!shareProvider(share))
        throw Object.assign(Error('在本机房间面板点「开启公网邀请」，就绪后再复制链接。'), {code:'LOCAL_SHARE_REQUIRED'});
      const host = new URL(share);
      url.protocol = host.protocol;
      url.host = host.host;
      url.port = '';
    }
    url.searchParams.set('room', room);
    url.searchParams.set('join', '1');
    url.searchParams.set('matchMode', mode === 'deathmatch' ? mode : 'defuse');
  }else url.searchParams.set('room', room);
  return url.href;
}
