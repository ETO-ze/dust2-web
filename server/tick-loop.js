/** Schedule fixed simulation steps against a monotonic clock. The delay of a
 * coarse timer is repaid by the next wait, never by a larger physics step or
 * a tight loop. After a process pause, forget whole missed steps. */
export function startTickLoop(rate,tick,{
 now=()=>performance.now(),schedule=setTimeout,cancel=clearTimeout
}={}){
 if(!Number.isFinite(rate)||rate<=0)throw RangeError('Invalid simulation tick rate');
 const period=1000/rate;
 let deadline=now()+period,timer,stopped=false;
 function queue(){
   if(!stopped)timer=schedule(run,Math.max(1,Math.ceil(deadline-now())));
 }
 function run(){
   if(stopped)return;
   const start=now();
   if(start+.05<deadline){queue();return;}
   const delay=Math.max(0,start-deadline);
   const skipped=Math.floor(delay/period);
   deadline=(skipped?start:deadline)+period;
   try{tick(start,delay,skipped);}
   finally{queue();}
 }
 queue();
 return ()=>{
   if(stopped)return;
   stopped=true;
   cancel(timer);
 };
}
