// The existing vertex luminance provides the broad light and shadow.
// All dimensions are in metres. Derivatives arrive from outside the tag branch.
export const buildingGLSL = `
  float drBuildingStroke(float dist, float hw, float footprint) {
    float w=max(.0003,.55*footprint);
    return (1.-smoothstep(hw-w,hw+w,dist))*min(1.,hw/w);
  }

  vec3 drBuilding(vec3 base,vec3 p,vec3 dx,vec3 dy,vec3 n,float tag) {
    bool roof=n.y>max(n.x,n.z);
    bool side=n.x>n.z;
    vec2 uv=roof?p.xz:(side?p.zy:p.xy);
    vec3 span=abs(dx)+abs(dy);
    vec2 px=roof?span.xz:(side?span.zy:span.xy);
    float footprint=max(px.x,px.y);
    float light=dot(base,vec3(.213,.715,.072));
    vec3 pigment;
    vec2 size;
    float joint=.006;
    float running=.5;
    if(tag==33.) {
      // Match the adjacent wall courses across projected tower corners.
      pigment=vec3(.670,.563,.419);
      size=vec2(.64,.28);
      joint=.004;
    } else if(tag==34.) {
      pigment=vec3(.505,.348,.221);
      size=vec2(.48,.245);
    } else if(tag==35.) {
      pigment=vec3(.628,.566,.470);
      size=vec2(1.55,.78);
      running=0.;
      joint=.009;
    } else if(tag==36.) {
      // Recessed ceiling boards with a broad shadow along each bearer.
      pigment=vec3(.308,.228,.158);
      size=vec2(2.24,.235);
    } else if(tag==37.) {
      // Muted celadon tiles, aligned with the fall of the sloped roof.
      if(roof && side){ uv=uv.yx;px=px.yx; }
      pigment=vec3(.254,.346,.295);
      size=vec2(.245,.325);
      running=0.;
    } else if(tag==38.) {
      pigment=vec3(.588,.508,.385);
      size=vec2(.37);
      running=0.;
    } else {
      pigment=vec3(.395,.272,.168);
      size=vec2(1.95,.205);
    }
    vec3 tint=tag==33.?mix(base,pigment*clamp(.52+1.12*light,.39,1.13),.56)
                      :mix(base,pigment*clamp(.43+1.36*light,.38,1.18),.62);
    float fade=1.-smoothstep(.026,.128,footprint);
    if(fade<=0. || (tag<=35. && roof)) return tint;
    vec2 cell=uv/size;
    cell.x+=running*mod(floor(cell.y),2.);
    vec2 f=fract(cell);
    vec2 edge=(.5-abs(f-.5))*size;
    float groove=max(drBuildingStroke(edge.x,joint,px.x),
                     drBuildingStroke(edge.y,joint,px.y));
    float rim=drBuildingStroke(abs(f.y*size.y-.016),.006,px.y);
    vec2 index=floor(cell);
    float tone=fract(dot(index,vec2(.618034,.381123))+.17*fract(index.x*.313))-.5;
    float detail=.092*tone-.275*groove+.075*rim;
    if(tag==36. || tag==39.) {
      float band=abs(fract(uv.x/1.12+.5)-.5)*1.12;
      detail-=.18*drBuildingStroke(band,.030,px.x);
      detail+=.027*(1.-abs(f.y*2.-1.));
    } else if(tag==37.) {
      detail+=.10*(1.-abs(2.*f.x-1.))-.14*smoothstep(.75,.98,f.y);
    } else if(tag==38. && !roof) {
      // Inlaid diamond instead of a perforation. Actual openings stay open.
      float lozenge=dot(abs(f-.5),vec2(.37));
      float stripe=drBuildingStroke(abs(lozenge-.105),.013,footprint);
      float inset=drBuildingStroke(lozenge,.037,footprint);
      tint=mix(tint,vec3(.122,.228,.215)*(.50+light),(.65*stripe+.73*inset)*fade);
    }
    return tint*(1.+detail*fade);
  }
`;
