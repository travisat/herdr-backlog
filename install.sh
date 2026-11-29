#!/bin/sh
# Copies the mods into Herdr's mods folder. Herdr reloads open boards when files there change
# (it doesn't follow symlinks out of that folder, so copy rather than link).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
for mod in backlog backlog-split; do
  dest="$home/mods/$mod"
  [ -L "$dest" ] && rm "$dest"
  mkdir -p "$dest"
  # mod.json first: a folder Herdr sees without one gets a copy docked into the shown layout.
  cp "$here/mods/$mod/mod.json" "$dest/mod.json"
  # Herdr's own files in the folder (gpui-kit.d.ts, jsconfig.json) are left alone.
  rm -rf "$dest/icons"
  cp -R "$here/mods/$mod/." "$dest/"
  echo "Installed to $dest"
  if command -v herdr-app >/dev/null 2>&1; then herdr-app check "$dest"; fi
done
