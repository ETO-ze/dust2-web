// Only tag 7 is procedural. The returns, posts and frames keep their paint.
export function applySandstoneRail(material) {
  material.transparent = true;
  material.forceSinglePass = true;
  material.customProgramCacheKey = () => 'sandstone-rail-v1';
  material.onBeforeCompile = shader => {
    const varying = 'varying vec3 vRailPanel;';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + varying)
      .replace('#include <color_vertex>', `#include <color_vertex>
        vRailPanel = vec3(0.);
        #ifdef USE_COLOR_ALPHA
          vRailPanel = vec3(uv, 1. - step(.25, abs(color.a * 255. - 7.)));
          vColor.a = 1.;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        ${varying}
        vec2 railArea(vec2 t) {
          return floor(t) * .104 + min(fract(t), vec2(.104));
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 xy = vRailPanel.xy * vec2(.713, .780);
        vec2 lane = vec2(xy.x + xy.y, xy.x - xy.y) / .1524 + vec2(.11, .26);
        vec2 radius = clamp(.5 * fwidth(lane), vec2(.0001), vec2(.5));
        float spanY = max(fwidth(xy.y), .0001);
        if (vRailPanel.z > .999) {
          vec2 coverage = clamp((railArea(lane + radius) - railArea(lane - radius)) /
                                (2. * radius), 0., 1.);
          float opacity = 1. - (1. - coverage.x) * (1. - coverage.y);
          // Finish the cut ends with a slim, filtered top and bottom strip.
          float edge = min(xy.y, .780 - xy.y);
          float rim = clamp((.018 - edge) / spanY + .5, 0., min(1., .018 / spanY));
          opacity = mix(opacity, 1., rim);
          if (opacity < .002) discard;
          diffuseColor = vec4(.185, .104, .066, opacity);
        }`);
  };
}
