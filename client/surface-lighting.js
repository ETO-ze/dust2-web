// The opaque map is still rendered once. All detail lookups follow the
// mesh's world-space projection. No screen-space history or scene colour copy.
export const surfaceLighting=/* glsl */ `
  uniform sampler2D atWeather;
  uniform float atSeconds;
  #ifdef AT_REFLECTIONS
    uniform samplerCube atOutdoor, atIndoor;
    uniform float atMaxLod;
  #endif
  vec2 atPlane(vec3 p,vec3 n) {
    return n.y>.72?p.xz:n.x>n.z?p.zy:p.xy;
  }
  vec3 atBump(vec2 xy,vec3 n) {
    vec3 axis=abs(n);
    vec3 delta=axis.y>.72?vec3(xy.x,0.,xy.y):axis.x>axis.z?vec3(0.,xy.y,xy.x):vec3(xy,0.);
    return normalize(n+delta-n*dot(delta,n));
  }

  #ifdef AT_RIVER
    uniform vec4 atWaterBounds;
    // Two crossing ripple fields use a shared tile. Phase wraps exactly
    // after 128 seconds to avoid high-frequency noise on long sessions.
    vec2 atWaves(vec3 p,vec3 dx,vec3 dy) {
      vec2 a=p.xz*vec2(.226,.30)+vec2(.03125,-.0546875)*atSeconds;
      vec2 b=p.zx*vec2(.423,.37)+vec2(.0390625,.0625)*atSeconds;
      return (textureGrad(atWeather,a,dx.xz*vec2(.226,.30),dy.xz*vec2(.226,.30)).ba-.5)*.105+
        (textureGrad(atWeather,b,dx.zx*vec2(.423,.37),dy.zx*vec2(.423,.37)).ab-.5)*.051;
    }
  #endif

  void atPatina(inout vec3 base,vec3 n,vec2 wear,float ao,float skyLight,float falloff) {
    // Vary the whole facade on a larger scale than one brick. Streaks
    // mainly collect at wall bases, wet banks and sheltered corners.
    float wall=1.-abs(n.y);
    float pockets=smoothstep(.18,.67,ao);
    float grain=(wear.r-.50)*.32+(wear.g-.5)*(.043+.095*wall);
    float runoff=smoothstep(.55,.90,wear.g*.67+wear.r*.33)*(.095+.27*pockets);
    vec3 tint=vec3(1.+grain-runoff*wall);
    #ifdef AT_JUNGLE
      float damp=1.-smoothstep(-3.9,-1.6,atWorld.y);
      float moss=smoothstep(.55,.87,wear.r+.15*wear.g+.18*pockets+.18*damp-.09*skyLight);
      tint*=mix(vec3(1.),vec3(.49,.70,.38),moss*(.69+.19*wall));
      tint*=1.-.34*damp;
    #elif defined(AT_RIVER)
      float damp=1.-smoothstep(-4.13,-3.50,atWorld.y+.15*wear.r);
      tint*=mix(vec3(1.),vec3(.46,.61,.59),damp);
    #elif defined(AT_INDUSTRIAL)
      float stain=smoothstep(.65,.96,wear.g+.2*wear.r)*pockets;
      tint*=mix(vec3(1.),vec3(.67,.51,.42),stain*.31);
    #else
      float dust=smoothstep(.45,.88,wear.g+.13*wear.r)*pockets;
      tint*=mix(vec3(1.),vec3(1.03,.91,.74),dust*.78);
    #endif
    base*=mix(vec3(1.),max(vec3(.38),tint),falloff);
  }

  vec3 atHighlights(vec3 base,vec3 view,vec3 n,vec4 response,vec4 probes,float sun,float occlusion) {
    float rough=response.x;
    float strength=response.y;
    float grazing=1.-clamp(dot(n,view),0.,1.);
    float fresnel=grazing*grazing;
    fresnel*=fresnel*grazing;
    vec3 reflected=reflect(-view,n);
    vec3 ambient=atSkyTint*(.55+.45*reflected.y);
    float exterior=clamp(.22+1.2*probes.r+.48*sun,0.,1.);
    #ifdef AT_REFLECTIONS
      #ifdef AT_COMPACT
        if (strength>.09) {
      #else
        if (strength>.039) {
      #endif
        float lod=rough*rough*atMaxLod+.42;
        vec3 direction=reflected;
        #ifdef AT_RIVER
          if (response.w==1.) {
            // Intersect the reflected ray with the approximate shoreline.
            // Blend out smoothly outside the measured section of the river.
            vec3 delta=atWorld-atWaterOrigin;
            vec2 lo=atWorld.xz-atWaterBounds.xy,hi=atWaterBounds.zw-atWorld.xz;
            vec2 hit=mix(lo,hi,step(vec2(0.),reflected.xz))/max(abs(reflected.xz),vec2(.001));
            vec2 edge=min(lo,hi);
            float fit=smoothstep(-.1,2.,min(edge.x,edge.y));
            direction+=delta*(fit/clamp(min(hit.x,hit.y),1.4,35.));
            direction.y=max(.012,direction.y);
            exterior=1.;
          }
        #endif
        #ifdef AT_COMPACT
          // One probe read. Fade to a diffuse neutral at the boundary.
          if (exterior>.5) ambient=mix(ambient,textureLod(atOutdoor,direction,lod).rgb,smoothstep(.50,.81,exterior));
          else ambient=mix(ambient,textureLod(atIndoor,direction,lod).rgb,1.-smoothstep(.19,.50,exterior));
        #else
          if (exterior>=.999) ambient=textureLod(atOutdoor,direction,lod).rgb;
          else {
            vec3 outside=textureLod(atOutdoor,direction,lod).rgb;
            vec3 inside=textureLod(atIndoor,direction,lod).rgb;
            ambient=mix(inside,outside,exterior);
          }
        #endif
        float luminance=dot(ambient,vec3(.213,.715,.072));
        ambient*=.77+1.09*smoothstep(.04,.70,luminance);
      }
    #endif
    float metal=step(1.5,response.w)*(1.-step(2.5,response.w));
    vec3 hue=mix(vec3(1.),clamp(base*1.6+.32,.45,1.25),metal*.5);
    float reflection=strength+(1.-rough)*min(.8,3.*strength)*fresnel;
    vec3 light=normalize(vec3(atSlope.x,1.,atSlope.y));
    vec3 halfway=view+light;
    float m=max(0.,dot(n,halfway));
    float nh2=m*m/max(.0001,dot(halfway,halfway));
    float width=rough*rough;
    width=width*width+.002;
    float d=1.-nh2*(1.-width);
    float shine=min(1.65,.15*width/(d*d));
    vec3 highlight=atSunTint*sun*shine*strength;
    #ifdef AT_FIXTURES
      if (probes.g>.005 && strength>.047) {
        vec2 xz=(probes.ba-128./255.)*2.;
        vec3 lampDir=vec3(xz.x,sqrt(max(.015,1.-dot(xz,xz))),xz.y);
        float miss=1.-max(0.,dot(reflected,lampDir));
        float spread=.073+.65*rough*rough;
        float lobe=spread/(spread+miss);
        highlight+=atLampTint*(2.55*strength*probes.g*lobe*lobe);
      }
    #endif
    return (ambient*reflection*hue+highlight)*(1.-.76*occlusion);
  }
`;
