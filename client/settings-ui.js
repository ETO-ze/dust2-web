import {mobileDevice} from './device-profile.js';
import { DEFAULT_CROSSHAIR, DONK_VIEWMODEL, normalizeViewmodel, normalizeCrosshair, decodeCrosshairCode } from '../shared/cs2-settings.js';
import { viewportSize } from '../shared/video-settings.js';
import { RESOLUTIONS, sceneResolution } from '../shared/render-quality.js';
import { Crosshair } from './crosshair.js';

export function mountSettings({controls,crosshair,getSettings,onSettings,usesFlatMap=()=>false,defaultQuality=()=> 'low',getBuffer,videoDefaults={aspect:'16:9',display:'bars'}}) {
  const modal=document.createElement('div');modal.className='overlay settings-overlay';modal.id='settings-menu';modal.hidden=true;
  modal.innerHTML=`<section class="config-card"><header><div><span class="eyebrow">PERSONAL SETTINGS</span><h2>游戏设置</h2></div><button id="close-settings">完成 ×</button></header><nav class="config-tabs"><button data-tab="video" class="selected">画面</button><button data-tab="mouse">鼠标</button><button data-tab="keys">键盘与按键</button><button data-tab="crosshair">准星</button></nav><div class="config-scroll"><section data-panel="video"><h3>画面与亮度</h3><label class="config-row">屏幕比例<select id="cs-aspect"><option value="16:9">16:9 · 宽屏</option><option value="4:3">4:3 · 经典</option></select></label><label class="config-row">显示模式<select id="cs-display"><option value="bars">保持比例 · 黑边</option><option value="stretch">拉伸至全屏</option></select></label><label class="config-row">画质<select id="cs-quality" aria-label="画质"><option value="low" selected>低画质 · 原始平光</option><option value="high">高画质 · 增强光影</option></select></label><label class="config-row">亮度 <output id="brightness-value"></output><input id="cs-brightness" aria-label="亮度" type="range" min="60" max="160" step="1"></label><div class="video-calibration"></div><p>亮度会同步影响地图、人物和第一人称武器。</p><button id="reset-video">恢复默认画面</button></section><section data-panel="mouse" hidden><h3>鼠标灵敏度</h3><p>使用 CS 的 sensitivity 数值：未开镜时每个鼠标计数转动 0.022° × 灵敏度。DPI 沿用你的鼠标设置。</p><label class="config-row">游戏内灵敏度<input id="cs-sensitivity" type="number" min="0.05" max="20" step="0.01"></label><label class="config-row">开镜灵敏度倍率<input id="cs-zoom-sensitivity" type="number" min="0.05" max="5" step="0.01"></label><small>优先请求浏览器原始鼠标输入。系统加速是否被绕过，取决于浏览器支持。AWP 右键依次切换 40°、10°、不开镜（4:3 水平视野）。</small></section><section data-panel="keys" hidden><div id="keybindings"></div></section><section data-panel="crosshair" hidden><div class="crosshair-preview"><div id="crosshair-preview-reticle"></div><span>实时预览</span></div><h3>准星参数</h3><p id="crosshair-units"></p><div class="crosshair-import"><input id="crosshair-code" aria-label="CS 准星分享代码" placeholder="CS 或 CSGO- 准星代码"><button id="import-crosshair">导入代码</button></div><p id="crosshair-import-status" role="status"></p><div id="crosshair-fields" class="crosshair-fields"></div><button id="reset-crosshair">恢复 donk 准星</button><a class="settings-source" href="https://prosettings.net/players/donk/" target="_blank" rel="noreferrer">查看 donk 配置 ↗</a></section></div></section>`;
  document.body.append(modal);
  const select=s=>modal.querySelector(s);
  controls.mountSettings(select('#keybindings'));
  const preview=new Crosshair(select('#crosshair-preview-reticle'),{settings:getSettings().crosshair,getViewport:crosshair.getViewport});
  const viewSection=document.createElement('fieldset');
  viewSection.className='viewmodel-fields';
  viewSection.innerHTML='<legend>持枪视角</legend>';
  const placementFields=[['fov','视野（4:3 水平）',54,68,1],['right','左右偏移',-2.5,2.5,.1],['forward','前后偏移',-2,2,.1],['up','高低偏移',-2,2,.1]];
  function showPlacement() {
    const current=normalizeViewmodel(getSettings().viewmodel);
    for (const [key] of placementFields) viewSection.querySelector('[name="'+key+'"]').value=current[key];
  }
  for (const [key,label,min,max,step] of placementFields) {
    const row=document.createElement('label');row.className='config-row';row.textContent=label;
    const input=document.createElement('input');
    Object.assign(input,{type:'number',name:key,min,max,step});
    input.addEventListener('change',()=>{
      onSettings({viewmodel:normalizeViewmodel({...getSettings().viewmodel,[key]:input.value})});showPlacement();
    });
    row.append(input);viewSection.append(row);
  }
  const resetPlacement=document.createElement('button');resetPlacement.textContent='使用 donk 持枪视角';
  resetPlacement.onclick=()=>{onSettings({viewmodel:{...DONK_VIEWMODEL}});showPlacement();};
  viewSection.append(resetPlacement);select('[data-panel=video]').append(viewSection);showPlacement();
  let returnFocus;
  function close(){modal.hidden=true;controls.clear();returnFocus?.focus();}
  select('#close-settings').onclick=close;
  modal.addEventListener('keydown',e=>{if(e.code==='Escape'&&!e.defaultPrevented){close();e.preventDefault();}});
  modal.querySelectorAll('[data-tab]').forEach(button=>button.onclick=()=>{
    modal.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('selected',b===button));
    modal.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p.dataset.panel!==button.dataset.tab);
    if(button.dataset.tab==='crosshair')preview.refreshLayout();
  });
  for(const [id,key,max] of [['cs-sensitivity','sensitivity',20],['cs-zoom-sensitivity','zoomSensitivity',5]]){
    select('#'+id).value=getSettings()[key];
    select('#'+id).onchange=e=>{const n=Number(e.target.value);if(!Number.isFinite(n)||n<.05||n>max){e.target.value=getSettings()[key];return;}onSettings({[key]:n});};
  }
  const mobile=mobileDevice();
  const qualityRow=select('#cs-quality').closest('label');
  select('[data-panel=video] h3').after(qualityRow);
  const resolutionRow=document.createElement('label');
  resolutionRow.className='config-row resolution-row';
  resolutionRow.innerHTML='<span>分辨率 <output id="cs-render-dimensions" aria-live="polite"></output></span><select id="cs-resolution" aria-label="分辨率"></select>';
  const preset=resolutionRow.querySelector('select');
  const labels={auto:'自动 · 推荐',native:'设备原生',scale:'自定义比例'};
  for(const value of RESOLUTIONS){
    if(mobile&&value==='1440')continue;
    preset.add(new Option(labels[value]||value+'p',value));
  }
  const scaleRow=document.createElement('label');
  scaleRow.className='config-row';
  scaleRow.innerHTML='渲染比例<select id="cs-flat-render-scale" aria-label="渲染比例"><option value="0.5">50%</option><option value="0.75">75%</option><option value="1">100%</option><option value="1.25">125%</option><option value="1.5">150%</option></select>';
  const clarityRow=document.createElement('label');clarityRow.className='config-row';
  clarityRow.innerHTML='手机清晰度<select id="cs-mobile-clarity"><option value="performance">省电</option><option value="clear">清晰 · 推荐</option><option value="sharp">高清</option></select>';
  const qualityHint=document.createElement('p');
  qualityHint.className='quality-hint';
  qualityRow.after(resolutionRow,scaleRow,clarityRow,qualityHint);
  function showDimensions(){
    const current=getSettings();
    const viewport=viewportSize(Math.round(globalThis.visualViewport?.width||innerWidth),
      Math.round(globalThis.visualViewport?.height||innerHeight),current);
    const size=getBuffer?.()||sceneResolution(viewport,{resolution:current.resolution,quality:current.quality,
      dpr:devicePixelRatio,mobile,flat:usesFlatMap(),scale:current.flatRenderScale,clarity:current.mobileClarity});
    select('#cs-render-dimensions').textContent=size.width+' × '+size.height;
  }
  function videoRefresh(){
    const current=getSettings();
    const value=current.resolution||'auto';
    if(value==='1440'&&mobile&&!preset.querySelector('[value="1440"]'))preset.add(new Option('1440p','1440'));
    preset.value=value;
    scaleRow.hidden=value!=='scale';
    clarityRow.hidden=!mobile||usesFlatMap()||value!=='auto'||current.quality!=='high';
    select('#cs-flat-render-scale').value=String(current.flatRenderScale||1);
    select('#cs-mobile-clarity').value=current.mobileClarity||'clear';
    for(const key of ['aspect','display','quality','brightness'])select('#cs-'+key).value=current[key];
    select('#brightness-value').textContent=current.brightness+'%';
    qualityHint.textContent=current.quality==='low'?
      '已关闭动态投影和材质反射。仍有卡顿时，可选 540p 或 360p。':
      '增强光影已开启。降低分辨率可减轻显卡负担，界面和准星保持清晰。';
    showDimensions();
  }
  for(const key of ['aspect','display','quality','resolution'])select('#cs-'+key).onchange=e=>{
    onSettings({[key]:e.target.value});videoRefresh();
  };
  select('#cs-flat-render-scale').onchange=e=>{onSettings({flatRenderScale:Number(e.target.value)});videoRefresh();};
  select('#cs-mobile-clarity').onchange=e=>{onSettings({mobileClarity:e.target.value});videoRefresh();};
  select('#cs-brightness').oninput=e=>{onSettings({brightness:Number(e.target.value)});videoRefresh();};
  select('#reset-video').onclick=()=>{onSettings({resolution:'auto',flatRenderScale:1,mobileClarity:'clear',quality:defaultQuality(),brightness:100,...videoDefaults});videoRefresh();};
  if(!getBuffer)window.addEventListener('resize',showDimensions);
  videoRefresh();
  const fields=[['size','长度',0,255,.1],['thickness','粗细',0,32,.1],['gap','间距',-3840,3840,.1],['alpha','透明度',0,255,1],['red','红',0,255,1],['green','绿',0,255,1],['blue','蓝',0,255,1],['outlineThickness','描边粗细',0,3,.5]];
  select('#crosshair-fields').innerHTML=fields.map(([key,label,min,max,step])=>`<label>${label}<input data-crosshair="${key}" type="number" min="${min}" max="${max}" step="${step}"></label>`).join('')+[['dot','中心点'],['outline','描边'],['tStyle','T 字形']].map(([key,label])=>`<label>${label}<input data-crosshair="${key}" type="checkbox"></label>`).join('');
  const referenceRow=document.createElement('label');
  referenceRow.innerHTML='基准高度（像素）<input data-crosshair="referenceHeight" type="number" min="240" max="16384" step="1">';
  select('#crosshair-fields').prepend(referenceRow);
  function refresh(value){const settings=normalizeCrosshair(value);select('#crosshair-units').textContent=settings.units==='pixels' ? '基准高度 '+settings.referenceHeight+' 像素 · 长度、粗细与间距随画面高度缩放。' : '经典 CS:GO 单位 · 已保留原准星代码的尺寸规则。';referenceRow.hidden=settings.units!=='pixels';onSettings({crosshair:settings});crosshair.configure?.(settings,{replace:true});preview.configure(settings,{replace:true});preview.update({alive:true});for(const el of modal.querySelectorAll('[data-crosshair]')){const v=settings[el.dataset.crosshair];if(el.type==='checkbox')el.checked=!!v;else el.value=v;} }
  const recoilLabel=document.createElement('label');recoilLabel.innerHTML='跟随后坐力<input data-crosshair="followRecoil" type="checkbox">';select('#crosshair-fields').append(recoilLabel);
  for(const el of modal.querySelectorAll('[data-crosshair]'))el.onchange=()=>refresh({...getSettings().crosshair,...(['red','green','blue'].includes(el.dataset.crosshair)?{color:5}:{}),[el.dataset.crosshair]:el.type==='checkbox'?el.checked:Number(el.value)});
  select('#reset-crosshair').onclick=()=>{refresh({...DEFAULT_CROSSHAIR});select('#crosshair-import-status').textContent='已应用 donk 准星（1280 × 960）。';};
  select('#import-crosshair').onclick=()=>{try{const code=select('#crosshair-code').value.trim();const decoded=decodeCrosshairCode(code);refresh(code.startsWith('CSGO-')?{...decoded,units:'legacy'}:decoded);select('#crosshair-import-status').textContent='准星已导入并保存。';}catch(error){select('#crosshair-import-status').textContent=error.message.includes('静态')?error.message:'无法读取准星代码，请检查是否复制完整。';}};
  refresh(getSettings().crosshair);
  return {element:modal,videoRefresh,open(){videoRefresh();returnFocus=document.activeElement;controls.clear();modal.hidden=false;preview.refreshLayout();select('#close-settings').focus();},close};
}
