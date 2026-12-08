// Copies the offline voice engines into the site at build time, from pinned npm packages:
// - sherpa-onnx (Apache-2.0): streaming speech recognition compiled to WebAssembly. Its JavaScript glue was built
//   for Node, so two Node-only parts are switched off for the browser (see patchSherpa).
// - @huggingface/transformers (Apache-2.0) with onnxruntime-web (MIT): runs the OPUS-MT translation models.
// Large .wasm files go into models/engine/ and are listed in models/manifest.json as the "engine" pack, so the app
// downloads them with the voice packs and keeps them on the device.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, statSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const nm = new URL('../node_modules/', import.meta.url);
const read = (p) => readFileSync(new URL(p, nm));

export function patchSherpa(src) {
  const guard = 'if(!ENVIRONMENT_IS_NODE){throw new Error("NODERAWFS is currently only supported on Node.js environment.")}';
  const loopStart = 'var _wrapNodeError=';
  const loopEnd = 'for(var _key in NODERAWFS){FS[_key]=_wrapNodeError(NODERAWFS[_key])}';
  const i = src.indexOf(guard), a = src.indexOf(loopStart, i), b = src.indexOf(loopEnd, i);
  if (i < 0 || a < 0 || b < 0) throw new Error('sherpa-onnx glue changed; update tools/build-voice.mjs');
  // In the browser, keep Emscripten's in-memory file system instead of Node's raw file system.
  return src.slice(0, i) + 'if(ENVIRONMENT_IS_NODE){' + src.slice(a, b + loopEnd.length) + '}' + src.slice(b + loopEnd.length);
}

export function buildVoice(out) {
  mkdirSync(`${out}/voice`, { recursive: true });
  mkdirSync(`${out}/models/engine`, { recursive: true });
  writeFileSync(`${out}/voice/sherpa-asr-wasm.js`, patchSherpa(read('sherpa-onnx/sherpa-onnx-wasm-nodejs.js').toString('utf8')));
  copyFileSync(new URL('sherpa-onnx/sherpa-onnx-asr.js', nm), `${out}/voice/sherpa-onnx-asr.js`);
  copyFileSync(new URL('sherpa-onnx/sherpa-onnx-vad.js', nm), `${out}/voice/sherpa-onnx-vad.js`);
  copyFileSync(new URL('@huggingface/transformers/dist/transformers.min.js', nm), `${out}/voice/transformers.min.js`);
  copyFileSync(new URL('onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.mjs', nm), `${out}/voice/ort-wasm-simd-threaded.asyncify.mjs`);
  // Camera reading uses the same runtime (and the same ort.wasm) directly, through its WebGPU + WebAssembly loader.
  copyFileSync(new URL('onnxruntime-web/dist/ort.webgpu.min.mjs', nm), `${out}/voice/ort.webgpu.min.mjs`);
  const engine = [
    ['sherpa-onnx.wasm', 'sherpa-onnx/sherpa-onnx-wasm-nodejs.wasm'],
    ['ort.wasm', 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm'],
  ].map(([name, src]) => {
    const buf = read(src);
    writeFileSync(`${out}/models/engine/${name}`, buf);
    return { name, bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') };
  });
  // Add the engine pack to the manifest that the fetch-models workflow wrote.
  const mf = `${out}/models/manifest.json`;
  const manifest = existsSync(mf) ? JSON.parse(readFileSync(mf, 'utf8')) : { packs: [] };
  const ver = (p) => JSON.parse(read(p + '/package.json')).version;
  manifest.packs = manifest.packs.filter(p => p.id !== 'engine');
  manifest.packs.unshift({ id: 'engine', name: 'Voice engine (needed by all packs)', license: 'Apache-2.0 / MIT',
    credit: `sherpa-onnx ${ver('sherpa-onnx')}, onnxruntime-web ${ver('onnxruntime-web')}`, source: 'npm', revision: '',
    bytes: engine.reduce((a, f) => a + f.bytes, 0), files: engine });
  writeFileSync(mf, JSON.stringify(manifest, null, 2));
  return manifest.packs.map(p => [p.id, p.bytes]);
}
