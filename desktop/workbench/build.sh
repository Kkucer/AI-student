#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build
node=${WHYBOARD_NODE:-$(command -v node)}
if otool -L "$node" | grep -qE '(@rpath/|/opt/homebrew/|/usr/local/).*dylib'; then
  node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
fi
if [ ! -x "$node" ] || ! "$node" -e 'const [major,minor]=process.versions.node.split(".").map(Number); process.exit(major>24 || (major===24 && minor>=5) ? 0 : 1)'; then
  echo '请将 WHYBOARD_NODE 设为官方独立版 Node.js 24.5 或更高版本的可执行文件路径。' >&2
  exit 1
fi
export PATH="$(dirname "$node"):$PATH"
if [ "${1:-}" != --reuse-web ]; then bash workbench/build-web.sh; fi
app=build/Whyboard.app
out="$app/Contents"
bin="$out/MacOS"
res="$out/Resources"
rm -rf "$app"
mkdir -p "$bin" "$res" "$out/Helpers"
cp workbench/Info.plist "$out/"
# Only a change confined to the web payload can be applied without restarting.
native=$({ shasum -a 256 workbench/*.swift workbench/desktop.cjs workbench/Service.plist src/*.swift Info.plist formula.{html,js} build.sh workbench/build.sh ../web/scripts/recognize_pdf.swift "$node" | cut -d' ' -f1; xcrun swiftc --version; node -p 'require("../web/node_modules/katex/package.json").version'; } | shasum -a 256 | cut -d' ' -f1)
plutil -insert WhyboardNativeRevision -string "$native" "$out/Info.plist"
plutil -insert WhyboardArchitecture -string "$(uname -m)" "$out/Info.plist"
if [ -f build.sh ] && [ -f ../web/app/companion/page.tsx ]; then
  bash build.sh
  cp -R "build/Whyboard 伴读.app" "$out/Helpers/"
fi
cp -R build/workbench-server "$res/server"
cp workbench/desktop.cjs "$res/server/"
# Give the server its own background-only bundle. In the main MacOS folder
# Launch Services can register node as a second foreground workbench.
service="$out/Helpers/Whyboard Service.app"
mkdir -p "$service/Contents/MacOS"
cp workbench/Service.plist "$service/Contents/Info.plist"
cp "$node" "$service/Contents/MacOS/node"
codesign --force --sign - "$service"
version=$("$node" -v)
license="build/node-$version-LICENSE"
if [ ! -s "$license" ]; then
  curl -fsSL --max-time 30 "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" -o "$license.tmp"
  mv "$license.tmp" "$license"
fi
cp "$license" "$res/node-LICENSE.txt"
target="$(uname -m)-apple-macosx13.5"
xcrun swiftc -O -swift-version 5 -target "$target" ../web/scripts/recognize_pdf.swift -o "$bin/VisionOCR"
xcrun swiftc -O -swift-version 5 -target "$target" workbench/*.swift -o "$bin/Whyboard"

# Use the same mark as the web app, with space around it for the Dock.
icons=build/Whyboard.iconset
mkdir -p "$icons"
sips -s format png -z 824 824 ../web/public/whyboard.svg --out build/mark.png >/dev/null
sips -p 1024 1024 build/mark.png --out build/icon.png >/dev/null
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" build/icon.png --out "$icons/icon_${size}x$size.png" >/dev/null
  sips -z "$((size*2))" "$((size*2))" build/icon.png --out "$icons/icon_${size}x$size@2x.png" >/dev/null
done
iconutil -c icns "$icons" -o "$res/Whyboard.icns"
codesign --force --sign - "$bin/VisionOCR"
bash sign.sh "$app"
codesign --verify --strict --deep "$app"
echo "已生成 $PWD/$app"
