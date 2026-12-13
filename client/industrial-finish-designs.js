// Original world-space finishes. One material pass for each camera view.
const industrialDetails = /* glsl */ `
vec3 industrialTint(vec3 base, vec3 colour, float amount) {
  float brightest = max(max(base.r,base.g),base.b);
  float spread = brightest - min(min(base.r,base.g),base.b);
  float saturation = spread / max(.08,brightest);
  float luminance = dot(base, vec3(.2126,.7152,.0722));
  return mix(base,colour*clamp(.62 + .95*luminance,.63,1.21),
             amount*(1.-.78*smoothstep(.10,.48,saturation)));
}

float industrialLine(float distanceToEdge, float width, float pixelSize) {
  return 1.-smoothstep(max(0.,width-pixelSize),width+pixelSize,distanceToEdge);
}

vec3 industrialRibs(vec3 base, vec2 uv, float pitch, float strength) {
  vec2 pixel = finishFootprint();
  float fade = 1.-smoothstep(.085,.32,pixel.x/pitch);
  float fold = fract(uv.x/pitch);
  float left = smoothstep(.21,.32,fold)*(1.-smoothstep(.37,.49,fold));
  float right = smoothstep(.51,.63,fold)*(1.-smoothstep(.68,.80,fold));
  float crown = smoothstep(.24,.36,fold)*(1.-smoothstep(.64,.75,fold));
  float broadSeams = abs(fract(uv.y/3.4+.39)-.5)*3.4;
  float join = industrialLine(broadSeams,.012,pixel.y)
    *(1.-smoothstep(.025,.072,pixel.y));
  return base*(1.+strength*(fade*(.13*left-.20*right+.032*crown)-.16*join));
}

vec3 industrialFasteners(vec3 base, vec2 uv, vec2 sheet, float darken) {
  vec2 pixels = finishFootprint();
  float lod = 1.-smoothstep(.007,.025,max(pixels.x,pixels.y));
  vec2 cell = fract(uv/sheet)*sheet;
  vec2 edge = min(cell,sheet-cell);
  vec2 d = edge - vec2(.044,.064);
  float aa = clamp(max(pixels.x,pixels.y)*.61,.001,.016);
  float inset = 1.-smoothstep(.012-aa,.016+aa,length(d));
  float head = 1.-smoothstep(.005-aa,.010+aa,length(d-vec2(.001,.002)));
  return base*(1.+lod*(.25*head-darken*inset));
}

vec3 industrialCloth(vec3 base, vec2 uv, vec3 tint) {
  vec2 footprint = finishFootprint();
  float grain = (.7*sin(uv.x*126.)+.3*sin(uv.y*142.))
    *(1.-smoothstep(.009,.028,max(footprint.x,footprint.y)));
  return paintPanels(industrialTint(base,tint,.19),uv,vec2(1.72,2.42),.28)*(1.+.025*grain);
}
`;

