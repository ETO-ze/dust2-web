import test from 'node:test';
import assert from 'node:assert/strict';
import {shouldStartSharing} from '../client/local-share-control.js';
import {shareProvider} from '../shared/share-endpoints.js';
import {roomInvite} from '../client/room-invite.js';
import {invitationGrid} from '../client/room-qr.js';
import {readHostInvite} from '../shared/host-invite.js';
import {allowedGamePath} from '../scripts/relay-ingress.mjs';
import {providerOrder,probeMap} from '../scripts/share-game.mjs';

test('manual invitations use verified backup on throttling and honor opt-out',()=>{
  assert.deepEqual(providerOrder({fallback:true}),['cloudflare','pinggy']);
  assert.deepEqual(providerOrder({fallback:true,limited:true}),['pinggy']);
  assert.deepEqual(providerOrder({fallback:true,preferred:'pinggy'}),['pinggy']);
  assert.deepEqual(providerOrder({fallback:false,limited:true}),['cloudflare']);
});
test('public WebSocket verification stays on the active large map',()=>{
  const catalog={maps:['de_dust2','de_train'].map(id=>({id,performanceURL:'/perf/play/'+id+'/'}))};
  assert.equal(probeMap({workers:[{id:'de_dust2',active:false},{id:'de_train',active:true}]},catalog),'de_train');
  assert.equal(probeMap({workers:[{id:'de_train'}]},catalog),'de_train');
  assert.equal(probeMap({workers:[{id:'de_lab',active:true}]},catalog),'de_dust2');
  assert.equal(probeMap({workers:[]},catalog),'de_dust2');
});

test('only initial creation by an opted-in local owner can request automatic share',()=>{
 const state={key:'test',canManage:true,autoShare:true,phase:'off'};
 assert(shouldStartSharing(state,true));
 for(const overrides of [{key:''},{canManage:false},{autoShare:false},{phase:'starting'},{phase:'ready'},{phase:'stopping'}])
  assert.equal(shouldStartSharing({...state,...overrides},true),false);
 for(const value of [undefined,false,'yes'])assert.equal(shouldStartSharing(state,value),false);
});
test('lobby and phone accept the exact same scoped public link, rendered with a four-cell quiet zone',async()=>{
 for(const suffix of ['free.pinggy.net','run.pinggy-free.link','trycloudflare.com']){
  const origin='https://acme-7.'+suffix;
  assert(shareProvider(origin));
  assert.equal(shareProvider(origin+'.invalid'),null);
  const link=await roomInvite({page:'http://localhost:33448/perf/play/de_cache/?engine=1&name=A#debug',room:'L2K8',mode:'deathmatch',
   loadStatus:async()=>Response.json({origin})});
  assert.equal(link,origin+'/?map=de_cache&mode=performance&room=L2K8&join=1&matchMode=deathmatch');
  assert.equal(readHostInvite(link,'https://local.example').url,link);
  const q=invitationGrid(link);
  assert(q.width>28&&q.width<100&&q.dark(4,4));
  for(let x=0;x<q.width;x++)for(let y=0;y<q.width;y++)
   if(x<4||y<4||x>=q.width-4||y>=q.width-4)assert(!q.dark(x,y));
 }
});
test('public room ingress is distinct from the loopback control surface',()=>{
 for(const path of ['/perf/share.json','/perf/share/start','/perf/share/stop','/perf/play/../share.json','/perf/maps/%2e%2e/share.json','/perf/maps/%252e%252e/share.json']){
  assert(!allowedGamePath('GET',path));assert(!allowedGamePath('POST',path));assert(!allowedGamePath('GET',path,true));
 }
 assert(allowedGamePath('GET','/perf/play/de_cache/ws',true));
 assert(allowedGamePath('POST','/perf/room-route'));
 assert(allowedGamePath('GET','/perf/mode-previews/de_cache-film1-cover.webp'));
 assert(!allowedGamePath('POST','/perf/room-route?query=1'));
});
