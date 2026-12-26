#!/bin/bash
# Makes dist/Hemline.dmg, the one file that installs Hemline on a Mac, and dist/Hemline-update-mac-1.zip, which the
# Update button in an installed Hemline fetches. The number is the edition in Shared.swift.
#   bash mac/build.sh
# It needs a Mac with an Apple chip, Node.js, Python 3 and Apple's command line tools (xcode-select --install).
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
mac=$root/mac frontend=$root/frontend out=$root/dist
stage=$out/stage-mac app=$stage/app bundle=$stage/Hemline.app
version=$(node -p "require('$frontend/src/lib/releases.json')[0].version")
edition=$(sed -n 's/.*static let edition = \([0-9]*\).*/\1/p' "$mac/Shared.swift")
rm -rf "$stage" && mkdir -p "$app" "$bundle/Contents/MacOS" "$bundle/Contents/Resources"

echo "Building the Mac program"
swiftc -O -swift-version 5 -target arm64-apple-macos15.0 "$mac"/*.swift -o "$bundle/Contents/MacOS/Hemline"

echo "Building the pages"
cd "$frontend"
[ -d node_modules/next ] || npm ci --no-fund --no-audit --loglevel=error
HEMLINE_SETUP_BUILD=1 npx next build

echo "Collecting the files"
cp -R .next/standalone "$app/frontend"
cp -R .next/static "$app/frontend/.next/static"
cp -R public "$app/frontend/public"
mkdir -p "$app/frontend/src/lib" "$app/backend" "$app/scripts" "$app/licenses"
cp src/lib/releases.json "$app/frontend/src/lib"
cp -R "$root/backend/app" "$root/backend/workflows" "$root/backend/requirements.txt" "$root/backend/constraints.txt" "$app/backend"
cp "$root/scripts/run.mjs" "$app/scripts"
cp "$mac/downloads.txt" "$app"
find "$app" -name __pycache__ -type d -prune -exec rm -rf {} +
rm -rf .next # it only suits the installed app

# The licenses of what's inside.
{ printf '%s\n' lucide-react tailwindcss; cd "$app/frontend/node_modules" && find . -maxdepth 2 -name package.json -o -maxdepth 3 -path './@*' -name package.json | sed 's|^\./||; s|/package.json$||'; } | while read -r name; do
  license=$(find "$frontend/node_modules/$name" -maxdepth 1 -type f \( -iname 'license*' -o -iname 'licence*' \) 2>/dev/null | head -1)
  [ -z "$license" ] || cp "$license" "$app/licenses/$(tr '/@' '__' <<< "$name").txt"
done
cp "$frontend"/src/fonts/*.txt "$app/licenses"

echo "Making Hemline.app"
sed "s/VERSION/$version/" "$mac/Info.plist" > "$bundle/Contents/Info.plist"
ditto -c -k --norsrc "$app" "$bundle/Contents/Resources/app.zip"
cp "$root/windows/art.png" "$mac/menubar.png" "$bundle/Contents/Resources"
icons=$stage/Hemline.iconset && mkdir "$icons"
for size in 16 32 128 256 512; do
  sips -z $size $size "$mac/icon.png" --out "$icons/icon_${size}x$size.png" > /dev/null
  sips -z $((size * 2)) $((size * 2)) "$mac/icon.png" --out "$icons/icon_${size}x$size@2x.png" > /dev/null
done
iconutil -c icns "$icons" -o "$bundle/Contents/Resources/Hemline.icns"
xattr -cr "$bundle"
# Signed without an Apple account ("-"). Macs with an Apple chip run nothing unsigned, and call an app with a broken signature damaged.
codesign --force --sign - "$bundle"
codesign --verify --strict --deep "$bundle"

echo "Making the disk image"
python3 -m venv "$stage/tools" && "$stage/tools/bin/pip" install --quiet --disable-pip-version-check dmgbuild==1.6.5
rm -f "$out/Hemline.dmg" "$out"/Hemline-update-mac-*.zip
HEMLINE_APP=$bundle HEMLINE_MAC=$mac "$stage/tools/bin/dmgbuild" -s "$mac/disk.py" Hemline "$out/Hemline.dmg"
cp "$bundle/Contents/Resources/app.zip" "$out/Hemline-update-mac-$edition.zip"
rm -rf "$stage"
echo "$out/Hemline.dmg: version $version, $(du -h "$out/Hemline.dmg" | cut -f1)"
