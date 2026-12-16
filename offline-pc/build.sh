#!/bin/sh
# Builds the offline PC package from a built site (_site): a folder, a .zip and a CD image (.iso).
# Usage (from the repository root, after npm run build): sh offline-pc/build.sh [outdir]
set -e
OUT=${1:-dist/offline}
PKG="$OUT/Fanyi73-Offline"
rm -rf "$OUT"; mkdir -p "$PKG/site"
cp -R _site "$PKG/site/fanyi-73"
# Old translator packs (replaced by the Firefox translator) are only kept online for phones that still have them.
node -e "const fs=require('fs'),f=process.argv[1]+'/models/manifest.json',m=JSON.parse(fs.readFileSync(f));for(const p of m.packs.filter(p=>p.legacy))fs.rmSync(process.argv[1]+'/models/'+p.id,{recursive:true,force:true});m.packs=m.packs.filter(p=>!p.legacy);fs.writeFileSync(f,JSON.stringify(m,null,2))" "$PKG/site/fanyi-73"
# The PC/CD copy asks for a product code (app/licence.js). Its key comes from the owner key (a GitHub secret);
# the owner key itself is never put in the package.
if [ -n "$HUB_OWNER_KEY" ]; then
  K=$(node -e "process.stdout.write(require('crypto').createHmac('sha256', process.env.HUB_OWNER_KEY).update('fanyi73-product-codes').digest('hex'))")
  printf '/*! Fanyi 73 (c) Bikash Thapa. All rights reserved. */\nwindow.FANYI_EDITION={pc:true,k:"%s"};\n' "$K" > "$PKG/site/fanyi-73/edition.js"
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
if command -v genisoimage >/dev/null; then
  genisoimage -quiet -V FANYI73 -J -joliet-long -R -iso-level 3 -udf -o "$OUT/Fanyi73-Offline.iso" "$PKG"
fi
ls -l "$OUT"
