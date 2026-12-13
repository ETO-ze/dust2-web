import {industrialFinishes} from './industrial-finish-designs.js';
import {heritageFinishes} from './heritage-finish-designs.js';

const cacheFinish = `
vec3 composeCacheFinish(vec3 base, vec3 p, vec3 n, float tag) {
  vec2 uv = finishPlane(p,n);
  if (tag == 90.) return paintPlaster(base*vec3(.97,1.035,1.022),uv,.58);
  if (tag == 91.) return paintBrick(base,uv,vec2(.56,.245),.59);
  if (tag == 92.) return paintRubble(base,uv,vec2(.73,.38),.39);
  if (tag == 93. || tag == 99.) return paintPanels(base*vec3(.93,.98,1.025),uv,vec2(2.15,1.80),.34);
  if (tag == 94.) return paintRubble(base,uv,vec2(.56,.58),.23);
  if (tag == 95.) return paintWood(base,uv,vec2(1.78,.185),.49);
  if (tag == 96.) return paintSteel(base,uv,vec2(1.34,1.17),.79);
  if (tag == 97.) return paintPanels(base*vec3(.93,1.035,1.018),uv,vec2(1.92,2.56),.66);
  if (tag == 98.) return paintPlaster(base,uv,.28);
  if (tag == 100.) return paintPlaster(base,uv*.6,.39);
  if (tag == 101.) return paintSteel(base,uv,vec2(1.38,1.65),.52);
  if (tag == 102.) return paintPanels(base,uv,vec2(1.22,2.72),.31);
  if (tag == 103.) return paintPanels(base,uv,vec2(2.47,1.88),.51);
  return base;
}
`;

