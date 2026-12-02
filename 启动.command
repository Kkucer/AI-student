#!/bin/bash
# AI 费曼学习工作台 · 双击启动
# 第一次运行会自动安装依赖（约 1 分钟，需要联网）。关闭这个窗口或按 Ctrl+C 即可停止。

cd "$(dirname "$0")/web" || { echo "找不到 web 文件夹，请把这个文件放在项目根目录。"; read -n 1 -s -r -p "按任意键关闭…"; exit 1; }

fail() {
  echo
  echo "$1"
  echo
  read -n 1 -s -r -p "按任意键关闭…"
  exit 1
}

export NEXT_TELEMETRY_DISABLED=1

# 双击启动时 PATH 往往不完整，补上常见的 Node 位置。
for dir in /opt/homebrew/bin /usr/local/bin "$HOME/.volta/bin" "$HOME"/.nvm/versions/node/*/bin \
  "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin"; do
  [ -d "$dir" ] && PATH="$dir:$PATH"
done
export PATH

command -v node >/dev/null 2>&1 || fail "没有找到 Node.js。请先安装 22.13 或更高版本：https://nodejs.org，或在终端运行 brew install node。"

NODE_VERSION=$(node -p "process.versions.node")
NODE_MAJOR=${NODE_VERSION%%.*}
NODE_MINOR=$(echo "$NODE_VERSION" | cut -d. -f2)
if [ "$NODE_MAJOR" -lt 22 ] || { [ "$NODE_MAJOR" -eq 22 ] && [ "$NODE_MINOR" -lt 13 ]; }; then
  fail "当前 Node.js 是 $NODE_VERSION，需要 22.13 或更高版本。请到 https://nodejs.org 升级。"
fi

if command -v pnpm >/dev/null 2>&1; then PNPM="pnpm"; else PNPM="npx -y pnpm@10"; fi

if [ ! -d node_modules ]; then
  echo "第一次运行，正在安装依赖…"
  $PNPM install --frozen-lockfile || fail "依赖安装失败，请检查网络后重试。"
fi

PORT=3000
while lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; do PORT=$((PORT + 1)); done
URL="http://127.0.0.1:$PORT/learn/kinetic-energy-theorem"

echo "正在启动，端口 $PORT …"
$PNPM exec next dev --hostname 127.0.0.1 --port "$PORT" &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; exit' INT TERM HUP

for _ in $(seq 1 120); do
  curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break
  kill -0 $SERVER 2>/dev/null || fail "服务没有启动成功，请查看上面的报错。"
  sleep 1
done

echo
echo "已启动：$URL"
if command -v open >/dev/null 2>&1; then open "$URL"; else echo "请在浏览器中打开上面的地址。"; fi
echo "关闭这个窗口或按 Ctrl+C 停止。"
wait $SERVER
