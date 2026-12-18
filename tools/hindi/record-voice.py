"""Records the Hindi voice for the cards (Kokoro multi-lang v1.0, voice hm_omega, Apache-2.0) as small MP3 clips.
Run with sherpa-onnx 1.12.40 (newer versions skip Hindi words):  python record-voice.py <kokoro dir> <out dir> [worker k of n]
Each clip is named by the first 16 hex of the SHA-1 of its text (tools/hindi/voice-text.mjs makes the same names),
so only new or changed Hindi is recorded again."""
import sys, os, hashlib, subprocess, numpy as np, soundfile as sf, sherpa_onnx as so
K, OUT = sys.argv[1], sys.argv[2]
k, n = (int(sys.argv[3]), int(sys.argv[4])) if len(sys.argv) > 4 else (0, 1)
texts = [l.rstrip('\n') for l in open(os.path.join(OUT, 'texts.txt'), encoding='utf-8') if l.strip()]
cfg = so.OfflineTtsConfig(model=so.OfflineTtsModelConfig(kokoro=so.OfflineTtsKokoroModelConfig(
    model=K + '/model.onnx', voices=K + '/voices.bin', tokens=K + '/tokens.txt', data_dir=K + '/espeak-ng-data',
    lexicon=K + '/lexicon-us-en.txt,' + K + '/lexicon-zh.txt', dict_dir=K + '/dict', lang='hi'), num_threads=1))
tts = so.OfflineTts(cfg)
os.makedirs(OUT + '/mp3', exist_ok=True)
for i, t in enumerate(texts):
    if i % n != k: continue
    h = hashlib.sha1(t.encode('utf-8')).hexdigest()[:16]
    dst = f'{OUT}/mp3/{h}.mp3'
    if os.path.exists(dst): continue
    a = tts.generate(t, sid=33, speed=1.0)
    x = np.array(a.samples, dtype=np.float32)
    if not len(x): continue
    x = x / (np.abs(x).max() + 1e-6) * 0.85
    wav = f'{OUT}/mp3/{h}.{k}.wav'; sf.write(wav, x, a.sample_rate)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', wav, '-ac', '1', '-ar', '16000', '-codec:a', 'libmp3lame', '-b:a', '24k', dst + '.tmp.mp3'], check=True)
    os.replace(dst + '.tmp.mp3', dst); os.remove(wav)
    if i % 200 == k: print(k, i, len(texts), flush=True)
