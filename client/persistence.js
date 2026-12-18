// Small preferences only. Asset binaries belong in the SHA-addressed Cache API.
// The mirror survives a damaged primary entry; failed writes never stop a frame.
export function createPreferenceStore(storage) {
  const memory=new Map();
  return {
    getItem(key){
      if(memory.has(key))return memory.get(key);
      try{const value=storage?.getItem(key)??storage?.getItem(key+'.backup')??null;if(value!==null)memory.set(key,value);return value;}catch{return null;}
    },
    invalidate(key){if(key==null)memory.clear();else memory.delete(key);},
    // Apply a named equipment set all at once in this tab. Keep the
    // previous primary and mirror when a quota error interrupts a write.
    commit(pairs){
      if(!storage||!pairs.length)return false;
      const undo=[];
      try{
        for(const [key,value] of pairs){
          for(const k of [key+'.backup',key]){
            const prior=storage.getItem(k);
            storage.setItem(k,String(value));
            undo.push([k,prior]);
          }
        }
      }catch{
        for(const [key,prior] of undo.reverse()){
          try{if(prior===null)storage.removeItem(key);else storage.setItem(key,prior);}catch{}
        }
        return false;
      }
      for(const [key,value] of pairs)memory.set(key,String(value));
      return true;
    },
    setItem(key,value){const text=String(value);const saved=this.commit([[key,text]]);if(!saved)memory.set(key,text);return saved;},
    removeItem(key){memory.delete(key);try{storage?.removeItem(key);storage?.removeItem(key+'.backup');}catch{}},
    readJSON(key,fallback={}){for(const raw of [this.getItem(key),(()=>{try{return storage?.getItem(key+'.backup');}catch{return null;}})()]){try{if(raw!==null){const value=JSON.parse(raw);if(value&&typeof value==='object'&&!Array.isArray(value))return value;}}catch{}}return fallback;},
  };
}
let storage;try{storage=globalThis.localStorage;}catch{}
export const preferences=createPreferenceStore(storage);
// The lobby and each tool run in different documents on the same origin.
if(storage)globalThis.addEventListener?.('storage',event=>{
  if(event.storageArea===storage)preferences.invalidate(event.key);
});
