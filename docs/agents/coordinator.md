# 嘀哩协调员（项目 bot 与机器级入口）

嘀哩是 Dili 自己维护的一个轻量 Agent，有两个作用域，同一份实现：**项目 bot**（`trigger(groupId, …)`）在项目时间线里对话、管上下文、派活；**机器级入口**（`route(text, channel)`）只给 IM 用，读所有项目的索引，决定一条消息属于哪个项目。干活的仍是会话（Claude、Codex、dsh、Pi）；嘀哩两个作用域都不执行。

## 组成

| 文件 | 作用 |
| --- | --- |
| `server/coordinator.ts` | 工具调用循环、话题工具、批处理队列、回复到齐后的汇总 |
| `server/coordinator-context.ts` | 系统规则与话题快照（纯函数） |
| `server/llm.ts` | OpenAI 兼容 chat completions 客户端（含工具调用、重试、超时） |
| `server/agent-setup.ts` `managedApi()` | 复用设置页给 dsh（优先）或 Pi 配置的 API 地址与 Key |
| `client/GroupChat.tsx` | 嘀哩消息、“正在思考”、执行卡（派活、回复原文、核对 / 撤销）的展示 |
| `client/project-timeline.ts` | 项目时间线的纯逻辑：哪些消息留在对话、哪些折叠进执行卡、卡片状态 |

## 行为

- 项目页只有用户和项目 bot 两个角色：所有输入都是 `kind: note`、无收件人，触发项目 bot。用户不再 @ 会话，也没有收件人选择器；
- bot 自己判断这是聊天还是需求：聊天直接回答；需求先复述目标，再从现有会话里选执行者，或 `create_agent` 新建一个，然后 `dispatch_task`。派活会立即投递，执行卡留在时间线里；
- 执行者落定的回复不再作为独立气泡出现，而是折叠进对应执行卡（`client/project-timeline.ts`）；bot 在全部回复到齐后写一条汇总。
- 每次运行都是无状态的：系统规则 + 话题快照（标题、原帖、参与者状态、最近 20 条消息，每条截断 500 字）+ 本次触发。**话题本身就是记忆**；更早或更长的内容用 `[#n]`（消息 rowid）引用，按需用工具展开。
- 运行期间到达的触发会合并到下一次运行（批处理），不会一条消息一次调用。
- 嘀哩的回答是 `kind: reply`、`agent: 'coordinator'`、`senderId: null` 的消息。思考中的占位消息（`pending`）不计未读、不更新预览；落定时才计一次未读。

## 机器级入口（IM 的总入口）

- `Coordinator.route(text, channel)`：系统规则是 `machineRules()`，上下文只有项目索引（id、名称、目录、会话数、工作中的会话、最近一条消息），工具只有 `list_projects` 与 `route_to_project`（后者单次运行只能成功一次）。没有配置 API 时返回 `null`，调用方自行回退。
- 决定后由调用方（`ImHub`）把消息以用户身份发到该项目并触发项目 bot；嘀哩给 IM 回一句说明。拿不准时它反问并列出候选，**此时不往任何项目发消息**。
- 它不读会话记录、不派活、不提议；项目内部的问题由项目 bot 回答。这是安全边界，不要给它加项目级工具。
- 界面上嘀哩戴它所借用 API 的 agent 头像（`AppState.coordinator`），没有 API 时显示自己的标记。

## 工具（只有这些）

`read_messages`、`read_message`、`read_participant_history`、`list_topics`、`list_contacts`、`dispatch_task`、`create_agent`。没有命令行、文件或网络工具；这是安全边界，**不要给它加执行能力**，否则就是在重写一个编码 Agent。

- `dispatch_task`：只能派给当前项目的会话，单次运行最多 3 次；生成 `agent: 'coordinator'` 的任务并立即投递（复用 `deliverNow`）。任务带 `awaitSummary`，全部收件人都有落定的回复后，`repliesChanged()` 触发一次“请汇总”事件。
- `create_agent`：单次运行最多新建 2 个会话；校验后端已安装，标题必填，工作目录默认项目目录（其次第一个会话的目录，最后 `defaultCwd`）。创建走 `createContact()` 的同一路径，并标 `createdBy: 'bot'`；模型拿到 `session_id` 后再派活。
- 旧数据里的 `propose_participant` 提议仍保留：`decideProposal()` 和 IM 的“同意 P-xxxx”不变，但 `TOOLS` 不再提供该工具，新运行不会产生 `P-xxxx`。

## 模型与配置

- 默认模型 `deepseek-v4-flash`（`COORDINATOR_MODEL`），可用 `SESSIONDECK_COORDINATOR_MODEL` 覆盖。地址和 Key 来自设置页的 dsh/Pi 托管 API；没有配置时嘀哩回复一条说明，不报错。
- DeepSeek 的 `reasoning_content` 只在同一次工具循环内回传，不写入话题。
- 演示模式不调用模型（`api()` 返回 null）。

## 陷阱

- 不要在嘀哩里缓存对话历史：一旦有第二份记忆，就会和话题里的真实消息不一致。需要更多上下文时改快照或加读取工具。
- `[#n]` 是全局 rowid，跨话题唯一但不连续；`read_message` 只返回当前话题的消息。
- 测试用脚本化的假模型（`server/coordinator.test.ts`），不要在单测里调用真实接口。

## 模型来源（2026-11-30）

- 嘀哩不保存自己的 Key，只借用 `agentSetup.managedApi(source)`：dsh 的凭据文件或 Pi 的 `auth.json`。设置里的默认与项目的 `Group.bot` 覆盖都经 `CoordinatorConfig` 解析；`api(groupId)` 返回完整 `LlmApi`，`Coordinator` 自己不选来源。
- 显式指定的来源没有 Key 时返回 null，而不是换一个来源：否则头像会显示一个并没有在用的 agent。
- `CoordinatorInfo.sources` 只带来源与默认模型，供客户端的 `projectCoordinator()` 解析每个项目的头像；Key 永远不进状态快照。
