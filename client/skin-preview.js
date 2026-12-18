import {imageAssetURL} from './image-asset-url.js';
import {cachedPreview} from './asset-cache.js';

export function skinPreviewURL(skin) {
  return imageAssetURL(skin.preview,undefined,skin.previewSha256);
}

// The smaller equipment panels rebuild their cards as selections change.
// Keep one URL per picture until close, and ignore work from the old panel.
export class MenuPreviews {
  tasks=new Map();
  urls=new Set();
  targets=new WeakMap();

  async show(image,source){
    const file=source.file??source.preview;
    const sha=source.previewSha256??source.sha256,bytes=source.previewBytes??source.bytes;
    const id=sha||file;
    if(!file)return;
    if(this.targets.get(image)===id)return;
    this.targets.set(image,id);
    image.removeAttribute('src');
    image.hidden=false;
    const tasks=this.tasks;
    if(!tasks.has(id)){
      tasks.set(id,cachedPreview(sha,bytes).then(blob=>{
        if(this.tasks!==tasks)return null;
        if(!blob)return imageAssetURL(file,undefined,sha);
        const url=URL.createObjectURL(blob);
        this.urls.add(url);
        return url;
      }));
    }
    const url=await tasks.get(id);
    if(url&&this.tasks===tasks&&this.targets.get(image)===id)image.src=url;
  }
  clear(){
    this.tasks=new Map();
    this.targets=new WeakMap();
    for(const url of this.urls)URL.revokeObjectURL(url);
    this.urls.clear();
  }
}
