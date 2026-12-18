export const normalizeClarity=value=>['performance','sharp'].includes(value)?value:'clear';

/** CSS layout and camera aspect stay unchanged; only the 3D drawing buffer changes. */
export function renderPixelRatio({width,height,dpr=1,mobile=false,quality='low',clarity='clear'}={}){
  const area=Math.max(1,width*height),density=Number.isFinite(dpr)?Math.max(.1,dpr):1;
  if(!mobile)return Math.min(quality==='low'?1:1.5,density,Math.sqrt((quality==='low'?1440000:2073600)/area));
  const profile={performance:{ratio:1,pixels:921600},clear:{ratio:2,pixels:1600000},sharp:{ratio:3,pixels:2400000}}[normalizeClarity(clarity)];
  return Math.min(density,profile.ratio,Math.sqrt(profile.pixels/area));
}

export function normalizeFlatScale(value) {
  const scale = Number(value);
  return [0.5, 0.75, 1, 1.25, 1.5].includes(scale) ? scale : 1;
}

/** Percentages use the native display density up to the base pixel budget.
 * Scale the actual display rectangle so 4:3 stretch does not first render a
 * narrower framebuffer and then blur it horizontally in the compositor.
 */
export function flatDrawingBuffer(viewport, {dpr = 1, mobile = false, scale = 1, maxDimension = 8192} = {}) {
  const width = Math.max(1, Math.round(viewport.displayWidth));
  const height = Math.max(1, Math.round(viewport.displayHeight));
  const area = width * height;
  const density = Number.isFinite(dpr) ? Math.max(0.1, dpr) : 1;
  const native = Math.min(density, Math.sqrt((mobile ? 2600000 : 3686400) / area));
  const ratio = Math.min(native * normalizeFlatScale(scale),
    Math.sqrt((mobile ? 3400000 : 8294400) / area), maxDimension / Math.max(width, height));
  return {width, height, ratio};
}

export const RESOLUTIONS=Object.freeze(['auto','native','360','480','540','720','900','1080','1440','scale']);
export const normalizeResolution=value=>(typeof value==='string'||typeof value==='number')&&RESOLUTIONS.includes(String(value))?String(value):'auto';
export function savedResolution(settings={}){
  const legacy=normalizeFlatScale(settings.flatRenderScale)!==1;
  return normalizeResolution(settings.resolution??(legacy?'scale':'auto'));
}

// A user's explicit selection always wins, even on battery-limited hardware.
export function recommendedQuality({mobile=false,cores=0,memory=0}={}){
  return mobile||(cores>0&&cores<=4)||(memory>0&&memory<=4)?'low':'high';
}

// All values describe only the 3D image. Keep the CSS viewport, aspect,
// touch hit targets, scope and aiming sensitivity out of the pixel budget.
export function sceneResolution(viewport,{
  resolution='auto',quality='high',mobile=false,dpr=1,flat=true,
  scale=1,clarity='clear',maxDimension=8192
}={}){
  const mode=normalizeResolution(resolution);
  const width=Math.max(1,Math.round(viewport.displayWidth||viewport.width||1));
  const height=Math.max(1,Math.round(viewport.displayHeight||viewport.height||1));
  const density=Number.isFinite(dpr)&&dpr>0?dpr:1;
  const limit=Math.max(1,Math.floor(Number(maxDimension)||8192));
  const area=width*height;
  let ratio;
  if(mode==='scale'||(mode==='auto'&&quality==='high'&&flat)){
    ratio=flatDrawingBuffer({displayWidth:width,displayHeight:height},{
      dpr:density,scale:mode==='scale'?scale:1,mobile,maxDimension:limit
    }).ratio;
  }else if(mode==='auto'){
    if(quality==='low'){
      const short=mobile?540:720;
      ratio=Math.min(density,short/Math.min(width,height),
        Math.sqrt((mobile?518400:921600)/area));
    }else{
      ratio=renderPixelRatio({width,height,dpr:density,mobile,quality,clarity});
    }
  }else if(mode==='native')ratio=density;
  else ratio=Number(mode)/Math.min(width,height);
  const pixels=mobile?3400000:8294400;
  ratio=Math.min(ratio,Math.sqrt(pixels/area),limit/Math.max(width,height));
  // Avoid rounding a requested 720-line buffer to 719 at fractional DPR.
  const round=n=>Math.max(1,Math.floor(n*ratio+1e-7));
  return {width:round(width),height:round(height)};
}
