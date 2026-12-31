# Whyboard 官方学习接口 · Cloudflare Workers

目标 Worker 为 `whyboard-api`，配置地址为 `https://whyboard-api.3946156470.workers.dev`。交付配置默认关闭 Worker；1.1.6 桌面构建提供官方入口。线上状态以当前部署版本的变量和绑定为准。直接重新部署交付配置将关闭官方服务。

## 在哪里看代码

打开 [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages)，确认选中了对应的 Cloudflare 账户，选择 `whyboard-api`：

- **Edit code（编辑代码）**：查看已上传的 Worker 脚本。若只显示 Hello World，当前查看的版本仍是示例。没有此按钮时，请核对项目类型和账户权限。
- **Deployments（部署）**：核对当前接收流量的版本、发布时间和历史版本。上传版本与切换线上流量是两个操作，详见 [Cloudflare 部署文档](https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/)。
- `workers.dev` 地址只返回接口结果。原始源码在 `deploy/cloudflare/worker.mjs`、`policy.mjs`、`ledger.mjs` 和 `runtime.mjs`。上传的是编译后的 `dist/worker.mjs`，编辑器里不会显示完整的 Whyboard 工程。

`Cloudflare交付/Whyboard-Cloudflare.zip` 包含上述源码、编译产物、Wrangler 配置、相关客户端改动和测试。**本地打包与 `--dry-run` 均不会上传代码。** ZIP 不是 Pages 静态站点。单独复制脚本也不会创建计数存储和限速绑定。

## 免登录与额度

用户在「设置 → 模型设置 → Whyboard 官方」确认所选模型后，本机生成独立随机访客标识，用 HttpOnly、SameSite=Strict Cookie 保存。读取目录无需登录或访客标识。学习请求只把标识的站点相关摘要发给固定 Worker，Worker 再计算摘要用于计数。模型服务商不会收到访客标识。原始 Cookie、个人 API 密钥、ChatGPT 授权及账户令牌均不转发。官方模型无需配置 Supabase；其他账户功能沿用原配置。

切换模型或切回个人连接会保留访客标识。清除站点数据、使用其他浏览器或更换设备可能产生新标识。匿名方式无法确认唯一自然人。个人连接和订阅保持独立；官方调用失败或超限时，客户端不会自动切换到其他连接或离线补发。

| 配置项 | 默认值 | 含义 |
| --- | ---: | --- |
| `WHYBOARD_ENABLED` | 0 | 仅字符串 `1` 开放服务 |
| `WHYBOARD_SHARED_PER_USER` | 80 | 每个访客每天的 DeepSeek Flash 调用次数 |
| `WHYBOARD_XHY_GPT_PER_USER` | 40 | 每个访客每天的 GPT-6.2 Sol 调用次数 |
| `WHYBOARD_RPM` | 5 | 同一访客跨模型滚动 60 秒内，学习请求和模型调用各自的上限 |
| `WHYBOARD_CONCURRENT` | 2 | 同一访客并行学习请求和模型调用各自的上限 |
| `WHYBOARD_GLOBAL_CONCURRENT` | 8 | 全站同时处理的学习请求和模型调用各自的上限 |

- 北京时间零点恢复两种模型的独立额度。没有全站每日次数上限。每次外发前在 SQLite Durable Object 中预扣对应模型的访客额度，失败与重试也计次。一次操作可能触发多次调用。目录查询不消耗模型额度。
- `EDGE` 按 IP 每分钟约 60 次限速，地区节点之间不严格同步。所有学习操作进入 `whyboard-global-v1`；更新时保留它的名称和存储。SQLite 存储访客摘要、计数、时间和并发记录。活动教案在内存中，实例回收后可能要从本地记录恢复。避免记录请求头和正文。
- 缺少绑定、额度配置无效或存储失败时不转发。只配置一个供应商 Secret 时，仅提供对应模型。请求处理期限约 125 秒，异常残留的并发占位 150 秒后失效。单次最多 8192 个输出 token。
- 1.1.12 的客户端和 Worker 都更新后，官方请求的非图片部分限 192 KiB（按 UTF-8 JSON 字节计），外发模型时另留 32 KiB 给提示词、结构定义和转义。学习、考试作答和图谱导入可另附合计 2,400,000 字节的编码图片。仅计算指定图片字段，仍须通过各操作的格式、数量、尺寸与字数校验。多图超限时分批或改用 OCR。旧客户端或旧 Worker 仍受 64 KiB 总限制。

