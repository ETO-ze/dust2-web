// Coarse courses are evaluated in metres. Fading the bevel and mortar by a
// pixel's world-space footprint keeps shallow viewing angles stable.
export const sandstoneBrickGLSL = `
vec3 sandstoneBrick(vec3 color, vec2 uv, vec2 footprint, vec2 size, vec3 tintColor, float mortar) {
  vec2 cell=uv/size;
  cell.x+=.5*mod(floor(cell.y),2.);
  vec2 edge=(.5-abs(fract(cell)-.5))*size;
  float fade=1.-smoothstep(.01,.07,max(footprint.x,footprint.y));
  vec2 coverage=1.-smoothstep(vec2(.0025)-.48*footprint,vec2(.0048)+.48*footprint,edge);
  float line=max(coverage.x,coverage.y);
  float bevel=1.-smoothstep(.003,.012,min(edge.x,edge.y));
  vec3 hash=fract(floor(cell).xyx*vec3(.1031,.1030,.0973));
  hash+=dot(hash,hash.yzx+33.33);
  float tint=fract((hash.x+hash.y)*hash.z)-.5;
  float y=dot(color,vec3(.213,.715,.072));
  vec3 sand=tintColor*clamp(.52+1.12*y,.39,1.13);
  float preserve=smoothstep(.02,.16,y)*(1.-smoothstep(.19,.45,max(color.r,color.b)-min(color.r,color.b)));
  return mix(color,sand,.58*preserve)*(1.+fade*(.095*tint-mortar*line+.066*bevel*(1.-line)));
}
`;
