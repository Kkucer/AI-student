#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
export APP_ORIGIN="${APP_ORIGIN:-${RENDER_EXTERNAL_URL:-}}"
export HOME="${WHYBOARD_DATA_DIR:-/var/data}"
export NEXT_TELEMETRY_DISABLED=1 NODE_ENV=production WHYBOARD_RELAY_ONLY=1
node --input-type=module <<'JS'
import {accessSync,constants} from 'node:fs';
const origin=URL.parse(process.env.APP_ORIGIN);
if(!origin || origin.protocol!=='https:' || origin.origin!==process.env.APP_ORIGIN){
  throw new Error('Set APP_ORIGIN to the public HTTPS origin without a trailing slash.');
}
const keys=[process.env.WHYBOARD_SHARED_DEEPSEEK_KEY,process.env.WHYBOARD_XHY_GPT_KEY].map(key=>key?.trim()).filter(Boolean);
if(!keys.length || new Set(keys).size!==keys.length || keys.some(key=>!/^[!-~]{8,1024}$/.test(key))){
  throw new Error('Configure separate provider secrets in the hosting dashboard.');
}
accessSync(process.env.HOME,constants.W_OK|constants.X_OK);
JS
exec node node_modules/next/dist/bin/next start .official-service --hostname "${WHYBOARD_BIND:-0.0.0.0}" --port "${PORT:-10000}" --keepAliveTimeout 180000
