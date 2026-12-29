#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
app=build/Whyboard.app
codesign --verify --deep --strict "$app"
"$app/Contents/MacOS/Whyboard" --smoke-test
stage=$(mktemp -d "$PWD/build/companion.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
cp -cR "$app" "$stage/"
testapp="$stage/Whyboard.app"
plutil -replace CFBundleIdentifier -string app.whyboard.workbench.companiontest "$testapp/Contents/Info.plist"
helper="$testapp/Contents/Helpers/Whyboard 伴读.app"
xcrun swiftc -swift-version 5 workbench/ReaderChannel.swift tests/ChannelClient.swift -o "$helper/Contents/MacOS/Reader"
codesign --force --sign - "$helper"
xcrun swiftc -swift-version 5 -D COMPANION_TEST workbench/*.swift src/{Link,Source,Annotations,Paper,ReadingBar}.swift tests/Companion.swift -o "$testapp/Contents/MacOS/Whyboard"
codesign --force --sign - "$testapp"
"$testapp/Contents/MacOS/Whyboard" --smoke-test
