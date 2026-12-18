/** Bounded timing samples. Health reads do not reset other observers. */
export class ServerPerformance{
 constructor(size=1800,rate=30){
   this.samples=new Float32Array(size);
   this.starts=new Float64Array(size);
   this.period=1000/rate;
   this.index=0;this.count=0;this.maxDelay=0;
   this.lateTicks=0;this.skippedTicks=0;this.ticks=0;
 }
 record(milliseconds,delay=0,start=performance.now(),skipped=0){
   this.starts[this.index]=start;
   this.samples[this.index]=milliseconds;
   this.index=(this.index+1)%this.samples.length;
   this.count=Math.min(this.count+1,this.samples.length);
   this.maxDelay=Math.max(this.maxDelay,delay);
   this.skippedTicks+=skipped;this.ticks++;
   if(milliseconds>this.period||delay>this.period)this.lateTicks++;
 }
 snapshot(){
   const sorted=Array.from(this.samples.subarray(0,this.count)).sort((a,b)=>a-b);
   const round=n=>Math.round((n||0)*100)/100;
   const last=(this.index+this.samples.length-1)%this.samples.length;
   const first=this.count===this.samples.length?this.index:0;
   const span=this.starts[last]-this.starts[first];
   return {windowSamples:this.count,tickBudgetMs:round(this.period),
     actualTickRate:this.count>1&&span>0?round((this.count-1)*1000/span):null,
     tickP50Ms:round(sorted[Math.floor(this.count*.5)]),tickP95Ms:round(sorted[Math.floor(this.count*.95)]),
     tickMaxMs:round(sorted.at(-1)),maxSchedulingDelayMs:round(this.maxDelay),
     lateTicks:this.lateTicks,skippedTicks:this.skippedTicks,totalTicks:this.ticks};
 }
}
