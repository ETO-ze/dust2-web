// Abort the actual reader, including on WebView versions without AbortSignal.any.
export async function boundedRead(parent,ms,run){
  parent?.throwIfAborted();
  const scope=new AbortController();
  const close=()=>scope.abort(parent.reason);
  parent?.addEventListener('abort',close,{once:true});
  const timer=setTimeout(()=>scope.abort(new DOMException('资源响应超时','TimeoutError')),ms);
  try{
    const value=await run(scope.signal);
    scope.signal.throwIfAborted();
    return value;
  }finally{
    clearTimeout(timer);
    parent?.removeEventListener('abort',close);
  }
}
