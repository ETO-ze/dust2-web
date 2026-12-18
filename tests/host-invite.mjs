import test from 'node:test';
import assert from 'node:assert/strict';
import {readHostInvite} from '../shared/host-invite.js';
import {roomInvite} from '../client/room-invite.js';
import {readEntry,engineURL} from '../scripts/maps/mode-ui/portal-state.js';
import {PERFORMANCE_MAPS} from '../shared/performance-map-pool.js';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

const origin='https://cs2.duskrain.cn';
const valid=[],invalid=[
 'javascript:alert(0)','file:///game','http://local.test/','https://site.example:0/',
 'https://cs2.duskrain.cn@evil.example/','https://game.example/#user',
 'https://game.example/?token=1','https://game.example/?room=AB12&room=CD34',
 'https://127.0.0.1/','https://localhost/','https://game.local/','https://a.localhost/',
 'https://game.example/%2e%2e/','https://game.example/../','https://game.example/other',
 'https://game.example/?room=BAD','https://game.example/?room=ABCD&mode=ftp',
 'https://game.example/?join=1','https://game.example/?map=de_invalid','https://game.example/?room=AB%31C',
 'https://game.example/?room=ABCD&matchMode=other','https://game.example/?room=ABCD&join=0',
 'https://game.example\\@evil.test/','https://a.test:99999/','https://game.test/?room='+'A'.repeat(515)
];
for(const {id} of PERFORMANCE_MAPS)for(const mode of ['quality','performance'])for(const game of ['defuse','deathmatch']){
 const page=engineURL('http://localhost:33440',id,mode);
 const url=await roomInvite({page:page.href,room:'AB1234',mode:game,loadStatus:async()=>({ok:true,json:()=>({origin:'https://desk-server.trycloudflare.com'})})});
 valid.push({url,id,mode,game});
}
test('all 36 map, graphics and match combinations survive PC invite to mobile, without a socket override',()=>{
 for(const {url,id,mode,game} of valid){
  const invite=readHostInvite(url,origin),entry=readEntry(new URL(invite.url));
  assert.equal(invite.sameOrigin,false);assert.equal(invite.host,'desk-server.trycloudflare.com');
  assert.equal(entry.map,id);assert.equal(entry.mode,mode);assert.equal(entry.match,game);
  assert.equal(entry.code,'AB1234');assert.equal(entry.autoJoin,true);
 }
 const official=readHostInvite(origin+'/?room=abcD',origin);
 assert.equal(official.sameOrigin,true);assert.equal(official.code,'ABCD');
 assert.equal(readHostInvite('https://room.example:8443/',origin).host,'room.example:8443');
 assert.equal(readEntry(new URL(official.url)).autoJoin,false);
});
test('invite parsing refuses unsafe schemes, hidden authorities, credentials and ambiguous modes',()=>{
 for(const bad of invalid)assert.throws(()=>readHostInvite(bad,origin),/HTTPS/);
});
test('Android validates the same corpus and reserves incoming intents for the first-party lobby',t=>{
 const javac=spawnSync('javac',['-version'],{windowsHide:true});
 if(javac.error?.code==='ENOENT')return t.skip('No installed JDK');
 const output=mkdtempSync(join(tmpdir(),'dusk-invites-'));
 try{
  const file=join(output,'Check.java');
  writeFileSync(file,[
   'package cn.duskrain.dustii;class Check{public static void main(String[] args){',
   'for(String s:args){RoomTarget a=RoomTarget.parse(s,false);System.out.println((a==null?"reject":a.url)+" "+(RoomTarget.parse(s,true)!=null));}}}'
  ].join('\n'));
  const compile=spawnSync('javac',['-d',output,'android/app/src/main/java/cn/duskrain/dustii/RoomTarget.java',file],{windowsHide:true,encoding:'utf8'});
  assert.equal(compile.status,0,compile.stderr);
  const values=[...valid.map(v=>v.url),origin+'/?room=abcd',origin+'/?map=de_nuke&room=CCDD&matchMode=deathmatch',...invalid];
  const run=spawnSync('java',['-cp',output,'cn.duskrain.dustii.Check',...values],{windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.deepEqual(run.stdout.trim().split(/\r?\n/),values.map(s=>invalid.includes(s)?'reject false':readHostInvite(s,origin).url+' '+s.startsWith(origin+'/')));
 }finally{rmSync(output,{recursive:true,force:true});}
});

test('room links omit the sender’s UI flags, fragments and private parameters, even on an explicit port',async()=>{
 const page='https://friends.example:8443/perf/quality/play/de_train/?engine=1&debug=1&who=local#private';
 const url=await roomInvite({page,room:'ABCDE',mode:'defuse'});
 const target=readHostInvite(url,origin);
 assert.equal(target.host,'friends.example:8443');
 assert.equal(target.map,'de_train');assert.equal(target.code,'ABCDE');
 assert.equal(target.mode,'quality');assert.equal(target.match,'defuse');
 assert.equal(url,target.url);
 const portal=await roomInvite({page:'https://friends.example/?map=de_nuke&mode=quality&tab=equipment#me',room:'ABCDE'});
 assert.equal(readHostInvite(portal,origin).map,'de_nuke');
});
test('the Android share sheet accepts one unambiguous room link and never arbitrary text, lobby roots or a second link',t=>{
 const compiler=spawnSync('javac',['-version'],{windowsHide:true});
 if(compiler.error?.code==='ENOENT')return t.skip('No installed JDK');
 const out=mkdtempSync(join(tmpdir(),'dusk-shared-url-'));
 try{
  const file=join(out,'Shared.java');
  writeFileSync(file,[
   'package cn.duskrain.dustii;class Shared{public static void main(String[] args){',
   'String test="http://127.0.0.1:33446/";',
   'if(!test.equals(RoomTarget.debugOrigin(true,true,33446,null)))throw new Error("test port");',
   'if(!test.equals(RoomTarget.debugOrigin(true,true,0,test)))throw new Error("legacy test");',
   'if(RoomTarget.debugOrigin(false,true,33446,test)!=null || RoomTarget.debugOrigin(true,false,33446,test)!=null)throw new Error("share or release");',
   'if(RoomTarget.debugOrigin(true,true,0,"http://127.0.0.1:70000/")!=null || RoomTarget.debugOrigin(true,true,0,"http://other:123/")!=null)throw new Error("invalid origin");',
   'for(String s:args){RoomTarget a=RoomTarget.fromSharedText(s);System.out.println(a==null?"reject":a.url);}}}'
  ].join('\n'));
  const compile=spawnSync('javac',['-d',out,'android/app/src/main/java/cn/duskrain/dustii/RoomTarget.java',file],{windowsHide:true,encoding:'utf8'});
  assert.equal(compile.status,0,compile.stderr);
  const link=valid[0].url;
  const bad=[...invalid,'hello',origin,origin+'/',link+'\n'+link,'Join '+link,'javascript:hello\n'+link];
  const run=spawnSync('java',['-cp',out,'cn.duskrain.dustii.Shared',link,' '+link+'\n',origin+'/?room=wxyz',...bad],{windowsHide:true,encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  assert.deepEqual(run.stdout.trim().split(/\r?\n/),[link,link,origin+'/?room=WXYZ',...bad.map(()=>'reject')]);
 }finally{rmSync(out,{recursive:true,force:true});}
});
