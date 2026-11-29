#!/bin/sh
# Copies the mod into Herdr's mods folder. Herdr reloads open boards when files there change
# (it doesn't follow symlinks out of that folder, so copy rather than link).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
home=${HERDR_APP_HOME:-$HOME/.config/herdr-app}
dest="$home/mods/backlog"
[ -L "$dest" ] && rm "$dest"
mkdir -p "$dest"
# Herdr's own files in the folder (gpui-kit.d.ts, jsconfig.json) are left alone.
rm -rf "$dest/icons"
cp -R "$here/mods/backlog/." "$dest/"
echo "Installed to $dest"
if command -v herdr-app >/dev/null 2>&1; then herdr-app check "$dest"; fi
