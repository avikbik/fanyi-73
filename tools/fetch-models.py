"""Downloads the packs listed in tools/models.json into app/models/ and writes app/models/manifest.json.
Files over 95 MB are split into numbered parts, because GitHub refuses files over 100 MB; the app joins them.
Runs in GitHub Actions (.github/workflows/models.yml), which can reach Hugging Face and GitHub releases."""
import hashlib, json, os, shutil, subprocess, tarfile, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'app', 'models')
PART = 95 * 1024 * 1024
cfg = json.load(open(os.path.join(ROOT, 'tools', 'models.json'), encoding='utf-8'))

def get(url, dest):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    subprocess.run(['curl', '-fsSL', '--retry', '4', '-o', dest, url], check=True)

def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for b in iter(lambda: f.read(1 << 20), b''): h.update(b)
    return h.hexdigest()

shutil.rmtree(OUT, ignore_errors=True)
manifest = {'packs': []}
tmp = os.path.join(ROOT, '.models-tmp'); os.makedirs(tmp, exist_ok=True)
for p in cfg['packs']:
    pdir = os.path.join(OUT, p['id']); os.makedirs(pdir, exist_ok=True)
    src = {}
    if 'archive' in p:
        arc = os.path.join(tmp, p['id'] + '.tar.bz2'); get(p['archive'], arc)
        with tarfile.open(arc) as t:
            for m in t.getmembers():
                name = os.path.basename(m.name)
                if m.isfile() and name in p['files'] and m.name.count('/') == 1:
                    t.extract(m, tmp, filter='data'); src[name] = os.path.join(tmp, m.name)
        p['revision'] = p['archive']
    else:
        rev = json.load(urllib.request.urlopen(f"https://huggingface.co/api/models/{p['hf']}/revision/main"))['sha']
        p['revision'] = rev
        for f in p['files']:
            d = os.path.join(tmp, p['id'], f); get(f"https://huggingface.co/{p['hf']}/resolve/{rev}/{f}", d); src[f] = d
    files = []
    for f in p['files']:
        s = src[f]; size = os.path.getsize(s); digest = sha(s)
        dest = os.path.join(pdir, f); os.makedirs(os.path.dirname(dest), exist_ok=True)
        parts = []
        if size > PART:
            with open(s, 'rb') as fin:
                i = 0
                while True:
                    b = fin.read(PART)
                    if not b: break
                    pn = f'{f}.part{i}'; open(os.path.join(pdir, pn), 'wb').write(b); parts.append(pn); i += 1
        else:
            shutil.copy(s, dest)
        files.append({'name': f, 'bytes': size, 'sha256': digest, **({'parts': parts} if parts else {})})
    manifest['packs'].append({'id': p['id'], 'name': p['name'], 'license': p['license'], 'credit': p['credit'],
                              'source': p.get('hf') or p['archive'], 'revision': p['revision'],
                              'bytes': sum(x['bytes'] for x in files), 'files': files})
shutil.rmtree(tmp)
# A listing of every ONNX variant on Hugging Face, with sizes, to help choose smaller files later.
listing = {}
for p in cfg['packs']:
    if 'hf' in p:
        tree = json.load(urllib.request.urlopen(f"https://huggingface.co/api/models/{p['hf']}/tree/main/onnx"))
        listing[p['hf']] = sorted([(t['path'], t.get('size') or (t.get('lfs') or {}).get('size')) for t in tree if t['type'] == 'file'])
json.dump(listing, open(os.path.join(OUT, 'hf-variants.json'), 'w'), indent=1)
json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print(json.dumps([(p['id'], p['bytes']) for p in manifest['packs']]))
