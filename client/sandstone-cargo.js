import { CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace } from 'three';

// One local sheet for packing timber, canvas, zinc and the enamel panel.
// Frame, fasteners, stamps and hems are ink on the face, never stacked meshes.
export function makeCargoAtlas(){
  const c=document.createElement('canvas');
  c.width=c.height=1024;
  const g=c.getContext('2d',{alpha:false});
  let seed=401;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const rect=(x,y,w,h,color)=>{g.fillStyle=color;g.fillRect(x,y,w,h);};
  function disc(x,y,r,color){
    g.fillStyle=color;g.beginPath();g.arc(x,y,r,0,2*Math.PI);g.fill();
  }
  function line(x,y,u,v,w,color){
    g.beginPath();g.moveTo(x,y);g.lineTo(u,v);g.lineWidth=w;g.strokeStyle=color;g.stroke();
  }
  function fade(x,y,u,v,...stops){
    const s=g.createLinearGradient(x,y,u,v);
    stops.forEach((col,i)=>s.addColorStop(i/(stops.length-1),col));
    return s;
  }
  function sheet(x,y,h,paint){
    g.save();g.translate(x,y);g.beginPath();g.rect(0,0,512,h);g.clip();
    rect(0,0,512,h,'#635947');paint();g.restore();
  }
  function pin(x,y,r=4){
    disc(x,y+1,r+1,'#443e34');disc(x,y,r,'#8b8c7b');
    disc(x-.5,y-1,r*.73,'#bdb9a0');disc(x+.3,y+.2,r*.4,'#67675e');
  }
  function wood(){
    for(let k=0;k<8;k++){
      const y=k*64;
      rect(0,y,512,63,['#b08e68','#bd9974','#b7936c','#bfa178','#b69673','#ad8a64','#b49371','#c39f78'][k]);
      for(let j=0;j<62;j++){
        const x=rand()*605-136,v=y+rand()*62;
        line(x,v,x+42+rand()*168,v+rand()*3-1.5,.4+rand()*1.8,rand()>.45?'#51392228':'#ffe3b52c');
      }
      rect(0,y,512,2,'#5c4938');rect(0,y+2,512,2,'#efd7ad8c');
    }
    rect(0,0,512,512,fade(0,0,0,512,'#472a1538','#fff6bd09','#321f1645'));
    for(const x of [10,462]){
      rect(x-4,0,49,512,'#392b237a');
      rect(x,0,40,512,fade(x,0,x+40,0,'#cfaf86','#b3936b','#a3835e'));
      rect(x,0,2,512,'#f1ce98');
      for(let y=38;y<500;y+=80)pin(x+20,y);
    }
    for(const y of [12,451]){
      rect(0,y-3,512,55,'#413e3344');
      rect(0,y,512,49,fade(0,y,0,y+49,'#d8b98e','#c3a37b','#ac8860'));
      rect(0,y,512,3,'#efd2a1');
      for(const x of [30,482])pin(x,y+24,5);
    }
  }
  function canvas(bottom){
    rect(0,0,512,bottom+8,'#29282162');
    rect(0,0,512,bottom,fade(0,0,512,0,'#56766e','#849c8c','#607e77','#799588','#4e716c'));
    for(let k=0;k<17;k++){
      const x=rand()*500;
      line(x,0,x-9+18*rand(),bottom,rand()*11,'#233f3c20');
    }
    for(const x of [82,401]){
      rect(x-3,0,26,bottom,'#30494176');rect(x,0,20,bottom,'#c3b995');
      rect(x+3,0,3,bottom,'#ecdfb579');rect(x+15,0,2,bottom,'#8f805eaa');
    }
    rect(0,bottom-15,512,15,'#2e5049ad');
    rect(0,bottom-16,512,2,'#b4c0a5aa');
    for(const x of [32,92,253,411,480])pin(x,bottom-8,4);
  }
  function label(x,y){
    g.save();g.translate(x,y);
    rect(0,0,96,57,'#e3dac4');rect(0,0,10,57,'#c27445');
    for(const u of [27,44]){
      line(u,14,u,40,4,'#354746');line(u,14,u-7,23,4,'#354746');line(u,14,u+7,23,4,'#354746');
    }
    rect(17,42,36,3,'#354746');
    for(let k=59;k<88;k+=4)rect(k,12,rand()*2+1,29,'#454f47');
    g.restore();
  }
  sheet(0,0,512,()=>{wood();canvas(144);label(324,187);});
  sheet(512,0,256,()=>{
    g.save();g.scale(.625,1);canvas(269);g.restore();
    rect(320,0,192,256,'#efe7d4');
    rect(332,12,168,232,'#364647');rect(335,15,162,226,'#efe7d4');
    rect(342,54,148,161,'#a23e30');
    g.textAlign='center';g.textBaseline='middle';g.fillStyle='#35484a';
    g.font='bold 19px Arial';g.fillText('SITE   /   02',416,35);
    g.fillStyle='#fff2d5';g.font='900 162px Arial';g.fillText('B',416,145);
    rect(343,226,145,4,'#35484a');
    for(const x of [340,492])for(const y of [20,236])pin(x,y,2);
  });
  sheet(512,256,256,()=>{
    rect(0,0,512,256,'#e3dac1');rect(13,13,486,230,'#364647');rect(17,17,478,222,'#efe7d4');
    rect(26,26,178,204,'#a23e30');rect(219,45,245,5,'#ad4c35');
    g.textAlign='center';g.textBaseline='middle';g.fillStyle='#fff2d5';
    g.font='900 202px Arial';g.fillText('B',114,137);
    g.fillStyle='#35484a';g.font='bold 35px Arial';g.fillText('SECTEUR',343,94,237);
    g.font='bold 26px Arial';g.fillText('SITE   /   02',343,154);
    rect(221,200,244,4,'#35484a');
    for(const x of [24,487])for(const y of [24,231])pin(x,y,4);
  });
  sheet(0,512,512,wood);
  sheet(512,512,512,()=>{
    rect(0,0,512,512,fade(0,0,512,497,'#a7b0a6','#899992','#acb3a7','#8a968d'));
    for(let i=0;i<210;i++){
      const x=rand()*511,y=rand()*512;
      line(x,y,x+rand()*2,y+rand()*63,.6+rand()*2,i%2?'#56635e20':'#ecdfc525');
    }
    for(const x of [54,139,224,309,394]){
      rect(x,0,18,512,fade(x,0,x+18,0,'#57635c','#a9b1a4','#cad0bb','#8e9c93'));
    }
    for(const y of [8,242,478]){
      rect(0,y-1,512,29,'#3d4a4488');
      rect(0,y,512,24,fade(0,y,0,y+24,'#ccad84','#b69b73','#997c5b'));
      rect(0,y,512,1.6,'#f2d5a4');
      for(const x of [47,161,351,465])pin(x,y+11,3.3);
    }
    for(const x of [7,481])rect(x,0,24,512,fade(x,0,x+24,0,'#554b3b','#ba9b76','#987958'));
    label(69,169);
    for(const x of [392,422])rect(x,35,15,32,'#a56239');
  });
  const atlas=new CanvasTexture(c);
  atlas.name='Freight | timber, canvas, folded zinc';
  atlas.flipY=false;atlas.colorSpace=SRGBColorSpace;atlas.generateMipmaps=true;
  atlas.minFilter=LinearMipmapLinearFilter;atlas.anisotropy=4;
  return atlas;
}

export const cargoGLSL=`
uniform sampler2D drFreight;
vec3 drCargo(vec3 pane,vec2 dx,vec2 dy,vec3 axis,float tag){
  bool shortTile=tag==52.||tag==57.||tag==59.;
  vec2 start=tag==51.?vec2(0.):shortTile?vec2(512.,tag==52.?0.:256.):
             vec2(tag==55.?512.:0.,512.);
  if(tag==59.)start=vec2(832.,0.);
  vec2 size=vec2(tag==59.?176.:tag==52.?304.:496.,shortTile?240.:496.)/1024.;
  vec2 uv=(start+8.)/1024.+vec2(pane.r,1.-pane.g)*size;
  vec3 col=textureGrad(drFreight,uv,dx*size,dy*size).rgb;
  if(tag==57.||tag==59.)return col;
  return col*(.86+.12*axis.z+.21*axis.y);
}
`;
