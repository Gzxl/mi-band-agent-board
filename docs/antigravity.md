# Antigravity 接入与回退 · v0.0.4 开发版

在 Mac 上使用 Node.js 22 或更高版本。命令从完整源码根目录或 AGY 工具包解压目录执行。将工具包放在固定目录，避免与 wristkit 的应用目录混放。工具包里的 `agent-board/core.js` 是接收器依赖，安装手环时请使用完整应用包。

## 先做隔离检查

```sh
export AGENT_HUB_DIR="$(mktemp -d)"
node hub/agy-usage.mjs
```

这次采集只写临时目录。不要在这个终端里注册常驻任务。需要正式接入时，在新终端操作。wristkit 的 v0.0.4 服务只读 `~/.agent-hub` 下的文件，无需新增目录权限。以下三项可以独立使用。

## 本机任务

参照 [Hook 接入](hooks.md) 合并配置。已有相同接收器时只替换对应命令，避免重复计数。新接收器保留 [Hook 的模型名和后台状态](https://antigravity.google/docs/hooks/)。仍有后台任务时保持运行，成功结束只记一次，取消静默。旧接收器也可继续提供本地状态，可能缺少当前模型和后台任务信息。

## 额度

如未安装可参照[官方 CLI 安装步骤](https://antigravity.google/docs/cli/getting-started)。需要已登录且支持 [agy usage --json](https://antigravity.google/docs/cli/commands/usage/) 的官方 CLI。执行一次用 `node hub/agy-usage.mjs`，每 5 分钟刷新用下面的命令。CLI 不在默认位置时先将 `AGY_BIN` 设为可执行文件的绝对路径。

```sh
node hub/agy-usage.mjs --watch
```

- 输出仅含模型组数和窗口数。采集器只将组名、模型名称、窗口、剩余量和重置时间写入 `agy-usage.json`。账户额度与任务状态独立。未登录或不支持时不显示数据。失败不会覆盖上次结果，10 分钟后旧样本自动失效。
- 详情按模型名匹配共享组。Gemini Models 显示为 Gemini，Claude and GPT models 显示为 C+GPT。无法唯一匹配时先显示明确标名的第一组，不能据此认定是当前模型。长按进入「更多信息」，点页码查看其他组和任务详情。
- 「余」或「剩余」为 AGY 剩余额度，5H 是五小时，周是每周窗口。仅返回次数时显示次，0 保留，重置时间未知时显示 `--`，重置后旧值消失。Codex 保留「已用」。可在同一账号的 Models 页面核对。按 Ctrl+C 停止刷新。

## 云端任务（实验性）

[Remote Agents](https://antigravity.google/docs/remote-agents/) 在云端执行。本机事件与网页状态分开采集。目前没有核实可直接列出全部远程会话的桌面接口。此版本提供主动开启的 Chrome 页面读取和本地 JSON 导入。仅覆盖来源明确报告的会话，真实登录页兼容性待验证。

1. 打开 `chrome://extensions`，开启开发者模式，加载已解压的扩展，选择 `hub/cloud-extension`。复制 Chrome 分配的 32 字符扩展 ID。
2. 在工具包目录运行 `node hub/cloud-native.mjs --install 扩展ID`。此操作在当前用户 Chrome 的 NativeMessagingHosts 目录写入 `com.agentboard.cloud.json` 和同名 `.command` 启动脚本，限定该扩展访问。不会修改 AGY 设置或接管登录。
3. 在已登录的 [Antigravity 网页](https://antigravity.google.com/) 打开远程任务列表，保持侧栏展开，点一次扩展图标。再次点击或刷新标签页可停止。只在远程列表启用，避免混入本机远程控制会话。
4. 图标数字代表此次识别的条数。`?` 表示此页没有可识别记录，`ERR` 表示本地连接失败，`AGY?` 表示当前站点不匹配。检查主机注册、Node 路径及页面是否显示明确状态。未识别的任务不推断为成功。关闭页面或网页休眠后约 90 秒显示数据不完整。

扩展只读取用户所选标签页中具有会话标识和明确状态的列表项。首次发现及断开后首次看到的历史记录静默。运行中转为成功后才提醒，取消不提醒。只在本地保存会话 ID 摘要、模型、项目简称、状态和时间等元数据，不读 Cookie，不上传会话正文。网页只有颜色或不含稳定 ID 时无法可靠识别。测试环境使用本地构造的网页，尚未实测登录页全流程。

### 隔离核对

无需安装到手环即可在 Mac 执行 `node hub/check-cloud.mjs`。它只输出汇总数量，`off` 表示没有采集文件，`stale` 表示数据过期或格式无效，`partial` 表示记录不完整，`live` 表示已收到可解析的有效记录。用 `node hub/check-cloud.mjs --watch` 跟踪同一轮任务，看到运行再看到明确结束后 `transitions` 增加并退出。历史完成记录与断线后补回的记录不算。可随时按 Ctrl+C 停止。对照网页确认项目和状态，诊断输出不包含会话 ID 或项目名。

### 可选的本地状态导入

已有可信状态源时，向 `node hub/cloud-feed.mjs` 的标准输入提供一份 JSON 快照。字段 `at` 为当前 Unix 秒数，示例中的时间需按采集时间更新。重复以同一个远程 ID 上报，建议每 10 到 30 秒刷新。不要把示例写入生产目录。

```json
{"at":1797264000,"partial":false,"tasks":[{"id":"remote-example-01","project":"demo","state":"running","model":"Gemini 4 Neon","updatedAt":1797263990}]}
```

`state` 支持 running、waiting、done、error、idle（取消）。waiting 可带 `reason` 为 approval 或 answer。缺失记录不会产生完成通知。多个来源应提供同一个远程会话 ID。ID 支持 6～128 位字母、数字、下划线和连字符。原始 ID 不发往手环。只有经来源明确证实的状态才能接入。

## 停用与回退

停止额度进程和扩展。若手动注册了本地主机，执行 `node hub/cloud-native.mjs --uninstall` 并在 Chrome 中移除扩展。按需将 `agy-cloud.json`、`agy-usage.json` 移到备份目录，保留 `state.json` 和其他配置。若改过 Hook，恢复之前备份。回到 [v0.0.3 修正版](https://github.com/Gzxl/mi-band-agent-board/releases/tag/v0.0.3-fix) 时使用原版目录并在 wristkit 重新更新手环。
