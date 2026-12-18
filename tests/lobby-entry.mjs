import test from 'node:test';
import assert from 'node:assert/strict';
import {openHostInvite,loadArenaIndex} from '../scripts/maps/mode-ui/lobby-entry.js';

const target='https://guest.example/?room=R0123';
const home='https://cs2.duskrain.cn';
const maps=[{id:'de_train'},{id:'de_anubis'}];
const routes=[{id:'de_train',performanceURL:'/play/de_train/'}];

test('an explicit guest invitation can reach the Android prompt without any map directory request',async()=>{
 const calls=[];
 const options={origin:home,native:{installed:true,request:(name,payload)=>calls.push([name,payload])},
  navigate:()=>assert.fail('the native container needs to confirm guest mode'),confirmHost:()=>assert.fail()};
 await openHostInvite(target,options);
 assert.deepEqual(calls,[['openRoomHost',{url:target}]]);
 await assert.rejects(openHostInvite(target+'&token=abc',options),/HTTPS/);
 assert.equal(calls.length,1);
});
test('a browser respects dismissal and never navigates to an unvalidated address',async()=>{
 const opened=[],prompts=[];
 const setup={origin:home,native:{installed:false},navigate:u=>opened.push(u),confirmHost:h=>{prompts.push(h);return false;}};
 await openHostInvite(target,setup);
 assert.deepEqual(prompts,['guest.example']);assert.deepEqual(opened,[]);
 await openHostInvite(target,{...setup,confirmHost:()=>true});
 await openHostInvite(home+'/?room=XXYY',setup);
 assert.deepEqual(opened,[target,home+'/?room=XXYY']);
});
const pending=signal=>new Promise((resolve,reject)=>{
 if(signal.aborted)reject(signal.reason);
 else signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
});
test('only the catalog and graphics list gate the play form, pictures can time out independently',async()=>{
 const request=new AbortController();
 const fetcher=async(url,{signal})=>url.includes('previews')?pending(signal):
  Response.json({maps:url.includes('catalog')?maps:routes});
 const result=await loadArenaIndex(request.signal,{fetcher,timeout:400,previewTimeout:5000});
 assert.deepEqual(result.maps,[{...maps[0],...routes[0]}]);
 request.abort();
 assert.deepEqual(await result.pictures,{});
});
test('a stalled catalog exits with a retryable timeout, a superseded attempt stays cancelled',async()=>{
 const request=new AbortController(),fetcher=(url,{signal})=>pending(signal);
 await assert.rejects(loadArenaIndex(request.signal,{fetcher,timeout:20}),{name:'TimeoutError'});
 const next=loadArenaIndex(request.signal,{fetcher});
 request.abort();
 await assert.rejects(next,{name:'AbortError'});
 await assert.rejects(loadArenaIndex(new AbortController().signal,{fetcher:async()=>Response.json({maps:[]})}),/地图/);
});
