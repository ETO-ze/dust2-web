import fs from 'node:fs';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {rasterCamera,CAMERA_WIDTH as W,CAMERA_HEIGHT as H,CAMERA_PALETTE} from '../../server/bot-camera.js';

// PPM is converted to PNG by the trainer. No screenshot or input device access.
const target=path.resolve(process.argv[2]), examples=Number(process.argv[3]||1400);
fs.mkdirSync(target,{recursive:true});
for(const split of ['train','val','test']){
  let seed={train:14321,val:62119,test:78693}[split];
  const random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
  const count=split==='train'?examples:Math.max(150,Math.floor(examples/6));
  const records=[],bytes=Buffer.alloc(count*W*H);
  for(let i=0;i<count;i++){
    const bodies=[];
    const population=random()<.07?0:1+Math.floor(random()*5);
    for(let j=0;j<population;j++){
      const height=Math.exp(Math.log(2.1)+random()*Math.log(70));
      const width=Math.max(1.65,height*(random()<.25?.51:.32));
      const chance=random(),parts=chance<.62?[1,1,1]:chance<.75?[1,1,0]:chance<.85?[1,0,0]:chance<.94?[0,1,1]:[0,1,0];
      bodies.push({id:j,team:random()<.5?'CT':'T',depth:105/height,height,width,
        cx:random()*(W+width*.35)-width*.175,cy:random()*(H+height*.32)-height*.16,parts});
    }
    const {pixels,boxes}=rasterCamera(bodies);
    bytes.set(pixels,i*W*H);
    records.push(boxes.map(b=>[b.body.team==='CT'?0:1,b.x1,b.y1,b.x2,b.y2]));
  }
  fs.writeFileSync(path.join(target,split+'.deflate'),deflateSync(bytes));
  fs.writeFileSync(path.join(target,split+'.json'),JSON.stringify(records));
}
fs.writeFileSync(path.join(target,'camera.json'),JSON.stringify({width:W,height:H,palette:CAMERA_PALETTE}));
