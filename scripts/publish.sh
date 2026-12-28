#!/usr/bin/env bash
# The part of .github/workflows/setup.yml that puts files on the Releases page: keep-mac, windows or mac.
# Needs GH_TOKEN, GH_REPO and NUMBER, and the files in dist.
set -euo pipefail
page="https://github.com/$GH_REPO"

# The release that always has the newest Mac file. It's marked as a prerelease, so it never counts as the newest version.
mac_page() {
  gh release view mac-download > /dev/null 2>&1 && return
  gh release create mac-download "$1" --prerelease --latest=false --title "Hemline for Mac" \
    --notes "The newest Hemline for Mac. The download button on the [front page]($page#install-it) gets this file."
}

# What people read. The app shows the lines that start with "- ".
notes() {
  echo "To install, download $1, then open it. The [front page]($page#install-it) shows each step. If you have Hemline already, press **Update now** in the app.$2"
  printf "\n**What's new**\n\n"
  jq -r --arg number "$NUMBER" '.[] | select(.version == $number) | .changes[] | "- " + .' frontend/src/lib/releases.json
}

case "$1" in
  keep-mac)
    if ! gh release view mac-download > /dev/null 2>&1; then
      mkdir -p earlier
      gh release download --pattern Hemline.dmg --dir earlier # from the newest version, which this one is about to replace
      mac_page earlier/Hemline.dmg
    fi ;;
  windows)
    notes "**Hemline-Setup.exe** for Windows below" " On a Mac, this version comes a little later. Until then, you can download [the one before]($page/releases/download/mac-download/Hemline.dmg)." > notes.md
    gh release create "v$NUMBER" dist/Hemline-Setup.exe dist/Hemline-update-*.zip --target "$GITHUB_SHA" --latest --title "Hemline $NUMBER" --notes-file notes.md ;;
  mac)
    notes "**Hemline-Setup.exe** for Windows or **Hemline.dmg** for Mac below" "" > notes.md
    # The update goes first. With only the other file there, the app would ask people to install it again by hand.
    gh release upload "v$NUMBER" dist/Hemline-update-mac-*.zip --clobber
    gh release upload "v$NUMBER" dist/Hemline.dmg --clobber
    gh release edit "v$NUMBER" --notes-file notes.md
    mac_page dist/Hemline.dmg
    gh release upload mac-download dist/Hemline.dmg --clobber ;;
esac
