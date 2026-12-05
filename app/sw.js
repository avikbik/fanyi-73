// Fānyì 73 shares avikbik.github.io with Hànyǔ 73, so every cache it owns starts with 'fanyi-'
// and it only ever deletes its own old app caches. Downloaded voice packs will live in 'fanyi-models'.
const P='fanyi-app-',V=P+'__BUILD__';
const CORE=['./','index.html','pleco.js','analyse.js','voice/store.js','voice/packs.js','voice/asr-worker.js','voice/mt-worker.mjs','voice/sherpa-asr-wasm.js','voice/sherpa-onnx-asr.js','voice/transformers.min.js','voice/ort-wasm-simd-threaded.asyncify.mjs','voice/test-zh-en.wav','vendor/claude.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png','icons/apple-touch-icon.png'];
const EXT=/^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)\//;
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith(P)&&k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);
  if(u.origin===location.origin){
    // app files: network first so updates arrive, cache when offline
    e.respondWith(fetch(r).then(res=>{if(res.ok){const c=res.clone();caches.open(V).then(x=>x.put(r,c))}return res})
      .catch(()=>caches.open(V).then(c=>c.match(r,{ignoreSearch:true}).then(m=>m||(r.mode==='navigate'?c.match('index.html'):Response.error())))));
  }else if(EXT.test(r.url)){
    // fonts and file-reader libraries: cache first, saved after first use
    e.respondWith(caches.open(V).then(c=>c.match(r)).then(m=>m||fetch(r).then(res=>{if(res.ok||res.type==='opaque'){const c=res.clone();caches.open(V).then(x=>x.put(r,c))}return res})));
  }
});
