import fs from 'node:fs';
import {brotliCompressSync,constants} from 'node:zlib';
import {PERFORMANCE_MAPS} from '../../shared/performance-map-pool.js';

// Ship only historical review footage. Live NAV goals and the bot's fitted parameters stay server-side.
export function teamReviewAssets(){
  return {name:'team-review-assets',generateBundle(){
    for(const {id} of PERFORMANCE_MAPS){
      const src=new URL('../../server/data/team-rounds/'+id+'.json',import.meta.url);
      if(!fs.existsSync(src))continue;
      const {rounds}=JSON.parse(fs.readFileSync(src,'utf8'));
      const publicRounds=rounds.map(({number,side,site,source,url,firstTick,tickRate,duration,events,tracks})=>({
        number,side,site,source,url,firstTick,tickRate,duration,events,
        tracks:Object.fromEntries(Object.entries(tracks).map(([name,track])=>[name,track.map(f=>f.slice(0,8))]))
      }));
      const name='assets/training-rounds/'+id+'.json',raw=JSON.stringify({map:id,rounds:publicRounds});
      this.emitFile({type:'asset',fileName:name,source:raw});
      this.emitFile({type:'asset',fileName:name+'.br',source:brotliCompressSync(raw,{params:{[constants.BROTLI_PARAM_QUALITY]:5}})});
    }
  }};
}
