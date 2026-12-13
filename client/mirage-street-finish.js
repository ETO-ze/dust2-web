// Small repeating surfaces for the original high-FPS Mirage material library.
export const mirageStreetStyles = [
  [2.60,2.48,.74], // 119 lime plaster
  [2.35,2.24,.71], // 120 painted blue plaster
  [2.10,1.94,.76], // 121 salmon plaster
  [1.34,1.44,.89], // 122 old doors and structural timber
  [.95,1.29,.88],  // 123 painted shutters
  [2.24,2.24,.84], // 124 asphalt
  [1.58,1.16,.80], // 125 cut sandstone
  [2.75,1.62,.93], // 126 van body
  [3.10,1.40,.95], // 127 vehicle glass
  [1.28,.94,.86],  // 128 upholstery
  [1.77,1.61,.86], // 129 canopy
  [1.05,.65,.86],  // 130 forged iron
  [1.72,1.57,.94], // 131 galvanized rack frame
  [1.40,1.38,.93], // 132 crate front
  [1.90,1.05,.94], // 133 olive enamel
  [1.33,.97,.92],  // 134 crate lid
  [1.20,1.07,.93], // 135 rubber and trim
  [1.45,1.33,.87], // 136 ceramic
];

export function paintMirageStreet(ctx, size, tag) {
  const n=256;
  let seed=7921+tag*7717;
  const next=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const fill=(x,y,w,h,color)=>{
    ctx.fillStyle=color;
    ctx.fillRect(x,y,w,h);
  };
  const band=(y,h,colors)=>{
    const ramp=ctx.createLinearGradient(0,y,0,y+h);
    colors.forEach((color,i)=>ramp.addColorStop(i/(colors.length-1),color));
    fill(0,y,n,h,ramp);
  };
  const dust=(count,max,color)=>{
    for(let i=0;i<count;i++){
      const x=next()*n,y=next()*n,s=.65+next()*max;
      fill(x,y,s,s*.60,color);
      if(x+s>n)fill(x-n,y,s,s*.60,color);
      if(y+s*.60>n)fill(x,y-n,s,s*.60,color);
    }
  };
  const weather=(count,color)=>{
    for(let i=0;i<count;i++){
      const x=next()*n,y=next()*n,r=10+next()*27;
      for(const u of [x-n,x,x+n])for(const v of [y-n,y,y+n]){
        if(u+r<0||u-r>n||v+r<0||v-r>n)continue;
        const gradient=ctx.createRadialGradient(u,v,0,u,v,r);
        gradient.addColorStop(0,color);
        gradient.addColorStop(1,color.slice(0,7)+'00');
        fill(u-r,v-r,r*2,r*2,gradient);
      }
    }
  };
  const wood=(ends,seam,grains,vertical)=>{
    if(vertical){ctx.translate(n,0);ctx.rotate(Math.PI*.5);}
    const heights=[44,48,62,47,55];
    let y=0;
    for(let i=0;i<heights.length;i++){
      const h=heights[i], top=y;
      band(top,h,[ends[i],ends[(i+1)%heights.length],ends[i]]);
      for(let j=0;j<52;j++){
        const x=next()*n,z=top+3+next()*(h-7),length=18+next()*102;
        fill(x,z,length,.6+next()*1.5,grains[j%grains.length]);
        if(x+length>n)fill(x-n,z,length,1,grains[j%grains.length]);
      }
      fill(0,y,n,2.5,seam);
      fill(0,y+3,n,1.1,'#f4daba49');
      y+=h;
    }
  };
  const stone=(mortar,stones,edges,rows,cols,stagger)=>{
    fill(0,0,n,n,mortar);
    const h=n/rows,w=n/cols;
    for(let row=0;row<rows;row++){
      for(let col=0;col<cols;col++){
        const shifts=stagger && row%2 ? w/2 : 0;
        for(const x of [col*w+shifts,col*w+shifts-n]){
          const y=row*h, gap=2;
          fill(x+gap,y+gap,w-gap*2,h-gap*2,stones[(row*5+col*3)%stones.length]);
          fill(x+gap,y+gap,w-gap*2,1.5,edges[0]);
          fill(x+gap,y+h-gap-2,w-gap*2,2,edges[1]);
          fill(x+w-gap-2,y+gap,2,h-gap*2,edges[1]);
        }
      }
    }
    weather(30,'#75624a28');
    dust(650,2.1,'#f7ead329');
    dust(480,1.8,'#432b2124');
  };
  ctx.save();
  ctx.scale(size/n,size/n);
  switch(tag){
    case 119:
    case 120: {
      const blue=tag===120;
      fill(0,0,n,n,blue?'#5789a8':'#dfc7a6');
      weather(50,blue?'#294f752c':'#a4785528');
      weather(55,blue?'#a2c0ce32':'#f9e9ca38');
      dust(1100,2.1,blue?'#28485a38':'#936e5140');
      dust(750,1.5,blue?'#d0d7bf36':'#fff3d35e');
      break;
    }
    case 121:
      fill(0,0,n,n,'#ba8775');
      weather(56,'#8f534a36');
      weather(47,'#f0c6a851');
      dust(1050,1.7,'#673b3541');
      dust(800,1.4,'#ecceab4e');
      break;
    case 122:
      wood(['#836047','#947052','#76583e','#8d694d','#79563d'],'#49372b',['#42291a5b','#dfb4894a'],true);
      break;
    case 123:
      fill(0,0,n,n,'#314d50');
      for(let y=0;y<n;y+=16){
        band(y,16,['#374e50','#739294','#527375','#446467','#263f44']);
        fill(0,y+14,n,2,'#24373c');
      }
      for(const x of [0,128]){
        fill(x,0,8,n,'#466a6d');
        fill(x+3,0,2,n,'#83a09d89');
        fill(x+7,0,2,n,'#2b4648');
      }
      dust(350,2.3,'#d9bc8747');
      break;
    case 124:
      fill(0,0,n,n,'#595956');
      weather(50,'#362e2730');
      dust(1500,2.7,'#302c2675');
      dust(1250,2.2,'#b4a18b57');
      break;
    case 125:
      stone('#9c8268',['#d1b597','#dbc1a2','#cdb292','#e3c8a6','#c4a589'],['#f7e3c5','#a68669'],4,3,true);
      break;
    case 126:
      band(0,n,['#abb4a5','#c6cab3','#acb3a1','#8b9385','#abb4a5']);
      weather(30,'#c39a672b');
      dust(800,1.3,'#624a342b');
      break;
    case 127:
      band(0,n,['#344a52','#4f6267','#63828b','#273c45','#344a52']);
      weather(8,'#a7b1a21f');
      break;
    case 128:
      fill(0,0,n,n,'#915947');
      for(let y=0;y<n;y+=8)for(let x=0;x<n;x+=8){
        fill(x+(y%16?2:0),y,4,1,'#deb18b75');
        fill(x+3,y+3,2,2,'#53363171');
      }
      weather(24,'#62372d38');
      break;
    case 129:
      fill(0,0,n,n,'#416960');
      fill(22,0,10,n,'#7d9783');
      fill(36,0,3,n,'#d0b889');
      fill(219,0,3,n,'#d0b889');
      fill(225,0,10,n,'#7d9783');
      for(let y=0;y<n;y+=4)fill(0,y,n,1,'#e2c29117');
      for(let x=0;x<n;x+=4)fill(x,0,1,n,'#0b241c36');
      weather(38,'#b5a78236');
      break;
    case 130:
      fill(0,0,n,n,'#514945');
      weather(28,'#33241f55');
      dust(800,2,'#c095625c');
      dust(700,1.3,'#191f24a3');
      break;
    case 131:
      band(0,n,['#657071','#919795','#777d76','#5d6767','#657071']);
      weather(35,'#bcc5b248');
      dust(600,3,'#c7c9bb54');
      dust(780,2.1,'#393d3464');
      break;
    case 132:
      wood(['#977150','#a47c55','#936748','#b18b60','#a07853'],'#4a3828',['#6e4d3584','#e6bb8f66'],true);
      break;
    case 133:
      band(0,n,['#596146','#727b55','#626a4b','#424b3c','#596146']);
      weather(38,'#b7a66f4e');
      dust(480,2,'#c9b47758');
      break;
    case 134:
      wood(['#a58a72','#b19a7d','#a28a70','#bdab8a','#a18a70'],'#665746',['#6c4c3352','#efd1a544'],false);
      break;
    case 135:
      fill(0,0,n,n,'#393934');
      dust(900,2.3,'#7d736657');
      weather(16,'#2a2a2a60');
      break;
    case 136:
      stone('#837e62',['#b0b196','#899f91','#d7c696','#a6baad','#7b9c8d'],['#f3e3bd','#6a8679'],5,5,false);
      break;
  }
  ctx.restore();
}
