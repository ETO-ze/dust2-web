import {validateDownloadConfig} from '../shared/download-config.js';

/** Operators configure delivery; players cannot redirect downloads through URL
 * parameters or saved settings. This describes static resources only. */
export function serverDownloadConfig(environment=process.env) {
 const fallback=environment.DUST2_DOWNLOAD_FALLBACK;
 if(fallback!==undefined&&!['true','false'].includes(fallback))
  throw Error('DUST2_DOWNLOAD_FALLBACK must be true or false');
 return validateDownloadConfig({schemaVersion:1,
  cosmeticBaseURL:environment.DUST2_COSMETIC_BASE_URL||null,
  assetBaseURL:environment.DUST2_ASSET_DOWNLOAD_BASE||null,
  mapBaseURL:environment.DUSTII_MAP_DOWNLOAD_BASE||null,
  fallbackToGameServer:fallback==='true'},'http://127.0.0.1/');
}

/** A high-frame-rate map and its full-resolution counterpart have different
 * hashes even when the map ID matches. Do not inherit an old public base. */
export function performanceDownloads(env=process.env,quality=false){
 return serverDownloadConfig({...env,
  DUST2_ASSET_DOWNLOAD_BASE:env.PERF_ASSET_BASE_URL||undefined,
  DUSTII_MAP_DOWNLOAD_BASE:(quality?env.PERF_QUALITY_MAP_BASE_URL:env.PERF_MAP_BASE_URL)||undefined,
 });
}

export function sendDownloadConfig(request,response,config) {
 const bytes=Buffer.from(JSON.stringify(config));
 response.writeHead(200,{'Content-Type':'application/json; charset=utf-8',
  'Content-Length':bytes.length,'Cache-Control':'no-store'});
 response.end(request.method==='HEAD'?undefined:bytes);
}
