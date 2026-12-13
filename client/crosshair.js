import { DEFAULT_CROSSHAIR, normalizeCrosshair } from '../shared/cs2-settings.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const COLORS = [[255,0,0], [0,255,0], [255,255,0], [0,0,255], [0,255,255]];
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Classic share codes predate CS2's September 2026 pixel-based settings.
// The old engine's line dimensions round ties to even; its gap is an integer
// pixel offset from the edge of the perpendicular bar, independent of height.
function roundEven(value) {
  const lower = Math.floor(value);
  return value - lower === .5 ? lower + (lower % 2) : Math.round(value);
}

export function crosshairGeometry(settings, state = {}) {
  const s = normalizeCrosshair(settings);
  const pixels = s.units === 'pixels';
  const scale = clamp(Number(state.viewportHeight) || 1080, 1, 16384) / (pixels ? s.referenceHeight : 480);
  const snap = pixels ? Math.round : roundEven;
  const sx = state.stretchX || 1, sy = state.stretchY || 1;
  const thickness = Math.max(1, snap(s.thickness * scale));
  const length = Math.max(0, snap(s.size * scale));
  const base = s.gapUseWeaponValue ? (state.weaponGap ?? 4) : 4;
  const spread = [2,3,5].includes(s.style) ? Math.max(0, state.spread || 0) : 0;
  const gap = (pixels ? Math.round(s.gap * scale) : Math.trunc(base + s.gap)) + Math.round(spread);
  const start = -Math.floor(thickness / 2), rects = [];
  const near = pixels ? 0 : start, far = pixels ? 0 : start + thickness;
  // Project both edges of the same logical pixel interval. Rounding a
  // stretched width and its gap separately can close one side of the centre.
  function add(x,y,width,height) {
    const left = Math.round(x * sx), top = Math.round(y * sy);
    rects.push({x:left || 0, y:top || 0, width:Math.max(1, Math.round((x + width) * sx) - left),
      height:Math.max(1, Math.round((y + height) * sy) - top)});
  }
  // Place opposite arms by reflection about the optical axis. Preserve the
  // native stroke width even when an odd number of pixels straddles that axis.
  if (state.alignToRay) {
    const axis = stretch => {
      const bar = Math.max(1, Math.round((start + thickness) * stretch) - Math.round(start * stretch));
      const inner = pixels ? Math.round(gap * stretch) : bar / 2 + Math.round(gap * stretch);
      const end = pixels ? Math.round((gap + length) * stretch) : bar / 2 + Math.round((gap + length) * stretch);
      return {bar, inner, arm:Math.max(1, end - inner)};
    };
    const x = axis(sx), y = axis(sy);
    if (length) {
      if (!s.tStyle) rects.push({x:-x.bar/2, y:-y.inner-y.arm, width:x.bar, height:y.arm});
      rects.push({x:-x.bar/2, y:y.inner, width:x.bar, height:y.arm},
        {x:-x.inner-x.arm, y:-y.bar/2, width:x.arm, height:y.bar},
        {x:x.inner, y:-y.bar/2, width:x.arm, height:y.bar});
    }
    if (s.dot) rects.push({x:-x.bar/2,y:-y.bar/2,width:x.bar,height:y.bar});
  } else {
  if (length) {
    if (!s.tStyle) add(start, near - gap - length, thickness, length);
    add(start, far + gap, thickness, length);
    add(near - gap - length, start, length, thickness);
    add(far + gap, start, length, thickness);
  }
  if (s.dot) add(start, start, thickness, thickness);
  }
  const outline = s.outline && s.outlineThickness > 0 ? Math.max(1, Math.round(s.outlineThickness * (pixels ? scale : 1))) : 0;
  return {rects, outline, outlineColor:pixels ? [s.outlineRed,s.outlineGreen,s.outlineBlue] : [0,0,0], outlineOpacity:pixels ? s.outlineAlpha/255 : 1, outlineX:outline && Math.max(1, Math.round(outline * sx)),
    outlineY:outline && Math.max(1, Math.round(outline * sy)),
    color:s.color === 5 ? [s.red,s.green,s.blue] : COLORS[s.color], opacity:s.useAlpha ? s.alpha / 255 : 1};
}

export function showsWeaponCrosshair({alive = true, scoped = false, zoomStyle = '', bombCamera = false} = {}) {
  return alive && !bombCamera && !scoped && zoomStyle !== 'scope';
}

function svgFor(document) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('shape-rendering', 'geometricPrecision');
  svg.setAttribute('preserveAspectRatio', 'none');
  Object.assign(svg.style, {position:'absolute', overflow:'visible', pointerEvents:'none', filter:'none'});
  svg.append(document.createElementNS(SVG_NS, 'g'));
  return svg;
}

// Blink also snaps the SVG's CSS viewport before rasterising. Pick a CSS
// interval that is a whole number of both CSS and physical pixels, including
// fractional Windows scaling and browser zoom.
function pixelGrid(dpr) {
  for (let step = 1; step <= 64; step++) {
    if (Math.abs(step * dpr - Math.round(step * dpr)) < .00001) return step * Math.ceil(8 / step);
  }
  return 0;
}

