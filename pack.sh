#!/bin/bash
# Usage: ./pack.sh [OUT_DIR]   (default: the current directory)
# Builds the zip for extensions.gnome.org (<uuid>.shell-extension.zip) and prints its path. This is the one place that lists
# what goes into it: gnome-extensions pack takes extension.js, metadata.json, stylesheet.css and the schema by itself; the rest
# is listed here. tests/vm.sh installs this zip, and the package tests check it.
set -e
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
OUT=$(mkdir -p "${1:-.}" && cd "${1:-.}" && pwd)
EXTRA=(LICENSE widgets.js color-picker.js)   # files and directories, relative to the repository
cd "$ROOT"
args=()
for f in "${EXTRA[@]}"; do   # (gnome-extensions pack skips a missing extra source without a word)
    [ -e "$f" ] || { echo "pack.sh: $f is listed in EXTRA but does not exist in $ROOT" >&2; exit 1; }
    args+=(--extra-source="$f")
done
gnome-extensions pack --force --out-dir="$OUT" "${args[@]}" .
uuid=$(sed -n 's/.*"uuid": *"\([^"]*\)".*/\1/p' metadata.json)
ls "$OUT/$uuid.shell-extension.zip"
