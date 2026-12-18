// Machine translation in Node with Firefox's engine (npm @browsermt/bergamot-translator) and a Firefox model folder
// (model.bin / lex.bin / vocab.spm or srcvocab.spm + trgvocab.spm; the app's own packs work as they are).
// Used only to make first drafts of Hindi text, which people then check.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
export async function translator(modelDir, from, to) {
  // The package's worker is CommonJS inside an ES-module package: run it from a copy marked as CommonJS.
  const src = path.resolve('node_modules/@browsermt/bergamot-translator');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmt-'));
  fs.cpSync(src, tmp, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'worker/package.json'), '{"type":"commonjs"}');
  const { LatencyOptimisedTranslator, TranslatorBacking } = await import(path.join(tmp, 'translator.js'));
  const files = fs.readdirSync(modelDir);
  const rd = f => { const b = fs.readFileSync(path.join(modelDir, f)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const pick = re => files.find(f => re.test(f));
  class B extends TranslatorBacking {
    async loadModelRegistery() { return [{ from, to }]; }
    async loadTranslationModel() {
      const vocabs = pick(/^vocab/) ? [rd(pick(/^vocab/))] : [rd(pick(/^srcvocab/)), rd(pick(/^trgvocab/))];
      return { model: rd(pick(/^model/)), shortlist: rd(pick(/^lex/)), vocabs,
        config: { 'beam-size': 1, normalize: 1.0, 'word-penalty': 0, 'max-length-break': 128, 'mini-batch-words': 1024, workspace: 128, 'max-length-factor': 2.0, 'skip-cost': true, 'cpu-threads': 0, quiet: true, 'quiet-translation': true, 'gemm-precision': 'int8shiftAlphaAll', alignment: 'soft' } };
    }
  }
  const w = path.join(tmp, 'worker/translator-worker.js');
  const tr = new LatencyOptimisedTranslator({ workerUrl: w, pivotLanguage: null }, new B({ workerUrl: w, pivotLanguage: null, downloadTimeout: 0 }));
  return { async t(text) { if (!String(text).trim()) return ''; return (await tr.translate({ from, to, text: String(text), html: false })).target.text.replace(/\n/g, ' '); }, close() { tr.delete(); } };
}
