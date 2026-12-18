import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {requestShareStop, serve, shareActivity} from '../scripts/share-game.mjs';

const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
function localOrigin(request, port) {
  if (!loopback.has(request.socket.remoteAddress)) return null;
  const name = request.headers.host?.toLowerCase();
  if (!['127.0.0.1', 'localhost', '[::1]'].some(host => name === host + ':' + port || (port === 80 && name === host))) return null;
  if (Object.keys(request.headers).some(k => k === 'forwarded' || k === 'via' || k.startsWith('x-forwarded-') || k.startsWith('cf-'))) return null;
  return 'http://' + name;
}

// The UI, CLI and status reader share one connector lock per gateway port.
export function localShareRoutes(root, {run=serve, inspect=shareActivity, stop=requestShareStop, autoShare=process.env.DUSK_AUTO_SHARE==='1'} = {}) {
  const key = randomUUID();
  let job, error = '';
  function launch(port) {
    if (job) return;
    error = '';
    const controller = new AbortController();
    job = controller;
    const attempt = () => run(root, port, controller.signal);
    Promise.resolve().then(attempt).catch(async e => {
      if (e.code !== 'TUNNEL_START_TRANSIENT' || controller.signal.aborted) throw e;
      await delay(1200, undefined, {signal:controller.signal});
      if (!controller.signal.aborted) await attempt();
    }).catch(e => {
      if (!controller.signal.aborted) error = e.message || '公网连接失败，请重试。';
    }).finally(() => { if (job === controller) job = null; });
  }
  async function status(port) {
    const state = await inspect(root, port);
    if (job?.signal.aborted) return {phase:'stopping', origin:null};
    if (state.phase !== 'off') return state;
    if (job) return {phase:'starting', origin:null};
    return error ? {phase:'error', origin:null, error} : state;
  }
  const reply = (res, code, data) => res.writeHead(code, {
    'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin',
  }).end(JSON.stringify(data));
  return {
    shutdown() { job?.abort(); },
    async handle(req, res, path, port) {
      const read = path === '/perf/share.json';
      if (!read && path !== '/perf/share/start' && path !== '/perf/share/stop') return false;
      const local = localOrigin(req, port);
      if (read) {
        if (!['GET', 'HEAD'].includes(req.method)) reply(res, 405, {error:'Method not allowed'});
        else if (!local || req.headers['sec-fetch-site'] === 'cross-site' || (req.headers.origin && req.headers.origin !== local)) reply(res, 200, {origin:null});
        else reply(res, 200, {...await status(port), canManage:true, autoShare, key});
        return true;
      }
      if (!local || req.headers.origin !== local || req.headers['x-dust2-share'] !== key ||
          (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
        reply(res, 403, {error:'仅开服电脑的本地页面可以管理分享。'}); return true;
      }
      if (req.method !== 'POST') { reply(res, 405, {error:'Method not allowed'}); return true; }
      const state = await status(port);
      if (path.endsWith('/start')) {
        if (state.phase === 'off' || state.phase === 'error') launch(port);
      } else {
        error = '';
        if (job) job.abort();
        else if (state.phase !== 'off' && state.phase !== 'error') await stop(root, port);
      }
      reply(res, 200, {...await status(port), canManage:true, autoShare, key});
      return true;
    },
  };
}

