// Fānyì 73's offline worker.
// - Fānyì 73 shares avikbik.github.io with Hànyǔ 73, so every cache it owns starts with 'fanyi-app-'. It only reads its
//   own cache and only ever deletes its own old app caches; other apps' caches are never touched.
// - Voice packs are kept in IndexedDB ('fanyi-73-models') by the app, so files under models/ are never copied in here.
// - The app opens from its saved copy straight away, so a weak signal never slows it down. Each new version is
//   downloaded in the background as a complete set; the page then offers "Reload" to switch to it all at once.
const P='fanyi-app-',V=P+'__BUILD__';
// The Chinese font's pieces live in their own cache, kept across app updates (only replaced when the font changes).
const FP='fanyi-fonts-',FONTS=FP+'__FONTVER__';
// The PDF reader's helper files (Chinese character tables, standard fonts, image decoders) also have their own cache,
// kept across app updates and only replaced when the PDF reader (pdf.js) itself changes.
const PP='fanyi-pdfjs-',PDFX=PP+'__PDFJSVER__';
const isPdfx=u=>/\/vendor\/pdfjs\/(cmaps|standard_fonts|wasm|iccs)\//.test(u.pathname);
const CORE=['./','index.html','pleco.js','analyse.js','audio.js','books.js','writepad.js','strokes.js','drills.js','drills-data.js','review.js','wordex.js','state-merge.js','progress.js','hub-config.js','guard.js','hub.js','edition.js','builtin-voice.js','licence.js','access.js','sayit.js','tones.js','camera.js','voice/store.js','voice/packs.js','voice/pipeline.js','voice/book-memory.js','voice/asr-worker.js','voice/mt-worker.mjs','voice/tr-worker.js','voice/tr-text.js','voice/bergamot-glue.js','voice/sherpa-asr-wasm.js','voice/sherpa-onnx-asr.js','voice/sherpa-onnx-vad.js','voice/sherpa-onnx-punctuation.js','voice/sherpa-onnx-tts.js','voice/tts-worker.js','voice/transformers.min.js','voice/ort-wasm-simd-threaded.asyncify.mjs','voice/test-zh-en.wav','voice/ocr-worker.mjs','voice/ocr-core.mjs','voice/ort.webgpu.min.mjs','voice/test-page.jpg','vendor/claude.js','vendor/pdfjs/pdf.min.mjs','vendor/pdfjs/pdf.worker.min.mjs','vendor/mammoth.browser.min.js','vendor/hanzi-writer.min.js','vendor/qrcode.js','vendor/ed25519.js','manifest.webmanifest','fonts/noto-serif-sc.css','fonts/noto-sans-devanagari.css','hindi.js','hindi-ui.js','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png','icons/apple-touch-icon.png'];
const CORE_URLS=new Set(CORE.map(u=>new URL(u,self.registration.scope).href));
const EXT=/^https:\/\/(fonts\.googleapis\.com|fonts\.gstatic\.com|cdnjs\.cloudflare\.com|cdn\.jsdelivr\.net)\//;
const WAIT_MS=4000,STYLE_MS=2500; // how long a file the app doesn't keep may take on a slow connection before the saved copy is used

// Fresh from the server: 'reload' skips the browser's own 10-minute copy (GitHub Pages), so a new version is complete.
const fresh=u=>fetch(new Request(u,{cache:'reload'})).then(res=>{if(!res.ok)throw new Error(u+' '+res.status);return res});
// Puts back any app file missing from this version's cache (for example if something cleared it), when online.
async function heal(){
  const c=await caches.open(V);
  for(const u of CORE)if(!(await c.match(u)))try{await c.put(u,await fresh(u))}catch(e){}
  // Every piece of the Chinese font (about 7 MB, once), so characters never seen before still look right offline.
  try{
    const f=await caches.open(FONTS),list=await (await fetch('fonts/list.json',{cache:'no-cache'})).json();
    for(const n of list.files){const u='fonts/'+n;if(!(await f.match(u)))try{await f.put(u,await fresh(u))}catch(e){}}
  }catch(e){}
  // The PDF reader's helper files (about 4 MB, once), so any book, also Chinese ones without their own fonts, opens offline.
  try{
    const x=await caches.open(PDFX),list=await (await fetch('vendor/pdfjs/list.json',{cache:'no-cache'})).json();
    for(const n of list.files){const u='vendor/pdfjs/'+n;if(!(await x.match(u)))try{await x.put(u,await fresh(u))}catch(e){}}
  }catch(e){}
}
function timeout(p,ms){return new Promise((res,rej)=>{const t=setTimeout(()=>rej(new Error('slow')),ms);p.then(v=>{clearTimeout(t);res(v)},e=>{clearTimeout(t);rej(e)})})}

