/** Compare a benchmark, including the exact order of simulated handoffs, to
 * the offline guide. No map loading, network, player IDs or time profiling.
 * Supply --all when the inputs should cover every published test case. */
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const key=(map,seed,mode)=>JSON.stringify([map,seed,mode]);
const fields=['seconds','difficulty','classic','hz','vision','players'];
const check=(condition,message)=>{if(!condition)throw Error(message);};
const distinct=a=>Array.isArray(a)&&a.length>0&&new Set(a).size===a.length;

export function checkReplays(report,runs,all=false){
  const index=new Map(),seen=new Set();
  for(const item of report.replays){
    const id=key(item.map,item.seed,item.mode);
    check(!index.has(id),'Duplicate reference '+id);
    const panels=report.panels.filter(({options:o,group})=>group===item.panel&&
      o.cases.includes(item.mode)&&o.seeds.includes(item.seed));
    check(panels.length===1,'Missing or ambiguous reference options '+id);
    index.set(id,{item,source:panels[0].options});
  }
  const result={checked:0,available:index.size,passes:0,catches:0,uses:0,routeFailures:0};
  check(index.size>0&&runs.length>0,'No scenarios to compare');
  for(const {options:o,maps} of runs){
    check(distinct(o.seeds)&&distinct(o.cases)&&distinct(maps.map(m=>m.id)),'Empty or duplicate inputs');
    for(const {id,signature,rows} of maps){
      check(Object.hasOwn(report.mapSignatures,id)&&report.mapSignatures[id]===signature,'Unexpected map signature '+id);
      check(rows.length===o.seeds.length*o.cases.length,'Incomplete input for '+id);
      for(const r of rows){
        const label=key(id,r.seed,r.scenario),ref=index.get(label);
        check(ref&&o.seeds.includes(r.seed)&&o.cases.includes(r.scenario),'Unexpected scenario '+label);
        check(!seen.has(label),'Duplicate scenario '+label);
        seen.add(label);
        for(const field of fields)check(o[field]===ref.source[field],'Different '+field+' for '+label);
        const {item}=ref;
        check(isDeepStrictEqual(r.timeline,item.events),'Timeline mismatch '+label);
        check(r.liveSeconds===item.seconds&&r.result.routeFailures===item.routeFailures,'Movement or duration mismatch '+label);
        for(const [kind,counter,output] of [['pass','passes','passes'],['catch','catches','catches'],['use','throws','uses']]){
          const n=item.events.filter(e=>e.kind===kind).length;
          check((r.result[counter]??0)===n,'Different '+counter+' for '+label);
          result[output]+=n;
        }
        result.routeFailures+=item.routeFailures;
        result.checked++;
      }
    }
  }
  if(all)check(result.checked===index.size,'Incomplete coverage '+result.checked+'/'+index.size);
  return result;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const args=process.argv.slice(2);
  const [report,...runs]=args.filter(a=>a!=='--all');
  if(!runs.length)throw Error('usage: node scripts/bots/check-replays.mjs [--all] relay-validation.json run.json [...]');
  const read=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  console.log(JSON.stringify(checkReplays(read(report),runs.map(read),args.includes('--all'))));
}