const finishGLSL = `
// All pitches are in metres. Use the projected pixel footprint to fade
// narrow details as they become smaller than a pixel.
vec3 finishDx;
vec3 finishDy;
vec3 finishNormal;

vec2 finishPlane(vec3 p, vec3 n) {
  if (n.y > .76) return p.xz;
  return n.x > n.z ? p.zy : p.xy;
}

vec2 finishFootprint() {
  return max(abs(finishPlane(finishDx,finishNormal)) + abs(finishPlane(finishDy,finishNormal)),vec2(.0001));
}

float finishHash(vec2 p) {
  vec3 q=fract(p.xyx*vec3(.1031,.1030,.0973));
  q+=dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}

float finishVariation(vec2 p) {
  vec2 a=floor(p);
  vec2 f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(finishHash(a),finishHash(a+vec2(1,0)),f.x),
             mix(finishHash(a+vec2(0,1)),finishHash(a+1.),f.x),f.y)-.5;
}

float finishLine(float distance, float halfWidth, float footprint) {
  return (1.-smoothstep(max(0.,halfWidth-footprint*.66),halfWidth+footprint*.66,distance))
    * (1.-smoothstep(halfWidth*2.,halfWidth*8.,footprint));
}

vec2 finishJoints(vec2 uv, vec2 size, float stagger, float width) {
  vec2 p=uv/size;
  p.x+=stagger*mod(floor(p.y),2.);
  vec2 d=(.5-abs(fract(p)-.5))*size;
  vec2 f=finishFootprint();
  return vec2(max(finishLine(d.x,width,f.x),finishLine(d.y,width,f.y)),
              finishHash(floor(p))-.5);
}

vec3 paintPlaster(vec3 c, vec2 uv, float strength) {
  vec2 f=finishFootprint();
  float broad=finishVariation(uv*2.1);
  float fine=finishVariation(uv*18.4)*(1.-smoothstep(.012,.06,max(f.x,f.y)));
  return c*(1.+strength*(.17*broad+.12*fine));
}

vec3 paintBrick(vec3 c, vec2 uv, vec2 size, float strength) {
  vec2 joint=finishJoints(uv,size,.5,.009);
  float variation=1.-smoothstep(.012,.045,max(finishFootprint().x,finishFootprint().y));
  return paintPlaster(c,uv,strength*.55)*(1.+strength*(.23*joint.y*variation-.67*joint.x));
}

vec3 paintPanels(vec3 c, vec2 uv, vec2 size, float strength) {
  vec2 px=finishFootprint();
  vec2 frame=finishJoints(uv,size,0.,.012);
  vec2 cell=fract(uv/size)*size;
  float lip=finishLine(cell.y-.024,.009,px.y)*(1.-step(.044,cell.y));
  float variation=1.-smoothstep(.025,.085,max(px.x,px.y));
  return paintPlaster(c,uv,strength*.63)*(1.+strength*(.14*frame.y*variation-.49*frame.x+.16*lip));
}

vec3 paintSteel(vec3 c, vec2 uv, vec2 size, float strength) {
  vec2 px=finishFootprint();
  vec2 frame=finishJoints(uv,size,0.,.012);
  float folds=max(3.,floor(size.x/.245));
  float period=size.x/folds;
  float rib=fract(uv.x/period);
  float profile=(smoothstep(.03,.19,rib)-smoothstep(.25,.41,rib));
  float returnFace=finishLine(abs(rib-.38)*period,.013,px.x);
  float range=1.-smoothstep(period*.09,period*.41,px.x);
  vec2 corner=(.5-abs(fract(uv/size)-.5))*size;
  vec2 rivetDelta=corner-vec2(.050,.067);
  float rivet=finishLine(length(rivetDelta),.011,max(px.x,px.y));
  vec3 plate=c*(1.+strength*(range*(.24*profile-.12*returnFace+.07*frame.y)-.57*frame.x-.31*rivet));
  return plate+vec3(.028,.032,.034)*(range*.78*profile+rivet*.39)*strength;
}

vec3 paintWood(vec3 c, vec2 uv, vec2 size, float strength) {
  vec2 px=finishFootprint();
  vec2 plank=finishJoints(uv,size,.48,.007);
  float phase=uv.y*37.+finishVariation(uv*vec2(1.08,6.1))*2.;
  float grain=(sin(phase)+.35*sin(phase*2.3))*(1.-smoothstep(.014,.048,px.y));
  float variation=1.-smoothstep(.018,.073,max(px.x,px.y));
  return c*(1.+strength*(.091*grain+.21*plank.y*variation-.53*plank.x));
}

vec3 paintRubble(vec3 c, vec2 uv, vec2 size, float strength) {
  vec2 skew=uv+vec2(finishVariation(uv*.97),finishVariation(uv*1.53+7.))*.049;
  vec2 joint=finishJoints(skew,size,.44,.013);
  float variation=1.-smoothstep(.018,.072,max(finishFootprint().x,finishFootprint().y));
  return paintPlaster(c,uv,strength*.9)*(1.+strength*(.25*joint.y*variation-.62*joint.x));
}
`;

export function architecturalFinish(mapId) {
  const industrial=industrialFinishes[mapId];
  if (industrial) return [industrial, 'composeIndustrialFinish'];
  const heritage=heritageFinishes[mapId];
  if (heritage) return [heritage, 'composeHeritageFinish'];
  return mapId==='de_cache' ? [cacheFinish, 'composeCacheFinish'] : null;
}

export function addArchitecturalFinish(shader, finish) {
  const [design, compose]=finish;
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 finishWorld; varying vec2 finishTag;\n'+finishGLSL+design)
    .replace('#include <color_fragment>', `
      #include <color_fragment>
      finishDx=dFdx(finishWorld);
      finishDy=dFdy(finishWorld);
      vec3 surfaceNormal=abs(cross(finishDx,finishDy));
      finishNormal=surfaceNormal/max(1.e-10,length(surfaceNormal));
      float kind=floor(finishTag.x+.5)+89.;
      // Mixed triangles should never inherit the material of an adjacent face.
      float variance=abs(finishTag.y-finishTag.x*finishTag.x);
      if(kind>=90. && kind<=103. && variance<.021) {
        diffuseColor.rgb=${compose}(diffuseColor.rgb,finishWorld,finishNormal,kind);
      }
    `);
}
