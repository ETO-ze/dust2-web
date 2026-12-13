// Dressed limestone, warm plinths and a narrow ceramic string course.
// The key arch is measured in the elevation of each gate, not in screen pixels.
export const portalGLSL = `
float drScore(float d,float width,float aa){
  return (1.-smoothstep(width-aa,width+aa,abs(d)))*min(1.,width/aa);
}
float drAshlarHash(vec2 p){
  vec3 h=fract(p.xyx*vec3(.1051,.1025,.0963));
  h+=dot(h,h.yxz+19.23);
  return fract(h.x*(h.y+h.z));
}
vec3 drFrieze(vec3 base,float x,float y,float aa) {
  float across=abs(y), inlay=1.-smoothstep(.158-aa,.158+aa,across);
  float u=abs(fract(x/.276+.5)-.5)*.276;
  float d=u+across;
  vec3 glaze=vec3(.087,.185,.177);
  vec3 cream=vec3(.755,.631,.428);
  float line=max(drScore(d-.117,.012,aa),drScore(u+abs(across-.118)-.115,.008,aa));
  float dotTile=1.-smoothstep(.042-aa,.042+aa,d);
  vec3 motif=mix(glaze,cream,max(line,dotTile));
  motif=mix(motif,vec3(.238,.134,.074),drScore(across-.135,.013,aa));
  motif=mix(motif,cream,drScore(across-.119,.006,aa));
  float fade=1.-smoothstep(.016,.07,aa);
  vec3 inset=mix(vec3(.207,.255,.216),motif,fade);
  return mix(base*(1.-.27*drScore(across-.171,.010,aa)),inset,inlay);
}
vec3 drPortal(vec3 base,vec3 p,vec3 dx,vec3 dy,vec3 n,float tag){
  bool side=n.x>n.z;
  float x=side?p.z:p.x,h=p.y;
  vec2 span=abs(side?dx.zy:dx.xy)+abs(side?dy.zy:dy.xy);
  float aa=clamp(.52*max(span.x,span.y),.0006,.20);
  float fade=1.-smoothstep(.026,.088,aa);
  float light=dot(base,vec3(.213,.715,.072));
  if(tag>=44.){
    if(tag==46.){
      float ring=abs(fract(h/.135+.5)-.5)*.135;
      float rough=.9+.08*sin(p.x*21.+p.z*15.+h*3.);
      return mix(base,vec3(.243,.156,.085)*rough,.72)*(1.-.36*drScore(ring,.014,aa));
    }
    vec3 stain=tag==45.?vec3(.126,.265,.252):vec3(.281,.174,.096);
    float board=abs(fract(x/.169+.5)-.5)*.169;
    float seams=drScore(board,.004,aa);
    float bar=drScore(abs(fract(h/1.45+.5)-.5)*1.45,.042,aa);
    vec3 paint=mix(base,stain*(.66+.86*light),.74);
    return paint*(1.+fade*(.043*sin(75.*x+1.7*sin(h*2.4))-.36*seams-.19*bar));
  }
  bool gate=tag==40.||tag==41.;
  float mid=p.z< -14.?16.255:16.267;
  float across=p.x-mid;
  float rowH=gate?.493:.422;
  vec2 tile=vec2(gate?1.18:.92,rowH);
  vec2 face=vec2(x-(side?0.:mid),h-.18);
  if(n.y>.78)face=vec2(p.x,p.z);
  vec2 cell=face/tile;
  cell.x+=.5*mod(floor(cell.y),2.);
  vec2 e=(.5-abs(fract(cell)-.5))*tile;
  float d=min(e.x,e.y);
  float seed=drAshlarHash(floor(cell));
  // The tapered courses follow the arc rather than continuing the wall grid.
  if(gate && h>4.0 && !side) {
    vec2 q=vec2(across,(h-4.)*.78);
    float r=length(q);
    if(r>1.82 && r<3.95) {
      float t=atan(q.x,max(.001,q.y))*4.77465+.5;
      d=min((.5-abs(fract(t)-.5))*.50,abs(fract((r-1.82)/.704+.5)-.5)*.704);
      seed=drAshlarHash(vec2(floor(t),floor((r-1.82)/.704)));
    }
  }
  vec3 limestone=mix(vec3(.52,.403,.283),vec3(.74,.624,.463),.31+.55*seed);
  float ambient=clamp(.75+.5*light+.065*n.z,.78,1.1);
  float joint=drScore(d,.007,aa);
  float lip=drScore(d-.017,.007,aa);
  float patina=sin(face.x*3.+sin(face.y*2.))*sin(face.y*5.5-face.x*1.8);
  vec3 surface=mix(base,limestone,.81)*ambient;
  surface*=1.+.026*patina+fade*(.093*lip-.37*joint);
  if(gate) {
    // Darker splash course, a stone cap, inset faience and a limestone crown.
    if(h<.7) {
      surface*=.73+.27*smoothstep(.025,.53,h);
      surface=mix(surface,vec3(.306,.245,.167)*ambient,.74*(1.-smoothstep(.53-aa,.53+aa,h)));
      surface*=1.-.36*drScore(h-.53,.012,aa)+.18*drScore(h-.565,.018,aa);
      surface*=1.-.32*drScore(h-.164,.016,aa);
    }
    if(abs(h-3.418)<.27)surface=drFrieze(surface,x, h-3.418,aa);
    if(h>=3.645 && h<=4.03){
      surface=mix(surface,vec3(.369,.264,.156)*ambient,.45);
      surface*=1.-.25*drScore(h-3.68,.025,aa)+.23*drScore(h-3.946,.018,aa);
    }
    if(tag==41. && h>4.03 && h<9.92) {
      surface*=vec3(.935,.948,.959);
      float rim=abs(across)-3.92;
      surface*=1.-.30*drScore(rim,.021,aa)+.18*drScore(rim+.052,.021,aa);
    }
    if(abs(h-10.32)<.29)surface=drFrieze(surface,x,h-10.32,aa);
  }
  return surface;
}
`;
