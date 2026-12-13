import {CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace} from 'three';

// Three original facade panels and one seamless crate tile in a 512² atlas.
export function makeFacadeAtlas() {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=512;
  const g=canvas.getContext('2d',{alpha:false});
  const box=(x,y,w,h,color)=>{ g.fillStyle=color; g.fillRect(x,y,w,h); };
  function panel(x,y,type) {
    g.save();
    g.translate(x,y);
    box(0,0,256,256,'#595953');
    box(10,10,236,236,'#85857a');
    box(12,13,232,230,'#c8bba3');
    box(16,18,224,220,'#8c8577');
    box(19,20,218,213,'#3c484a');
    box(21,22,214,209,'#596769');
    function glass(l,t,w,h,shift) {
      const sky=g.createLinearGradient(l,t,l+w*.18,t+h);
      sky.addColorStop(0,'#53626a');
      sky.addColorStop(.16,'#849898');
      sky.addColorStop(.64,'#637b80');
      sky.addColorStop(1,'#42555c');
      box(l,t,w,h,sky);
      g.save();
      g.beginPath(); g.rect(l,t,w,h); g.clip();
      g.translate(shift,0);
      g.fillStyle='rgba(211,228,223,.094)';
      g.beginPath();g.moveTo(-32,0);g.lineTo(128,0);g.lineTo(10,256);g.lineTo(-80,256);g.fill();
      g.fillStyle='rgba(27,42,48,.18)';
      g.beginPath();g.moveTo(-64,142);g.lineTo(320,76);g.lineTo(320,256);g.lineTo(-64,256);g.fill();
      g.restore();
      box(l,t,w,5,'#3d494a');box(l,t,3,h,'#414f50');
      box(l,t+h-2,w,2,'#91a09c');
    }
    function shutter(l,t,w,h) {
      box(l,t,w,h,'#3d4d4b');
      for(let r=t+3;r<t+h-7;r+=12) {
        box(l+4,r,w-8,10,'#61716b');
        box(l+4,r,w-8,2,'#8d9990');
        box(l+4,r+8,w-8,2,'#52605c');
      }
    }
    if(type===1) {
      glass(26,26,204,45,0);
      glass(26,77,99,143,0);glass(131,77,99,143,6);
      box(25,72,206,3,'#bdb39e');box(126,77,3,145,'#bdb39e');
      box(115,150,3,11,'#b4af9d');box(136,150,3,11,'#b4af9d');
    } else if(type===2) {
      // The head rail can shrink to two screen pixels at the far end of a courtyard.
      // Grade its bevel into the shadow so the bright lip never aliases against black.
      const rail=g.createLinearGradient(0,11,0,26);
      rail.addColorStop(0,'#a29a89');rail.addColorStop(.38,'#938f80');
      rail.addColorStop(.78,'#606b65');rail.addColorStop(1,'#596769');
      box(17,11,222,15,rail);
      shutter(26,26,99,201);shutter(131,26,99,201);
      box(126,24,3,203,'#8c9584');
    } else {
      glass(26,26,98,201,0);glass(132,26,98,201,4);
      box(126,24,3,203,'#a69e8d');
      box(26,84,204,6,'#485657');box(26,85,204,2,'#9b9e92');
    }
    box(12,233,232,5,'#ddd1b8');box(12,238,232,4,'#a49682');
    g.restore();
  }
  panel(0,0,0);panel(256,0,1);panel(0,256,2);
  g.save();g.translate(256,256);g.beginPath();g.rect(0,0,256,256);g.clip();
  let seed=912;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  for(let i=0;i<4;i++){
    const y=i*64;
    box(0,y,256,64,['#a78967','#ac8764','#9b7c60','#ae906f'][i]);
    for(let s=0;s<105;s++){
      const x=rand()*256,v=y+rand()*58+3,len=6+rand()*128;
      const color=rand()<.5?'#4e382122':'#ffedd220';
      const width=.7+rand()*1.6;
      box(x,v,len,width,color);box(x-256,v,len,width,color);
    }
    box(0,y,256,3,'#543d2d');box(0,y+3,256,2,'#d1b08b');
    box(0,y+61,256,3,'#866648');
  }
  g.restore();
  const atlas=new CanvasTexture(canvas);
  atlas.name='Sandstone · glazed frames and louvres';
  atlas.colorSpace=SRGBColorSpace;
  atlas.minFilter=LinearMipmapLinearFilter;
  atlas.anisotropy=4;
  atlas.flipY=false;
  return atlas;
}
