// Opened from the user's Start gesture. All samples are shared with the actual game.
export function rangeAudio(){
 const Context=window.AudioContext||window.webkitAudioContext;
 if(!Context)return null;
 const ctx=new Context(),sounds=new Map();
 const assets={shot:'cs2/ak47_01.mp3',enemy:'cs2/ak47_distant.mp3',step:'footstep_concrete_002.ogg'};
 for(const [id,name] of Object.entries(assets))
  fetch(new URL('assets/audio/'+name,document.baseURI)).then(r=>r.ok?r.arrayBuffer():Promise.reject())
   .then(buf=>ctx.decodeAudioData(buf)).then(buf=>{if(ctx.state!=='closed')sounds.set(id,buf);}).catch(()=>{});
 let lastShot=-5,lastHurt=-5,lastCue=-5;
 function play(id,gain,pan=0){
  const buffer=sounds.get(id);if(!buffer||ctx.state!=='running')return;
  const src=ctx.createBufferSource(),volume=ctx.createGain();src.buffer=buffer;volume.gain.value=gain;src.connect(volume);
  const stereo=ctx.createStereoPanner?.();if(stereo){stereo.pan.value=pan;volume.connect(stereo);stereo.connect(ctx.destination);}else volume.connect(ctx.destination);
  src.onended=()=>{src.disconnect();volume.disconnect();stereo?.disconnect();};src.start();
 }
 return {resume(){ctx.resume().catch(()=>{});},pause(){ctx.suspend().catch(()=>{});},reset(){lastShot=lastHurt=lastCue=-5;},
  update(r){
   if(r.lastShot>lastShot){play('shot',.19);lastShot=r.lastShot;}
   if(r.lastHurt>lastHurt){play('enemy',.16);lastHurt=r.lastHurt;}
   if(r.cue&&lastCue!==r.cue.time){lastCue=r.cue.time;play('step',.45,-Math.sin(r.cue.yaw-r.player.yaw));}
  },close(){sounds.clear();ctx.close().catch(()=>{});}};
}
