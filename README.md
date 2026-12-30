# 会话交接 · Session handoff

点击输入栏开关，选择 **自动交接**（默认）或 **自动压缩** 并开启。右侧 **设置** 可随时调整；关闭或暂停时点「仅保存，不开启」不会打开开关。手动新建和普通分支默认关闭。设置按会话保存，旧版会话保留原开关和完成方式，默认使用交接，不追溯归档。

## 选择达到阈值时的动作

两种动作互斥。以 **第 78 步**或估算上下文约 **180,000 tokens** 先到者为准。一次模型请求及其工具调用算一个 DSH 步骤。两种动作都可能消耗额外模型用量；不是服务商的计费计数器、额度重置或 100 次调用保障。

- **自动交接**：有未完成工作时，在新会话继续，详见下文。选中后可勾选「续接成功后自动归档上上段对话」。
- **自动压缩**：留在当前会话，调用 DSH 压缩服务总结较早的可安全替换部分，保留最新助手步骤及未读工具结果。摘要可能遗漏细节。不会因为压缩写交接单、新建会话或自动归档。成功后重新计压缩周期，例如第 78、156 步；不重置本会话总步数。内置或手动压缩成功也会更新周期。
- 若压缩后仍高于阈值，同一次持续高压不会每步重试；回落后再次超限或到下个步数周期才再次触发。没有安全区间时等待后续步骤，失败或运行中取消后至少间隔 12 步再试。不会自动切成交接。启用压缩需要当前 DSH 提供 `compaction` 服务（例如 `compaction-basic`）；不可用时会提示，插件不自行启用全局服务。

## AI 自主选择历史

开关开启时，**主 AI 自行判断是否需要查阅**。它可以直接读上一段，也可以先按时间和标题浏览同一工作区的归档目录，再挑选相关对话。不会自动把整个工作区历史加入上下文。你也可以使用以下命令（方括号表示可选）：

| 命令 | 用途 |
| --- | --- |
| `/handoff-skill previous [页码]` | 读直接上一段，只到移交时，不读取移交后新增的内容。 |
| `/handoff-skill archives [页码]` | 只列当前工作区已归档的主会话 ID、标题和创建时间，每页 20 条。 |
| `/handoff-skill archive 会话ID [页码]` | 只读目录中的指定归档，不恢复、不修改。 |

`session_handoff` 工具使用同名动作，附可选 `page`，读指定归档时传 `sessionId`。第 1 页最新，增大页码可读更早内容。正文每页约 6,000 字符，只取会话自身的用户和助手文本，不含继承的分支前缀、工具调用和结果、内部推理、附件、系统提示或压缩检查点。**正文和标题仍可能含敏感信息**，被读出的内容可以进入当前会话和模型请求。关闭开关停止后续读取，不撤回已经读出的内容。

### 隔代归档，不删除

在 **自动交接** 下勾选隔代归档（默认关闭），或用 `/handoff-skill archive-on`，关闭用 `archive-off`。例如 **A → B → C**：只有 C 接受接棒后，才尝试将 A 放入 DSH 归档；B 仍保留供 C 读取。继续到 D 时再尝试归档 B。归档后仍可选读，也可在 DSH 中手动恢复。

只按新版自动续接记录的关联识别前一段，不按标题、时间或侧栏位置猜测。旧版无来源记录的会话、手动新建、普通分支没有自动关联。已置顶、已归档、运行中、有排队消息、移交后日志有变化、工作区不符或来源无法核实的会话会跳过。不会强行停止任务，归档失败不重发接棒语。

## 完成策略与控制

- **完成暂停**（默认）：主 AI 确认整个项目已验收且没有剩余工作时调用 `complete`，开关显示「已暂停」。点击开关可恢复。普通回复结束、等待用户、暂时受阻都不算项目完成。
- **保持开启**：完成后保留设置，不空转。与交接或压缩动作独立。
- **用户**随时可以操作。输入 `/handoff-skill status` 查看状态；`on`、`off` 开关；`compact`、`handoff` 选动作；`continuous`、`project` 选完成策略；`complete` 在项目模式下确认完成。选择动作或策略本身不会开启开关。
- **主 AI** 查询不受步数限制。从本会话第 **41** 步起才可按用户要求更改设置，或在项目模式下确认完成并暂停。若第 40 步或更早完成，可手动关闭，不应空转。自动续接继承设置，新会话重新计步。

## 自动续接

1. 开启后为当前主会话注册 `session-handoff`，下一步生效。达到自动交接阈值时提醒助手收尾。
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

- 停止、异常、关闭、子代理、远程目录、工作区不匹配、文件无效或权限不兼容时，不自动发送接棒指令。不会为了续接提高权限、改默认模型或变更全局压缩设置。
- 若未看到新会话，可在原会话用 `/handoff-skill status` 查看本次启动及归档结果。没有有效交接单时先让助手重新整理；若创建后发送失败，核对侧栏和文件后再手动接棒。
- 关闭开关会撤回本会话的技能指令并取消待启动的续接和插件正在请求的压缩，不删除文件、不停止已经开始的新会话。

## 安装与验证

在本地克隆仓库或下载并解压源码：

```bash
git clone https://github.com/mekos2772/dsh-session-handoff.git
```

在 DSH「插件 → 添加插件」中选择包含 `package.json` 的仓库根目录。使用本地链接安装时请保留目录。测试：`npm test`，不发起真实模型请求。

## English

Use the composer switch to choose **Auto handoff** (default) or **Auto compact**. Settings can be saved without enabling the switch. Manual sessions and ordinary forks start off. The trigger is 78 DSH steps or about 180K tokens. Both actions can use more model calls. Neither resets provider quotas.

Handoff verifies a new five-section `HANDOFF.md` and starts another session in the same local workspace only after a successful idle turn. Settings carry over; step counts do not. You can opt into reversible archiving: A → B → C archives only A after C accepts the handoff. Pinned, changed or active sessions are skipped. Nothing is deleted. Compaction uses the DSH backend in the current session, not a handoff. It can lose detail. Each success starts a new cycle without resetting AI permissions; failures back off rather than switching actions.

While enabled, the main AI may read the linked previous chat through the handoff point or choose archived chats in this workspace. Use `/handoff-skill previous [page]`, `archives [page]` or `archive ID [page]`. Page 1 is newest. Only user and assistant text is included, not tools or internal reasoning. Selected content can be sent to the model. There is no inferred link for older handoffs.

Choose **Pause** (default) or **Stay on** independently. The main AI can change settings or confirm project completion from step 41. Users may always change settings. Local subagents report progress to their parent instead of writing handoffs, starting sessions, reading archives or changing settings.

## License

[MIT](LICENSE)
