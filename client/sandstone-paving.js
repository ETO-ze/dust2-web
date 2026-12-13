// Distances are in metres, colours in linear RGB. The caller supplies screen
// derivatives before the material branch so filtering also works at silhouettes.
export const pavingGLSL = /* glsl */ `
float drPaveSeed(vec2 cell) {
  vec3 h = fract(cell.xyx * vec3(.1031, .1030, .0973));
  h += dot(h, h.yzx + 33.33);
  return fract((h.x + h.y) * h.z) - .5;
}

float drPaveCloud(vec2 uv) {
  vec2 f = fract(uv), cell = floor(uv);
  f = f*f*(3. - 2.*f);
  return mix(mix(drPaveSeed(cell), drPaveSeed(cell+vec2(1.,0.)), f.x),
             mix(drPaveSeed(cell+vec2(0.,1.)), drPaveSeed(cell+1.), f.x), f.y);
}

vec3 drPaving(vec3 base, vec3 p, vec3 dx, vec3 dy, vec3 n, float tag) {
  vec2 foot = max(abs(dx.xz) + abs(dy.xz), vec2(.0001));
  float span = max(foot.x, foot.y);
  float light = dot(base, vec3(.213, .715, .072));
  // The arcade canopy shares its original pigment with the street. Treat
  // its underside as lime plaster, with a recessed border at the wall line.
  if(tag==20. && n.y>.94 && p.y>3.90 && p.x>9.7 && p.x<23.58 &&
     p.z>9.79 && p.z<16.22 && (abs(p.y-4.877)<.003 || abs(p.y-4.064)<.003)){
    vec2 bounds=abs(p.y-4.877)<.003?
      min(p.xz-vec2(13.817,10.566),vec2(23.571,15.443)-p.xz):
      min(p.xz-vec2(9.804),vec2(13.97,16.205)-p.xz);
    float edge=min(bounds.x,bounds.y);
    vec3 lime=vec3(.516,.443,.358)*(.76+.24*smoothstep(0.,.28,edge));
    float aa=clamp(span*.48,.0005,.09);
    float trim=1.-smoothstep(.021-aa,.021+aa,abs(edge-.125));
    return mix(lime,vec3(.269,.199,.135),trim);
  }
  if (tag == 22.) {
    if (base.b < .01 && base.r > .24) {
      // Use the same world-space paint cadence on top and on the exposed face.
      bool turn = p.z < -40.;
      float u = turn ? p.z + 56.74 : p.x + (p.z < 21. ? 28.26 : 25.806);
      float pixel = turn ? foot.y : foot.x;
      float d = abs(fract(u / 3.25 - .25) - .5) * 3.25 - .8125;
      float red = smoothstep(-.004-.5*pixel, .004+.5*pixel, d);
      float joint = 1. - smoothstep(.003-.5*pixel,.008+.5*pixel,abs(d));
      vec3 paint = mix(vec3(.56,.496,.414),vec3(.405,.122,.081),red);
      return paint * (.77 + .23*n.y) * (1. - .29*joint*(1.-smoothstep(.03,.09,pixel)));
    }
    // The source already separates the painted red, light and plain curb stones.
    float red = smoothstep(.026, .066, base.r-base.g);
    vec3 chalk = mix(vec3(.24,.22,.19), vec3(.62,.536,.426), smoothstep(.11,.29,light));
    vec3 paint = mix(chalk, vec3(.445,.135,.086), red);
    return mix(base, paint, .70) * (.80 + .20*n.y);
  }
  // Do not print roads over shared roof panels, vertical tile fascias or walls.
  if (p.y >= 5.85 || n.y < .75) return base;
  float amount = (1. - smoothstep(5.2,5.85,p.y)) * smoothstep(.75,.92,n.y);
  vec2 q = p.xz;
  if (tag == 20. || tag == 24.) {
    bool sand = tag == 24.;
    vec2 field = mat2(.80,.60,-.60,.80) * q;
    float broad = drPaveCloud(field * (sand ? vec2(.47,1.1) : vec2(.72,.52)));
    float fine = 0.;
    if (span < .075) {
      float scale = sand ? 11. : 16.;
      fine = drPaveCloud(field * scale) * (1. - smoothstep(.014,.075,span));
    }
    vec3 colour = sand ? vec3(.555,.418,.271) : vec3(.137,.149,.159);
    float gain = sand ? .67 + .85*light : .66 + 1.8*light;
    vec3 bed = mix(base, colour * gain, sand ? .56 : .76);
    return mix(base, bed * (1. + .126*broad + (sand ? .084 : .175)*fine), amount);
  }
  if (tag != 21. && tag != 23.) return base;
  bool indoor = tag == 23.;
  vec2 size = indoor ? vec2(.585) : vec2(.82,.465);
  vec2 grid = q/size;
  if (!indoor) grid.x += .5 * mod(floor(grid.y),2.);
  vec2 edge = (.5 - abs(fract(grid)-.5))*size;
  vec2 seam = 1. - smoothstep(vec2(.002)-.5*foot, vec2(.006)+.5*foot, edge);
  vec2 lip = 1. - smoothstep(vec2(.003)-.5*foot, vec2(.017)+.5*foot, edge);
  float line = max(seam.x,seam.y);
  float relief = max(lip.x,lip.y) - line;
  float detail = 1. - smoothstep(.024,.105,span);
  float variation = drPaveSeed(floor(grid)) * (1. - smoothstep(.09,.28,span));
  vec3 stone = indoor ? vec3(.427,.338,.238) : vec3(.416,.359,.284);
  vec3 bed = mix(base, stone * (.56 + 1.46*light), indoor ? .58 : .51);
  bed *= 1. + .098*variation + detail*(.095*relief - .34*line);
  if (indoor) {
    // A small dark ceramic insert joins the four corners of the interior tiles.
    float insert = 1. - smoothstep(.050-span,.055+span,edge.x+edge.y);
    bed = mix(bed, vec3(.133,.17,.166)*(.53+1.5*light), insert*detail*.80);
  }
  return mix(base, bed, amount);
}
`;
