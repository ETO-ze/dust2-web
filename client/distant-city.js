import {BufferGeometry,Float32BufferAttribute,Mesh,ShaderMaterial} from 'three';

// A small, deterministic city beyond the construction site. All dimensions
// are in metres. The roofs and street blocks are real geometry, so a step to
// the side changes the view past a railing and reveals the next street.
export function distantCity(inverse) {
  let state=374213;
  const random=()=>((state=Math.imul(state,1664525)+1013904223>>>0)/4294967296);
  const points=[],facade=[],colors=[],indices=[];
  function quad(a,b,c,d,span,rise,style,tone,brightness) {
    const start=points.length/3;
    for(const p of [a,b,c,d]) {
      points.push(...p);
      colors.push(tone[0]*brightness,tone[1]*brightness,tone[2]*brightness);
    }
    facade.push(0,0,style, span,0,style, span,rise,style, 0,rise,style);
    indices.push(start,start+1,start+2,start+2,start+3,start);
  }
  const roof=[.64,.68,.69];
  function block(x,z,w,d,low,high,paint,kind,cap=roof) {
    const a=x-w*.5,b=x+w*.5,c=z-d*.5,e=z+d*.5;
    const A=[a,low,c],B=[b,low,c],C=[b,low,e],D=[a,low,e];
    const E=[a,high,c],F=[b,high,c],G=[b,high,e],H=[a,high,e];
    const h=high-low;
    quad(B,A,E,F,w,h,kind,paint,.79);
    quad(D,C,G,H,w,h,kind,paint,.96);
    quad(C,B,F,G,d,h,kind,paint,1.06);
    quad(A,D,H,E,d,h,kind,paint,.73);
    quad(E,H,G,F,d,w,-1,cap,1.05);
  }
  const palette=[
    [.45,.53,.59],[.55,.61,.64],[.48,.59,.65],[.72,.72,.70],
    [.62,.65,.67],[.62,.59,.55],[.46,.57,.62],[.49,.58,.66],
  ];
  const parcel=[.48,.51,.52], mechanical=[.51,.56,.59];
  const towers=[];
  for(let i=-10;i<=10;i++)for(let j=-10;j<=10;j++){
    const x=-28+i*29,z=6+j*27;
    const r=Math.hypot(i*29,j*27);
    if(r>276)continue;
    // The central block is occupied by the level's own building. No city
    // geometry extends onto the crane, catwalks or playable scaffolding.
    if(x>=-85&&x<=30&&z>=-47&&z<=59)continue;
    quad([x-14.5,0,z-13.5],[x-14.5,0,z+13.5],[x+14.5,0,z+13.5],[x+14.5,0,z-13.5],
      27,29,-2,parcel,.88+.1*random());
    if(random()<.068)continue;
    const w=14+random()*9.4,d=13+random()*8.3;
    const px=x+(random()-.5)*2.1,pz=z+(random()-.5)*2.4;
    const style=Math.floor(random()*4);
    const color=palette[Math.floor(random()*palette.length)];
    const high=random();
    let y=24+high*high*163+random()*36;
    if(r>89 && high>.823)y=216+random()*89;
    if(r>149 && high>.929)y+=26;
    if(r>164 && r<226 && high<.82)y+=113+49*high;
    if(r>224 && high<.82)y+=154+40*high;
    if(r<87)y=Math.min(173,y);
    towers.push({px,pz,w,d,y,color,style,r,kind:random()});
  }
  towers.sort((p,q)=>p.r-q.r);
  for(const {px,pz,w,d,y,color,style,r,kind} of towers) {
    const narrow=y>206;
    const h=narrow?y-15-random()*32:y;
    block(px,pz,w,d,0,h,color,style);
    if(narrow)block(px,pz,w*.82,d*.82,h,y,color,style);
    if(r<176 || y>238){
      block(px-1,pz+.35,w*.52,d*.32,y,y+2.8,mechanical,-1);
      if(kind<.46)block(px+w*.22,pz-d*.2,2.55,3.21,y,y+1.3,mechanical,-1);
      if(narrow && kind>.73)block(px-1.25,pz,.49,.49,y+2.8,y+10+random()*15,mechanical,-1);
      else if(kind<.22 && h>42)block(px+w*.27,pz-d*.23,w*.355,d*.32,y,y+4.45,mechanical,-1);
    }
  }
  const geometry=new BufferGeometry();
  geometry.setAttribute('position',new Float32BufferAttribute(points,3));
  geometry.setAttribute('facade',new Float32BufferAttribute(facade,3));
  geometry.setAttribute('finish',new Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  const material=new ShaderMaterial({
    toneMapped:false,
    vertexShader:`
      attribute vec3 facade, finish;
      varying vec3 vFacade,vColorCity,vCity;
      void main() {
        vFacade=facade;
        vColorCity=finish;
        vCity=position;
        gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      varying vec3 vFacade,vColorCity,vCity;
      void main() {
        vec3 eye=vCity-cameraPosition;
        float distanceToEye=length(eye);
        vec2 uv=vFacade.xy;
        float kind=vFacade.z;
        vec3 paint=vColorCity;
        vec2 tile=uv/vec2(2.02,3.46);
        vec2 filterWidth=clamp(fwidth(tile),vec2(.028),vec2(.46));
        if(kind>-.5){
          vec2 bar=abs(fract(tile)-.5);
          vec2 limit=kind<.5?vec2(.41,.424):kind<1.5?vec2(.34,.33):vec2(.471,.285);
          vec2 aperture=1.-smoothstep(limit-.52*filterWidth,limit+.52*filterWidth,bar);
          float variation=fract(dot(floor(tile),vec2(.78439,.1441)));
          vec3 reflected=mix(vec3(.32,.416,.495),vec3(.59,.708,.772),smoothstep(92.,325.,vCity.y));
          reflected+=(variation-.5)*.115;
          vec3 window=reflected*mix(.8,1.15,paint.b);
          paint=mix(paint,window,aperture.x*aperture.y*.83);
          if(kind>1.5)paint*=.94+.06*step(.16,fract(uv.x/5.7));
          if(kind>2.5){
            float channel=1.-smoothstep(.055,.11,abs(fract(uv.x/3.4)-.5));
            paint=mix(paint,vColorCity*1.17,.66*channel);
          }
        } else if(kind<-1.5) {
          vec2 curbs=min(uv,vec2(27.,29.)-uv);
          paint*=.72+.42*smoothstep(2.,2.42,min(curbs.x,curbs.y));
        }
        // Aerial perspective makes distant buildings and street level fade
        // into the same pale, hazy horizon as the existing panorama.
        float air=.246+.724*smoothstep(53.,324.,distanceToEye);
        air=mix(air,1.,.21*smoothstep(32.,205.,-eye.y));
        vec3 haze=mix(vec3(.831,.884,.92),vec3(.947,.968,.982),smoothstep(-112.,12.,eye.y));
        vec3 srgb=mix(paint,haze,air);
        gl_FragColor=vec4(pow(max(srgb,vec3(0.)),vec3(2.2)),1.);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh=new Mesh(geometry,material);
  mesh.name='distant_city';
  mesh.renderOrder=890;
  mesh.matrixAutoUpdate=false;
  mesh.matrix.copy(inverse);
  return mesh;
}
