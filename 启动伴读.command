#!/bin/bash
set -eu
cd "$(dirname "$0")/desktop"
app="build/Whyboard 伴读.app"
if [ ! -x "$app/Contents/MacOS/Reader" ] || [ -n "$(find . ../web/lib/reading-link.js -path ./build -prune -o -type f -newer "$app/Contents/MacOS/Reader" -print -quit)" ]; then
  bash build.sh
fi
open "$app"
