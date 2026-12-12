#!/bin/bash
# Whyboard · 双击启动公式推导工作台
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

if [ ! -x node_modules/.bin/next ] || [ ! -d node_modules/gsap ] || [ ! -d node_modules/react-markdown ]; then
  if command -v pnpm >/dev/null 2>&1; then
    PNPM=(pnpm)
  elif [ -r "$HOME/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.mjs" ]; then
    PNPM=(node "$HOME/.dsh/dsh-runtimes/dsh-primary-runtime/dependencies/pnpm/bin/pnpm.mjs")
  elif command -v npx >/dev/null 2>&1; then
    PNPM=(npx -y pnpm@11.25.0)
  else
    fail "请安装 pnpm 11 后重新启动。"
  fi
  echo "正在安装 Whyboard 依赖…"
  "${PNPM[@]}" install --frozen-lockfile || fail "依赖安装失败，请检查网络后重试。"
fi

# 同一项目只运行一个开发服务。复用其回环端口，也能再次看到原浏览器的学习记录。
EXISTING_PORT=$(node -e '
  try {
    const session = JSON.parse(require("node:fs").readFileSync(".next/dev/lock", "utf8"));
    if (["127.0.0.1", "localhost"].includes(session.hostname) && Number.isInteger(session.port) && session.port > 0 && session.port < 65536 && Number.isInteger(session.pid) && session.pid > 1) {
      process.kill(session.pid, 0);
      process.stdout.write(String(session.port));
    }
  } catch { /* 服务尚未启动 */ }
')
if [ -n "$EXISTING_PORT" ] && curl -fsS --max-time 3 -o /dev/null "http://127.0.0.1:$EXISTING_PORT/"; then
  URL="http://127.0.0.1:$EXISTING_PORT/"
  echo "Whyboard 已运行：$URL"
  if command -v open >/dev/null 2>&1; then open "$URL"; fi
  exit 0
fi

PORT=3188
while lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; do PORT=$((PORT + 1)); done
URL="http://127.0.0.1:$PORT/"

echo "正在启动，端口 $PORT …"
node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port "$PORT" &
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
