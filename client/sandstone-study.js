import {carGLSL} from './sandstone-cars.js';
import {makeGateAtlas} from './sandstone-doors.js';
import {makeFacadeAtlas} from './sandstone-facade.js';
import {portalGLSL} from './sandstone-portal.js';
import {pavingGLSL} from './sandstone-paving.js';
import {streetGLSL} from './sandstone-street.js';
import {buildingGLSL} from './sandstone-buildings.js';
import {makeSignAtlas,signGLSL} from './sandstone-signs.js';
import {makeCargoAtlas,cargoGLSL} from './sandstone-cargo.js';
import {sandstoneBrickGLSL} from './sandstone-brick.js';

// The spare alpha byte stores the surface class. On sealed windows R and G
// encode local UVs, B the elevation tint. No extra draw calls or UV buffer.
export function applySandstoneStudy(material) {
  material.customProgramCacheKey=()=>'sandstone-wall-v2';
  let atlas,gates,signs,freight;
  material.addEventListener('dispose',()=>{atlas?.dispose();gates?.dispose();signs?.dispose();freight?.dispose();atlas=gates=signs=freight=null;});
  material.onBeforeCompile=shader=>{
    shader.uniforms.drGlazing={value:atlas??=makeFacadeAtlas()};
    shader.uniforms.drGates={value:gates??=makeGateAtlas()};
    shader.uniforms.drSigns={value:signs??=makeSignAtlas()};
    shader.uniforms.drFreight={value:freight??=makeCargoAtlas()};
    const vary='varying vec3 vStoneWorld; varying vec2 vStoneTag;';
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\n'+vary)
      .replace('#include <color_vertex>',`#include <color_vertex>
        vStoneTag=vec2(0.);
        #ifdef USE_COLOR_ALPHA
          float surface=floor(255.*color.a+.5);
          vStoneTag=vec2(surface,surface*surface);
          vColor.a=1.;
        #endif`)
      .replace('#include <project_vertex>',`#include <project_vertex>
        // Only sealed glazing and verified flush service panels sit over
        // plaster. Never pull an entire wall or an open frame forward.
        bool dressing=vStoneTag.x==60. || vStoneTag.x==61.;
        if(((vStoneTag.x>=11. && vStoneTag.x<=13.) || dressing) && gl_Position.w>0.) {
          gl_Position.z-=abs(projectionMatrix[3][2])*.008/max(gl_Position.w,.2)
                        +1.8e-7*gl_Position.w;
        }`)
      .replace('#include <worldpos_vertex>',`#include <worldpos_vertex>
        vStoneWorld=(modelMatrix*vec4(transformed,1.)).xyz;`);
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\n'+vary+'\nuniform sampler2D drGlazing,drGates;\n'
        +carGLSL+portalGLSL+pavingGLSL+streetGLSL+buildingGLSL+signGLSL+cargoGLSL+sandstoneBrickGLSL)
      .replace('#include <color_fragment>',`#include <color_fragment>
        vec3 sx=dFdx(vStoneWorld), sy=dFdy(vStoneWorld);
        vec3 sn=abs(cross(sx,sy));
        vec3 normalAxis=sn/max(length(sn),1.e-12);
        float tag=floor(vStoneTag.x+.5);
        // Reject mixed triangles rather than interpolating across class IDs.
        if(abs(vStoneTag.y-vStoneTag.x*vStoneTag.x)>.015)tag=255.;
        vec3 pane=vec3(0.);
        #ifdef USE_COLOR_ALPHA
          pane=vColor.rgb;
        #endif
        // New A Long arches store signed world normals scaled by ambient
        // light in the colour attribute. The older 40/41 meshes keep RGB.
        vec3 drCarvedNormal=vec3(0.);
        if(tag==140. || tag==141.) {
          vec3 packedAxis=2.*pane-1.;
          float contact=length(packedAxis);
          drCarvedNormal=packedAxis/max(contact,1.e-5);
          normalAxis=abs(drCarvedNormal);
          vec3 pigment=tag==140.?vec3(.361,.318,.243):vec3(.310,.286,.247);
          diffuseColor.rgb=pigment*clamp(contact,.56,1.);
          tag-=100.;
        }
        vec2 st=vec2(pane.x,1.-pane.y)*(236./512.);
        vec2 gx=dFdx(st),gy=dFdy(st);
        if(tag==1. && sn.y < .25*max(sn.x,sn.z)) {
          vec2 uv=(sn.x>sn.z?vStoneWorld.zy:vStoneWorld.xy);
          vec2 footprint=max(sn.x>sn.z?abs(sx.zy)+abs(sy.zy):abs(sx.xy)+abs(sy.xy),vec2(.0002));
          diffuseColor.rgb=sandstoneBrick(diffuseColor.rgb,uv,footprint,vec2(.64,.28),vec3(.665,.571,.429),.375);
        } else if(tag==2.) {
          vec2 board=sn.y>max(sn.x,sn.z)?vStoneWorld.xz:(sn.x>sn.z?vStoneWorld.zy:vStoneWorld.xy);
          float light=dot(diffuseColor.rgb,vec3(.213,.715,.072));
          vec2 grainScale=vec2(.5/1.26,.5/.76);
          vec2 dx=sn.y>max(sn.x,sn.z)?sx.xz:(sn.x>sn.z?sx.zy:sx.xy);
          vec2 dy=sn.y>max(sn.x,sn.z)?sy.xz:(sn.x>sn.z?sy.zy:sy.xy);
          vec2 tile=vec2(.5)+clamp(fract(board*grainScale*2.)*.5,vec2(.003),vec2(.497));
          vec3 pine=textureGrad(drGlazing,tile,dx*grainScale,dy*grainScale).rgb;
          diffuseColor.rgb=mix(diffuseColor.rgb,pine*(.42+1.26*light),.83);
        } else if(tag==19.) {
          vec2 uvGate=vec2(.5*pane.b+.005+.49*pane.x,.005+.99*(1.-pane.y));
          vec2 scaleGate=vec2(.49,.99)*(512./236.);
          vec3 oak=textureGrad(drGates,uvGate,gx*scaleGate,gy*scaleGate).rgb;
          float edge=1.-step(1.e-7,abs(gx.x)+abs(gy.x));
          float warmth=smoothstep(-27.,-4.,vStoneWorld.z);
          vec3 tone=mix(vec3(.98,1.,1.03),vec3(1.035,1.,.964),warmth);
          float timber=smoothstep(.019,.11,oak.r-oak.b);
          vec3 honey=oak*vec3(1.22,1.32,1.44)+vec3(.045,.037,.029);
          diffuseColor.rgb=mix(mix(oak,honey,timber)*tone,vec3(.15,.099,.058),edge)*(.93+.13*normalAxis.z);
        } else if((tag>=51. && tag<=57.) || tag==59.) {
          diffuseColor.rgb=drCargo(pane,gx*(512./236.),gy*(512./236.),normalAxis,tag);
        } else if(tag==60. || tag==61.) {
          // Single-sheet vent / access cover. Integrate grille spacing
          // over the pixel footprint so distant slats fade to their mean.
          vec2 uv=pane.xy;
          vec2 px=max((abs(gx)+abs(gy))*(512./236.),vec2(.0001));
          vec2 rim=min(uv,1.-uv);
          vec2 inset=smoothstep(vec2(.066)-px*.56,vec2(.074)+px*.56,rim);
          vec3 frame=vec3(.245,.205,.15)*(.84+.32*uv.y);
          vec3 interior;
          if(tag==60.) {
            float slat=cos(uv.y*56.54867)*(1.-smoothstep(.025,.105,px.y));
            interior=vec3(.116,.135,.128)*(.85+.43*slat);
          } else {
            vec2 latch=abs(uv-vec2(.79,.5));
            vec2 mark=1.-smoothstep(vec2(.027,.085)-.5*px,vec2(.033,.095)+.5*px,latch);
            interior=vec3(.246,.257,.218)*(.86+.17*uv.y-.67*mark.x*mark.y);
          }
          diffuseColor.rgb=mix(frame,interior,inset.x*inset.y);
        } else if(tag==58.) {
          // Dusty adobe loads retain their own chipped outline. Fade joints at distance.
          float u=normalAxis.y>.72?vStoneWorld.x:(sn.x>sn.z?vStoneWorld.z:vStoneWorld.x);
          float h=normalAxis.y>.72?vStoneWorld.z:vStoneWorld.y;
          vec2 cell=vec2(u,h)/vec2(.43,.178);
          cell.x+=.5*mod(floor(cell.y),2.);
          vec2 edge=(.5-abs(fract(cell)-.5))*vec2(.43,.178);
          float aa=clamp(.55*max(length(sx),length(sy)),.0005,.08);
          float line=1.-smoothstep(.003-aa,.006+aa,min(edge.x,edge.y));
          float relief=(.14*drPaveSeed(floor(cell))-.29*line)*(1.-smoothstep(.009,.047,aa));
          diffuseColor.rgb=vec3(.424,.293,.177)*(.81+.17*normalAxis.z+.31*normalAxis.y)*(1.+relief);
        } else if(tag>=47. && tag<=49.) {
          vec2 gradientScale=vec2(512./236.,-512./236.);
          diffuseColor.rgb=drSign(diffuseColor.rgb,pane,gx*gradientScale,gy*gradientScale,tag);
        } else if(tag>=40. && tag<=46.) {
          diffuseColor.rgb=drPortal(diffuseColor.rgb,vStoneWorld,sx,sy,normalAxis,tag);
        } else if(tag>=33. && tag<=39.) {
          diffuseColor.rgb=drBuilding(diffuseColor.rgb,vStoneWorld,sx,sy,normalAxis,tag);
        } else if(tag>=25. && tag<=32.) {
          diffuseColor.rgb=drStreet(diffuseColor.rgb,vStoneWorld,sx,sy,normalAxis,tag);
        } else if(tag>=20. && tag<=24.) {
          diffuseColor.rgb=drPaving(diffuseColor.rgb,vStoneWorld,sx,sy,normalAxis,tag);
        } else if(tag==3. || tag==4.) {
          vec3 tint=tag==3.?vec3(.46,.378,.27):vec3(.111,.132,.136);
          diffuseColor.rgb=mix(diffuseColor.rgb,tint,.64)*(.89+.14*normalAxis.y);
          if(tag==3. && normalAxis.y<.25){
            float h=vStoneWorld.y+(abs(vStoneWorld.z+41.24)<3.?3.255:0.);
            float size=max(abs(sx.y)+abs(sy.y),.0001);
            float joint=abs(fract(h/.49+.5)-.5)*.49;
            float groove=1.-smoothstep(.003-.45*size,.007+.45*size,joint);
            float lip=1.-smoothstep(.005,.022,joint);
            float tone=fract(floor(h/.49)*.618)-.5;
            diffuseColor.rgb*=1.+(.083*tone-.32*groove+.081*lip)*(1.-smoothstep(.02,.10,size));
          }
        } else if(tag>=5. && tag<=10.) {
          diffuseColor.rgb=drCar(diffuseColor.rgb,vStoneWorld,sx,sy,normalAxis,tag);
        } else if(tag>=11. && tag<=13.) {
          vec2 corner=vec2(tag==12.?.5:0.,tag==13.?.5:0.);
          diffuseColor.rgb=textureGrad(drGlazing,corner+vec2(10./512.)+st,gx,gy).rgb*(.61+.56*pane.b);
        } else if(tag==14.) {
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.124,.175,.185),.65);
        } else if(tag>=15. && tag<=18.) {
          vec3 trim=tag==15.?vec3(.316,.273,.214):tag==16.?vec3(.376,.295,.216)
                   :tag==17.?vec3(.114,.139,.147):vec3(.271,.197,.136);
          diffuseColor.rgb=mix(diffuseColor.rgb,trim*(.84+.32*normalAxis.y),.52);
        }`);
  };
}
