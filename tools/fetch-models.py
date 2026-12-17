"""Downloads the packs listed in tools/models.json into app/models/ and writes app/models/manifest.json.
Files over 95 MB are split into numbered parts, because GitHub refuses files over 100 MB; the app joins them.
Runs in GitHub Actions (.github/workflows/models.yml), which can reach Hugging Face, GitHub releases, npm and Mozilla's
model storage. FETCH_ONLY=id1,id2 refreshes only those packs and keeps the rest of the current manifest (for local use)."""
import gzip, hashlib, json, os, shutil, subprocess, tarfile, urllib.request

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

ONLY = [x for x in os.environ.get('FETCH_ONLY', '').split(',') if x]
old = {}
try:
    old = {p['id']: p for p in json.load(open(os.path.join(OUT, 'manifest.json'), encoding='utf-8'))['packs']}
except FileNotFoundError:
    pass
if ONLY:
    for i in ONLY: shutil.rmtree(os.path.join(OUT, i), ignore_errors=True)
else:
    shutil.rmtree(OUT, ignore_errors=True)
manifest = {'packs': []}
tmp = os.path.join(ROOT, '.models-tmp'); os.makedirs(tmp, exist_ok=True)
for p in cfg['packs']:
    # Old packs (legacy): their files are no longer published, only their manifest entry is kept, so phones that
    # still have them keep using them until the new packs work (the app removes packs that leave the manifest).
    if p.get('legacy'):
        if p['id'] in old: manifest['packs'].append({**old[p['id']], 'name': p['name'], 'legacy': True, 'unpublished': True})
        continue
    if ONLY and p['id'] not in ONLY:
        if p['id'] in old: manifest['packs'].append({**old[p['id']], 'name': p['name'], **({'legacy': True} if p.get('legacy') else {})})
        continue
    pdir = os.path.join(OUT, p['id']); os.makedirs(pdir, exist_ok=True)
    src = {}
    if 'npm' in p:
        # An npm package tarball; "files" maps each name in the pack to its path inside the tarball.
        arc = os.path.join(tmp, p['id'] + '.tgz'); get(p['npm'], arc)
        with tarfile.open(arc) as t:
            for name, inner in p['files'].items():
                m = t.getmember(inner); m.name = p['id'] + '-' + name
                t.extract(m, tmp, filter='data'); src[name] = os.path.join(tmp, m.name)
        p['files'] = list(p['files']); p['revision'] = p['npm']
    elif 'gz' in p:
        # Single gzip-compressed files (Mozilla's Firefox translation models), unpacked here.
        for name, url in p['gz'].items():
            arc = os.path.join(tmp, p['id'] + '-' + name + '.gz'); get(url, arc)
            d = os.path.join(tmp, p['id'] + '-' + name)
            with gzip.open(arc, 'rb') as fin, open(d, 'wb') as fout: shutil.copyfileobj(fin, fout)
            src[name] = d
        p['files'] = list(p['gz']); p['revision'] = hashlib.sha256(json.dumps(p['gz'], sort_keys=True).encode()).hexdigest()[:16]
    elif 'archive' in p:
        arc = os.path.join(tmp, p['id'] + '.tar.bz2'); get(p['archive'], arc)
        with tarfile.open(arc) as t:
            for m in t.getmembers():
                # Path inside the archive's top folder; files in sub-folders (like dict/jieba.dict.utf8) keep it.
                name = m.name.split('/', 1)[1] if '/' in m.name else m.name
                if m.isfile() and name in p['files']:
                    t.extract(m, tmp, filter='data'); src[name] = os.path.join(tmp, m.name)
        p['revision'] = p['archive']
        # Single files from other addresses (for example the voice detector), added to the same pack.
        for name, url in p.get('urls', {}).items():
            d = os.path.join(tmp, p['id'] + '-' + name); get(url, d); src[name] = d; p['files'].append(name)
        # Punctuation: keep only the words it needs (tools/prune-punct.py), so the pack is about 19 MB instead of 76.
        if p.get('prune_en'):
            subprocess.run(['python3', os.path.join(ROOT, 'tools', 'prune-punct.py'), src['model.int8.onnx'], str(p['prune_en'])], check=True)
            p['revision'] += f"#en{p['prune_en']}"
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
                              'source': p.get('hf') or p.get('npm') or p.get('archive') or 'storage.googleapis.com (Mozilla)', 'revision': p['revision'],
                              'bytes': sum(x['bytes'] for x in files), 'files': files, **({'legacy': True} if p.get('legacy') else {})})
shutil.rmtree(tmp)
json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
print(json.dumps([(p['id'], p['bytes']) for p in manifest['packs']]))
