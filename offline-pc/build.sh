#!/bin/sh
# Builds the offline PC package from a built site (_site): a folder and a .zip (the installer and CD image are made from it).
# Usage (from the repository root, after npm run build): sh offline-pc/build.sh [outdir]
set -e
OUT=${1:-dist/offline}
PKG="$OUT/Fanyi73-Offline"
rm -rf "$OUT"; mkdir -p "$PKG/site"
cp -R _site "$PKG/site/fanyi-73"
# Old translator packs (replaced by the Firefox translator) are only kept online for phones that still have them.
node -e "const fs=require('fs'),f=process.argv[1]+'/models/manifest.json',m=JSON.parse(fs.readFileSync(f));for(const p of m.packs.filter(p=>p.legacy))fs.rmSync(process.argv[1]+'/models/'+p.id,{recursive:true,force:true});m.packs=m.packs.filter(p=>!p.legacy);fs.writeFileSync(f,JSON.stringify(m,null,2))" "$PKG/site/fanyi-73"
# The PC/CD copy asks for a product code (app/licence.js). Codes are Ed25519 signatures: the signing key is made from
# the owner key (a GitHub secret) and stays on the hub. Only the PUBLIC key goes into the package: it can check a
# code but never make one. The owner key and the signing key are never put in the package.
if [ -n "$HUB_OWNER_KEY" ]; then
  PUB=$(node -e "const c=require('crypto');const seed=c.createHmac('sha256',process.env.HUB_OWNER_KEY).update('fanyi73-product-codes-ed25519').digest();const k=c.createPrivateKey({key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),seed]),format:'der',type:'pkcs8'});process.stdout.write(Buffer.from(c.createPublicKey(k).export({format:'jwk'}).x,'base64url').toString('hex'))")
  printf '/*! Fanyi 73 (c) Bikash Thapa. All rights reserved. */\nwindow.FANYI_EDITION={pc:true,pub:"%s"};\n' "$PUB" > "$PKG/site/fanyi-73/edition.js"
elif [ "$FANYI_ALLOW_NO_CODE" = "1" ]; then
  echo "Warning: HUB_OWNER_KEY not set, so this package will NOT ask for a product code (test build only)."
else
  echo "HUB_OWNER_KEY is needed to build the PC package (or set FANYI_ALLOW_NO_CODE=1 for a test build)."; exit 1
fi
cp -R offline-pc/tools offline-pc/README.txt "offline-pc/Start Fanyi 73.bat" offline-pc/start-linux-mac.sh "$PKG/"
# The version and build date, so a CD can be compared with the website (Settings → About this app)
{ echo; cat _site/version.txt; } >> "$PKG/README.txt"
du -sh "$PKG"
(cd "$OUT" && zip -qr -0 Fanyi73-Offline.zip Fanyi73-Offline)
# The CD image (Fanyi73-Offline.iso) holds the Windows installer, made from this folder on GitHub's Windows machine
# (offline-pc/installer, .github/workflows/offline.yml).
ls -l "$OUT"
