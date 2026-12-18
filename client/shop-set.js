import {SHOP_SETS,suggestedOrder,quoteOrder} from '../shared/shop-quote.js';
import {getWeapon} from '../shared/weapons.js';
import './shop-set.css';

// This sheet previews the exact IDs that will be sent. Prices and the
// projected balance are display-only and recomputed by the authority.
export class ShopSet {
  constructor(container,confirm){
    this.openButton=document.createElement('button');
    this.openButton.type='button';this.openButton.id='shop-set-open';
    this.openButton.textContent='快捷配装';this.openButton.hidden=true;
    this.openButton.setAttribute('aria-haspopup','dialog');
    container.querySelector('.buy-wallet').before(this.openButton);
    const sheet=this.sheet=document.createElement('dialog');
    sheet.className='shop-set';sheet.setAttribute('aria-labelledby','shop-set-heading');
    sheet.innerHTML=`<header><div><small>QUICK BUY</small><h3 id="shop-set-heading">快捷配装</h3></div><button data-return type="button" aria-label="关闭快捷配装">返回 ×</button></header>
      <nav>${Object.entries(SHOP_SETS).map(([key,name])=>`<button type="button" data-set="${key}">${name}</button>`).join('')}</nav>
      <section class="shop-set-list"></section>
      <footer><span role="status"></span><button data-order type="button">确认购买</button></footer>`;
    container.append(sheet);
    this.orderButton=sheet.querySelector('[data-order]');
    this.list=sheet.querySelector('section');
    this.status=sheet.querySelector('[role=status]');
    this.preset='main';
    this.openButton.onclick=()=>{this.render(true);sheet.showModal();};
    sheet.querySelector('[data-return]').onclick=()=>this.close();
    sheet.querySelector('nav').onclick=e=>{
      const id=e.target.closest('[data-set]')?.dataset.set;
      if(id){this.preset=id;this.render(true);}
    };
    sheet.addEventListener('keydown',e=>e.stopPropagation());
    this.list.onchange=()=>this.price();
    this.orderButton.onclick=()=>{
      const {ids,quote}=this.price();
      if(quote.ok&&!this.pending){this.close();confirm(ids,quote.total);}
    };
  }
  close(){if(this.sheet.open)this.sheet.close();}
  update(player,enabled,pending){
    this.player=player;this.pending=pending;
    this.openButton.hidden=!enabled;
    this.openButton.disabled=!player.alive||player.buyAllowed===false||pending;
    if(!enabled||!player.alive||player.buyAllowed===false)this.close();
    else if(this.sheet.open)this.render();
  }
  render(force=false){
    const items=suggestedOrder(this.player,this.preset);
    const stamp=JSON.stringify([this.preset,items,this.player.armor,this.player.helmet]);
    if(stamp!==this.stamp||force){
      this.stamp=stamp;
      this.sheet.querySelectorAll('nav button').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.set===this.preset)));
      this.list.replaceChildren();
      if(!items.length)this.list.textContent='此套装已配齐';
      for(const id of items){
        const label=document.createElement('label'),box=document.createElement('input'),price=document.createElement('b');
        box.type='checkbox';box.value=id;box.checked=true;
        const q=quoteOrder(this.player,[id]);
        price.textContent='$'+q.total;
        label.append(box,document.createTextNode(getWeapon(id).name),price);
        this.list.append(label);
      }
    }
    this.price();
  }
  price(){
    const ids=[...this.list.querySelectorAll('input:checked')].map(box=>box.value);
    const quote=quoteOrder(this.player,ids);
    this.status.textContent=!ids.length?'请选择装备':quote.ok?'购买后 $'+quote.balance:
      quote.balance<0?'还差 $'+(-quote.balance):quote.message;
    this.orderButton.textContent=ids.length&&quote.total!=null?'购买 · $'+quote.total:'确认购买';
    this.orderButton.disabled=!quote.ok||this.pending;
    return {ids,quote};
  }
}