function axisBounds(center, radius, layout, span) {
  const {grid, dpr} = layout;
  const first = grid ? Math.floor((center - radius) / (grid * dpr)) * grid : 0;
  const last = grid ? Math.ceil((center + radius) / (grid * dpr)) * grid : span;
  const length = Math.max(1, last - first);
  return {first, length, origin:Math.round(first * dpr) - center, pixels:Math.round(length * dpr)};
}

function draw(svg, geometry, layout, anchorLeft, anchorTop, centerX, centerY) {
  const {rects, outlineX, outlineY, color, opacity} = geometry;
  const group = svg.firstElementChild, outlines = outlineX > 0;
  const packed = rgb => 'rgb(' + rgb.join(',') + ')';
  group.setAttribute('opacity', opacity);
  // The SVG coordinate system is physical display pixels. Its small bounding
  // box is aligned to whole pixels, outside the HUD's stretched transform.
  let radiusX = 1, radiusY = 1;
  for (const r of rects) {
    radiusX = Math.max(radiusX, -r.x + outlineX, r.x + r.width + outlineX);
    radiusY = Math.max(radiusY, -r.y + outlineY, r.y + r.height + outlineY);
  }
  const x = axisBounds(centerX, radiusX, layout, layout.windowWidth);
  const y = axisBounds(centerY, radiusY, layout, layout.windowHeight);
  svg.setAttribute('viewBox', [x.origin,y.origin,x.pixels,y.pixels].join(' '));
  Object.assign(svg.style, {left:(x.first - anchorLeft) + 'px', top:(y.first - anchorTop) + 'px',
    width:x.length + 'px', height:y.length + 'px'});
  const count = rects.length * (outlines ? 2 : 1);
  while (group.childElementCount < count) group.append(svg.ownerDocument.createElementNS(SVG_NS, 'rect'));
  while (group.childElementCount > count) group.lastElementChild.remove();
  for (let i = 0; i < count; i++) {
    const stroke = outlines && i < rects.length, r = rects[i % rects.length];
    const px = stroke ? outlineX : 0, py = stroke ? outlineY : 0, node = group.children[i];
    node.setAttribute('x', r.x - px);
    node.setAttribute('y', r.y - py);
    node.setAttribute('width', r.width + 2 * px);
    node.setAttribute('height', r.height + 2 * py);
    if (geometry.round) {node.setAttribute('rx',r.width/2);node.setAttribute('ry',r.height/2);}
    else {node.removeAttribute('rx');node.removeAttribute('ry');}
    node.setAttribute('fill', stroke ? packed(geometry.outlineColor) : packed(color));
    node.setAttribute('fill-opacity', stroke ? geometry.outlineOpacity : 1);
  }
}

export class Crosshair {
  constructor(container, {settings = DEFAULT_CROSSHAIR, getViewport, aimSurface, scopeViewport} = {}) {
    if (!container?.ownerDocument) throw new TypeError('Crosshair needs a DOM container');
    this.container = container;
    this.window = container.ownerDocument.defaultView;
    this.aimSurface = aimSurface;
    this.scopeViewport = scopeViewport;
    if (aimSurface) Object.assign(container.style, {left:'0px', top:'0px'});
    this.getViewport = getViewport || (() => ({height:this.window.innerHeight, width:this.window.innerWidth}));
    this.settings = normalizeCrosshair(settings);
    this.state = {alive:true, scoped:false, spread:0};
    this.svg = svgFor(container.ownerDocument);
    container.replaceChildren(this.svg);
    if (scopeViewport) {
      scopeViewport.dataset.projectedReticle='true';
      this.scopeSvg=svgFor(container.ownerDocument);
      container.append(this.scopeSvg);
    }
    this.onResize = () => this.refreshLayout();
    this.window?.addEventListener('resize', this.onResize);
    this.window?.visualViewport?.addEventListener('scroll', this.onResize);
    if (aimSurface && this.window?.ResizeObserver) {
      this.observer = new this.window.ResizeObserver(this.onResize);
      this.observer.observe(aimSurface);
      if (scopeViewport) this.observer.observe(scopeViewport);
    }
    this.onPixelRatio = () => {
      this.pixelRatioQuery?.removeEventListener('change',this.onPixelRatio);
      this.pixelRatioQuery = this.window?.matchMedia?.('(resolution: ' + (this.window.devicePixelRatio || 1) + 'dppx)');
      this.pixelRatioQuery?.addEventListener('change',this.onPixelRatio);
      this.refreshLayout();
    };
    this.onPixelRatio();
  }

