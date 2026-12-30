# Whyboard 下载版的官方模型服务

下载版只需要一个公开的 HTTPS 网址。学习请求和用户选用的资料会经过这台服务，再发给所选供应商。服务端负责保存模型密钥、固定模型和检查额度，返回数据不含密钥。选择个人 API 或 ChatGPT 订阅时不使用这台服务。

**开放前确认费用和使用范围。** 下载版按匿名浏览器身份分别计算每天 40 次 DeepSeek Flash 和 20 次 GPT-6.2 Sol。转发标识用于区分会话，无法证明请求来自官方应用或唯一用户。清除身份后可以重新领额度。公开地址可能被其他程序调用，且没有全站总次数上限。建议在供应商处单独设预算、余额和告警，并在公网入口设置限速。需要按人严格计次时，应先接入登录验证。

## 托管选择

- **Render**：在授权私有仓库并确认付费后，创建 Blueprint，路径 `deploy/render.yaml`。模板使用新加坡单实例和 1 GB 持久化磁盘，关闭代码自动部署。平台提供 HTTPS 网址并通过 `RENDER_EXTERNAL_URL` 传给服务，无需另购域名。运行费用见 [Render 价格表](https://render.com/pricing)。上线前确认用户资料的处理地区与服务商条款。
- **已有主机**：在 `web/` 使用 Node.js 24 和项目锁定的 pnpm 版本安装依赖，运行 `node scripts/build-official.mjs`。让 HTTPS 反向代理连接本机服务，关闭响应缓冲，允许至少 180 秒的上游等待时间。设置 `WHYBOARD_BIND=127.0.0.1`、`APP_ORIGIN`（带 https 的根网址，末尾不加斜线）、`WHYBOARD_DATA_DIR`（专用可写持久化目录），运行 `bash scripts/start-official.sh`。默认端口 10000。保持单实例以保留本地计数和会话。

在主机的密钥管理中分别设置 `WHYBOARD_SHARED_DEEPSEEK_KEY` 和 `WHYBOARD_XHY_GPT_KEY`。已在聊天中出现的密钥应撤销并换新。不要把密钥写入仓库、下载版、命令参数或构建日志。服务使用 `$HOME/.whyboard/shared-usage.sqlite` 保存计数；启动脚本将 HOME 指向数据盘。

## 确认和接入

服务只构建模型目录和学习、考试、图谱导入、复习五个接口，不提供个人设置界面。`GET /api/tutor/settings/official` 可核对公开模型和额度，不请求供应商，也无法验证密钥余额或模型可用性。确认网址由自己控制且目录正确后，将不带路径的 HTTPS 网址写入 `web/whyboard.config.ts` 的 `publicStudySite`，再构建下载版。不要提前填入尚未取得的网址。用户在设置中选择模型并确认启用即可。
