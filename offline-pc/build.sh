#!/bin/sh
# Builds the offline PC package from a built site (_site): a folder, a .zip and a CD image (.iso).
# Usage (from the repository root, after npm run build): sh offline-pc/build.sh [outdir]
set -e
OUT=${1:-dist/offline}
PKG="$OUT/Fanyi73-Offline"
rm -rf "$OUT"; mkdir -p "$PKG/site"
cp -R _site "$PKG/site/fanyi-73"
cp -R offline-pc/tools offline-pc/README.txt "offline-pc/Start Fanyi 73.bat" offline-pc/start-linux-mac.sh "$PKG/"
# The version and build date, so a CD can be compared with the website (Settings → About this app)
{ echo; cat _site/version.txt; } >> "$PKG/README.txt"
du -sh "$PKG"
(cd "$OUT" && zip -qr -0 Fanyi73-Offline.zip Fanyi73-Offline)
if command -v genisoimage >/dev/null; then
  genisoimage -quiet -V FANYI73 -J -joliet-long -R -iso-level 3 -udf -o "$OUT/Fanyi73-Offline.iso" "$PKG"
fi
ls -l "$OUT"
