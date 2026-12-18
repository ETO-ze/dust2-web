// The touch deck is local SVG so it remains available offline and at high pixel density.
import {UTILITY_IDS} from '../shared/equipment.js';

const utilityNames={hegrenade:'高爆',flashbang:'闪光',smokegrenade:'烟雾',molotov:'燃烧',incgrenade:'燃烧',decoy:'诱饵'};
export function utilityChoices(counts){
 return UTILITY_IDS.filter(id=>Number.isInteger(counts?.[id])&&counts[id]>0)
   .map(id=>({id,label:utilityNames[id],count:counts[id]}));
}

export function pickerBounds(anchor,view,count){
 const edge=8,gap=10;
 const width=Math.min(view.width-2*edge,Math.max(56,Math.min(76,anchor.width*1.4))*count);
 const height=Math.min(view.height-2*edge,Math.max(50,Math.min(66,anchor.height*1.4)));
 const x=anchor.left+anchor.width/2-width/2;
 const y=anchor.top>height+gap+edge?anchor.top-height-gap:anchor.top+anchor.height+gap;
 return {width,height,left:Math.max(edge,Math.min(x,view.width-width-edge)),top:Math.max(edge,Math.min(y,view.height-height-edge))};
}
export function pickerChoice(box,count,x,y){
 if(!box||x<box.left||x>=box.left+box.width||y<box.top||y>=box.top+box.height)return -1;
 return Math.floor((x-box.left)*count/box.width);
}

const glyphs={
 fire:'M10 4a8.3 8.3 0 1 0 4 0M12 1v6m0 10v6M1 12h6m10 0h6M12 10a2 2 0 1 1 0 4a2 2 0 1 1 0-4',
 altFire:'M5 2H2v5m17-5h3v5M5 22H2v-5m17 5h3v-5M12 5v4m0 6v4M5 12h4m6 0h4M7 7a7 7 0 1 0 10 0a7 7 0 0 0-10 0',
 inspect:'M2 12Q12 -2 22 12Q12 26 2 12ZM9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
 previous:'M4 5v14M20 5 7 12l13 7Z',
 next:'M20 5v14M4 5l13 7-13 7Z',
 mode:'M3 7h16l-4-4m6 14H5l4 4M3 12h7m4 0h7',
 heavy:'M4 19 16 7l5-4-2 7L7 22Zm-1-5 7 7',
 jump:'m4 11 8-8 8 8M12 4v13m-8 3h16',
 crouch:'M3 20h18M5 9l7 6 7-6m-14-6 7 6 7-6',
 walk:'M10 7a3 4 0 1 0-6 0v5h6Zm-5 9v1a2 2 0 0 0 4 0v-1Zm15-4a3 4 0 1 0-6 0v4h6Zm-5 7v1a2 2 0 0 0 4 0v-1Z',
 interact:'M7 12V5a1.6 1.6 0 0 1 3 0v6-8a1.6 1.6 0 0 1 3 0v8-6a1.6 1.6 0 0 1 3 0v7-4a1.6 1.6 0 0 1 3 0v7l-2 6H9l-6-8q-1-3 2-2l2 2Z',
 reload:'M4 10a8 8 0 0 1 14-3l2 3m0-6v6h-6m6 4a8 8 0 0 1-14 3l-2-3m0 6v-6h6',
 menu:'M3 6h18M3 12h18M3 18h18',
 buy:'M4 8h16l1 13H3Zm5 2V6a3 3 0 0 1 6 0v4',
 chatTeam:'M3 4h18v13H9l-5 4V4m4 6h8',
 room:'M5 21V4l12-2v19M3 21h18M14 11v2',
 scoreboard:'M3 20V9h4v11Zm7 0V3h4v17Zm7 0v-8h4v8Z',
 fullscreen:'M9 4H3v6m18 0V4h-6M3 14v6h6m6 0h6v-6',
 drop:'M12 3v13m-5-5 5 5 5-5M4 16v4h16v-4'
};
function button(action,label,attributes=''){
 const icon=glyphs[action]?`<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${glyphs[action]}"/></svg>`:'';
 const key=['room','fullscreen'].includes(action)?'touch-command':'action';
 return `<button type="button" data-${key}="${action}" ${attributes} aria-label="${label}">${icon}<span>${label}</span></button>`;
}
export function deckMarkup(){
 const equipment=[['primary','主武器'],['secondary','手枪'],['knife','刀'],['utility','道具'],['bomb','C4']];
 return `<div class="touch-look" data-touch-kind="look" aria-label="滑动瞄准区域"></div>
  <div class="touch-move-pad" data-touch-kind="move" aria-label="左侧浮动摇杆区"></div>
  <div class="touch-joystick" data-touch-kind="move" role="group" aria-label="移动摇杆"><i></i><span>移动</span></div>
  <div class="touch-toolbar">
   ${button('buy','商店')+button('scoreboard','战况')+button('chatTeam','聊天')+button('room','房间')+button('fullscreen','全屏')+button('menu','菜单')}
  </div>
  ${button('inspect','检视','class="touch-inspect"')}
  <div class="touch-combat">
   ${button('fire','开火','class="touch-fire"')+button('altFire','开镜','class="touch-alt"')+button('jump','跳跃','class="touch-jump"')+button('reload','换弹','class="touch-reload"')+button('crouch','蹲下','class="touch-crouch"')+button('interact','拾取','class="touch-use"')}
  </div>
  <div class="touch-weapons">${equipment.map(([id,name],i)=>button(id,name,'data-slot="'+(i+1)+'"')).join('')}${button('drop','丢弃')}</div>
  ${button('walk','静步','class="touch-walk" data-toggle')+button('fire','左开火','class="touch-side-fire" data-layout-id="sideFire" data-touch-kind="button"')}
  <div class="touch-throw" hidden><span>按住准备 · 松手投出</span><button data-throw="full">远投</button><button data-throw="lob">中投</button><button data-throw="drop">近投</button><button data-touch-command="cancel">取消</button></div>
  <div class="touch-picker" role="group" aria-label="滑动选道具" hidden></div>
  <div class="touch-portrait-note">建议横屏游玩 · 右侧滑动瞄准</div>`;
}

// Keep a stable key in custom layouts while reflecting the actual allowed action.
// TouchInput owns the action captured at finger down until it is released.
export function auxiliary(state={}){
 if(state.spectator)return {label:'上一位',action:'altFire',icon:'previous'};
 if(state.slot===3)return {label:'重刀',action:'altFire',icon:'heavy'};
 if(state.slot===4||state.slot===5)return null;
 if(state.burstWeapon)return {label:'切模式',action:'altFire',icon:'mode'};
 if(state.zoomWeapon)return {label:'开镜',action:'altFire',icon:'altFire'};
 // Inspection has its own movable button, independent of right click.
 return null;
}
export function labelButton(button,name,icon){
 if(icon&&button.dataset.icon!==icon&&glyphs[icon]){
  button.dataset.icon=icon;
  button.querySelector('path')?.setAttribute('d',glyphs[icon]);
 }
 if(button.getAttribute('aria-label')===name)return;
 button.setAttribute('aria-label',name);
 button.querySelector('span').textContent=name;
}