  refreshLayout() {
    const v = this.getViewport(), dpr = this.window?.devicePixelRatio || 1;
    const {left,top} = this.container.getBoundingClientRect();
    const surface = this.aimSurface?.getBoundingClientRect();
    const cx = surface?.width ? surface.left + surface.width/2 : left;
    const cy = surface?.height ? surface.top + surface.height/2 : top;
    const hud = this.scopeViewport?.getBoundingClientRect();
    if (hud?.width && hud.height) {
      this.scopeViewport.style.setProperty('--scope-x', (cx - hud.left) * 100 / hud.width + '%');
      this.scopeViewport.style.setProperty('--scope-y', (cy - hud.top) * 100 / hud.height + '%');
    }
    this.layout = {dpr, grid:pixelGrid(dpr), left, top, centerX:cx*dpr, centerY:cy*dpr, scopeDiameter:Math.min(v.width,v.height)*.98*dpr,alignToRay:true, windowWidth:this.window.innerWidth, windowHeight:this.window.innerHeight,
      viewportHeight:Math.round(v.height * dpr), stretchX:(v.displayWidth || v.width) / v.width,
      stretchY:(v.displayHeight || v.height) / v.height};
    this.render(true);
  }

  configure(settings = {}, {replace=false} = {}) {
    this.settings = normalizeCrosshair(replace ? settings : {...this.settings,...settings});
    this.render(true);
    return this.settings;
  }

  update(state = {}) {
    Object.assign(this.state, state);
    this.render();
  }

  render(force = false) {
    const visible = showsWeaponCrosshair(this.state);
    const {dpr, left, top} = this.layout;
    if(this.scopeSvg)this.renderScope(force);
    const spread = [2,3,5].includes(this.settings.style) ? Math.round((this.state.spread || 0) * dpr) : 0;
    const rx = this.settings.followRecoil ? Math.round((this.state.recoilX || 0) * dpr) : 0;
    const ry = this.settings.followRecoil ? Math.round((this.state.recoilY || 0) * dpr) : 0;
    const weaponGap = this.settings.gapUseWeaponValue ? this.state.weaponGap : 4;
    if (!force && visible === this.visible && spread === this.spread && rx === this.rx && ry === this.ry && weaponGap === this.weaponGap) return;
    this.visible = visible; this.spread = spread; this.rx = rx; this.ry = ry; this.weaponGap = weaponGap;
    this.svg.style.display = visible ? 'block' : 'none';
    if (visible) draw(this.svg, crosshairGeometry(this.settings, {...this.layout, spread, weaponGap}),
      this.layout, left, top, this.layout.centerX + rx, this.layout.centerY + ry);
  }

  renderScope(force) {
    const {scoped,zoomStyle,alive,bombCamera,scopeBlur=0}=this.state;
    const mode=scoped&&alive&&!bombCamera?zoomStyle:'';
    const blur=mode==='scope'?Math.round(scopeBlur*10)/10:0;
    if(!force && mode===this.scopeMode && blur===this.scopeBlur)return;
    this.scopeMode=mode;this.scopeBlur=blur;
    const active=mode==='scope'||mode==='optic';
    this.scopeSvg.style.display=active?'block':'none';
    if(!active)return;
    const l=this.layout,dx=l.stretchX,dy=l.stretchY;
    const width=l.scopeDiameter*dx,height=l.scopeDiameter*dy,sx=l.dpr*dx,sy=l.dpr*dy;
    const dot=mode==='optic';
    const rects=dot?[{x:-1.5*sx,y:-1.5*sy,width:3*sx,height:3*sy}]:
      [{x:-width/2,y:-sy/2,width,height:sy},{x:-sx/2,y:-height/2,width:sx,height}];
    draw(this.scopeSvg,{rects,outlineX:0,outlineY:0,color:dot?[255,52,52]:[22,22,22],opacity:1,round:dot},
      l,l.left,l.top,l.centerX,l.centerY);
    this.scopeSvg.style.filter=blur?'blur('+blur+'px)':'none';
  }

  renderPreview(container, settings = this.settings) {
    if (!container?.ownerDocument) throw new TypeError('Crosshair preview needs a DOM container');
    const previous = container.querySelector('svg[data-crosshair-preview]');
    previous?.remove();
    if (!container.style.position || container.style.position === 'static') container.style.position = 'relative';
    const svg = svgFor(container.ownerDocument), rect = container.getBoundingClientRect(), {dpr} = this.layout;
    svg.dataset.crosshairPreview = 'true';
    const x = (rect.left + rect.width / 2) * dpr, y = (rect.top + rect.height / 2) * dpr;
    draw(svg, crosshairGeometry(settings, this.layout), this.layout, rect.left, rect.top, x, y);
    container.append(svg);
    return svg;
  }

  dispose() {
    this.window?.removeEventListener('resize', this.onResize);
    this.window?.visualViewport?.removeEventListener('scroll', this.onResize);
    this.observer?.disconnect();
    if(this.scopeViewport)delete this.scopeViewport.dataset.projectedReticle;
    this.scopeSvg?.remove();
    this.pixelRatioQuery?.removeEventListener('change',this.onPixelRatio);
    this.svg.remove();
  }
}
