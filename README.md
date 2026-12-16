# Fānyì 73

© Bikash Thapa. All rights reserved. The code is public only so the app can be published; it may not be copied or reused (see [LICENSE](LICENSE)). Official app: https://avikbik.github.io/fanyi-73/

Fānyì 73 is a new app built from [Hànyǔ 73](https://github.com/avikbik/hanyu-studio). It will add a continuous, offline Chinese⇄English voice interpreter. It keeps all of Hànyǔ 73's flashcards, practice and decks. Hànyǔ 73 itself is never changed by this project.

Status: phase 2 (Words: vocabulary analysis with pinyin), after phase 1 (Pleco export, import and lookup) and phase 0 (a renamed copy with its own storage, tests and a "Copy from Hànyǔ 73" option). The development plan is shared in the project thread.

## Living next to Hànyǔ 73

Both apps are served from `avikbik.github.io`, so they share one browser storage area. Fānyì 73 keeps its data apart:

- Its storage names begin with `fanyi-`: the browser database `fanyi-73` and localStorage keys `fanyi-*`. Hànyǔ 73 uses `hanyu-studio` and `hanyu-*`.
- Its offline worker uses caches named `fanyi-app-…` and only ever deletes its own old ones.
- Hànyǔ 73's offline worker likewise only touches caches named `hanyu-…` (hanyu-studio PR 1). Before that fix, each Hànyǔ 73 install or update deleted Fānyì 73's app files, so Fānyì 73 couldn't open offline.
- One thing they can't separate while they share an address: if the browser ever clears storage for `avikbik.github.io` (low disk space), it clears both apps together. Keep backup files.

## Offline start, updates and backups

- No outside websites are used when the app opens: the Chinese font (Noto Serif SC 500/700, SIL Open Font License, from npm `@fontsource/noto-serif-sc`) is served from `fonts/` and all its pieces (about 7 MB) are kept in the `fanyi-fonts-<version>` cache, so new characters look right offline. If a piece is missing, Android's own Noto Serif CJK is used.
- Chinese text is marked `lang="zh-CN"` (screen readers read it in Chinese), new interpreter lines are announced, and Settings → About this app shows the version (build date and code version). The PC package's README.txt ends with the same version line.

- The app always opens from its saved copy, so a weak signal never slows it down. Files it doesn't keep (such as the dictionary details) wait at most 4 s for the network.
- A new version downloads in the background as a complete set. A bar then says **A new version of Fānyì 73 is ready · Reload**; nothing changes until you tap it (or close and reopen the app).
- Whenever the app opens online, it also puts back any of its saved files that are missing.
- **Save** shows the date of the last backup and whether the browser has protected storage. A reminder appears 2 days after your first progress if there is no backup, then 7 days after each backup (Later hides it for 3 days). Backup files are named with the date.
- On the sign-in page, **Copy from Hànyǔ 73** copies accounts (same names and passwords), decks and progress from Hànyǔ 73 on the same device. It only reads Hànyǔ 73's data and never writes to it.
- Backups keep the Hànyǔ 73 format, so a backup from either app restores in the other.

## Pleco

- **Export:** Settings → Your decks → **Pleco file** saves any deck (built-in or your own) as a Pleco import file: `hanzi<TAB>pinyin with tone numbers<TAB>meaning`, with `//Deck/Category` lines. In Pleco: Flashcards → Import Cards.
- **Import:** Settings → Add words from a file accepts Pleco exports and word lists (.txt tab-separated, or .csv). They are read on the device, even offline.
- **Look up:** the back of each card has a **Pleco** button. On Android it uses an intent link that names the Pleco app (`com.pleco.chinesesystem`), elsewhere `plecoapi://x-callback-url/s?q=…`.
- The reader and writer live in `app/pleco.js` and are tested in `tests/pleco.test.mjs`.

## Words (vocabulary analysis)

The **Words** tab splits pasted or typed Chinese into words, shows pinyin over each one, and colours it **known** (box 3 or higher in your flashcards), **learning** (in one of your decks) or **new**. Tap a word for its meanings, to listen, to open it in Pleco, or to add it to a deck. **Add all new words** collects them in one deck.

- Dictionary: [CC-CEDICT](https://www.mdbg.net/chinese/dictionary?page=cc-cedict) (CC BY-SA 4.0), taken from the pinned `cedict-json` package. `npm run build` writes it to `dict/` as a 3.9 MB gzip file through `tools/build-dict.mjs`. The app downloads it the first time the tab opens and keeps it in its own browser database, so it works offline from then on.
- Logic lives in `app/analyse.js` (longest-match word splitting, deck index, status) and is tested in `tests/analyse.test.mjs`.

## Voice packs (offline speech and translation)

In **Settings → Voice packs** you download the files that let Fānyì 73 listen and translate with no internet.
They are stored on the device (IndexedDB database `fanyi-73-models`), so Hànyǔ 73's updates can't remove them.
Each file is checked by size and SHA-256 after download. Download over Wi-Fi: about 700 MB in all.

| Pack | Size | What it is | Licence |
| --- | --- | --- | --- |
| Voice engine | 42 MB | sherpa-onnx and onnxruntime-web WebAssembly | Apache-2.0, MIT |
| Speech recognition | 323 MB | One download, two packs on the phone: Paraformer small (Chinese + English, fast; words while speaking and Say it) with the Silero voice detector (83 MB), and SenseVoice small (accurate Chinese for each finished sentence, with punctuation; not used on iPhones and 4 GB phones, and switched off on a phone too slow for it) (240 MB), run by sherpa-onnx | Apache-2.0, MIT, FunASR Model License 1.1 |
| Punctuation (optional) | 75.5 MB | CT-Transformer zh-en punctuation | FunASR Model License 1.1 |
| English speech (optional) | 124 MB | Moonshine tiny English | MIT |
| Translator engine | 5 MB | Bergamot translator (Firefox Translations) WebAssembly, from npm | MPL-2.0 |
| Translation Chinese → English | 55 MB | Mozilla Firefox Translations zh-en model | MPL-2.0 |
| Translation English → Chinese | 50 MB | Mozilla Firefox Translations en-zh model | MPL-2.0 |
| Camera reading | 21.5 MB | PaddleOCR PP-OCRv5 mobile text detection + recognition (simplified, traditional, English), from npm `pdfmarkdown-ppocrv5-models` | Apache-2.0 |
| Stroke order | 4.3 MB | Stroke shapes and order for about 3,800 characters (every character in the books + the 3,500 common characters of 现代汉语常用字表), from Make Me a Hanzi via npm `hanzi-writer-data`; drawn and checked by Hanzi Writer (MIT). Built by `tools/build-strokes.mjs` | Arphic Public License |

The model files are copies kept in this repository under `app/models/`, served from GitHub Pages.
`tools/models.json` lists them; the **Voice packs** workflow (`.github/workflows/models.yml`) runs
`tools/fetch-models.py` to download them, split files over 95 MB into parts (GitHub's limit is 100 MB),
and write `app/models/manifest.json`. `tools/build-voice.mjs` copies the engines from npm at build time.

**Test on this device** runs a speed test (recognise a recorded Chinese/English clip, then translate a
sentence both ways) and **Test with my voice** listens to the microphone. **Test camera reading** reads a sample
photo (`app/voice/test-page.jpg`) and reports speed and the share of characters read wrong. All work in airplane mode.

Camera reading (`app/voice/ocr-core.mjs`, run in `app/voice/ocr-worker.mjs`) is plain JavaScript around the two
PaddleOCR models, with no OpenCV: it finds text areas, cuts each one out straight (tall columns are read as vertical
text, right to left), reads it, and sorts the lines into reading order with a confidence per line. It uses the engine
pack's onnxruntime-web, on WebGPU where the browser has it and WebAssembly otherwise. The interpreter does not need
the Camera reading pack.

### Live interpreter (test version)

Below the device test, **Try the live interpreter** listens continuously (`app/voice/pipeline.js`). Words appear while
you speak (refreshed about every 1.5 s); a pause of about 0.8 s ends the sentence, which is then translated. Very short
pieces are held for 1.5 s and joined to the next one, so whole sentences are translated. Translations run one at a time in
order while listening continues. **Auto** picks the direction per sentence from the language heard. You can also
type a sentence. Phase 5 moves this into its own Interpret tab.

### Camera translator

**Interpreter → Camera** (`app/camera.js`) photographs printed Chinese or English and translates it on the phone. Open
camera (rear by default, Switch camera for the front one) or Choose photo, then Capture, Retake, Rotate, Crop (drag four
corners; this also straightens a page shot at an angle), Enhance (evens out brightness and contrast, then sharpens) and
Clear. Translate reads the text with the Camera reading pack, shows it as editable lines (lines read with under 80%
confidence are highlighted) with boxes on the photo, joins wrapped lines into sentences, and translates each sentence with
the translation packs. On bilingual signs only the Chinese parts are translated, and translation length is capped to the
input. Translate again re-translates only the sentences you changed. The photo exists only in memory: it is never
written to storage, cached or sent anywhere, and the camera stops after capture, on leaving the screen or the app, and
on Clear. The browser test checks this with the network off and by comparing all storage before and after.

## Offline PC version (CD or USB stick)

An add-on that packs the whole app and its voice packs (about 640 MB, fits a 700 MB CD) with a small starter, so it
runs on a PC with no internet and nothing installed. The app itself is unchanged.

- `offline-pc/`: `Start Fanyi 73.bat` (Windows: a PowerShell starter serves the app at http://localhost:7373/fanyi-73/
  and opens it in Chrome or Edge), `start-linux-mac.sh` (Python 3), `README.txt` for the user, `build.sh`.
- The **Offline PC package** workflow (`.github/workflows/offline.yml`) builds `Fanyi73-Offline.iso` and
  `Fanyi73-Offline.zip` after each app change on main and puts them on the
  [offline-pc release](https://github.com/avikbik/fanyi-73/releases/tag/offline-pc).
- On the PC, the first time: Settings → Voice packs → Download all copies the packs from the CD into the browser.

## Tests

```bash
npm ci && npm run build
HANYU_SITE=/path/to/hanyu-studio/_site npm test   # HANYU_SITE is optional; it enables the side-by-side test
```

The tests run in Chromium at desktop size and as an Android phone. GitHub Actions runs them on every pull request (`.github/workflows/test.yml`).

---

The notes below come from Hànyǔ 73 and still apply.

Chinese flashcards, pronunciation practice and your own vocabulary decks. It installs to your home screen and works offline.

- `app/`: the app (`index.html`, `sw.js` for offline use, `manifest.webmanifest`, `icons/`)
- `src/claude.js`: the Claude connection (official Anthropic SDK), bundled into `vendor/claude.js` by `build.mjs`
- `.github/workflows/pages.yml`: runs `npm ci && npm run build` and publishes `_site/` to GitHub Pages on every push to `main`

## Install on a phone

Open the Pages address in Safari or Chrome while online, then choose **Add to Home Screen**.

## Notes

- Accounts, decks and progress are stored on each device only. Nothing is sent to a server.
- Use **Save → Download backup** to move your data between devices.

## Example sentences from Claude

In **Settings → Claude connection**, paste your own Anthropic API key (console.anthropic.com → API keys) and choose a model. Claude then reads uploaded PDF and Word files and writes an example sentence for every new word in the background. The key stays on that device for that account and is sent only to Anthropic; usage is billed to your Anthropic account.

## Build locally

```bash
npm ci && npm run build
```

The site is written to `_site/`.

## One source, two versions

`app/index.html` is the single source for both versions of Hànyǔ 73:

- **Hosted app** (GitHub Pages): `npm run build` writes `_site/`; the workflow publishes it on every push to `main`.
- **Claude artifact**: `npm run artifact` still builds `dist/artifact.html`, but Fānyì 73 has no artifact of its own yet. Never publish it to Hànyǔ 73's artifact.
