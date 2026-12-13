// Original, non-reflective finishes for the local study's static vehicles.
// Coordinates are in metres, after the map's quarter turn around Y. The
// footprint is calculated outside the branch by the calling material.
export const carGLSL = `
float drAutoFill(float distanceToEdge, float aa) {
  return 1.0 - smoothstep(-aa, aa, distanceToEdge);
}
float drAutoPatch(vec2 at, vec2 halfSize, float aa) {
  vec2 d = abs(at) - halfSize;
  return drAutoFill(max(d.x,d.y),aa);
}
vec3 drCar(vec3 base, vec3 p, vec3 dx, vec3 dy, vec3 n, float tag) {
  // Assign local frames only within tagged vehicle triangles. Distinct paint
  // families make each landmark recognisable without adding decals or meshes.
  bool truck = p.z < -59.0;
  bool burnt = p.x < -35.0 && p.z < -32.0;
  bool hatch = p.x < -44.0 && p.z > 17.0;
  vec3 center, paint;
  vec2 axis;
  if (truck) {
    center=vec3(-12.36,-2.23,-63.50); axis=vec2(.9929,.11896);
    paint=vec3(.135,.238,.308);
  } else if (burnt) {
    center=vec3(-40.381,-.098,-47.481); axis=vec2(-.86707,.49819);
    paint=vec3(.235,.134,.082);
  } else if (hatch) {
    center=vec3(-49.42,2.91,22.938); axis=vec2(.99999,.0041);
    paint=vec3(.168,.232,.166);
  } else if (p.x > 30.0) {
    center=vec3(42.971,-.052,-51.638); axis=vec2(-.25861,-.96598);
    paint=vec3(.061,.178,.196);
  } else if (p.x > 0.0) {
    center=vec3(16.89,-.052,1.566); axis=vec2(-.25882,-.96593);
    paint=vec3(.449,.203,.079);
  } else {
    center=vec3(-25.704,3.26,13.09); axis=vec2(-.00496,-.99999);
    paint=vec3(.493,.393,.262);
  }
  vec3 r=p-center;
  float x=dot(r.xz,axis), h=r.y, z=dot(r.xz,vec2(-axis.y,axis.x)), side=abs(z);
  float aa=clamp(.6*max(length(dx),length(dy)),.0014,.14);
  float nearDetail=1.0-smoothstep(.018,.065,aa);
  float ambient=dot(base,vec3(.213,.715,.072));
  float shade=clamp(.63+.32*n.y+.12*n.x+.82*ambient,.56,1.25);
  vec3 rubber=vec3(.026,.030,.033), metal=vec3(.392,.40,.38);
  float surface=floor(tag+.5);
  if (surface==9.0) return mix(vec3(.048,.038,.032),base,.13)*shade;
  if (surface==7.0) {
    float t=(h-(truck?1.8:hatch?1.15:1.01))/(truck?.53:hatch?.56:.44);
    vec3 pane=mix(vec3(.035,.069,.081),vec3(.185,.296,.345),smoothstep(.03,.95,t));
    float sheen=drAutoFill(abs(t-.57+.16*x+.08*z)-.07,aa*3.2);
    float edge=drAutoFill(min(t,1.-t)-.038,aa*2.2);
    return mix(pane+.044*sheen*nearDetail,rubber,edge*.84)*(.84+.13*n.y+.2*ambient);
  }
  // Keep these wheel centres aligned with the baked street slopes.
  float hubY=truck?.425:burnt?.254:hatch?.393:p.x>30.?.400:p.x>0.?.355:.329;
  float axle=truck?(x<0.?-1.59:1.72):burnt?(x<0.?-1.61:1.2):
             hatch?(x<0.?-1.63:1.55):(x<0.?-1.36:1.78)+(p.x>30.?0.:p.x>0.?.04:-.05);
  float radius=truck?.469:burnt?.204:hatch?.406:p.x>30.?.382:p.x>0.?.391:.403;
  vec2 q=vec2(x-axle,h-hubY)/radius;
  float wheel=length(q), wa=aa/radius;
  if (surface==6.0) {
    // Concentric shoulders and stamped hubs are defined in object space.
    float flank=smoothstep(.53,.76,side);
    vec3 tire=rubber*(.73+.33*smoothstep(.35,.85,wheel)+.17*q.y);
    vec3 alloy=mix(vec3(.225,.24,.234),metal,smoothstep(-.55,.35,q.y));
    alloy*=1.-.45*drAutoFill(abs(wheel-.415)-.058,wa)*nearDetail;
    alloy=mix(alloy,rubber,drAutoFill(wheel-.165,wa)*.75);
    return mix(tire,alloy,flank*drAutoFill(wheel-.565,wa)*(burnt?.54:1.))*shade;
  }
  vec3 body=paint*shade;
  if (burnt) {
    // Broad sun-faded patches read at range without sparkling noise.
    float patina=.47+.21*sin(5.*x+2.4*z)+.22*sin(7.8*h+3.*x);
    body=mix(vec3(.075,.066,.062),body,patina);
    body=mix(body,vec3(.274,.218,.161),.31*smoothstep(.5,1.2,h));
  }
  if (truck && x>-.88) {
    float bar=drAutoFill(abs(h-1.14)-.047,aa);
    float rib=drAutoFill(abs(fract((x+.78)/.84+.5)-.5)*.84-.034,aa);
    vec3 bed=mix(vec3(.172,.209,.212),vec3(.327,.366,.365),max(bar,rib*nearDetail));
    return mix(rubber,bed,smoothstep(.66,.85,h))*shade;
  }
  float waist=truck?1.775:burnt?.88:hatch?1.16:1.014;
  float lateral=smoothstep(.68,.83,side);
  float seam=drAutoFill(abs(h-waist+.05)-.018,aa)*lateral*(1.-smoothstep(.48,.84,n.y));
  body=mix(body,metal*shade,seam*.6*nearDetail);
  body*=.64+.36*smoothstep(.17,.54,h);
  if (h<waist && lateral>0.) {
    float sill=drAutoFill(abs(h-(truck?.94:.37))-.034,aa);
    body=mix(body,rubber,.72*sill*lateral);
    float joint=truck?abs(x+1.04):hatch?abs(x+.6):burnt?abs(x-.1):abs(x+.105);
    float spacing=truck?.01:.009;
    body*=1.-.62*drAutoFill(joint-spacing,aa)*nearDetail*lateral;
    vec2 handle=vec2(joint-.18,h-waist+.158);
    body=mix(body,metal*shade,.88*drAutoPatch(handle,vec2(.083,.018),aa)*nearDetail*lateral);
    // Coarse body polygons sometimes run into the wheel well.
    body=mix(body,rubber*shade,drAutoFill(wheel-1.02,wa)*lateral*.9);
  }
  float nose=truck?2.33:hatch?2.05:burnt?1.98:2.325;
  float endMask=smoothstep(nose-.15,nose+.08,abs(x));
  if(endMask>0.) {
    bool front=truck?x<0.:x>0.;
    float level=truck?1.03:burnt?.60:hatch?.786:front?.663:.724;
    vec2 lamp=vec2(side-(truck?.76:.616),h-level);
    float head=drAutoPatch(lamp,vec2(truck?.18:.202,truck?.112:.088),aa);
    float bumper=drAutoFill(abs(h-(truck?.635:.434))-(truck?.101:.074),aa);
    body=mix(body,mix(rubber,metal,.32),endMask*bumper);
    vec3 lens=front?vec3(.771,.731,.563):vec3(.517,.060,.029);
    lens=mix(lens,vec3(.742,.292,.045),smoothstep(.087,.135,lamp.x));
    if(burnt)lens*=.29;
    body=mix(body,lens,endMask*head);
    float grille=drAutoPatch(vec2(side,h-level),vec2(.345,.12),aa);
    float slat=drAutoFill(abs(fract((h-level)/.058+.5)-.5)*.058-.005,aa);
    body=mix(body,front?rubber+vec3(.127*slat*nearDetail):metal*.79,grille*endMask);
  }
  return body;
}
`;
