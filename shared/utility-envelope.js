const clamp=n=>Math.max(0,Math.min(1,n));
const ease=n=>{const t=clamp(n);return t*t*(3-2*t);};

export function flashOpacity(exposure,remaining,duration){
  if(!(duration>0&&remaining>0))return 0;
  const peak=clamp(exposure/.56),strength=peak*peak*(3-2*peak);
  const decay=duration*(.88-.27*peak);
  return strength*ease(remaining/decay);
}
export function smokeRadius(maxRadius,age,remaining){
  return maxRadius*(.34+.66*ease(age/.85))*ease(remaining/1.45);
}
export function ignitionDelay(fire,cell){
  if(!Number.isFinite(fire.x)||!Number.isFinite(fire.z))return 0;
  return Math.max(0,(Math.hypot(cell.x-fire.x,cell.z-fire.z)-.65)*.24);
}
