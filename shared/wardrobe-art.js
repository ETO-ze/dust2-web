import artwork from './wardrobe-art.json' with {type:'json'};

// Catalog IDs, animations and material hashes stay stable across preview editions.
export function withWardrobeArt(skin, index=artwork){
  const ref=index.frames[skin.id];
  if(!ref||ref[0]!==skin.sha256)return skin;
  return Object.freeze({...skin,preview:index.directory+'/'+skin.id+'.webp',
    previewBytes:ref[1],previewSha256:ref[2]});
}
