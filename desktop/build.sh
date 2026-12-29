#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out="build/Whyboard 伴读.app/Contents"
mkdir -p "$out/MacOS" "$out/Resources"
cp Info.plist "$out/"
rm -rf "$out/Resources"
mkdir -p "$out/Resources"
math="$out/Resources/Formula"
mkdir -p "$math"
cp -R ../web/node_modules/katex/dist/{katex.min.js,katex.min.css,fonts,contrib/auto-render.min.js} ../web/node_modules/katex/LICENSE formula.{html,js} "$math/"
xcrun swiftc -swift-version 5 -target "$(uname -m)-apple-macosx13.0" src/*.swift workbench/{ReaderChannel,Appearance}.swift -o "$out/MacOS/Reader"
bash sign.sh "$(dirname "$out")"
