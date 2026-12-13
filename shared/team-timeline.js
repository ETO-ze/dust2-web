// Track samples are time, world XYZ, yaw/pitch in degrees, health, stance and NAV ID.
export function sampleTeamTrack(track,time){
  if(!track?.length||time<track[0][0]||time>track.at(-1)[0]+.27)return null;
  let left=0,right=track.length;
  while(left<right){
    const mid=(left+right)>>>1;
    if(track[mid][0]<=time)left=mid+1;else right=mid;
  }
  const a=track[Math.max(0,left-1)],b=track[left]||a;
  const gap=b[0]-a[0]>.55;
  if(gap&&time>a[0]+.27)return null;
  const t=b===a||gap?0:Math.min(1,(time-a[0])/(b[0]-a[0]));
  const mix=(i)=>a[i]+(b[i]-a[i])*t;
  const yaw=a[4]+((b[4]-a[4]+540)%360-180)*t;
  return {x:mix(1),y:mix(2),z:mix(3),yaw:yaw*Math.PI/180,pitch:mix(5)*Math.PI/180,
    health:a[6],crouch:a[7],node:t<.5?a[8]:b[8]};
}
