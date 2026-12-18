// This path is shared by the offline publisher and the browser. The room only
// advertises catalog IDs. It cannot choose a hostname, filename or digest.
const pathPattern = /^assets\/(?:characters-cs2\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:glb|webp)|weapons\/wardrobe-r1\/[a-z0-9_-]+\.webp|weapons\/(?:cs2-loadout|cs2-skins|cs2-utility|optional)\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:glb|webp)|viewmodel\/optional\/[a-z0-9_-]+\.glb|audio\/music\/optional\/[a-z0-9_-]+\/[a-z0-9_-]+\.mp3)$/i;

export function cosmeticObjectPath(path,sha256) {
  if(typeof path!=='string'||!pathPattern.test(path)||typeof sha256!=='string'||!/^[\da-f]{64}$/.test(sha256))return null;
  // The common skeleton belongs to the base game release.
  if(path==='assets/characters-cs2/animations.glb')return null;
  return 'objects/'+sha256.slice(0,2)+'/'+sha256+path.slice(path.lastIndexOf('.')).toLowerCase();
}
