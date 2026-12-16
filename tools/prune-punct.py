"""Makes the punctuation pack smaller without changing how it punctuates Chinese.
70 of the model's 73 MB is its word list (272,727 entries, 262,000 of them rare English words). This keeps every
non-English entry (all Chinese characters), the special entries, and the N most common English words (wordfreq);
other English words are read as <unk>. Tested 2026-12-16 with N = 50,000: 383 of 383 Chinese sentences punctuated
exactly as by the full model, 362 of 365 English or mixed sentences.
Usage: python3 tools/prune-punct.py model.int8.onnx N  (rewrites the file in place)."""
import re, sys
import onnx
from onnx import numpy_helper
from wordfreq import top_n_list

path, n = sys.argv[1], int(sys.argv[2])
m = onnx.load(path)
md = {p.key: p for p in m.metadata_props}
toks = md['tokens'].value.split('|')
common = set(top_n_list('en', n))
keep = [i for i, t in enumerate(toks)
        if i < 3 or t == '<unk>' or not re.fullmatch(r'[\x00-\x7f]+', t) or not re.search('[a-z]', t) or t in common]
emb = [t for t in m.graph.initializer if t.name == 'embed.weight_quantized']
assert len(emb) == 1 and emb[0].dims[0] == len(toks), 'punctuation model changed; check tools/prune-punct.py'
emb[0].CopyFrom(numpy_helper.from_array(numpy_helper.to_array(emb[0])[keep], emb[0].name))
md['tokens'].value = '|'.join(toks[i] for i in keep)
md['vocab_size'].value = str(len(keep))
onnx.save(m, path)
print(f'punctuation words kept: {len(keep)} of {len(toks)}')
