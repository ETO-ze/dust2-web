// Street furniture on the untextured local study. All distances in metres.
// Fine motifs fade into their average colour as a pixel covers more of a prop.
export const streetGLSL = `
float drStEdge(float d, float aa) {
  return 1.-smoothstep(-aa,aa,d);
}
float drStBand(float u, float pitch, float width, float aa) {
  float d=abs(fract(u/pitch+.5)-.5)*pitch;
  return mix(drStEdge(d-width*.5,aa),width/pitch,smoothstep(.13,.45,aa/pitch));
}
float drStBox(vec2 q, vec2 r, float aa) {
  vec2 d=abs(q)-r;
  return drStEdge(max(d.x,d.y),aa);
}
// Grouped by the measured condenser centres. z is signed scale; the three
// rotated housings use the Z axis instead of X for the face coordinate.
vec3 drCondenser(vec3 p) {
  if(p.x<0.) {
    if(p.x < -65.) return vec3(p.x < -79. ? -83.59 : -73.84,9.57,1.);
    if(p.x < -40.) return vec3(-55.63,7.20,1.);
    if(p.x < -20.) return vec3(.28,10.05,-1.);
    return vec3(-9.23,7.03,1.);
  }
  if(p.x < 44.) {
    if(p.x < 8.) return vec3(p.x<1.665?1.02:2.31,12.68,1.);
    if(p.x < 20.) return vec3(17.56,8.48,.65);
    return p.x < 32. ? vec3(-90.20,10.68,-1.) : vec3(-78.54,10.28,-1.);
  }
  if(p.x < 52.) return vec3(46.76,4.87,1.);
  if(p.x < 64.) return vec3(p.z < -55.?62.30:62.81,9.95,1.);
  if(p.x > 69.) return vec3(70.03,12.46,1.);
  if(p.z > -49.) return vec3(66.88,10.79,.65);
  return p.y>13.?vec3(65.96,14.32,.65):vec3(66.70,11.01,1.);
}
vec3 drStreet(vec3 base, vec3 p, vec3 dx, vec3 dy, vec3 n, float tag) {
  float aa=clamp(.60*max(length(dx),length(dy)),.0015,.22);
  float fine=1.-smoothstep(.014,.055,aa);
  float light=dot(base,vec3(.213,.715,.072));
  float shade=clamp(.58+1.23*light+.17*n.y+.055*n.x,.63,1.18);
  float u=n.x>n.z?p.z:p.x;
  float h=p.y;
  vec3 dark=vec3(.037,.058,.064), ivory=vec3(.73,.649,.471);
  vec3 rust=vec3(.502,.170,.082), blue=vec3(.075,.209,.247);
  vec3 col;
  if(tag==25.) {
    // Market carts and provisions use a shared willow and ochre palette.
    bool woven=(p.z < -60. && p.x > -3.) || base.b>base.r;
    float v=n.y>.76?p.z:h;
    if(woven) {
      float weave=drStBand(v,.064,.013,aa);
      float tie=drStBand(u+.24*v,.088,.013,aa);
      float braid=drStBand(v,.38,.041,aa);
      col=mix(vec3(.53,.368,.185),vec3(.69,.557,.351),smoothstep(.17,.37,light));
      col*=1.-.22*weave-.14*tie;
      col=mix(col,vec3(.237,.164,.096),.72*braid);
    } else {
      float joint=drStBand(v,.167,.009,aa);
      float fleck=drStBand(v+.038*u,.046,.009,aa);
      col=mix(vec3(.175,.111,.061),vec3(.53,.298,.132),smoothstep(.1,.27,light));
      col*=1.-.44*joint-.103*fleck;
      col=mix(col,dark,.72*drStBand(u,.774,.038,aa)*(1.-n.y));
    }
  } else if(tag==26.) {
    // Glazed pots carry a double slip line. Steel cans keep rolled shoulders.
    bool pottery=h>4.6 || (p.z>15. && p.x<0.) || (p.z>-4. && p.x< -18. && h<2.55);
    float warm=smoothstep(-.006,.029,base.r-base.b);
    col=mix(blue,rust,warm);
    float side=1.-smoothstep(.58,.91,n.y);
    if(pottery) {
      float border=max(drStBand(h,.48,.052,aa),drStBand(h+.071,.48,.018,aa));
      col=mix(col,ivory,border*side*.84);
    } else {
      bool small=p.z>23. || p.x>50. || (p.z< -38. && p.x>13.);
      float y0=small?(p.x>50.?1.13:.404)
        :(p.z< -63.?1.39:p.x< -37.&&p.z>0.?3.87:p.z> -4.&&p.x<8.?.77:.57);
      float v=abs(h-y0)*(small?1.65:1.);
      float rib=drStEdge(abs(v-.316)-.024,aa);
      float band=drStEdge(v-.121,aa);
      col=mix(col,ivory,.78*band*side);
      col=mix(col,dark,.78*rib*side);
      col*=1.+.13*drStEdge(abs(v-.351)-.009,aa)*fine;
    }
  } else if(tag==27.) {
    vec3 ac=drCondenser(p);
    bool turn=ac.z<0.;
    vec2 q=(vec2(turn?p.z:p.x,h)-ac.xy)/abs(ac.z);
    float a=aa/abs(ac.z);
    float front=smoothstep(.68,.9,turn?n.x:n.z);
    float r=length(q+vec2(.089,.019));
    float fins=drStBand(q.y,.059,.022,a);
    float fan=drStEdge(r-.374,a), rim=drStEdge(r-.413,a);
    vec3 casing=vec3(.558,.542,.466);
    vec3 face=mix(casing,vec3(.213,.256,.247),rim);
    face=mix(face,mix(dark,vec3(.236,.281,.277),fins),fan);
    face=mix(face,vec3(.331,.354,.314),drStEdge(r-.094,a));
    face=mix(face,blue,drStBox(q-vec2(.432,.34),vec2(.104,.043),a));
    face*=1.-.48*drStBox(q-vec2(.439,-.226),vec2(.083,.174),a)*fins;
    col=mix(casing,face,front);
  } else if(tag==28.) {
    vec2 center=p.x<0.?vec2(-30.41,1.19):p.z<0.?vec2(19.91,1.60):vec2(15.65,1.04);
    vec2 q=p.xy-center;
    float front=smoothstep(.67,.92,n.z);
    col=vec3(.302,.357,.316);
    if(abs(q.x)<.9 && abs(q.y)<1.05) {
      q.x=abs(q.x);
      float panel=drStBox(q,vec2(.69,.747),aa)*front;
      float split=drStEdge(q.x-.013,aa);
      float pull=drStBox(q-vec2(.083,.014),vec2(.018,.093),aa);
      float vent=drStBox(vec2(q.x,abs(q.y))-vec2(.36,.535),vec2(.224,.094),aa);
      col=mix(dark,col,.54+.46*panel);
      col=mix(col,dark,max(max(split,pull),vent*drStBand(q.y,.066,.031,aa))*panel);
      float diamond=abs(q.x-.363)+abs(q.y-.14);
      col=mix(col,vec3(.81,.452,.075),panel*drStEdge(diamond-.115,aa));
      col=mix(col,dark,panel*drStEdge(abs(diamond-.09)-.008,aa)*fine);
    } else {
      col*=1.-.30*drStBand(h,.103,.024,aa);
    }
  } else if(tag==29.) {
    float mid=p.x>0.?.56:p.z<23.?3.86:p.z<34.?3.57:p.z<42.?3.96:4.56;
    float v=h-mid;
    float tape=drStEdge(abs(v-.145)-.154,aa)*(1.-smoothstep(.60,.86,n.y));
    float stripe=drStBand(u-.82*v,.54,.276,aa*1.3);
    col=mix(vec3(.404,.392,.352),mix(ivory,rust,stripe),tape);
    col*=.78+.22*smoothstep(-.36,-.18,v);
  } else if(tag==30.) {
    bool large=p.z < -20.;
    float mid=large?1.65:p.x>0.?.83:p.z<5.?1.:p.y>6.?8.15:4.31;
    float v=(h-mid)/(large?2.26:1.);
    float cap=large?.53:.414;
    float lip=drStEdge(cap-v,aa);
    float rib=drStBand(u,large?.765:.433,large?.052:.033,aa);
    col=mix(vec3(.156,.243,.145),vec3(.066,.187,.259),smoothstep(.0,.045,base.b-base.g));
    col*=1.+.17*rib*(1.-n.y);
    col=mix(col,dark,.64*lip);
    float reflective=drStEdge(abs(v-.285)-.051,aa)*drStBand(u,1.24,.355,aa);
    col=mix(col,mix(ivory,rust,drStBand(u+v,.155,.081,aa)),reflective*(1.-n.y));
  } else if(tag==31.) {
    // Zinc, dark green enamel and warm brass. Keep roof silhouettes quiet.
    col=mix(vec3(.072,.114,.121),vec3(.377,.414,.392),smoothstep(.12,.38,light));
    col=mix(col,vec3(.481,.342,.188),smoothstep(.001,.046,base.r-base.b)*.53);
    col*=.93+.12*n.y;
    if(light>.409 && h<4.5) {
      float level=p.x< -30.?3.37:p.x<10.?3.20:3.76;
      float frame=drStEdge(abs(h-level)-.214,aa);
      col=mix(vec3(.114,.099,.068),vec3(.87,.618,.282),frame);
    }
  } else {
    float across=(abs(p.x-40.)<1.55 && abs(p.z+29.)<4.)?p.z:p.x;
    col=mix(vec3(.072,.253,.224),rust,smoothstep(-.026,.05,base.r-base.g));
    float stitch=drStBand(across+.195,.455,.021,aa);
    float stripe=drStBand(across,.455,.133,aa);
    col=mix(col,ivory,.74*stripe+.51*stitch);
  }
  return col*shade;
}
`;
