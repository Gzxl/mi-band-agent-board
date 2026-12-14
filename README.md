# Agent 看板 · 小米手环 9 NFC · v0.0.4 开发版

把手环横放在键盘旁，抬眼看 Codex 和 Antigravity 的进度。正常完成默认通知一次，遇到审批、提问或明确失败时也会提醒。取消保持静默。

[下载稳定版 v0.0.3 修正版](https://github.com/Gzxl/mi-band-agent-board/releases/tag/v0.0.3-fix) · [开发日志](docs/dev-log.md) · [v0.0.4 需求清单](docs/roadmap-0.0.4.md) · [整体方案](docs/design.md) · [接入 Hook](docs/hooks.md) · [开发与验证](docs/development.md)

| 双 Agent 总览 | 运行中的任务 |
| --- | --- |
| ![总览](docs/images/overview.png) | ![横屏详情](docs/images/running.png) |
| **多个会话** | **任务完成后查看详情** |
| ![会话翻页](docs/images/sessions.png) | ![空闲](docs/images/idle.png) |

以上为模拟预览。5H 和 7D 表示两个窗口内**已用**的 Codex 额度，颜色分别计算。任务状态看顶部文字和总览指示灯。

## v0.0.4 开发分支

| 可选秒钟 | 本机与云端混合任务 |
| --- | --- |
| ![秒钟](docs/images/seconds.png) | ![云端详情](docs/images/cloud.png) |
| **模型组剩余额度** | **窗口重置倒计时** |
| ![本机额度](docs/images/agy-local-active.png) | ![重置时间](docs/images/resets.png) |

上图是模拟数据。[AGY 接入指南](docs/antigravity.md)说明如何分别启用本机 Hook、官方 CLI 额度及实验性云端页面采集。真实账号额度已通过本地读取和模拟显示测试。云端适配器已通过构造页面的测试，仍需用已登录的任务列表验证。秒钟和运行时限时亮屏均默认关闭。

只做本地自测时运行 `npm test` 和 `npm run package` 即可，不需要替换现有安装。应用、名称助手和 AGY 工具包分别输出到 `dist/`。当前分支不改动稳定版发布。两版共用包名，不能在同一手环并排安装。

## 在 Mac 上安装

适配目标为小米手环 9 NFC 和 macOS 上的 [wristkit 0.5.0](https://github.com/zbysir/wristkit/tree/v0.5.0)。先在 wristkit 里完成手环连接。

1. 开发版用本分支生成的 `dist/agent-board-v0.0.4.zip`。回退时下载 [agent-board-v0.0.3-fix.zip](https://github.com/Gzxl/mi-band-agent-board/releases/download/v0.0.3-fix/agent-board-v0.0.3-fix.zip)，解压得到 `agent-board` 文件夹。也可使用完整源码中的同名目录。
2. 在访达按 `⌘⇧G`，前往 `~/Library/Application Support/miband-pet/apps/`，放入整个文件夹。确认最终路径为 `apps/agent-board/manifest.json`。升级时先把旧目录移到 apps 外备份。
3. 在 wristkit **右侧向下滚过看板设置**，找到 **App → Agent 看板**。核对读取 `~/.codex/sessions`、`~/.agent-hub` 和通知、点亮手环权限，接受后点 **允许**。显示「收回权限」即已授权。
4. 点击「装到手环」或「更新」，再点「在手环上打开」。保持 Mac 上的 wristkit 运行，启动一次本地 Codex 任务。

Codex 默认从本机会话文件获取状态。Mac 推送脚本随应用加载，无需单独运行 Node 服务。Antigravity 需要本地事件来源，已有兼容 `~/.agent-hub/state.json` 的用户可沿用，否则按 [Hook 接入指南](docs/hooks.md) 配置。可选接收脚本在完整源码中。

## 安装后怎么打开设置

- **退出和重开**　看板是独立的手环应用。横屏详情点中间回总览，长按总览，点「退出看板」。回到表盘后，从底部上滑打开应用列表，点「Agent 看板」即可重开。也可在 Mac 上点「在手环上打开」。旧版只有两个按钮时需先在 wristkit 更新手环应用。
- **手环系统设置**　在应用列表点「设置」→「显示与亮度」调整亮屏时间。系统手势见[小米手环 9 操作说明](https://www.mi.com/ph/support/faq/details/KA-230116/)。
- **看板设置**　在 Mac 打开 wristkit，左侧「预览」选「Agent 看板」，右侧顶部可以改方向、提醒、亮屏间隔和免打扰。下方「App」列表用于授权、更新和打开应用。长按横屏详情可打开「更多信息」。
- **等你时保持亮屏**　仅在等待批准或回答时定时点亮，受免打扰和「不提醒」限制。间隔可设 5～60 秒，要短于手环自动熄屏时间。普通运行和空闲时默认按系统设置熄屏。
- **运行时亮屏**　「桌面亮屏时长」设为 1～60 分钟时，仅看板在前台且有任务运行时定期唤醒。退出、到时或免打扰期间停止。时钟显示秒只在总览刷新，不改变蓝牙推送频率。

![横屏总览长按菜单模拟预览](docs/images/menu.png)

## 让看板显示真实项目名

从完整源码目录运行 `python3 hub/sync-labels.py` 即可同步一次。要在 Mac 登录后每 30 秒同步一次，可运行 `python3 hub/label-service.py install`。手环安装 ZIP 不含后台助手。也可以单独下载[名称同步工具包](https://github.com/Gzxl/mi-band-agent-board/releases/download/v0.0.3-fix/agent-board-labels-v0.0.3.zip)，详见[名称同步和隐私](docs/labels.md)。

在 wristkit 的「项目简称」可填写 `demo=演示;web=网站`。项目简称优先，其次使用工作台项目名、仓库名或目录名。可关闭「显示会话标题」。标题为空时不会拿聊天内容补位。

## 怎么看

| 指示 | 含义 | 提醒 |
| --- | --- | --- |
| 🟢 空闲 | 所有任务已结束或目前空闲 | 每项成功完成默认提醒一次，同时完成合并，取消静默 |
| 🟡 运行中 | 有会话在执行 | 静默 |
| 🔴 等你处理 / 异常 | 需要回答、批准或处理失败 | 等待默认 5 分钟后仅追加一次提醒 |
| 暂无数据 | 已收到 Mac 快照，但没有可靠的 Antigravity 状态 | 按详情区分缺少本机事件与云端过期 |
| 未同步 | 缺少有效快照、卡片或状态已过期 | 不猜测结果 |

- 点卡片查看项目、会话标题、时长、进行数、完成数和可用额度。单任务的编号放在长按菜单的「更多信息」里。
- 左右箭头在总览、Codex 和 Antigravity 间切换。横屏详情上滑看下一条，下滑看上一条，点中间回总览。修正版支持首尾循环，点页码或「切换」也能看下一条。原版 v0.0.3 在首尾停住，页码左半区看上一条，右半区看下一条。
- 在 wristkit 的「Agent 看板」里打开「任务完成时提醒」，选择「发通知（手环震动）」。同一轮完成只提醒一次，其他会话仍在运行时也会收到。关闭此开关只会取消完成提醒。
- 长按可翻转 180° 或手动同步。Mac 端可选择通知、只亮屏或关闭提醒，默认 23 点至次日 8 点免打扰。等待追加提醒可填 1～14 分钟，0 关闭。异常和任务完成都不追加提醒。

## 完成时没有震动

在 wristkit 的「App → Agent 看板」点「更新」，再点「在手环上打开」。在手环上长按总览可检查短震是否可用。确认 Mac 设置中选择了「发通知（手环震动）」并开启「任务完成时提醒」，且当前不在免打扰时段。

![前台完成提醒模拟图](docs/images/completion.png)

前台看板收到单独的完成提醒会显示 3 秒「已完成」并请求长震。轻点可提前关闭，默认不再重复发系统通知。退出后走系统通知，受手环自身的勿扰和通知设置影响。Mac 预览无法验证手环震动。详见[提醒与回执](docs/design.md#何时提醒)。

## 如果只看到时钟

先检查 App 列表中的权限按钮和连接状态。两个卡片都显示「未同步」时，可在详情长按选择「同步」。如果 Antigravity 显示「暂无数据」（原版显示「未同步」），先确认任务是否在本机执行。本机 Hook 无法单独反映云端进度。云端任务请检查[可选采集器](docs/antigravity.md)的识别条数和心跳。本地任务再按[分段排查](docs/design.md#排查同步)检查。

## 仓库导航

| 文件 | 用途 |
| --- | --- |
| [index.ux](agent-board/index.ux) · [assets](agent-board/assets) | 手环布局、时钟、手势与预旋转图片 |
| [server.js](agent-board/server.js) | Mac 端扫描、聚合、分页、推送、去重和提醒 |
| [core.js](agent-board/core.js) | 事件解析和状态转换 |
| [hub](hub) | 名称同步工具、可选 Hook 和配置生成器 |
| [tools](tools) | 素材生成、测试、回放和安装包制作 |

**隐私**　推送内容包含项目简称、工具名、任务状态、数量、耗时和可用额度。手环和通知可能被旁人看见。仓库不收集个人会话，安装时无需提供 GitHub 令牌或模型 API 密钥。

**验证范围**　小米手环 9 NFC 已显示真实 Codex 任务。v0.0.3 已通过模拟测试和历史会话回放。修正版的循环翻页、Antigravity 提示，以及前台完成提示、长震、退出和等待追加提醒仍待真机复核。测试时曾遇到 Mac 提交成功但手环未显示系统通知的情况。不同固件的滑动手势、通知和亮屏效果可能有差异。
