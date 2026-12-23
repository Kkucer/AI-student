#!/bin/bash
# Whyboard · 双击启动学习工作台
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

# 只有首页和设置接口都可用时才复用服务。开发进程可能仍在监听，却已经无法读取项目。
whyboard_port() {
  node -e '
    try {
      const session = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"));
      if (["127.0.0.1","localhost"].includes(session.hostname) && Number.isInteger(session.port) && session.port > 0 && session.port < 65536 && Number.isInteger(session.pid) && session.pid > 1) {
        process.kill(session.pid, 0);
        process.stdout.write(String(session.port));
      }
    } catch { /* 服务尚未启动 */ }
  ' "$1"
}
whyboard_ready() {
  local base="http://127.0.0.1:$1"
  curl --noproxy '*' -fs --max-time 8 "$base/api/tutor/settings" | node -e '
    try {
      const data = JSON.parse(require("node:fs").readFileSync(0,"utf8"));
      if (typeof data.configured !== "boolean" || data.scope !== "local") process.exit(1);
    } catch { process.exit(1); }
  ' && curl --noproxy '*' -fs --max-time 10 -o /dev/null "$base/"
}
whyboard_open() {
  echo "Whyboard 已启动：http://127.0.0.1:$1/"
  if [ "${WHYBOARD_NO_OPEN:-}" != 1 ] && command -v open >/dev/null 2>&1; then open "http://127.0.0.1:$1/"; fi
}

RECOVERY_FILE=".next/whyboard-run.json"
RECOVERY_PORT=$(whyboard_port "$RECOVERY_FILE")
DEV_PORT=$(whyboard_port .next/dev/lock)
for existing in "$RECOVERY_PORT" "$DEV_PORT"; do
  if [ -n "$existing" ] && whyboard_ready "$existing"; then
    whyboard_open "$existing"
    exit 0
  fi
done

PORT=3188
while lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; do PORT=$((PORT + 1)); done
NEXT=(node node_modules/next/dist/bin/next)
if [ -n "$DEV_PORT" ]; then
  # 不抢占开发锁，也不结束用户的旧进程。Next 的正式构建与 .next/dev 相互独立。
  echo "原开发服务没有响应，正在准备独立的本机版本…"
  "${NEXT[@]}" build --webpack || fail "构建失败，请检查终端对项目文件夹的访问权限和上方报错。"
  COMMAND=(start)
else
  COMMAND=(dev --webpack)
fi
echo "正在启动，端口 $PORT …"
"${NEXT[@]}" "${COMMAND[@]}" --hostname 127.0.0.1 --port "$PORT" &
SERVER=$!
trap 'kill "$SERVER" 2>/dev/null; exit' INT TERM HUP

START=$SECONDS
until whyboard_ready "$PORT"; do
  kill -0 "$SERVER" 2>/dev/null || fail "服务没有启动成功，请查看上面的报错。"
  if (( SECONDS - START >= 120 )); then
    kill "$SERVER" 2>/dev/null
    fail "本机设置服务未能正常启动。请检查终端对项目文件夹的访问权限后重试。"
  fi
  sleep 1
done
if [ "${COMMAND[0]}" = start ]; then
  printf '{"pid":%s,"port":%s,"hostname":"127.0.0.1"}\n' "$SERVER" "$PORT" > "$RECOVERY_FILE"
fi
whyboard_open "$PORT"
echo "关闭这个窗口或按 Ctrl+C 停止。"
wait "$SERVER"