export const industrialFinishes = Object.freeze({
  de_nuke: industrialDetails + /* glsl */ `
vec3 composeIndustrialFinish(vec3 base, vec3 p, vec3 n, float tag) {
  vec3 normalAxis = abs(n);
  vec2 uv = finishPlane(p,normalAxis);
  bool horizontal = normalAxis.y > .76;
  vec3 zinc = vec3(.27,.37,.42);
  if (tag==96.) {
    // Fine vertical ribs and broad overlap seams in the light zinc cladding.
    vec3 metal = industrialTint(base,zinc,.30);
    return industrialRibs(metal,uv,.30,.95);
  }
  if (tag==97.) {
    // Larger enamel-painted steel plates with a double fold and fastener heads.
    vec2 sheet = horizontal ? vec2(1.25,2.42) : vec2(1.19,2.74);
    vec3 metal = industrialTint(base,vec3(.18,.28,.32),.29);
    return industrialFasteners(paintPanels(metal,uv,sheet,.86),uv,sheet,.26);
  }
  if (tag==98.) {
    vec3 metal = industrialTint(base,vec3(.12,.19,.235),.24);
    return paintSteel(metal,horizontal ? uv.yx : uv,vec2(.70,2.3),.46);
  }
  if (tag==93. || tag==99.) {
    vec3 concrete = industrialTint(base,vec3(.21,.27,.29),.23);
    return paintPanels(concrete,uv,tag==99. ? vec2(.86,.86) : vec2(3.35,3.35),.47);
  }
  if (tag==103.) {
    vec3 concrete = industrialTint(base,vec3(.25,.31,.34),.26);
    return industrialFasteners(paintPanels(concrete,uv,vec2(2.88,1.42),.51),
                               uv,vec2(2.88,1.42),.12);
  }
  if (tag==90. || tag==102.) {
    vec3 gypsum = industrialTint(base,vec3(.33,.395,.40),.26);
    return tag==102. ? paintPanels(gypsum,uv,vec2(1.22,2.44),.29)
                     : paintPlaster(gypsum,uv,.59);
  }
  if (tag==91. || tag==92.) {
    return paintBrick(industrialTint(base,vec3(.25,.28,.28),.17),uv,vec2(.44,.18),.55);
  }
  if (tag==94.) return paintRubble(base,uv,vec2(.12,.14),.34);
  if (tag==95.) return paintWood(industrialTint(base,vec3(.37,.25,.145),.23),
                                 uv,vec2(1.22,2.44),.67);
  if (tag==100.) return industrialCloth(base,uv,vec3(.23,.30,.31));
  if (tag==101.) return industrialRibs(industrialTint(base,zinc,.21),uv,.40,.46);
  return base;
}
`,
  de_train: industrialDetails + /* glsl */ `
vec3 composeIndustrialFinish(vec3 base, vec3 p, vec3 n, float tag) {
  vec3 normalAxis = abs(n);
  vec2 uv = finishPlane(p,normalAxis);
  bool horizontal = normalAxis.y > .76;
  vec3 iron = vec3(.235,.255,.266);
  if (tag==96.) {
    // Slight oxidation settles along the lower edge of the yard metal.
    float waterline = abs(fract(uv.y*.36+.77)-.5);
    vec3 metal = industrialTint(base,iron,.22);
    metal = mix(metal,metal*vec3(1.14,.89,.72),.25*(1.-smoothstep(.04,.28,waterline)));
    return industrialRibs(metal,uv,.38,.74);
  }
  if (tag==97.) {
    // Long carriage cassettes with welded seams and recessed rivets.
    vec2 sheet = horizontal ? vec2(1.32,2.28) : vec2(2.32,1.50);
    vec3 carriage = industrialTint(base,vec3(.26,.294,.33),.24);
    return industrialFasteners(paintPanels(carriage,uv,sheet,.75),uv,sheet,.28);
  }
  if (tag==98.) return paintSteel(industrialTint(base,vec3(.15,.21,.25),.24),
                                  horizontal ? uv.yx : uv,vec2(.62,2.65),.57);
  if (tag==91.) {
    // Muted warm bricks and clear, thin horizontal mortar.
    vec3 brick = industrialTint(base,vec3(.43,.285,.196),.40);
    return paintBrick(brick,uv,vec2(.39,.152),.84);
  }
  if (tag==92.) return paintBrick(industrialTint(base,vec3(.32,.29,.25),.29),
                                  uv,vec2(.66,.24),.63);
  if (tag==90. || tag==102.) {
    vec3 wall = industrialTint(base,vec3(.37,.355,.319),.28);
    return tag==102. ? paintPanels(wall,uv,vec2(1.25,2.50),.30)
                     : paintPlaster(wall,uv,.63);
  }
  if (tag==93. || tag==103.) {
    vec2 sheet = horizontal ? vec2(3.0,2.6) : vec2(2.9,1.54);
    return paintPanels(industrialTint(base,vec3(.30,.32,.32),.25),uv,sheet,.45);
  }
  if (tag==94.) return paintRubble(industrialTint(base,vec3(.25,.23,.206),.27),
                                   uv,vec2(.18,.15),.51);
  if (tag==95.) return paintWood(industrialTint(base,vec3(.38,.255,.151),.28),
                                 uv,vec2(1.72,.175),.75);
  if (tag==99.) return paintBrick(industrialTint(base,vec3(.34,.31,.28),.25),
                                  uv,vec2(.32,.17),.58);
  if (tag==100.) return industrialCloth(base,uv,vec3(.24,.28,.32));
  if (tag==101.) return industrialRibs(industrialTint(base,iron,.19),uv,.43,.57);
  return base;
}
`,
  de_vertigo: industrialDetails + /* glsl */ `
vec3 composeIndustrialFinish(vec3 base, vec3 p, vec3 n, float tag) {
  vec3 normalAxis = abs(n);
  vec2 uv = finishPlane(p,normalAxis);
  bool horizontal = normalAxis.y > .76;
  vec3 blueSteel = vec3(.20,.29,.35);
  if (tag==96.) {
    // Open construction decks use a denser rhythm than the finished hangar.
    return industrialRibs(industrialTint(base,blueSteel,.30),uv,.225,1.03);
  }
  if (tag==97.) {
    vec2 sheet = horizontal ? vec2(1.30,2.60) : vec2(.94,2.40);
    return industrialFasteners(paintPanels(industrialTint(base,blueSteel,.27),uv,sheet,.80),
                               uv,sheet,.29);
  }
  if (tag==98.) return paintSteel(industrialTint(base,vec3(.14,.217,.285),.28),
                                  horizontal ? uv.yx : uv,vec2(.56,2.44),.68);
  if (tag==103.) {
    // Cast-in-place concrete joints and fine form-tie marks.
    vec2 sheet = vec2(2.44,1.22);
    vec3 wall = industrialTint(base,vec3(.35,.39,.405),.32);
    return paintPlaster(industrialFasteners(paintPanels(wall,uv,sheet,.62),
                       uv,sheet,.17),uv,.45);
  }
  if (tag==93. || tag==99.) {
    vec2 sheet = tag==99. ? vec2(.80,1.06) : vec2(2.92,2.92);
    vec3 deck = industrialTint(base,vec3(.29,.337,.365),.26);
    return paintPlaster(paintPanels(deck,uv,sheet,.53),uv,.34);
  }
  if (tag==102. || tag==90.) {
    vec3 board = industrialTint(base,vec3(.48,.46,.40),.28);
    return paintPanels(board,uv,vec2(1.22,2.44),.46);
  }
  if (tag==95.) {
    // Large plywood sheets have elongated grain and neat edge breaks.
    vec3 ply = industrialTint(base,vec3(.49,.339,.201),.31);
    return paintWood(ply,uv,vec2(1.22,2.44),.78);
  }
  if (tag==91. || tag==92.) return paintBrick(industrialTint(base,vec3(.38,.34,.29),.27),
                                              uv,vec2(.61,.24),.52);
  if (tag==94.) return paintRubble(base,uv,vec2(.14,.17),.33);
  if (tag==100.) return industrialCloth(base,uv,vec3(.255,.31,.30));
  if (tag==101.) return industrialRibs(industrialTint(base,blueSteel,.21),uv,.36,.62);
  return base;
}
`
});
