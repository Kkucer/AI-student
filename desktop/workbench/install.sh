#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app=build/Whyboard.app
destination="$HOME/Desktop/Whyboard.app"
codesign --verify --strict --deep "$app"
if [ -e "$destination" ] || [ -L "$destination" ]; then
  echo "桌面已有 Whyboard.app。请退出并移走旧版，再运行安装命令。" >&2
  exit 1
fi
if [ -f ../web/.env.local ]; then
  "$app/Contents/Helpers/Whyboard Service.app/Contents/MacOS/node" workbench/desktop.cjs --import-settings ../web/.env.local
fi
ditto "$app" "$destination"
codesign --verify --strict --deep "$destination"
echo "已安装 $destination"
