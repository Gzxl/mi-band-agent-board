# 开发、验证与打包

在仓库根目录执行。测试和打包使用 Node.js 22+、Python 3.9+ 和标准库。运行手环应用只需 Mac 上的 wristkit 和已准备好的安装目录。

## 本地测试

```sh
npm test
npm run package
```

默认测试还会以临时 SQLite 数据库验证名称优先级、重命名、隐私过滤和版本兼容。默认测试模拟 wristkit 接口，覆盖多会话、切页、状态优先级、手动刷新、重复请求、完成提醒和静默取消、超时、两种横屏方向及跨批翻页。Hook 测试使用临时目录。测试不会向真实手环发通知。

以下两项会读取本机数据，按需运行。

```sh
npm run test:live
npm run test:replay
```

实时检查用本机文件驱动模拟页面。回放只提取事件时间、匿名编号和事件类别，依赖本地存在符合测试条件的三会话重叠样本。若没有这些样本，回放断言可能失败。两者都无法替代手环实测。

## v0.0.4 独立测试

- `npm run test:browser` 启动一次独立的无头 Chrome，使用临时用户目录和构造的列表页面。模拟扩展消息传输，执行真实本地接收脚本，不访问日用浏览器账户。可用 `CHROME` 指定浏览器路径。
- 安装并登录支持额度查询的官方 CLI 后，用下面的命令只读检查真实额度。只在临时目录写入精简数据。不会安装插件、修改日用看板或启动模型对话。

```sh
sample=$(mktemp -d)
AGENT_HUB_DIR="$sample" node hub/agy-usage.mjs
BOARD_SAMPLE_DIR="$sample" npm run test:live
```

- 有 wristkit 源码及 Go 环境时，可以直接测试编译、签名、Mac 端权限、数据推送与虚拟手环。下例在独立副本运行，`WRISTKIT_SRC` 指向 wristkit 源码根目录。测试使用临时家目录、模拟设备和合成会话。

```sh
testdir=$(mktemp -d)
cp -R "$WRISTKIT_SRC/server" "$testdir/server"
cp tools/board_wristkit_test.go "$testdir/server/internal/bandapp/"
export BOARD_DIR="$PWD/agent-board"
(cd "$testdir/server" && go test ./internal/bandapp -run TestAgentBoard -count=1 -v)
```

## 图片与预览

仓库已包含运行所需的素材。重绘需要 macOS、Swift、AppKit 和苹方字体。

```sh
swift tools/band-assets.swift
node tools/check-board.mjs
swift tools/detail-preview.swift running-full idle-full multi-full seconds cloud agy-local-active resets
```

横屏预览读取测试生成的布局文件，输出到根目录。更新文档示意图时使用模拟数据。请勿发布真实任务截图或本机会话文件。

## 发布

`npm run package` 从应用清单读取版本，只收录四个应用文件与三组 PNG，在 `dist/` 输出 wristkit 可加载的目录压缩包和 SHA-256 校验值。另生成名称助手工具包和 AGY 工具包。后者含事件接收器、额度采集器、Chrome 扩展、本地消息主机和接入说明，不包含 CLI 二进制或运行数据。解压后的顶层目录为 `agent-board/`。

## 真机复核

- 使用 wristkit 打开并安装应用。先看时钟、双卡和授权，再跑一次真实任务。
- 观察开始、审批和结束时的状态，确认通知模式下成功完成震动一次，取消不震动。关闭「任务完成时提醒」后复测正常完成静默。检查任务过期、重新连接后能否恢复。
- 检查 90° 与 270° 的文字方向、手势、页码点击和两侧按钮。长按「同步」后确认 Mac 有刷新记录。
- 比较同一时刻 Mac 和手环上的项目、计数和额度。不同时间的截图不能用于判断状态延迟。
