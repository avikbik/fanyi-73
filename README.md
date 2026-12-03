# Hànyǔ Studio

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

In **Library → Claude connection**, paste your own Anthropic API key (console.anthropic.com → API keys) and choose a model. Claude then reads uploaded PDF and Word files and writes an example sentence for every new word in the background. The key stays on that device for that account and is sent only to Anthropic; usage is billed to your Anthropic account.

## Build locally

```bash
npm ci && npm run build
```

The site is written to `_site/`.

## One source, two versions

`app/index.html` is the single source for both versions of Hànyǔ Studio:

- **Hosted app** (GitHub Pages): `npm run build` writes `_site/`; the workflow publishes it on every push to `main`.
- **Claude artifact** ([CH 73 Easy Chinese](https://claude.ai/artifact/HKP4r4MGoBfMDYYkUzVKFX)): `npm run artifact` writes `dist/artifact.html`, the same page without the hosted-app setup, so Claude features come from the artifact itself. Publish that file to the artifact after a change.
