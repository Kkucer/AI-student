#!/bin/bash
# Build an installable disk image from the tested, signed application.
set -euo pipefail
cd "$(dirname "$0")/../build"
app=Whyboard.app
version=$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")
arch=$(plutil -extract WhyboardArchitecture raw "$app/Contents/Info.plist")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $arch == "$(uname -m)" ]]
name="Whyboard-$version-$arch.dmg"
stage=$(mktemp -d "$PWD/image.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
for path in "$app" "$app/Contents/Helpers/Whyboard 伴读.app"; do
  codesign --verify --strict --deep "$path"
  codesign -d -r- "$path" 2>/dev/null | grep -q 'certificate leaf = H'
done
if find "$app" \( -name '.env*' -o -name 'shared-model.json' -o -name '*.keychain*' -o -name '*.pem' -o -name 'records.json' -o -iname '*.pdf' \) -print | grep .; then
  echo '发现本地配置、文档或凭据文件，已取消打包。' >&2; exit 1
fi
mkdir "$stage/files"
ditto "$app" "$stage/files/$app"
ln -s /Applications "$stage/files/Applications"
hdiutil create -quiet -format UDZO -imagekey zlib-level=9 -fs HFS+ -volname "Whyboard $version" -srcfolder "$stage/files" "$stage/$name"
hdiutil verify -quiet "$stage/$name"
[[ $(stat -f%z "$stage/$name") -lt 104857600 ]]
mkdir -p release
mv "$stage/$name" "release/$name"
cd release
shasum -a 256 "$name" | tee SHA256SUMS
