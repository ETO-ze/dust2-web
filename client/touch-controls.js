import {mountTouchLayout} from './touch-layout-editor.js';
import {TouchInput,normalizeTouch,normalizeTouchStyle,stickVisual,touchLookDelta,touchModeEnabled,TOUCH_STYLE_KEY} from '../shared/touch-input.js';
import {deckMarkup,labelButton,auxiliary,utilityChoices,pickerBounds,pickerChoice} from './touch-deck.js';
import './touch-controls.css';
import './touch-thumb.css';

export class TouchControls {
 constructor({controls,storage,onLook,onCancel,onMode,onRoom,onFullscreen,onSelectUtility,getFov}){
  Object.assign(this,{controls,storage,onCancel,onMode,onRoom,onSelectUtility});
  this.settings=normalizeTouch(storage.readJSON('dust2.touch.v1'));
  this.style=normalizeTouchStyle(storage.readJSON(TOUCH_STYLE_KEY));
  this.active=false;
  this.throwMode='full';
  this.media=matchMedia('(pointer: coarse)');
  this.enabled=false;
  const root=this.element=document.createElement('div');
  root.id='touch-controls';
  root.hidden=true;
  root.setAttribute('aria-label','触屏游戏控制');
  root.innerHTML=deckMarkup();
  document.body.append(root);
  this.buttons=[...root.querySelectorAll('[data-action]')];
  this.stick=root.querySelector('.touch-joystick');
  this.knob=this.stick.querySelector('i');
  this.fire=root.querySelector('.touch-fire');
  this.alt=root.querySelector('.touch-alt');
  this.use=root.querySelector('.touch-use');
  this.throwBar=root.querySelector('.touch-throw');
  this.picker=root.querySelector('.touch-picker');
  this.utility=root.querySelector('[data-action=utility]');
  this.input=new TouchInput({
   uniqueLook:true,fireSlop:3,
   onAction:(a,held,id)=>controls.setVirtual(a,held,'touch-'+id),
   onLook:(dx,dy)=>onLook(touchLookDelta(dx,dy,Math.min(innerWidth,innerHeight),this.settings.sensitivity,getFov())),
   onCancel:()=>this.onCancel()
  });
  root.addEventListener('pointerdown',e=>this.begin(e));
  root.addEventListener('pointermove',e=>{
   if(!this.input.pointers.has(e.pointerId))return;
   e.preventDefault();
   this.movePicker(e);
   this.input.move(e.pointerId,e.clientX,e.clientY);
   if(this.input.pointers.get(e.pointerId)===this.input.stick)this.drawStick();
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture']){
   root.addEventListener(name,e=>{
    if(!this.input.pointers.has(e.pointerId))return;
    if(name!=='pointerup')this.closePicker();
    else if(this.selection?.id===e.pointerId)this.finishPicker(e);
    this.input.end(e.pointerId,name!=='pointerup');
    this.drawHeld();
    this.drawStick();
   });
  }
  // Fullscreen requires transient user activation on the touch-end click.
  root.querySelector('[data-touch-command=fullscreen]').addEventListener('click',()=>{if(this.active&&this.enabled)onFullscreen();});
  root.addEventListener('contextmenu',e=>e.preventDefault());
  this.media.addEventListener('change',()=>this.refreshMode());
  this.refreshMode();
  this.drawThrow();
 }
 startPicker(e,key,choices){
  const anchor=key.getBoundingClientRect();
  const pick=this.selection={id:e.pointerId,x:e.clientX,y:e.clientY,choices,anchor,index:-1};
  pick.timer=setTimeout(()=>{if(this.selection===pick)this.openPicker(pick);},215);
  key.classList.add('pressed');
 }
 openPicker(pick){
  if(pick.box)return;
  const box=pick.box=pickerBounds(pick.anchor,{width:innerWidth,height:innerHeight},pick.choices.length);
  const panel=this.picker;
  for(const [key,value] of Object.entries(box))panel.style[key]=value+'px';
  const options=pick.choices.map(item=>{
   const option=document.createElement('div');
   option.dataset.item=item.id;
   option.classList.toggle('current',this.state.slot===4&&item.id===this.state.utilityId);
   option.textContent=item.label;
   const number=document.createElement('b');
   number.textContent='×'+item.count;
   option.append(number);
   return option;
  });
  panel.replaceChildren(...options);
  panel.hidden=false;
 }
 movePicker(e){
  const pick=this.selection;
  if(pick?.id!==e.pointerId)return;
  if(Math.hypot(e.clientX-pick.x,e.clientY-pick.y)>11)this.openPicker(pick);
  if(!pick.box)return;
  const index=pickerChoice(pick.box,pick.choices.length,e.clientX,e.clientY);
  if(index===pick.index)return;
  pick.index=index;
  Array.from(this.picker.children).forEach((n,i)=>n.classList.toggle('active',i===index));
 }
 closePicker(){
  const pick=this.selection;
  if(!pick)return;
  clearTimeout(pick.timer);
  this.selection=null;
  this.picker.hidden=true;
  this.utility.classList.remove('pressed');
 }
 finishPicker(e){
  this.movePicker(e);
  const pick=this.selection;
  this.closePicker();
  if(!pick||!this.active||!this.state?.alive||!this.state.equipment||
    this.controls.down('fire')||this.controls.down('altFire'))return;
  if(!pick.box){this.onSelectUtility();return;}
  const id=pick.choices[pick.index]?.id;
  if(id&&this.state.utilityCounts?.[id]>0)this.onSelectUtility(id);
 }
 begin(e){
  if(!this.active||!this.enabled||e.pointerType==='mouse'&&this.settings.mode!=='on')return;
  const target=e.target.closest('button,[data-touch-kind]');
  if(!target||target.disabled)return;
  e.preventDefault();
  e.stopPropagation();
  const {touchCommand,action,touchKind}=target.dataset;
  if(action==='utility'&&this.onSelectUtility){
   const choices=utilityChoices(this.state?.utilityCounts);
   if(choices.length>1){
    if(this.selection||this.controls.down('fire')||this.controls.down('altFire'))return;
    if(!this.input.begin(e.pointerId,'picker',e.clientX,e.clientY))return;
    this.startPicker(e,target,choices);
    this.element.setPointerCapture?.(e.pointerId);
    return;
   }
  }
  if(this.selection&&(touchCommand||action&&action!=='walk'&&action!=='jump'&&action!=='crouch'))this.closePicker();
  if(touchCommand){
   if(touchCommand==='cancel')this.cancelAll();
   if(touchCommand==='room')this.onRoom();
   return;
  }
  if(target.dataset.throw){
   if(this.controls.down('fire')||this.controls.down('altFire'))this.cancelAll();
   this.throwMode=target.dataset.throw;
   this.drawThrow();
   return;
  }
  if(target.hasAttribute('data-toggle')){
   this.controls.setVirtual(action,!this.controls.down(action),'toggle-'+action);
   this.drawHeld();
   return;
  }
  const command=target===this.alt?auxiliary(this.state)?.action:action;
  let actions=command?[command]:[];
  const kind=touchKind||(action==='fire'&&this.style.dragFire?'fire':'button');
  if(action==='fire'&&this.state?.slot===4&&!this.state.spectator){
   actions=this.throwMode==='full'?['fire']:this.throwMode==='drop'?['altFire']:['fire','altFire'];
  }
  const options={actions};
  if(kind==='move'){
   // Keep the thumb engaged through freeze time. The simulation gates movement.
   if(this.input.stick||!this.state?.alive)return;
   const box=this.box=this.stick.getBoundingClientRect();
   options.radius=Math.max(8,box.width*.34*this.style.travel);
   options.floating=this.style.stick==='floating';
   if(!options.floating)options.center={x:box.x+box.width/2,y:box.y+box.height/2};
  }
  if(!this.input.begin(e.pointerId,kind,e.clientX,e.clientY,options))return;
  // A menu action can synchronously clear input and hide the deck.
  if(!this.input.pointers.has(e.pointerId))return;
  this.element.setPointerCapture?.(e.pointerId);
  if(action)target.classList.add('pressed');
  if(kind==='move')this.drawStick();
 }
 refreshMode(){
  const enabled=touchModeEnabled(this.settings.mode,this.media.matches,navigator.userAgent);
  if(enabled!==this.enabled){this.clear();this.enabled=enabled;this.controls.mouse=!enabled;this.onMode?.(enabled);}
  document.body.classList.toggle('touch-device',enabled);
  if(!enabled)document.body.classList.remove('touch-spectator','touch-utility');
  this.element.style.setProperty('--touch-size',this.settings.size);
  this.element.dataset.stick=this.style.stick;
  this.element.classList.toggle('with-side-fire',this.style.sideFire);
  this.element.querySelector('.touch-crouch').toggleAttribute('data-toggle',this.style.crouch==='toggle');
  this.element.hidden=!enabled||!this.active;
 }
 configure(values){
  this.settings=normalizeTouch({...this.settings,...values});
  this.storage.setItem('dust2.touch.v1',JSON.stringify(this.settings));
  this.refreshMode();
 }
 configureStyle(values){
  this.clear();
  this.style=normalizeTouchStyle({...this.style,...values});
  this.storage.setItem(TOUCH_STYLE_KEY,JSON.stringify(this.style));
  this.refreshMode();
 }
 setActive(active){
  active=!!active;
  if(this.active&&!active)this.clear();
  if(!active&&this.active)document.body.classList.remove('touch-spectator','touch-utility');
  this.active=active;
  this.element.hidden=!this.enabled||!active;
 }
 clear(){
  this.closePicker();
  this.input.clear();
  this.drawStick();
  this.element.querySelectorAll('.pressed').forEach(b=>b.classList.remove('pressed'));
 }
 cancelAll(){
  const hasPointers=this.input.pointers.size;
  this.clear();
  if(!hasPointers)this.onCancel();
 }
 drawStick(){
  const current=this.input.stick;
  if(!current){
   if(!this.box)return;
   this.stick.classList.remove('engaged');
   this.stick.style.removeProperty('translate');
   this.knob.style.removeProperty('transform');
   this.box=null;
   return;
  }
  const {right,forward}=this.input.axes;
  const r=this.box.width*.32;
  if(current.floating){
   const {x,y}=stickVisual(current,this.box,innerWidth,innerHeight);
   this.stick.style.translate=`${x}px ${y}px`;
  }
  this.stick.classList.add('engaged');
  this.knob.style.transform=`translate(${right*r}px,${-forward*r}px)`;
 }
 drawHeld(){for(const b of this.buttons)b.classList.toggle('pressed',this.controls.down(b===this.alt?auxiliary(this.state)?.action||'altFire':b.dataset.action));}
 drawThrow(){this.element.querySelectorAll('[data-throw]').forEach(b=>b.classList.toggle('selected',b.dataset.throw===this.throwMode));}
 update(state){
  const prev=this.state;
  this.state=state;
  if(!this.enabled||!this.active)return;
  if(prev?.alive&&!state.alive&&this.input.pointers.size)this.clear();
  document.body.classList.toggle('touch-spectator',!!state.spectator);
  document.body.classList.toggle('touch-utility',state.slot===4&&!state.spectator);
  const choices=utilityChoices(state.utilityCounts);
  const held=state.slot===4&&choices.find(item=>item.id===state.utilityId);
  const total=choices.reduce((n,item)=>n+item.count,0);
  const name=held?held.label+(held.count>1?' ×'+held.count:''):total?'道具 '+total:'道具';
  labelButton(this.utility,name);
  this.utility.classList.toggle('choices',choices.length>1);
  if(this.selection&&(!state.equipment||!state.alive||choices.length!==this.selection.choices.length||
      choices.some((q,i)=>q.id!==this.selection.choices[i].id||q.count!==this.selection.choices[i].count)))this.closePicker();
  const aux=auxiliary(state);
  for(const b of this.buttons){
   const a=b.dataset.action;
   const combat=['fire','altFire','reload'].includes(a),movement=['jump','crouch','walk'].includes(a);
   const equipment=['primary','secondary','knife','utility','bomb','drop','interact'].includes(a);
   let off=(combat&&!state.combat&&!(state.equipment&&state.burstWeapon&&a==='altFire')&&!(state.spectator&&state.canCycle!==false&&['fire','altFire'].includes(a)))||
     (movement&&!state.moving)||(equipment&&!state.equipment&&!(a==='interact'&&state.canTakeBot))||(a==='buy'&&!state.alive);
   if(a==='altFire'){
    if(!aux)off=true;
    b.classList.toggle('no-command',!aux);
   }
   if(a==='inspect'){
    off=!state.alive||!!state.spectator||!state.canInspect;
    b.classList.toggle('selected',!!state.inspecting);
   }
   if(a==='reload'&&state.slot>=3&&!state.spectator)off=true;
   if(a==='drop'){
    off||=state.slot===3;
    labelButton(b,state.slot===4?'丢道具':state.slot===5?'丢包':'丢弃','drop');
   }
   if(b.dataset.slot){
    const slot=Number(b.dataset.slot);
    off||=!state.slots.includes(slot);
    b.classList.toggle('selected',state.slot===slot);
   }
   if(b.disabled!==off)b.disabled=off;
  }
  labelButton(this.fire,state.spectator?'下一位':state.slot===4?'投掷':state.slot===5?'下包':'开火',state.spectator?'next':'fire');
  if(aux)labelButton(this.alt,aux.label,aux.icon);
  labelButton(this.use,state.canTakeBot?'控制人机':state.doorAction||(state.hasBomb?'下包':state.planted?'拆包 / 用':'拾取 / 用'));
  const hide=state.slot!==4||!state.alive;
  if(this.throwBar.hidden!==hide)this.throwBar.hidden=hide;
 }
 get axes(){return this.input.axes;}
}
export function mountTouchSettings(settingsUI,touch){
 const modal=settingsUI.element,tab=document.createElement('button'),panel=document.createElement('section');
 tab.dataset.tab='touch';
 tab.textContent='触屏';
 panel.dataset.panel='touch';
 panel.hidden=true;
 panel.innerHTML=`<h3>触屏操作</h3>
  <p>左手移动，右手在空白处滑动瞄准。点右上方眼睛图标检视当前装备，位置可以自定义。浮动摇杆按下时定位，滑远后跟随手指。需要固定位置时可切换到固定摇杆。</p>
  <label class="config-row">触屏控制<select id="touch-mode"><option value="auto">自动检测</option><option value="on">开启</option><option value="off">关闭</option></select></label>
  <label class="config-row">摇杆模式<select id="touch-stick"><option value="floating">左侧浮动</option><option value="fixed">固定</option></select></label>
  <label class="config-row">满速行程 <output id="touch-travel-value"></output><input id="touch-travel" type="range" min="0.6" max="1.25" step="0.05"></label>
  <label class="config-row">右手开火<select id="touch-drag"><option value="on">按住可拖动瞄准</option><option value="off">仅开火</option></select></label>
  <label class="config-row">独立左开火键<select id="touch-side"><option value="off">关闭</option><option value="on">开启</option></select></label>
  <label class="config-row">蹲下<select id="touch-crouch"><option value="toggle">点按切换</option><option value="hold">按住</option></select></label>
  <label class="config-row">触屏灵敏度 <output id="touch-sens-value"></output><input id="touch-sensitivity" type="range" min="0.4" max="2.5" step="0.05"></label>
  <label class="config-row">按钮大小<input id="touch-size" type="range" min="0.85" max="1.15" step="0.05"></label>
  <p>左开火键只触发动作，适合多指操作。静步点按切换，拾取和交互请按住。选择道具后，可选远、中、近投，按住准备，松手释放。轻点道具键可轮换。按住向上滑到目标后松开可直接选中，滑回原处取消。点「丢道具」将所选的一枚抛给队友。打开菜单或切到后台会取消当前动作。</p>`;
 modal.querySelector('.config-tabs').append(tab);
 modal.querySelector('.config-scroll').append(panel);
 tab.onclick=()=>{
  modal.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('selected',b===tab));
  modal.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p!==panel);
 };
 const fields=[['mode','mode'],['sensitivity','sensitivity','number'],['size','size','number'],
  ['stick','stick'],['travel','travel','number'],['drag','dragFire','bool'],['side','sideFire','bool'],['crouch','crouch']];
 const sync=()=>{
  for(const [id,key,type] of fields){
   const value=touch.settings[key]??touch.style[key];
   panel.querySelector('#touch-'+id).value=type==='bool'?(value?'on':'off'):value;
  }
  panel.querySelector('#touch-sens-value').textContent=touch.settings.sensitivity.toFixed(2);
  panel.querySelector('#touch-travel-value').textContent=Math.round(touch.style.travel*100)+'%';
 };
 sync();
 mountTouchLayout(panel,modal,touch);
 for(const [id,key,type] of fields){
  panel.querySelector('#touch-'+id).addEventListener('input',e=>{
   const v=e.target.value;
   const changes={[key]:type==='number'?Number(v):type==='bool'?v==='on':v};
   if(key in touch.style)touch.configureStyle(changes);
   else touch.configure(changes);
   sync();
  });
 }
}
