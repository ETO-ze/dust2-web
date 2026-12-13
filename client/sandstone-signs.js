import {CanvasTexture, LinearMipmapLinearFilter, SRGBColorSpace} from 'three';

// Newly drawn, location-specific enamel signs. No navigational arrows.
// All panels have at least eight pixels of matching bleed before mipmapping.
export function makeSignAtlas() {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=512;
  const g=canvas.getContext('2d',{alpha:false});
  const cream='#fff4d8',turquoise='#65ddcd',navy='#123a47';
  function box(x,y,w,h,color) {g.fillStyle=color;g.fillRect(x,y,w,h);}
  function rule(x,y,w,h,width,color) {
    g.lineWidth=width;g.strokeStyle=color;g.strokeRect(x,y,w,h);
  }
  function text(word,x,y,size,color,maxWidth) {
    g.fillStyle=color;
    g.font='bold '+size+'px Arial, sans-serif';
    g.textAlign='center';g.textBaseline='middle';
    g.fillText(word,x,y,maxWidth);
  }
  function rivets(h) {
    for(const x of [15,465])for(const y of [15,h-15]) {
      g.fillStyle='#d5c6a3';g.beginPath();g.arc(x,y,2.8,0,Math.PI*2);g.fill();
    }
  }
  box(0,0,512,256,navy);
  g.save();g.translate(16,16);
  box(1,1,478,222,'#085866');
  rule(7,7,466,210,4,'#cae7d3');
  box(21,25,144,174,'#097e80');
  box(75,49,36,109,cream);box(39,85,108,36,cream);
  g.strokeStyle=turquoise;g.lineWidth=6;g.beginPath();
  g.moveTo(40,171);g.bezierCurveTo(82,140,104,200,146,164);g.stroke();
  text('CLINIQUE',316,78,54,cream,259);
  box(191,112,251,3,'#66c1ba');
  text('A Z U R',316,151,40,'#9be3cf',236);
  rivets(224);g.restore();

  function plaque(y,background,word,number,market) {
    box(0,y-10,512,128,background);
    g.save();g.translate(16,y);
    rule(6,6,468,96,4,cream);
    // Left medallion depicts a tiled rosette or an arcade.
    g.save();g.translate(56,54);g.fillStyle=cream;
    if(market) {
      box(-24,-7,48,31,cream);
      g.beginPath();g.arc(0,-7,24,Math.PI,Math.PI*2);g.fill();
      g.fillStyle=background;g.beginPath();g.arc(0,-5,13,Math.PI,Math.PI*2);g.fill();
      box(-13,-5,26,31,background);
    } else {
      box(-20,-20,40,40,cream);g.rotate(Math.PI/4);box(-20,-20,40,40,cream);
      box(-11,-11,22,22,background);
    }
    g.restore();
    box(102,22,3,64,'#e7dabb');
    text(word,233,56,49,cream,225);
    box(363,19,94,70,cream);
    text(number,410,57,60,background,82);
    rivets(108);g.restore();
  }
  plaque(266,'#924639','QUARTIER','08',false);
  plaque(394,'#214b5c','RUE','12',true);
  const texture=new CanvasTexture(canvas);
  texture.name='Azur · ceramic street plaques';
  texture.flipY=false;
  texture.colorSpace=SRGBColorSpace;
  texture.generateMipmaps=true;
  texture.minFilter=LinearMipmapLinearFilter;
  texture.anisotropy=4;
  return texture;
}

export const signGLSL=`
uniform sampler2D drSigns;
vec3 drSign(vec3 base, vec3 pane, vec2 gx, vec2 gy, float tag) {
  if(tag < 47. || tag > 49.) return base;
  vec2 origin=vec2(16.,tag==47.?16.:tag==48.?266.:394.);
  vec2 size=vec2(480.,tag==47.?224.:108.)/512.;
  vec2 uv=origin/512.+clamp(pane.rg,0.,1.)*size;
  return textureGrad(drSigns,uv,gx*size,gy*size).rgb;
}
`;
