#!/bin/bash
set -eu
cd "$(dirname "$0")"
bash build.sh
xcrun swiftc -swift-version 5 workbench/Appearance.swift src/{Link,Source,PDFReader,Annotations,Paper,ReadingBar}.swift tests/{main,AnnotationsTest}.swift -o build/Smoke
# Compatibility coverage for records created with the retired panel. Never ship that UI.
fixture="$PWD/build/test/legacy-panel"
mkdir -p "$fixture"
cp panel/* ../web/lib/reading-link.js "$fixture/"
cp -R ../web/node_modules/katex/dist/{katex.min.js,katex.min.css,fonts,contrib/auto-render.min.js} "$fixture/"
mkdir -p build/Formula
cp -R 'build/Whyboard 伴读.app/Contents/Resources/Formula/' build/Formula/
build/Smoke '../output/pdf/Whyboard 页面与工作流演示.pdf' "$fixture/index.html"
