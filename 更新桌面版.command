#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
app="$PWD/desktop/build/Whyboard.app"
target="$HOME/Desktop/Whyboard.app"
if [[ ! -d "$app" || ! -d "$target" || -L "$target" ]]; then
  echo '需要已构建的 desktop/build/Whyboard.app 和桌面上的旧版 Whyboard.app。未修改任何应用。' >&2
  exit 1
fi
for bundle in "$app" "$target"; do
  if [[ $(plutil -extract CFBundleIdentifier raw "$bundle/Contents/Info.plist") != app.whyboard.workbench ]]; then
    echo '应用标识不符，已停止。' >&2
    exit 1
  fi
done
check_closed() {
  if ps -ax -o comm= | grep -Fx -e "$target/Contents/MacOS/Whyboard" -e "$target/Contents/Helpers/Whyboard 伴读.app/Contents/MacOS/Reader" >/dev/null; then
    echo '请先保存工作，按 ⌘Q 退出 Whyboard。内置伴读会一起退出，退出完成后再双击更新。' >&2
    exit 1
  fi
}
check_closed
codesign --verify --strict --deep "$app"
# Once an installation has a signing certificate, never silently change its
# identity (including a fallback to an ad-hoc build on another machine).
for part in '' '/Contents/Helpers/Whyboard 伴读.app'; do
  [[ -d "$target$part" ]] || continue
  requirement=$(codesign -d -r- "$target$part" 2>/dev/null | sed -n 's/^designated => //p')
  if [[ "$requirement" == *certificate* ]] && ! codesign --verify --strict -R "=$requirement" "$app$part"; then
    echo '签名身份变化会使系统权限失效。请用原来的签名重新打包，桌面版未修改。' >&2
    exit 1
  fi
done
backup=$(mktemp -d "$PWD/desktop/build/Previous-XXXXXXXX")
stage=$(mktemp -d "$HOME/Desktop/.whyboard-update.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
ditto "$app" "$stage/Whyboard.app"
codesign --verify --strict --deep "$stage/Whyboard.app"
check_closed
mv "$target" "$backup/Whyboard.app"
if ! mv "$stage/Whyboard.app" "$target"; then
  mv "$backup/Whyboard.app" "$target"
  exit 1
fi
echo "已更新 ${target}。双击桌面的 Whyboard 即可使用。"
echo "旧版备份：$backup/Whyboard.app"