**费用风险：** 匿名标识可重置，没有全站每日额度兜底，短期限速无法封顶费用。上线前确认供应商允许共享使用，采用独立项目、可强制执行的金额上限或有限预付余额，并关闭自动充值。模型费用与 Cloudflare 分开结算。请核对 [Workers 平台限制](https://developers.cloudflare.com/workers/platform/limits/) 和 [SQLite Durable Objects 计费](https://developers.cloudflare.com/durable-objects/platform/pricing/)。高流量可能耗尽免费额度。旧 `deploy/render.yaml` 会申请付费资源，请勿用它或旧版 `build-official.mjs`、`start-official.sh` 上线。

1.1.11 的学习页通过 `X-Whyboard-Lesson: split` 请求分开生成。先生成正文，收到完整结果并通过校验后保存，再用同一模型单独整理前置知识、追问、标签和图谱关系。两次调用分别计次。练习和关键节点按学习流程另计。上游 SSE 仅供服务端解析，客户端只接收过滤后的 NDJSON 事件。旧客户端继续使用原讲义格式；新客户端连接旧 Worker 时仍可接收完整讲义。目录中的实际额度以当前部署为准。

1.1.15 起，纯文字直接讲解和适用的概念阅读会同时发送 `X-Whyboard-Agents: parallel`。访客和全站并发上限都大于 1 时，Worker 可在主讲流中返回一次性票据，供同一访客和模型启动学习助手。助手可以先返回学习提示，待主讲教案通过校验后再绑定整理结果。两次模型调用分别计次；旧客户端和未收到票据的新版客户端继续在讲解完成后整理。

## 本地检查

使用 Node.js 24 或更新版本，在不含个人环境文件的干净副本中操作。只检查交付包时，解压后进入 `deploy/cloudflare`，使用预编译的 `dist/worker.mjs`，执行：

```sh
npm ci --ignore-scripts --no-audit --no-fund
node --test *.test.mjs
./node_modules/.bin/wrangler deploy --dry-run --outdir dist/check
```

从源码重建需要完整的 Whyboard 仓库及 `web` 依赖。交付包只包含相关改动，合并到干净副本后，在仓库根目录执行：

```sh
cd web
pnpm install --frozen-lockfile
node --test scripts/*.test.mjs scripts/learning-replay.mjs
node node_modules/typescript/bin/tsc --noEmit --incremental false
node node_modules/next/dist/bin/next build --webpack
cd ../deploy/cloudflare
npm ci --ignore-scripts --no-audit --no-fund
node build.mjs
node --test *.test.mjs
./node_modules/.bin/wrangler deploy --dry-run --outdir dist/check
```

联调脚本使用本地回环端口、Miniflare 和模拟供应商，要求 `web` 下没有 `.env*` 文件。只在隔离目录运行。可加 `WHYBOARD_TEST_BROWSER=1` 在装有 Chrome 的环境中检查界面。

```sh
test_home="$(mktemp -d)"
env -i PATH="$PATH" HOME="$test_home" TMPDIR="$test_home" WHYBOARD_ISOLATED_TEST=1 node next-smoke.mjs
```

## 获准后再部署和开放

1. 核对账户、套餐、Worker 域名和限速命名空间 ID，保存现有部署版本号。先检查 `wrangler.jsonc` 的 `WHYBOARD_ENABLED` 为 `"0"`、`STUDY` 和 `EDGE` 绑定及 `study-v1` 迁移。确认允许替换现有 Worker 后，才在 `deploy/cloudflare` 用已授权的环境执行 `./node_modules/.bin/wrangler deploy`。这一步会更新线上代码，并应用 SQLite Durable Object 迁移。
2. 在 Deployments 核对版本和绑定。关闭时，不带 Cookie 的 `GET /api/tutor/settings/official` 应返回 503 和官方线路未开放提示。根路径返回 404 属正常情况。仅查看代码无需打开模型开关或设置模型密钥。
3. 预算和调用授权确认后，按需在 Worker 的 Settings → Variables and Secrets 设置 **Secret** 类型的 `WHYBOARD_SHARED_DEEPSEEK_KEY`、`WHYBOARD_XHY_GPT_KEY`。分别使用专用密钥，禁止写入客户端、普通变量、命令参数、Git、日志或聊天。详见 [Cloudflare Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)。需要单独确认 `https://api.deepseek.com/responses` 和第三方 `https://xhyapi.com/v1/responses` 的模型名、接口兼容性及隐私条款。未经确认的渠道保持不配置。
4. 仅在明确同意开放后，将 Worker 的 `WHYBOARD_ENABLED` 改为 `"1"` 并发布配置。此时即使桌面版入口仍关闭，公网也可访问服务。目录应返回已配置模型及对应限额，无需登录。真实模型请求会产生费用，超限应返回 429。
5. 网页端使用 HTTPS，在 Next.js 服务环境设置 `WHYBOARD_ENABLE_CLOUD=1`。桌面版使用 `desktop/workbench/build.sh` 打包，由 `NEXT_PUBLIC_WHYBOARD_DESKTOP` 构建标志启用入口。保留固定 `publicStudySite`，清理指向旧地址的 `WHYBOARD_SHARED_SITE`。现有 1.1.5 安装包不会自动获得入口。
6. 暂停新请求时，将 Worker 的 `WHYBOARD_ENABLED` 改回 `"0"` 并发布配置。配置传播和在途调用需要时间。紧急情况同时在供应商处停用专用密钥。Wrangler 部署时普通变量会按文件覆盖，交付配置默认关闭服务。

## 支持的协议

目录为 GET `/api/tutor/settings/official`。学习请求为 POST `/api/whyboard`、`/api/exam-paper`、`/api/exam-work`、`/api/atlas/import` 和 `/api/learning-review`。服务端复用学习参数校验与提示词组装，固定供应商和模型，不开放通用对话、任意 URL、测试连接或个人设置接口。支持 JSON 及 NDJSON 事件格式。流式讲解和追问可提前返回过滤后的预览，最终结果仍须通过完整性和敏感内容校验。
