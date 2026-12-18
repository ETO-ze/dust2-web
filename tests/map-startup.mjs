import test from 'node:test';
import assert from 'node:assert/strict';
import {requestMapConfig} from '../client/map-startup.js';

const busy=seconds=>new Response('',{status:503,headers:{'Retry-After':String(seconds)}});
test('a recent map exit can be followed by a new game without refreshing',async()=>{
  const events=[],results=[busy(15),busy(1),Response.json({mapId:'de_train'})];
  const data=await requestMapConfig('private-map.json',{
    request:(url,init)=>{assert.equal(url,'private-map.json');assert.deepEqual(init,{cache:'no-store'});return results.shift();},
    onWait:s=>events.push(s),wait:ms=>events.push(ms)
  });
  assert.equal(data.mapId,'de_train');
  assert.deepEqual(events,[15,15000,0,1,1000,0]);
});
test('active capacity, bad server headers and unrelated failures do not loop',async()=>{
  for(const response of [busy(0),busy('later'),busy(1.5),busy(16),new Response('',{status:503}),new Response('',{status:403,headers:{'Retry-After':'1'}})]){
    let calls=0;
    await assert.rejects(requestMapConfig('config',{request:()=>{calls++;return response;},wait:()=>assert.fail()}),/繁忙|403/);
    assert.equal(calls,1);
  }
  for(const [delay,total] of [[1,3],[8,16],[15,15]]){
    let elapsed=0;
    await assert.rejects(requestMapConfig('config',{request:()=>busy(delay),wait:n=>{elapsed+=n;}}),/繁忙/);
    assert.equal(elapsed,total*1000);
  }
});
