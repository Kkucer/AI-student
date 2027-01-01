# Whyboard · macOS 学习工作台

双击 `Whyboard.app` 进入学习页。⌘1 打开学习页，⌘, 打开设置，⌘[ 和 ⌘] 后退和前进。⌘Q 退出并停止本机服务。桌面版自带 Node.js 和 Vision 文字识别，不包含可选的 Python 文档转换环境。构建目录中同时存在桌面伴读和配对页源码时，菜单中也会提供伴读入口。

## 本机打包和安装

从「文件」菜单按 ⌘B 打开顶部提问框，⌘O 用伴读打开 PDF。工作台与内置伴读在本机自动核验进程并连接，无需输入配对码。工作台通过 `Contents/Helpers/Whyboard Service.app` 启动仅在后台运行的 Node.js 服务，活动监视器中仍能看到子进程，Dock 只显示工作台图标。使用本地构建替换桌面应用时，保存工作并按 ⌘Q 退出工作台（会同时退出内置伴读），再双击 [更新桌面版.command](../../更新桌面版.command)。应用内更新详见 [伴读说明](../README.md)。

在 Mac 上安装 Xcode 命令行工具，按 `web/README.md` 安装依赖。使用当前架构的独立版 Node.js 24，可以用 `WHYBOARD_NODE` 指定其可执行文件路径。首次打包需要联网读取对应版本的 Node.js 许可证。在项目根目录运行：

```sh
bash desktop/workbench/build.sh
bash desktop/test-workbench.sh
bash desktop/workbench/install.sh
```

新 Mac 首次正式打包前运行一次 `bash desktop/sign.sh --setup`，为工作台和伴读保留固定的本机代码签名身份，详见[本机签名说明](../README.md#从源码打包)。未配置时使用临时签名。应用生成在 `desktop/build`。安装脚本会校验签名并拒绝覆盖桌面同名应用。安装脚本不导入共享密钥，桌面应用也不会读取或删除旧版的 `shared-model.json`。

1.1.6 提供 Whyboard 官方连接，需在设置中选中模型并确认。密钥保存在 Cloudflare。1.1.7 起，服务启动时会分别检查 macOS 针对官方 Worker、ChatGPT 授权和订阅 API 的 HTTPS 代理设置，仅支持本机回环代理，使用 Node.js 24.5 及以上的 `proxyEnv`。更改系统代理后请重启工作台。ChatGPT 授权仅发送至 OpenAI，个人 API 的连接方式保持不变。

服务仅监听 `127.0.0.1:3188`。学习记录保存在桌面应用的 WebKit 存储里，与普通浏览器分开。「文件 → 在浏览器中打开」可查看原浏览器在同一地址的记录。更新时退出并移走旧应用即可，无需删除用户数据。

## 发布到 GitHub

在 Apple Silicon Mac 上更新 `Info.plist` 中的三段式版本号及构建号，使用原签名身份重新构建并运行 `desktop/test-workbench.sh`。确认源码已提交并推送到 `origin/main`。在仓库根目录运行：

```sh
bash desktop/workbench/package.sh
python3 desktop/workbench/make-deltas.py
xcrun swiftc -swift-version 5 desktop/workbench/{Delta,UpdatePackage}.swift desktop/tests/UpdateNetworkTest.swift -o desktop/build/update-network-test
desktop/build/update-network-test --live
xcrun swiftc -swift-version 5 desktop/workbench/{Delta,UpdatePackage}.swift desktop/tests/UpdatesTest.swift -o desktop/build/update-test
v=$(plutil -extract CFBundleShortVersionString raw desktop/workbench/Info.plist)
desktop/build/update-test desktop/build/Whyboard.app "$v" "desktop/build/release/Whyboard-$v-arm64.dmg"
bash desktop/workbench/publish.sh
```

`update-network-test` 默认离线模拟超时、切换下载地址、无效响应和校验失败。加 `--live` 后还会通过 HTTPS 核对当前已发布的版本、增量清单与完整包校验值。发布脚本仍需要维护者的 Git 权限。

发布前，还要用上一版签名应用的隔离副本验证安装。将上面的 `update-test` 第一个参数替换为旧版副本路径，涉及原生改动时在 DMG 路径后加 `--restart`。增量测试运行以下命令，纯网页更新在末尾加 `--hot`：

```sh
xcrun swiftc -swift-version 5 desktop/workbench/{Delta,UpdatePackage}.swift desktop/tests/DeltaTest.swift -o desktop/build/delta-test
desktop/build/delta-test "$previous" desktop/build/Whyboard.app "desktop/build/release/delta-arm64-$v" --fallback
```

`make-deltas.py` 从最近六个 `delta-arm64-版本号` 分支读取文件散列，分别制作直达新版的增量包。首次引入时可显式传入旧版 `.app` 路径代替线上清单。每个包使用原始 DEFLATE 压缩，包含完整文件目录和本机缺少的文件内容；解压超过 96 MiB 或压缩后不比 DMG 小则跳过。客户端在新目录重建，校验内容、权限和链接，最后按安装版签名身份验证。`publish.sh` 原子推送增量、完整包两个分支，旧客户端仍然只拉取完整包分支。发布后使用上一版副本运行 `update-test "$previous" "$v" --remote --delta`（原生更新加 `--restart`），确认只下载了补丁。

`publish.sh` 将 DMG、SHA-256 校验值、源码提交号、可选的 `desktop/releases/版本号.md` 更新说明和发布工作流推到独立的版本分支。GitHub Actions 以源码提交为目标创建 `v版本号` Release，并附上安装包和校验值。确认 Release 后可用 `desktop/build/update-test desktop/build/Whyboard.app "$v" --remote` 测试在线检查、下载、签名验证和临时目录中的替换。发布脚本拒绝覆盖既有版本。

## 窗口和阅读测试

在项目根目录运行下面的窗口测试。阅读滚动测试需要先启动桌面版。两者使用临时网页存储，不调用在线模型。

```sh
xcrun swiftc -swift-version 5 -D WINDOW_TEST desktop/workbench/*.swift desktop/tests/Window.swift -o desktop/build/WindowTest
desktop/build/WindowTest --smoke-test
swift desktop/tests/ReadingScroll.swift
```
