# Agent 看板 · 小米手环 9 NFC

把手环横放在键盘旁，抬眼看 Codex 和 Antigravity 的进度。任务结束时安静回绿，遇到审批、提问或明确失败时才提醒。

[下载 v0.0.3](https://github.com/Gzxl/mi-band-agent-board/releases/tag/v0.0.3) · [整体方案](docs/design.md) · [接入 Hook](docs/hooks.md) · [开发与验证](docs/development.md)

| 双 Agent 总览 | 运行中的任务 |
| --- | --- |
| ![总览](docs/images/overview.png) | ![横屏详情](docs/images/running.png) |
| **多个会话** | **任务完成后查看详情** |
| ![会话翻页](docs/images/sessions.png) | ![空闲](docs/images/idle.png) |

以上为模拟预览。5H 和 7D 表示两个窗口内**已用**的 Codex 额度，颜色分别计算。任务状态看顶部文字和总览指示灯。

## 在 Mac 上安装

适配目标为小米手环 9 NFC 和 macOS 上的 [wristkit 0.5.0](https://github.com/zbysir/wristkit/tree/v0.5.0)。先在 wristkit 里完成手环连接。

1. 下载 [agent-board-v0.0.3.zip](https://github.com/Gzxl/mi-band-agent-board/releases/download/v0.0.3/agent-board-v0.0.3.zip)，解压得到 `agent-board` 文件夹。也可直接使用本仓库同名目录。
2. 在访达按 `⌘⇧G`，前往 `~/Library/Application Support/miband-pet/apps/`，放入整个文件夹。确认最终路径为 `apps/agent-board/manifest.json`。升级时先把旧目录移到 apps 外备份。
3. 在 wristkit **右侧向下滚过看板设置**，找到 **App → Agent 看板**。核对读取 `~/.codex/sessions`、`~/.agent-hub` 和通知、点亮手环权限，接受后点 **允许**。显示「收回权限」即已授权。
4. 点击「装到手环」或「更新」，再点「在手环上打开」。保持 Mac 上的 wristkit 运行，启动一次本地 Codex 任务。

Codex 默认从本机会话文件获取状态。Mac 推送脚本随应用加载，无需单独运行 Node 服务。Antigravity 需要本地事件来源，已有兼容 `~/.agent-hub/state.json` 的用户可沿用，否则按 [Hook 接入指南](docs/hooks.md) 配置。可选接收脚本在完整源码中。

## 让看板显示真实项目名

从完整源码目录运行 `python3 hub/sync-labels.py` 即可同步一次。要在 Mac 登录后每 30 秒同步一次，可运行 `python3 hub/label-service.py install`。手环安装 ZIP 不含后台助手，已有用户可以单独下载[名称同步工具包](https://github.com/Gzxl/mi-band-agent-board/releases/download/v0.0.3/agent-board-labels-v0.0.3.zip)。详见[名称同步和隐私](docs/labels.md)。

在 wristkit 的「项目简称」可填写 `demo=演示;web=网站`。项目简称优先，其次使用工作台项目名、仓库名或目录名。可关闭「显示会话标题」。标题为空时不会拿聊天内容补位。

## 怎么看

| 指示 | 含义 | 提醒 |
| --- | --- | --- |
| 🟢 空闲 | 任务已结束、取消或目前空闲 | 静默 |
| 🟡 运行中 | 有会话在执行 | 静默 |
| 🔴 等你处理 / 异常 | 需要回答、批准或处理失败 | 等待默认 5 分钟后仅追加一次提醒 |
| 未同步 | 没有可用数据或状态已过期 | 不猜测结果 |

- 点卡片查看项目、会话标题、时长、进行数、完成数和可用额度。单任务的编号放在长按菜单的「更多信息」里。
- 左右箭头在总览、Codex 和 Antigravity 间切换。上下滑动切换同一 Agent 的会话，也可点页码左右半区。点中间回总览。
- 长按可翻转 180° 或手动同步。Mac 端可选择通知、只亮屏或关闭提醒，默认 23 点至次日 8 点免打扰。等待追加提醒可填 1～14 分钟，0 关闭。异常和任务完成都不追加提醒。

## 如果只看到时钟

先检查 App 列表中的权限按钮和连接状态。两个卡片都显示「未同步」时，可在详情长按选择「同步」。如果只有 Antigravity 未同步，确认它已经产生 Hook 事件。详见[分段排查](docs/design.md#排查同步)。

## 仓库导航

| 文件 | 用途 |
| --- | --- |
| [index.ux](agent-board/index.ux) · [assets](agent-board/assets) | 手环布局、时钟、手势与预旋转图片 |
| [server.js](agent-board/server.js) | Mac 端扫描、聚合、分页、推送、去重和提醒 |
| [core.js](agent-board/core.js) | 事件解析和状态转换 |
| [hub](hub) | 名称同步工具、可选 Hook 和配置生成器 |
| [tools](tools) | 素材生成、测试、回放和安装包制作 |

**隐私**　推送内容包含项目简称、工具名、任务状态、数量、耗时和可用额度。手环和通知可能被旁人看见。仓库不收集个人会话，安装时无需提供 GitHub 令牌或模型 API 密钥。

**验证范围**　小米手环 9 NFC 已显示真实 Codex 任务。0.0.3 的横屏标题、等待原因和追加提醒已通过编译与模拟验证，仍待真机复核。不同固件的滑动手势、通知和亮屏效果可能有差异。
