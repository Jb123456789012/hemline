#!/bin/bash
# Installs dist/Hemline.dmg on this Mac and tries it, then removes it again. Made for GitHub's own throwaway Macs: it
# replaces an installed Hemline, so it stops anywhere else.
set -euo pipefail
[ -n "${GITHUB_ACTIONS:-}" ] || { echo "This is only for GitHub's test Macs."; exit 1; }
root=$(cd "$(dirname "$0")/.." && pwd)
app=http://localhost:3000
bundle=/Applications/Hemline.app exe=$bundle/Contents/MacOS/Hemline
home="$HOME/Library/Application Support/Hemline"
program=$home/Program data=$home/Wardrobe
python=$program/python/bin/python3
logs=$root/logs && mkdir -p "$logs"

collect() {
  screencapture -x "$logs/end.png" || true
  cp "$data"/*.log "$logs" 2> /dev/null || true
  cp ~/Library/Logs/DiagnosticReports/Hemline* "$logs" 2> /dev/null || true
}
trap collect EXIT
ok() { echo "  ok: $1"; }
fail() { echo "Not so: $1"; exit 1; }
confirm() { local what=$1; shift; if "$@"; then ok "$what"; else fail "$what"; fi; }
until_so() { # what, seconds, command
  local what=$1 end=$((SECONDS + $2)); shift 2
  while [ $SECONDS -lt $end ]; do if "$@"; then ok "$what"; return; fi; sleep 0.5; done
  fail "$what (waited too long)"
}
answers() { curl -sf -m 3 "$1/api/health" 2> /dev/null | grep -q virtual-wardrobe; }
listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN 2> /dev/null | awk 'NR > 1 { print $9 }' | sort -u; }
closed() { [ -z "$(listening 3000)$(listening 8765)" ]; }
gone() { ! pgrep -f "$program" > /dev/null; }
field() { curl -sf -m 3 "$app/api/update" 2> /dev/null | jq -r ".$1" 2> /dev/null || true; }
opened() { open "$bundle" --args --background; until_so "it opens" 120 answers "$app"; }
quit() { "$exe" --quit; confirm "it closes, with everything it started" closed; }

echo "The download"
hdiutil attach -nobrowse -readonly "$root/dist/Hemline.dmg" > /dev/null
confirm "the disk image has the app and a way to Applications" test -d /Volumes/Hemline/Hemline.app -a -L /Volumes/Hemline/Applications
open /Volumes/Hemline && sleep 4 && screencapture -x "$logs/1-disk.png" && osascript -e 'tell application "Finder" to close every window' || true
rm -rf "$bundle" && ditto /Volumes/Hemline/Hemline.app "$bundle"
hdiutil detach /Volumes/Hemline > /dev/null
confirm "its signature is whole, so macOS doesn't call it damaged" codesign --verify --strict --deep "$bundle"
echo "  macOS says about a downloaded one: $(spctl -a -t exec -vv "$bundle" 2>&1 | head -1)"

echo "Install"
open "$bundle" && sleep 5 && screencapture -x "$logs/2-welcome.png" || true
confirm "it stays open to ask about installing" pgrep -x Hemline > /dev/null
"$exe" --quit
SECONDS=0
"$exe" --install || fail "it installs"
ok "it installs, after $SECONDS seconds"
echo "  it uses $(du -sh "$home" | cut -f1)"

echo "Open"
defaults write io.github.jb123456789012.hemline phones -bool false
opened
confirm "only this Mac can open it" test "$(listening 3000)" = "127.0.0.1:3000"
screencapture -x "$logs/3-menubar.png" || true

echo "Use"
confirm "the pages load" grep -q Hemline <(curl -s "$app")
curl -s "$app/api/status" | jq -c '{version, mac, phonesOff, hasSetupFile}'
"$python" -c "
from PIL import Image, ImageDraw
i = Image.new('RGB', (900, 1200), 'white'); d = ImageDraw.Draw(i)
d.polygon([(250, 250), (380, 200), (520, 200), (650, 250), (800, 450), (700, 520), (640, 440), (640, 1000), (260, 1000), (260, 440), (200, 520), (100, 450)], fill='navy'); i.save('/tmp/shirt.jpg')
i.save('/tmp/shirt.heic') if __import__('pillow_heif').register_heif_opener() is None else None"
cookies=/tmp/cookies && curl -s -c $cookies "$app/api/session" > /dev/null
for kind in jpg heic; do
  draft=$(curl -s -b $cookies -F "file=@/tmp/shirt.$kind" "$app/api/scan")
  echo "  $(jq -c 'del(.tags, .colors)' <<< "$draft" | cut -c1-300)"
  confirm "it cuts the clothes out of a $kind photo" test "$(jq -r '.id // empty' <<< "$draft")" != ""
  ! grep -q "Background removal failed" <<< "$draft" || fail "background removal works"
done

echo "Let phones in"
curl -sf -X POST "$app/api/phone/allow"
others() { [ "$(listening 3000)" = "*:3000" ] && answers "$app"; }
until_so "other devices can reach the pages" 60 others
confirm "and not the part behind them" test "$(listening 8765)" = "127.0.0.1:8765"
address=$(ipconfig getifaddr "$(route -n get default | awk '/interface/ { print $2 }')" || true)
if [ -n "$address" ]; then confirm "it answers at the Mac's own address" answers "http://$address:3000"; fi
curl -s "$app/api/phone" | jq -c '[.[] | {kind, url}]'

echo "A crash"
kill -9 "$(pgrep -x Hemline)"
until_so "nothing stays behind" 20 gone
opened

echo "Update from inside the app"
pretend=/tmp/releases && mkdir -p $pretend
package=$(ls "$root"/dist/Hemline-update-mac-*.zip)
publish() { # version, and "broken" for one that doesn't start
  rm -rf /tmp/new && ditto -x -k "$package" /tmp/new
  /usr/bin/sed -i '' "1,/\"version\"/s/\"version\": \"[^\"]*\"/\"version\": \"$1\"/" /tmp/new/frontend/src/lib/releases.json
  if [ "${2:-}" = broken ]; then echo "process.exit(3)" > /tmp/new/scripts/run.mjs; fi
  rm -f $pretend/app.zip && ditto -c -k --norsrc /tmp/new $pretend/app.zip
  jq -n --arg v "v$1" --arg n "$(basename "$package")" --argjson s "$(stat -f %z $pretend/app.zip)" --arg d "sha256:$(shasum -a 256 $pretend/app.zip | cut -d' ' -f1)" \
    '{tag_name: $v, body: "- Something new", assets: [{name: $n, size: $s, digest: $d, browser_download_url: "http://127.0.0.1:9100/app.zip"}]}' > $pretend/latest
}
"$python" -m http.server 9100 --bind 127.0.0.1 --directory $pretend > /dev/null 2>&1 &
releases=$!
launchctl setenv HEMLINE_RELEASES http://127.0.0.1:9100/latest
arrived() {
  [ "$(field phase)" != failed ] || fail "version $1 installs: $(field message)"
  [ "$(field current)" = "$1" ] && [ "$(field phase)" = none ]
}
for next in 98.1 98.2 99.0; do # several, because a restart can go wrong now and then
  publish $next
  quit && opened
  confirm "it finds version $next" test "$(field newest)" = $next
  curl -sf -X POST "$app/api/update" > /dev/null
  until_so "version $next is in place" 180 arrived $next
done
publish 99.1 broken
quit && opened
curl -sf -X POST "$app/api/update" > /dev/null
noticed() { [ "$(field phase)" = failed ]; }
until_so "a new version that doesn't start is noticed" 240 noticed
confirm "the version before it is back" test "$(field current)" = 99.0
launchctl unsetenv HEMLINE_RELEASES
kill $releases && wait $releases 2> /dev/null || true

echo "Opening it again"
# On GitHub's macOS 26, Safari paints no text on any page, also not on a plain one. macOS 15 shows how it looks.
open "$bundle" && sleep 40 && screencapture -x "$logs/4-browser.png" || true
quit

echo "Backend tests, with the installed Python"
"$python" -m pip install --quiet --disable-pip-version-check --target /tmp/pytest pytest pytest-xdist
(cd "$root/backend" && PYTHONPATH=/tmp/pytest U2NET_HOME=$data/data "$python" -m pytest -q -p no:cacheprovider -n auto)
ok "all backend tests pass"

press() { # a button or a choice in the window that removes Hemline, like a person would
  osascript -e 'on run {wanted}
    tell application "System Events" to tell process "Hemline"
      repeat with thing in (entire contents of window 1)
        try
          if (role of thing is "AXButton" or role of thing is "AXRadioButton") and (name of thing is wanted) then
            perform action "AXPress" of thing
            return
          end if
        end try
      end repeat
    end tell
    error "There is no " & wanted
  end run' "$1" > /dev/null
}
shows() { osascript -e 'tell application "System Events" to tell process "Hemline" to get value of static texts of entire contents of window 1' 2> /dev/null | grep -qF "$1" \
  || osascript -e 'tell application "System Events" to tell process "Hemline" to get value of every static text of window 1' 2> /dev/null | grep -qF "$1"; }
no_app() { [ ! -e "$bundle" ]; }

echo "Remove, from the app itself, and keep the clothes"
cp "$data"/*.log "$logs" # the logs go too
echo "Not Hemline's" > "$data/mine.txt"
opened
confirm "the page can ask for it" test "$(curl -s "$app/api/status" | jq -r .remover)" = window
curl -sf -X POST "$app/api/remove"
sleep 5 && screencapture -x "$logs/5-remove.png" || true
confirm "nothing is gone before someone says so" answers "$app"
if press "Cancel" 2> "$logs/press.txt"; then # not every Mac at GitHub lets a script press buttons
  confirm "it keeps running after Cancel" answers "$app"
  "$exe" --remove && sleep 3
  press "Remove Hemline"
  until_so "the program is gone" 120 test ! -e "$program"
  until_so "the app is in the Trash" 60 no_app
  sleep 2 && screencapture -x "$logs/6-removed.png" || true
  press "Close"
  until_so "nothing of it runs" 20 closed
else
  echo "  This Mac doesn't let a script press buttons: $(cat "$logs/press.txt")"
  quit
  "$exe" --uninstall
  confirm "the program is gone" test ! -e "$program"
fi
confirm "the clothes are still there" test -f "$data/data/wardrobe.db"
confirm "and the large download isn't" test ! -e "$data/data/models"
confirm "someone else's file is still there" test -f "$data/mine.txt"
rm "$data/mine.txt"

echo "Install it again, and remove everything"
hdiutil attach -nobrowse -readonly "$root/dist/Hemline.dmg" > /dev/null
rm -rf "$bundle" && ditto /Volumes/Hemline/Hemline.app "$bundle"
hdiutil detach /Volumes/Hemline > /dev/null
"$exe" --install || fail "it installs again"
copy="/tmp/My copy.zip"
(cd "$program/app/backend" && WARDROBE_ROOT=$data "$python" -m app.leaving backup "$copy")
confirm "a copy can be saved first" test -s "$copy"
"$exe" --uninstall --everything
confirm "nothing is left of it" test ! -e "$home"
confirm "the saved copy is" test -s "$copy"
