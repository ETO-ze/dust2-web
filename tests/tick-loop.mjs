import test from 'node:test';
import assert from 'node:assert/strict';
import {startTickLoop} from '../server/tick-loop.js';
import {ServerPerformance} from '../server/performance-metrics.js';

function virtual(quantum,work=0){
 let now=0,queued=null,at=0,calls=[];
 const schedule=(callback,ms)=>{
   assert.ok(ms>=1&&Number.isInteger(ms));assert.equal(queued,null);
   at=now+Math.ceil(ms/quantum)*quantum;queued=callback;
   return callback;
 };
 const stop=startTickLoop(30,(start,delay,skipped)=>{
   calls.push({start,delay,skipped});
   now+=work;
 },{now:()=>now,schedule,cancel:id=>{assert.equal(id,queued);queued=null;}});
 const next=(pause=0)=>{
   assert.ok(queued);
   const f=queued;
   queued=null;now=at+pause;f();
 };
 return {next,calls,stop,pending:()=>!!queued};
}

test('a coarse clock still advances exactly one second of motion in thirty ticks without drift',()=>{
 for(const quantum of [1,4,10,15.625]){
   const c=virtual(quantum,4.5);
   for(let i=0;i<1800;i++)c.next();
   assert.equal(c.calls.length,1800);
   const last=c.calls.at(-1);
   assert.ok(last.start>=60000-.01&&last.start<60000+quantum+1,JSON.stringify(last));
   assert.ok(c.calls.every(row=>row.skipped===0&&row.delay<quantum+1));
   c.stop();c.stop();assert.equal(c.pending(),false);
 }
});

test('a suspended process sheds missed deadlines instead of fast forwarding the game in a burst',()=>{
 const c=virtual(1);
 c.next();c.next(8000);
 assert.equal(c.calls.length,2);
 assert.ok(c.calls[1].skipped>=239);
 c.next();
 assert.ok(c.calls[2].start-c.calls[1].start>=32);
 assert.ok(c.calls[2].delay<2);
 c.stop();
});

test('health measures actual tick frequency over the bounded rolling window and records discarded time',()=>{
 const stats=new ServerPerformance(4);
 assert.equal(stats.snapshot().actualTickRate,null);
 for(let i=0;i<4;i++)stats.record(3,0,i*50);
 assert.equal(stats.snapshot().actualTickRate,20);
 stats.record(6,750,950,22);
 for(let i=1;i<=4;i++)stats.record(5,3,950+i*1000/30);
 const view=stats.snapshot();
 assert.equal(view.actualTickRate,30);assert.equal(view.windowSamples,4);
 assert.equal(view.skippedTicks,22);assert.equal(view.totalTicks,9);
 assert.equal(view.lateTicks,1);assert.equal(view.maxSchedulingDelayMs,750);
});
