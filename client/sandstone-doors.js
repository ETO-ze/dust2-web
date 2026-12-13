import {CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace} from 'three';

// A pair of hand-drawn elevations in the same atlas. Their coordinates run
// from the hinge to the closing edge, independent of the opening's rotation.
export function makeGateAtlas() {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=1024;
  const g=canvas.getContext('2d',{alpha:false});
  let seed=97339;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const box=(x,y,w,h,fill)=>{g.fillStyle=fill;g.fillRect(x,y,w,h);};
  const ramp=(x,y,u,v,...colors)=>{
    const grad=g.createLinearGradient(x,y,u,v);
    colors.forEach((c,i)=>grad.addColorStop(i/(colors.length-1),c));
    return grad;
  };
  function disc(x,y,r,fill) {
    g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.fillStyle=fill;g.fill();
  }
  function stud(x,y,r=5) {
    disc(x+1,y+2,r+1,'#202425');
    disc(x,y,r,ramp(x,y-r,x+1,y+r,'#d6b382','#886b49','#493f34'));
    disc(x-1,y-r*.5,r*.28,'#e3c291');
  }
  function plank(x,w,i) {
    g.save();g.beginPath();g.rect(x,0,w,1024);g.clip();
    const c=['#937157','#866148','#997954','#805f48','#8a7058','#997358','#92735b'][i];
    box(x,0,w,1024,c);
    // Bands, split fibres and cathedral grain turn around occasional knots.
    const kx=x+w*(.22+random()*.53),ky=130+random()*730;
    for(let j=0;j<380;j++){
      const u=x+random()*w,y=random()*1240-216,h=30+random()*380;
      const bow=(random()-.5)*5;
      g.beginPath();
      for(let t=0;t<=8;t++){
        const v=y+h*t/8,dx=u-kx,dy=(v-ky)*.47;
        const knot=Math.sign(dx)*10*Math.exp(-(dx*dx+dy*dy)/225);
        const px=u+bow*t/8+Math.sin(v*.014+i)*1.14+Math.sin(v*.045+u*.09)*.7+knot;
        if(t===0) g.moveTo(px,v);else g.lineTo(px,v);
      }
      g.lineWidth=j<38?3+random()*5:.48+random()*1.3;
      g.strokeStyle=random()<.55?'rgba(47,28,18,.12)':'rgba(255,221,168,.115)';
      g.stroke();
    }
    for(let r=12;r>=2;r-=2.4){
      g.beginPath();g.ellipse(kx,ky,r*.66,r*1.7,.07,0,Math.PI*2);
      g.strokeStyle='rgba(59,35,18,.34)';g.lineWidth=1.3;g.stroke();
    }
    box(x,0,w,1024,ramp(x,0,x+w,0,'#20150e5c','#fff3ce0e','#ffffff00','#21171220'));
    box(x,0,4,1024,'#3a291e');box(x+4,0,2,1024,'#c8a67b');
    box(x+w-2,0,2,1024,'#4c392b');
    for(let j=0;j<28;j++)box(x+(j%2?4:w-3),random()*1010,random()*3,random()*25,'#c2a1808a');
    g.restore();
  }
  function band(y,length) {
    // Long tapered straps with a narrow rolled edge and recessed diamonds.
    const strap=new Path2D();
    strap.moveTo(4,y-28);
    for(const [x,d] of [[58,-28],[72,-18],[length-49,-14],[length-34,-21],
      [length,0],[length-34,21],[length-49,14],[72,18],[58,28],[4,28]])strap.lineTo(x,y+d);
    strap.closePath();
    g.save();g.translate(0,6);g.fillStyle='#261b15a6';g.fill(strap);g.restore();
    g.fillStyle=ramp(0,y-23,0,y+24,'#424444','#666960','#465050','#323738');g.fill(strap);
    g.strokeStyle='#282725';g.lineWidth=2;g.stroke(strap);
    g.save();g.clip(strap);
    box(2,y-13,length,2,'#a79e82');box(2,y+11,length,2,'#2f3233');
    for(let j=0;j<125;j++)box(random()*length,y-16+random()*32,1+random()*6,1,'#c3aa752e');
    g.restore();
    for(let x=86;x<length-60;x+=86)stud(x,y);
    stud(length-32,y,6);
    box(6,y-32,41,65,'#393e3e');box(9,y-30,34,60,'#555851');
    box(9,y-30,4,60,'#818074');box(37,y-30,5,60,'#333939');
    stud(26,y-17,4);stud(26,y+17,4);
  }
  for(let side=0;side<2;side++){
    g.save();g.translate(side*512,0);
    g.beginPath();g.rect(0,0,512,1024);g.clip();
    box(0,0,512,1024,'#604632');
    const borders=[26,89,152,212,285,351,423,487];
    for(let i=0;i<7;i++)plank(borders[i],borders[i+1]-borders[i],(i+side*3)%7);
    box(0,0,512,190,ramp(0,0,0,190,'#241d1a9e','#2b1b0f00'));
    box(0,800,512,224,ramp(0,800,0,1024,'#34231000','#39271a1f','#36261a98'));
    for(let j=0;j<420;j++){
      const h=random()**3*130;
      box(random()*512,1024-h,random()*4,h,'rgba(198,171,137,.15)');
    }
    // Continuous stiles, end grain and a narrow band of worn teal paint.
    for(const x of [0,478]) {
      box(x,0,34,1024,ramp(x,0,x+34,0,'#382f28','#715941','#856449','#533c2b','#35291e'));
      box(x+4,0,2,1024,'#ae8f67');box(x+27,0,3,1024,'#302821');
      box(x+12,0,9,1024,'#385452');
      for(let i=0;i<125;i++)box(x+11+random()*10,random()*1024,random()*3,random()*16,'#93735977');
    }
    band(178,405);band(494,343);band(852,437);
    // A small pull ring and a dark iron diamond escutcheon.
    g.save();g.translate(416,549);g.rotate(Math.PI/4);
    box(-30,-30,64,64,'#3e2b20a6');box(-31,-31,62,62,'#333b3b');
    box(-27,-27,54,54,'#716753');box(-25,-25,50,50,'#46504d');g.restore();
    function ring(x,y,r,width,style){
      g.beginPath();g.arc(x,y,r,0,Math.PI*2);g.strokeStyle=style;g.lineWidth=width;g.stroke();
    }
    ring(418,586,30,10,'#261c18ab');ring(416,579,30,10,'#2a2824');
    ring(416,579,30,6,ramp(391,549,437,608,'#ecd29f','#897558','#514637','#b8a17d'));
    stud(416,549,11);
    box(0,976,512,48,ramp(0,976,0,1024,'#726e5f','#48504c','#393e3c','#333638'));
    for(let x=24;x<512;x+=66)stud(x,996,4);
    box(0,0,512,8,'#382d22');box(0,1017,512,7,'#302924');
    g.restore();
  }
  const texture=new CanvasTexture(canvas);
  texture.name='Courtyard · oak and patinated iron';
  texture.colorSpace=SRGBColorSpace;
  texture.minFilter=LinearMipmapLinearFilter;
  texture.anisotropy=4;
  texture.flipY=false;
  return texture;
}
