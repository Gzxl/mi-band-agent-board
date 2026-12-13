# 名称同步和隐私

Mac 端的推送服务读取 `~/.agent-hub/board-labels.json`，沿用已有目录权限。名称助手是一个独立的本地 Python 脚本。它不需要网络连接，不会修改 Codex 或 Antigravity 的数据库。

## 使用

需要 Python 3.9 或更新版本。在源码根目录或名称工具包的解压目录中运行。

```sh
# 一次性更新
python3 hub/sync-labels.py

# 可选，启用当前用户登录后的自动更新
python3 hub/label-service.py install

# 停用自动更新并删除助手副本
python3 hub/label-service.py remove
```

自动更新由 macOS LaunchAgent `local.mi-band-agent-board.labels` 每 30 秒触发，只在当前用户下运行。脚本副本保存在 `~/Library/Application Support/mi-band-agent-board/`。升级助手时重新执行 install。移除服务会保留最后一次导出，如不再需要可删除 `~/.agent-hub/board-labels.json`。无需自动更新时，改名或新建会话后再手动运行一次。

## 匹配规则

1. 在 wristkit「项目简称」填写目录末级名、工作台名或仓库名到简称的映射，例如 `demo=手环;site=网站`。同名目录会应用同一个映射。
2. 优先使用 Codex 线程绑定的项目，其次匹配最长项目根路径。多个根目录同样匹配且名称不同则不猜测。Antigravity 支持 Hook 明确提供的项目名。
3. 有 Git 来源信息时尝试仓库简称，最后回退到工作目录名。会话标题来自明确的名称字段，重复项目名前缀会省略。
4. 只在提供对应事件时显示「待批准」「待回答」或「异常」。手环可以查看和刷新，批准和回答仍在电脑上完成。

## 数据范围

- Codex 从本机 `~/.codex/state_*.sqlite` 读取项目关系、工作目录、仓库来源和线程名称，缺少名称时尝试 `session_index.jsonl`。不使用可能包含首条提问的 `threads.title`。
- Antigravity 只为 `~/.agent-hub/state.json` 中近期的会话按 ID 查询本机 `conversation_summaries.db` 的标题。仍需配置 [Hook](hooks.md) 获取运行状态。
- 名称文件只保存近 24 小时会话的标识、适用的项目名、仓库简称和标题。文件权限为 0600。目录路径和仓库地址不导出。数据库结构因版本变化无法读取时，退回到其他可用名称。
- 名称可能包含敏感信息。脚本过滤路径、邮箱和部分密钥样式，无法识别所有敏感标题。「显示会话标题」仅控制向手环和通知推送，不能清除过往通知或本地名称文件。
- 横屏使用预生成字形，无法显示所有文字。标题过长时优先保留项目名，长按「更多信息」可查看截短的标题。不支持的字符可能导致截短或隐藏，系统通知使用原生文字。
