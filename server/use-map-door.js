import {eyePosition} from '../shared/aim.js';
import {raycastWorld} from '../shared/physics.js';

import {usableDoor} from '../shared/map-doors.js';
export function useMapDoor(room,player,input,now,openOnly=false){
  const doors=room.mapDoors;
  if(!doors?.definitions.length||player.objectiveLocked)return false;
  const origin=eyePosition(player),sy=Math.sin(input.yaw),cy=Math.cos(input.yaw);
  let direction;
  if(openOnly){
    const forward=input.forward||0,right=input.right||0,length=Math.hypot(forward,right);
    if(length<.15)return false;
    direction={x:(-sy*forward+cy*right)/length,y:0,z:(-cy*forward-sy*right)/length};
  }else{
    const cp=Math.cos(input.pitch);
    direction={x:-sy*cp,y:Math.sin(input.pitch),z:-cy*cp};
  }
  const id=usableDoor(doors,origin,direction,raycastWorld);
  if(!id)return false;
  doors.toggle(id,origin,now,openOnly);
  return true;
}