self.addEventListener('install',e=>{e.waitUntil((async()=>{
  const c=await caches.open(V);
  await Promise.all(CORE.map(async u=>c.put(u,await fresh(u))));
  // The very first install starts at once; an update waits until the page says "Reload" (or the app is closed).
  if(!self.registration.active)await self.skipWaiting();
})())});
self.addEventListener('activate',e=>{e.waitUntil((async()=>{
  const c=await caches.open(V);
  for(const k of (await caches.keys()).filter(k=>(k.startsWith(FP)&&k!==FONTS)||(k.startsWith(PP)&&k!==PDFX)))await caches.delete(k);
  for(const k of (await caches.keys()).filter(k=>k.startsWith(P)&&k!==V)){
    // Keep the fonts and file readers saved by the previous version, so they still work offline, then remove it.
    const old=await caches.open(k);
    for(const q of await old.keys())if(EXT.test(q.url)&&!(await c.match(q)))try{await c.put(q,await old.match(q))}catch(e){}
    await caches.delete(k);
  }
  await self.clients.claim();
})())});
self.addEventListener('message',e=>{
  const t=e.data&&e.data.type;
  if(t==='skip')self.skipWaiting();
  else if(t==='heal')e.waitUntil(heal());
});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET')return;
  const u=new URL(r.url);
  if(u.origin===location.origin){
    if(u.pathname.includes('/models/'))return;
    if(u.pathname.includes('/fonts/')&&u.pathname.endsWith('.woff2')){
      e.respondWith(caches.open(FONTS).then(async f=>{const m=await f.match(r,{ignoreSearch:true});if(m)return m;const res=await fetch(r);if(res.ok)f.put(r,res.clone());return res}));
      return;
    }
    if(isPdfx(u)){
      e.respondWith(caches.open(PDFX).then(async x=>{const m=await x.match(r,{ignoreSearch:true});if(m)return m;const res=await fetch(r);if(res.ok)x.put(r,res.clone());return res}));
      return;
    }
    if(r.mode==='navigate'||CORE_URLS.has(u.origin+u.pathname)){
      // App files: the saved copy first, so the app opens at once with or without internet.
      e.respondWith(caches.open(V).then(async c=>{
        const m=await c.match(r.mode==='navigate'?'index.html':r,{ignoreSearch:true});
        if(m)return m;
        const res=await fetch(r);if(res.ok)c.put(r.mode==='navigate'?'index.html':r,res.clone());return res;
      }));
    }else{
      // Other files (dictionary details and similar): the newest from the server, but never wait long for it.
      e.respondWith(caches.open(V).then(async c=>{
        try{const res=await timeout(fetch(r),WAIT_MS);if(res.ok)c.put(r,res.clone());return res}
        catch(err){return (await c.match(r,{ignoreSearch:true}))||fetch(r)}
      }));
    }
  }else if(EXT.test(r.url)){
    // Fonts and file-reader libraries: cache first, saved after first use. The font's style sheet holds up the
    // first screen, so on a slow connection it is skipped after a few seconds (the phone's own font is used).
    e.respondWith(caches.open(V).then(async c=>{
      const m=await c.match(r);if(m)return m;
      const res=await (r.destination==='style'?timeout(fetch(r),STYLE_MS):fetch(r));if(res.ok||res.type==='opaque')c.put(r,res.clone());return res;
    }));
  }
});

// Alerts for Bikash's devices: the hub wakes this worker when someone asks for access (Settings → Owner → Requests).
// The alert carries no data; it only says there is a new request.
self.addEventListener('push',e=>{e.waitUntil(self.registration.showNotification('Fānyì 73: new access request',{body:'Someone is asking to use Fānyì 73. Tap to see the request.',tag:'f73-access',renotify:true,icon:'icons/icon-192.png',badge:'icons/icon-192.png',data:{url:new URL('./#requests',self.registration.scope).href}}))});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil((async()=>{
  const url=(e.notification.data&&e.notification.data.url)||self.registration.scope;
  for(const c of await self.clients.matchAll({type:'window',includeUncontrolled:true}))if(c.url.startsWith(self.registration.scope)){try{await c.focus()}catch(x){}c.postMessage({type:'requests'});return}
  await self.clients.openWindow(url);
})())});
