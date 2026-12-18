import assert from 'node:assert/strict';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {initialize,launchBrowser,staticServer} from './review-atelier.mjs';

// The inspection page is served only on loopback, with the same map loader
// and material hooks used by the normal camera audit. Nothing enters the game.
export async function withAtelier(source,ids,{width=1280,compact=false,actors=false,baking=false,repairs=true,allCells=false,antialias=true,markings=false}={},visit) {
  const browser=await launchBrowser();
  const server=staticServer(path.resolve(source),ids,{actors});
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const page=await browser.newPage({viewport:{width,height:width*9/16}});
    const errors=[];
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,680));});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url());});
    await page.goto('http://127.0.0.1:'+server.address().port+'/');
    await page.evaluate(initialize,{width,compact,inspect:true,baking,repairs,allCells,antialias});
    try {
      for (const id of ids) {
        await page.evaluate(name=>window.loadPreview(name),id);
        if(markings){
          const {sourceSha256,files}=JSON.parse(await readFile(path.join(source,id,'render-manifest.json'),'utf8'));
          const hash=file=>files.find(f=>f.path===file).sha256;
          await page.evaluate(async({map,render,geometry})=>{
            const {THREE,group}=window.mapReview;
            const {createFlatSiteMarkings,replaceOriginalFloorPaint}=await import('/client/flat-site-markings.js');
            const ink=await createFlatSiteMarkings(map,new THREE.LoadingManager());
            if(!ink)throw Error('Missing site markings for '+map.id);
            replaceOriginalFloorPaint(group.children[0],map,render,geometry);
            group.add(ink);
            ink.updateWorldMatrix(true,false);
          },{map:{id,sourceSha256},render:hash('map.gltf'),geometry:hash('map.bin')});
        }
        await visit(page,id);
        assert.deepEqual(errors.slice(0,3),[]);
      }
    } finally {
      await page.evaluate(()=>window.closePreview());
    }
  } finally {
    server.close();
    server.closeAllConnections();
    await browser.close();
  }
}
