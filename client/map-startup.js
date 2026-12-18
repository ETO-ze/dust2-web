// Only the read-only map configuration may be retried. Room commands must run once.
export async function requestMapConfig(url,{
  request=fetch, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)), onWait=()=>{}
}={}){
  let remaining=17000;
  for(let attempt=0;;attempt++){
    const response=await request(url,{cache:'no-store'});
    if(response.ok)return response.json();
    const seconds=Number(response.headers.get('retry-after'));
    if(response.status!==503||!Number.isInteger(seconds)||seconds<1||seconds>15||
        seconds*1000>remaining||attempt>=3){
      if(response.status===503)throw Error('地图服务暂时繁忙，请稍后重试或选择其他地图。');
      throw Error('地图配置暂不可用 ('+response.status+')');
    }
    await response.body?.cancel();
    onWait(seconds);
    remaining-=seconds*1000;
    await wait(seconds*1000);
    onWait(0);
  }
}
