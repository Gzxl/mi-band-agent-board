# 开发、验证与打包

在仓库根目录执行。测试和打包使用 Node.js 22+、Python 3.9+ 和标准库。运行手环应用只需 Mac 上的 wristkit 和已准备好的安装目录。

## 本地测试

```sh
npm test
npm run package
```

默认测试还会以临时 SQLite 数据库验证名称优先级、重命名、隐私过滤和版本兼容。默认测试模拟 wristkit 接口，覆盖多会话、切页、状态优先级、手动刷新、重复请求、静默完成、超时、两种横屏方向及跨批翻页。Hook 测试使用临时目录。测试不会向真实手环发通知。

以下两项会读取本机数据，按需运行。

```sh
npm run test:live
npm run test:replay
```

实时检查用本机文件驱动模拟页面。回放只提取事件时间、匿名编号和事件类别，依赖本地存在符合测试条件的三会话重叠样本。若没有这些样本，回放断言可能失败。两者都无法替代手环实测。

## 图片与预览

仓库已包含运行所需的素材。重绘需要 macOS、Swift、AppKit 和苹方字体。

```sh
swift tools/band-assets.swift
node tools/check-board.mjs
swift tools/detail-preview.swift running-full idle-full multi-full attention approve003
```

横屏预览读取测试生成的布局文件，输出到根目录。更新文档示意图时使用模拟数据。请勿发布真实任务截图或本机会话文件。

## 发布

`npm run package` 从应用清单读取版本，只收录四个应用文件与三组 PNG，在 `dist/` 输出 wristkit 可加载的目录压缩包和 SHA-256 校验值。另生成只含名称助手及文档的工具包。可选 Hook 和开发工具在 GitHub 完整源码中。解压后的顶层目录为 `agent-board/`。

## 真机复核

- 使用 wristkit 打开并安装应用。先看时钟、双卡和授权，再跑一次真实任务。
- 观察开始、审批和结束时的状态，确认正常完成不震动。检查任务过期、重新连接后能否恢复。
- 检查 90° 与 270° 的文字方向、手势、页码点击和两侧按钮。长按「同步」后确认 Mac 有刷新记录。
- 比较同一时刻 Mac 和手环上的项目、计数和额度。不同时间的截图不能用于判断状态延迟。
