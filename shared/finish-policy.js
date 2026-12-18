// Catalog keys map to the individual model, never to the whole knife slot.
// Curated playside choices. These are preferences for verified imports, not
// claims that these finishes were found or that a blank model has this seed.
export const PREFERRED_BLUE=Object.freeze({
  weapon_ak47:661,weapon_fiveseven:278,weapon_mac10:667,
  weapon_knife_karambit:387,weapon_knife_m9_bayonet:601,weapon_bayonet:555,
  weapon_knife_flip:670,weapon_knife_gut:567,weapon_knife_falchion:494,
  weapon_knife_push:56,weapon_knife_tactical:618,weapon_knife_survival_bowie:182,
  weapon_knife_canis:403,weapon_knife_cord:403,weapon_knife_gypsy_jackknife:398,
  weapon_knife_outdoor:577,weapon_knife_skeleton:403,weapon_knife_stiletto:182,
  weapon_knife_ursus:494,weapon_knife_widowmaker:55,weapon_knife_css:403,
  weapon_knife_kukri:494,weapon_knife_butterfly:182,studded_hydra_gloves:310,
});

export function exterior(wear){
  if(!Number.isFinite(wear)||wear<0||wear>1)return null;
  if(wear<.07)return 'Factory New';
  if(wear<.15)return 'Minimal Wear';
  if(wear<.38)return 'Field-Tested';
  if(wear<.45)return 'Well-Worn';
  return 'Battle-Scarred';
}
export function isPristine(skin){
  if(!skin)return false;
  if(skin.condition==='Vanilla')return skin.paintkit==null&&
    (skin.wear==null||skin.wear===0)&&skin.wearMin==null;
  const quality=exterior(skin.wearMin);
  if(!quality||quality!==skin.condition||!Number.isSafeInteger(skin.paintkit)||skin.paintkit<=0||
     !Number.isFinite(skin.wear)||skin.wear!==skin.wearMin)return false;
  if([44,1482,10060].includes(skin.paintkit)){
    const model=skin.modelKey||(['ak47','mac10','fiveseven'].includes(skin.weapon)?'weapon_'+skin.weapon:null);
    if(!Object.hasOwn(PREFERRED_BLUE,model))return false;
    if(skin.collection==='local'&&skin.projection==='local-blue')
      return skin.patternSeed==null&&skin.referenceSeed===PREFERRED_BLUE[model];
    return skin.patternSeed===PREFERRED_BLUE[model];
  }
  return true;
}
const labels={
  'Factory New':'崭新出厂','Minimal Wear':'略有磨损','Field-Tested':'久经沙场',
  'Well-Worn':'破损不堪','Battle-Scarred':'战痕累累',Vanilla:'原厂涂装'
};
export function finishLabel(skin){
  if(skin.condition==='Vanilla')return labels.Vanilla;
  const wear=Number(skin.wear.toFixed(6)).toString();
  return labels[skin.condition]+' · '+(skin.condition==='Factory New'?'':'最低 ')+wear;
}
