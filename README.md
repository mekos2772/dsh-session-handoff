# 会话交接 · Session handoff

在输入栏点击 **自动交接** 开关，右侧的模式按钮显示当前模式，点击即可切换。切换模式本身不会开启交接。手动新建的会话和普通分支默认关闭；自动续接的新会话从第一步起继承开启状态和模式。设置随会话日志保存，升级不会追溯开启之前的会话。

## 模式与控制

- **项目完成暂停**（默认模式）：主 AI 确认整个项目已验收且没有剩余工作时调用 `session_handoff` 的 `complete` 操作，开关显示「交接已暂停」。点击开关即可恢复。普通回复结束、等待用户、暂时受阻都不算项目完成。
- **无限交接**：有剩余任务时可连续续接。项目完成后保持开启，不因无事可做而创建会话。
- **用户**随时可操作。输入 `/handoff-skill status` 查看状态、模式和已计步数；也可以使用 `/handoff-skill on`、`off`、`continuous`（无限）、`project`（完成暂停）或 `complete`（在项目模式下确认完成）。
- **主 AI** 只读状态不限步数；从本会话第 **41** 步起才可按用户要求开关或切换模式，以及在项目模式下确认完成并暂停。每次续接重新计步，不从上个会话借用步数。若第 40 步或更早完成，不会自动改开关、凑步数或空转，可手动关闭。
- AI 的操作不会提前启动续接。完成判断依赖主 AI 主动确认，插件不会仅凭结束回复、文件内容或会话标题判定项目完成。

## 自动续接

1. 开启后为当前主会话注册 `session-handoff`，下一步生效。第 **78 步**或上下文估算达到 **180,000 tokens** 时提醒助手收尾。按 DSH 记录的步骤计数，一次模型请求及其工具调用算一步；同一会话内从第一步开始计数，非服务商账单读数。
2. 还有任务未完成时，助手使用 DSH 文件工具写入并复核根目录的 `HANDOFF.md`，已有文件可能被覆盖。请不要在文件中写入密钥或其他敏感信息。未到阈值也可以发送「整理交接」，手动接棒。
3. 插件只接受当前会话本轮成功写入的五段式交接单（最多 64 KiB），核对本地文件内容及版本。本轮正常完成且没有排队消息时，插件在同一工作区新建 **自动续接 · 时间**，沿用原模型及 Agent 预设，自动发送：

> 请阅读项目根目录的 HANDOFF.md，核对当前代码与进度后继续未完成任务。

4. 接棒指令被接受后，如果你还在原会话，页面会自动打开新会话。若已切到其他会话或面板，页面保持不变，可在侧栏打开「自动续接」。返回原会话不会再次跳转。

新会话不复制旧聊天记录。每次接棒会消耗模型用量，写文件仍需正常审批。插件在发出接棒语前为本次新建的目标设置模式；发送未获接受时，会撤回未被用户改动且尚未运行的继承设置。

## 本地子代理

- `subagent` 和 `subagent_fork` 跟随所属主会话的开关，不单独开启。各自从自己的第一步开始计数，分支继承的历史步骤不计入；继承的上下文仍占用 token。普通会话分支和其他主会话不受影响。
- 子代理到第 78 步或约 180K tokens 时，插件提示它安全收尾，在最终回复中回传进度、验证和剩余任务。主代理核对后只接手或另派剩余部分。子代理不自动新开会话、不触发页面跳转，也不负责写根目录交接单。
- 这是协作提示，不是强制中断或服务商配额计数器。插件不改变服务商限制，不接管外部进程中的代理。

## 保护与排查

- 停止、异常、技能关闭、子 Agent、远程目录、工作区不匹配、文件无效或权限不兼容时，不自动发送接棒指令。不会为了续接提高权限、改默认模型或关闭客户端压缩。
- 若未看到新会话，可用 `/handoff-skill status` 查看本次启动结果。没有有效交接单时先让助手重新整理；若创建后发送失败，核对侧栏和文件后可在新会话手动发送上面的接棒语。
- 关闭开关会撤回本会话的技能指令并取消待启动的续接，不删除文件、不停止已经开始的新会话。

## 安装与验证

在本地克隆仓库或下载并解压源码：

```bash
git clone https://github.com/mekos2772/dsh-session-handoff.git
```

在 DSH「插件 → 添加插件」中选择包含 `package.json` 的仓库根目录。使用本地链接安装时请保留目录。测试：`npm test`，不发起真实模型请求。

## English

Use **Auto handoff** beside permissions. The adjacent button switches between **Pause on finish** (default mode) and **Continuous**, without enabling handoff. Manual sessions and ordinary forks start off. Automatic continuations inherit the switch and mode, not the step counter. With work remaining at step 78 or about 180K tokens, the assistant prepares a five-section `HANDOFF.md`. After a verified write and a normal idle turn ending, the plugin starts another session in the same local workspace, using more model calls. It opens automatically if you are still viewing the source.

Continuous stays enabled without starting idle sessions. In project mode the main AI calls `session_handoff` with `complete` to pause after confirming the whole project is finished. Only the main AI may change settings, from step 41 in each conversation; it cannot pause earlier. Users can always change settings, resume with the switch, or run `/handoff-skill status` to check the mode and count.

Local spawn and fork subagents follow their root’s switch. Each counts its own steps without inherited history, but inherited context still uses tokens. At the threshold, the child is prompted to report progress and remaining work to the parent instead of writing the shared handoff or launching another session. This is guidance, not a hard stop or a provider quota meter.

## License

[MIT](LICENSE)
