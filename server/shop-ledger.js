import {EQUIPMENT} from '../shared/equipment.js';

// Receipts belong to a specific life and round. A dropped item never
// carries its receipt. Armour upgrades unwind in reverse purchase order.
export function recordPurchase(p,{weapon,price,slot},round){
  if(price<=0)return;
  const book=p.purchases??={};
  const row={price,round,life:p.lifeId};
  if(slot===4){
    const old=book[weapon];
    row.count=(old?.round===round&&old.life===p.lifeId?old.count:0)+1;
  }
  if(weapon==='armor'||weapon==='helmet'){
    row.before={armor:p.armor,helmet:!!p.helmet};
  }
  book[weapon]=row;
}

export function useUtilityReceipt(p,weapon){
  const row=p.purchases?.[weapon];
  if(row&&--row.count<=0)delete p.purchases[weapon];
}

export function unusedReceipts(p,round){
  const refundable=[];
  const book=p.purchases||{};
  for(const [weapon,row] of Object.entries(book)){
    if(row.round!==round||row.life!==p.lifeId)continue;
    if(weapon==='armor'||weapon==='helmet'){
      if(p.armor<100||weapon==='armor'&&book.helmet||weapon==='helmet'&&!p.helmet)continue;
    }else if(weapon==='defusekit'){
      if(!p.defuseKit||p.objectiveLocked)continue;
    }else if(EQUIPMENT[weapon]?.slot===4){
      if(p.grenadeState?.weapon===weapon||!(row.count>0)||!(p.inventory[weapon]?.ammo>=row.count))continue;
    }else if(!p.inventory[weapon])continue;
    refundable.push({weapon,price:row.price,...(row.count?{count:row.count}:{})});
  }
  return refundable;
}

export function redeem(p,weapon){
  const row=p.purchases[weapon];
  if(row.before)Object.assign(p,row.before);
  else if(weapon==='defusekit')p.defuseKit=false;
  else if(row.count){
    if(--p.inventory[weapon].ammo===0)delete p.inventory[weapon];
    row.count--;
  }else delete p.inventory[weapon];
  if(!row.count)delete p.purchases[weapon];
  p.money=Math.min(16000,p.money+row.price);
}
