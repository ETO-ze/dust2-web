// Original architectural finish patterns. Dimensions are in metres.
const coatings = `
vec3 heritageTint(vec3 base, vec3 hue, float amount) {
  return base * mix(vec3(1.), hue, amount);
}

vec3 heritageTile(vec3 base, vec2 uv, vec2 size, float contrast) {
  vec2 pt = uv/size;
  vec2 cell = floor(pt);
  // Zigzag joints and two alternating clay tones share the same floor plane.
  float stripe = mod(cell.x+cell.y,2.);
  vec2 r = fract(pt);
  float diagonal = mix(r.x,1.-r.x,stripe)-r.y;
  vec2 footprint = finishFootprint()/size;
  float detail = 1.-smoothstep(.075,.30,max(footprint.x,footprint.y));
  float inlay = (1.-smoothstep(.18,.19+.72*(footprint.x+footprint.y),abs(diagonal))) * detail;
  vec3 c = base * (1.+contrast*(.12*(stripe-.5)*detail-.10*inlay));
  return paintPanels(c,uv,size,.56*contrast);
}

vec3 heritageClayRoof(vec3 base,vec2 uv,vec2 tileSize) {
  vec2 px=finishFootprint();
  vec2 grid=uv/tileSize;
  vec2 tile=fract(grid);
  float rib=sin(tile.x*3.14159265);
  float clearRib=1.-smoothstep(.040,.102,px.x/tileSize.x);
  float overlap=finishLine(min(tile.y,1.-tile.y)*tileSize.y,.014,px.y);
  vec2 footprint=px/tileSize;
  float clearTile=1.-smoothstep(.075,.30,max(footprint.x,footprint.y));
  float hue=(finishHash(floor(grid))-.5)*clearTile;
  return base*(1.+(.16*rib-.07)*clearRib-.19*overlap+.11*hue);
}
`;

const mirage = `
vec3 composeHeritageFinish(vec3 base, vec3 p, vec3 n, float tag) {
  vec2 uv=finishPlane(p,n);
  if (tag==90. || tag==102.) {
    vec3 lime=heritageTint(base,vec3(1.08,1.025,.90),.36);
    return paintPlaster(lime,uv,.80);
  }
  if (tag==91.) return paintBrick(base,uv,vec2(.62,.265),.79);
  if (tag==92.) return paintRubble(base,uv,vec2(.84,.39),.57);
  if (tag==93. || tag==103.) return paintPanels(base,uv,vec2(1.62,1.22),.40);
  if (tag==94.) return paintPlaster(base,uv,.67);
  if (tag==95.) return paintWood(heritageTint(base,vec3(1.15,1.02,.83),.51),uv,vec2(1.82,.17),.83);
  if (tag==96.) return paintSteel(base,uv,vec2(1.44,2.02),.64);
  if (tag==97.) return paintPanels(base,uv,vec2(.84,1.48),.56);
  if (tag==98.) return paintPlaster(base,uv,.36);
  if (tag==99.) return heritageTile(base,uv,vec2(.41,.41),.58);
  if (tag==100.) return paintPlaster(base,uv*.70,.60);
  if (tag==101.) return heritageClayRoof(base,uv,vec2(.31,.57));
  return base;
}
`;

const inferno = `
vec3 composeHeritageFinish(vec3 base, vec3 p, vec3 n, float tag) {
  vec2 uv=finishPlane(p,n);
  if (tag==90. || tag==102.) {
    vec3 lime=heritageTint(base,vec3(1.09,1.01,.92),.46);
    return paintPlaster(lime,uv,.85);
  }
  if (tag==91.) return paintBrick(base,uv,vec2(.34,.145),.71);
  if (tag==92.) return paintRubble(base,uv,vec2(.74,.39),.60);
  if (tag==93. || tag==103.) return paintPanels(base,uv,vec2(1.48,.97),.41);
  if (tag==94.) return paintRubble(base,uv,vec2(.255,.182),.50);
  if (tag==95.) return paintWood(heritageTint(base,vec3(1.11,.99,.83),.59),uv,vec2(1.42,.19),.86);
  if (tag==96.) return paintSteel(base,uv,vec2(.88,1.69),.52);
  if (tag==97.) return paintPanels(base,uv,vec2(.66,1.10),.51);
  if (tag==98.) return paintPlaster(base,uv,.34);
  if (tag==99.) {
    vec3 firedClay=heritageTint(base,vec3(1.12,1.03,.88),.47);
    return paintBrick(firedClay,uv,vec2(.32,.44),.82);
  }
  if (tag==100.) return paintPlaster(base,uv*.63,.60);
  if (tag==101.) {
    vec3 terracotta=heritageTint(base,vec3(1.21,1.03,.80),.47);
    return heritageClayRoof(terracotta,uv,vec2(.29,.46));
  }
  return base;
}
`;

