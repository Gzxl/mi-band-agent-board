# 接入本地事件

[返回首页](../README.md) · [同步方案](design.md)

Codex 可以直接使用本地会话文件。需要接入 Antigravity 或补充 Codex 的审批事件时，可选用这里的接收器。如果已有同类接收器写入 `~/.agent-hub/state.json`，先检查现有数据，避免重复注册导致计数重复。

## 生成配置

从仓库下载完整源码，或克隆到固定位置。以下命令在仓库根目录运行，需要 Node.js 22 或更新版本，无需安装外部依赖。

```sh
node hub/config.mjs antigravity
node hub/config.mjs codex
```

每条命令只打印一段 JSON。按需选择其中一条，将事件配置合并到对应客户端的现有配置，保留其他插件及 Hook。示例采用开发环境使用的格式，具体以本机客户端支持的格式为准。

| 客户端 | 本地示例位置 | 合并位置 |
| --- | --- | --- |
| Antigravity | `~/.gemini/config/hooks.json` | 独立的 `agent-hub` 分组 |
| Codex | `~/.codex/hooks.json` | `hooks` 下各事件的数组 |

检查生成的命令与路径，保存后让客户端重新加载配置。移动代码目录或更换 Node 路径后重新生成。配置带有本机绝对路径，请勿提交。停用时只移除对应的命令条目。

## 事件格式

`hub/emit.mjs` 通过标准输入接收一条 JSON 事件，参数为 `codex` 或 `antigravity`。Antigravity 正常返回空对象，Codex 不输出决策。脚本使用目录锁和临时文件替换来合并状态，保留项目简称、会话和请求标识、工具名、时间与状态。它不写入原始事件日志。

| 来源 | 事件 | 结果 |
| --- | --- | --- |
| Antigravity | PreInvocation、PostInvocation、PostToolUse | 运行中 |
| Codex | UserPromptSubmit、PreToolUse、PostToolUse | 运行中 |
| Codex | PermissionRequest | 待批准 |
| 共用 | Stop | 根据结束原因记录正常完成、主动取消或异常 |

v0.0.4 保存 Antigravity 的 `modelName` 以匹配共享额度组。`Stop` 带 `fullyIdle=false` 时保留运行状态，明确失败或取消优先。正常 `NO_TOOL_CALL` 完成事件只计一次，其他未知终止原因不触发成功提醒。接入云端和额度见 [AGY 指南](antigravity.md)。

## 独立自测

```sh
node tools/check-hub.mjs
```

该测试临时设置 `AGENT_HUB_DIR`，模拟两个客户端读写同一份状态，结束后清理。正式使用时保持默认路径。接收器没有常驻进程，也不会自动更改客户端设置。