const ancient = `
vec3 composeHeritageFinish(vec3 base, vec3 p, vec3 n, float tag) {
  vec2 uv=finishPlane(p,n);
  if (tag==92. || tag==91.) {
    // Low, cool patches follow joints and shaded stone without turning trim green.
    vec2 course=vec2(1.05,.53);
    vec2 footprint=finishFootprint();
    float mossPatch=smoothstep(.02,.40,finishVariation(uv*.71+vec2(3.2,-1.1)));
    float groove=finishLine(abs(fract(uv.y/course.y+.5)-.5)*course.y,.024,footprint.y);
    float moss=mossPatch*(.08+.23*groove);
    vec3 stone=base * mix(vec3(1.),vec3(.75,.87,.73),moss);
    return paintRubble(stone,uv,course,.76);
  }
  if (tag==93. || tag==99.) return paintRubble(base,uv,vec2(.75,.63),.69);
  if (tag==94.) return paintPlaster(base,uv,.84);
  if (tag==90. || tag==102.) return paintPlaster(base,uv,.70);
  if (tag==103.) return paintPanels(base,uv,vec2(1.79,1.12),.48);
  if (tag==95.) return paintWood(heritageTint(base,vec3(.88,.94,.95),.49),uv,vec2(1.61,.22),.79);
  if (tag==96.) return paintSteel(base,uv,vec2(1.18,1.65),.49);
  if (tag==97.) return paintPanels(base,uv,vec2(.78,1.42),.45);
  if (tag==98.) return paintPlaster(base,uv,.34);
  if (tag==100.) return paintPlaster(base,uv*.59,.54);
  if (tag==101.) return paintWood(base,uv,vec2(1.78,.24),.64);
  return base;
}
`;

const anubis = `
vec3 composeHeritageFinish(vec3 base, vec3 p, vec3 n, float tag) {
  vec2 uv=finishPlane(p,n);
  if (tag==92. || tag==91.) {
    vec3 limestone=heritageTint(base,vec3(1.07,1.03,.93),.48);
    float pitch=.103;
    float stratumDistance=abs(fract(uv.y/pitch+.5)-.5)*pitch;
    float stratum=finishLine(stratumDistance,.009,finishFootprint().y);
    vec2 block=tag==91. ? vec2(.72,.34) : vec2(1.13,.55);
    return paintBrick(limestone*(1.-.028*stratum),uv,block,.72);
  }
  if (tag==93. || tag==99.) return paintPanels(base,uv,vec2(.92,.73),.61);
  if (tag==94.) return paintPlaster(base,uv*.40,.58);
  if (tag==90. || tag==102.) return paintPlaster(base,uv,.74);
  if (tag==103.) return paintPanels(base,uv,vec2(2.13,1.44),.43);
  if (tag==95.) {
    vec3 bridgeWood=heritageTint(base,vec3(1.12,1.04,.89),.63);
    return paintWood(bridgeWood,uv,vec2(1.94,.25),.84);
  }
  if (tag==96.) return paintSteel(base,uv,vec2(1.32,1.77),.45);
  if (tag==97.) return paintPanels(base,uv,vec2(.79,1.31),.44);
  if (tag==98.) return paintPlaster(base,uv,.32);
  if (tag==100.) return paintPlaster(base,uv*.68,.57);
  if (tag==101.) return paintWood(base,uv,vec2(1.57,.29),.63);
  return base;
}
`;

export const heritageFinishes = Object.freeze({
  de_mirage: coatings+mirage,
  de_inferno: coatings+inferno,
  de_ancient: coatings+ancient,
  de_anubis: coatings+anubis,
});
