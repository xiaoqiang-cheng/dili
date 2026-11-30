# Dili v2：项目树 + 两层 bot + MCP 总线（重构蓝图）

状态：设计稿，2026-11-29 定稿于与所有者的讨论；实现分支 `redesign/projects`。本文记录**为什么这样设计**和每层的边界，实现细节随代码走。

## 1. 目标与非目标

目标（按价值排序）：

1. **一种心智模型**：项目 → 工作树 → 会话一棵树。联系人、群聊、话题三种容器收敛为一种；群聊与话题整体退役。
2. **人不再当中继器**：每个项目一个不执行的 bot，持有全项目会话上下文，自己决定把需求 append 给谁、何时新建、用哪个后端和模型。
3. **一个对外入口**：机器级 Dili bot 接 IM（微信 ClawBot、飞书）与跨项目需求，只做路由。
4. **一条内部总线**：所有层之间只通过 MCP 对话，外部 agent、IM、bot、会话用同一套接口；执行层可替换。
5. **评审闭环**：在工作树的 diff 上按行批注，一次性发回指定会话。
6. **分享扩到项目级**。

非目标：追平 Orca / T3 Code 的功能广度（更多后端、原生 App、代码托管集成、云 VM、每轮检查点）。保留的差异点：浏览器 / PWA 即用 + 中继；国内 IM 与 DeepSeek；原生会话是一等对象（导入、Fork、终端与图形互切）；**协调员不执行**。

## 2. 领域模型

```mermaid
classDiagram
  class Project {
    id
    name
    root  目录，用户手动注册
    isGit
    botBackend  默认取设置
    botModel
    createdAt
  }
  class Worktree {
    id
    projectId
    path
    branch  null = 项目主目录
    createdBy  user | bot
  }
  class Session {
    id
    projectId  null = Scratch
    worktreeId
    backend  claude|codex|dsh|pi
    nativeSessionId
    status / statusSource
    ...现有字段不变
  }
  class Bot {
    scope  machine | project:id
    backend
    model
    autoActions  风险动作是否免批准
  }
  class Timeline {
    ownerScope  machine | project:id
    entries  需求 / 决定 / 提议 / 落定回复 / 批注
  }
  class Proposal {
    id  P-xxxx
    scope
    action  create_session|create_worktree|switch_backend|merge
    status  pending|approved|rejected
  }
  class Share {
    kind  session | project
    mode  read|write|full
  }
  Project "1" --> "*" Worktree
  Worktree "1" --> "*" Session
  Project "1" --> "1" Bot : 项目 bot
  Project "1" --> "1" Timeline
  Bot --> "*" Proposal
  Share --> Project
  Share --> Session
```

规则：

- **项目只认手动注册的目录。** 非 Git 目录也可以是项目；数据层仍有一个隐式工作树（`branch = null`），界面对非 Git 项目隐藏工作树层，代码只走一条路径。
- **工作树按 Orca 的用法**：工作树是项目下的一个**工作单元**，不是某个会话的属性。项目行的「+」可以新建会话（项目目录）或新建工作树（起个任务名，分支 `dili/<项目>/<名称>`，重名自动加 -2；留空用会话名）；工作树行有自己的「+」，新会话进入同一个目录并共享这条分支；行菜单有查看改动、合并回主目录、清理工作树（整组移入垃圾桶、目录删除、分支保留，有会话在跑时拒绝）。数据层仍是 `Session.worktree`（同一工作树的会话共享同一份记录），没有单独的 Worktree 表。起点可选（任意分支 / 标签 / 提交，默认项目 HEAD）；工作树行显示 git 摘要并可置顶（2026-11-30）。
- **Scratch**：不属于任何项目的会话（导入的原生会话、临时目录、项目取消注册后遗留）。界面放在树的最下方“未归类”，可直接对话，提供“归入项目 / 把目录注册为项目”；没有项目 bot，Dili bot 只能看到索引并建议归类。
- **Timeline 取代群聊和话题**：用户的需求、bot 的决定与提议、各会话落定的回复卡片（可展开原文）、diff 批注，都在项目 bot 的对话流里。机器级有一条 Dili bot 的时间线。
- `Session` 既有字段与语义（原生身份、`statusSource`、Fork、投递幂等）全部保留，见 `sessions.md`。

## 3. 系统结构

```mermaid
flowchart TB
  subgraph Entry[入口]
    PWA[Web / PWA：本机 · 中继 · 分享链接]
    IM[微信 ClawBot · 飞书]
  end
  subgraph Dili[Dili 服务（单进程，SQLite）]
    DB[Dili bot · 作用域=机器<br/>只读全部索引 · 路由 · 无执行工具]
    subgraph PA[项目 A]
      PB[项目 bot · 全项目上下文<br/>append / 新建 / 选后端与模型 · 风险动作先提议]
      subgraph W1[工作树 main]
        S1[会话 Claude]
        S2[会话 Codex]
      end
      subgraph W2[工作树 feature/x]
        S3[会话 dsh]
      end
      DF[Diff & 文件 · 行批注 → 一次回发]
    end
    SC[Scratch：未归类会话]
    MCP[(MCP 总线 /mcp<br/>按作用域发令牌)]
    SH[分享：会话级 · 项目级]
  end
  subgraph Native[原生适配层]
    AC[Claude]:::n
    AX[Codex]:::n
    AD[dsh]:::n
    AP[Pi]:::n
  end
  PWA --> DB & PB & S1
  IM --> DB
  DB -- 路由需求 --> PB
  PB -- append / 新建 --> S1 & S2 & S3
  DF -- 批注消息 --> S2
  DB -. 只读 .-> MCP
  PB -. 读写（限本项目） .-> MCP
  S1 -. 只读同项目 + 回报 .-> MCP
  S1 --- AC
  S2 --- AX
  S3 --- AD
  SH --- PA
  SH --- S1
  classDef n fill:#eef,stroke:#88a
```

**信息向上汇聚，指令向下传递。** 会话只执行；项目 bot 管一个项目；Dili bot 只管入口和跨项目路由。会话之间**不互相指挥**，但可以通过 MCP **只读**同项目其它会话的记录（按编号分页，不整段灌入），以减少转述损耗。用户可以在任何一层直接说话；对会话直说的内容项目 bot 能看到（沿用话题镜像机制：按原生用户轮次键控，不产生第二份记忆）。

## 4. 两层 bot

同一份实现（`Coordinator(scope)`），两个作用域。上下文永远是“索引 + 摘要 + 按编号读取”，不缓存对话历史（教训见 `coordinator.md`）。

| | Dili bot（machine） | 项目 bot（project） |
| --- | --- | --- |
| 看到 | 所有项目名、简介、活跃会话摘要、待处理数 | 本项目全部工作树、会话索引与摘要；按编号读任一会话原生记录；diff |
| 直接做 | 把需求路由到项目 bot；回答全局状态；提醒未归类会话 | 派活、新建执行会话（`create_agent`，卡片可撤销）；读取、汇总结论、标记完成 |
| 先提议再做 | 注册新项目；跨项目的不可逆操作 | 新建工作树、换后端、合并工作树等风险动作 |
| 永不 | 直接对会话发消息、执行命令、读文件内容；IM 输入一律不可信 | 改文件、跑命令（它的价值在判断与组织，一旦能执行就退化成第 N 个会话） |

- **模型**：设置里有默认 bot 来源 + 模型；新建 / 编辑项目可改（**已完成 2026-11-30**，`server/coordinator-config.ts`）。候选目前只有 Dili 自己管理 Key 的受管 provider（dsh、Pi）：Claude / Codex 的登录态不能被 Dili 借用做 API 调用，所以不列；显式选了没有 Key 的来源解析为“未配置”，不回退。默认便宜快的模型（DeepSeek flash）。
- **直接创建执行者**（2026-11-30 起）：项目里没有合适会话时，项目 bot 直接 `create_agent`（后端 / 标题），再 `dispatch_task`；不设审批门。新建的会话带 `createdBy: 'bot'`，执行卡里可一键移入垃圾桶，会话记录保留。旧数据里的 `P-xxxx` 提议仍可批准 / 拒绝（含 IM 的 `同意 P-xxxx`），但新流程不再产生提议。
- **批处理**：bot 运行期间到达的触发合并到下一次运行；派完活就结束本轮，会话落定后再唤醒。
- **完成回报**：会话结束一轮时回报结构化结果（成功 / 失败、改了哪些文件、遗留），bot 据此汇总；没有回报时退回“读原生记录取最后回答”。

## 5. MCP 总线

Dili 自带 MCP 服务 `POST /mcp`（Streamable HTTP, JSON-RPC），工具按作用域裁剪：

| 工具 | 会话令牌 | 项目 bot | Dili bot |
| --- | --- | --- | --- |
| `dili_list_sessions(projectId?)` | 本项目 | 本项目 | 全部（摘要） |
| `dili_read_session(id, cursor?)` 原生记录分页，带编号 | 本项目 | 本项目 | 否 |
| `dili_read_timeline(scope, cursor?)` | 本项目 | 本项目 | 机器级 |
| `dili_report_done(outcome, files, notes)` | 本会话 | 否 | 否 |
| `dili_send_to_session(id, text)` | 否 | 本项目 | 否 |
| `dili_create_session(worktree, backend, model?, effort?, prompt)` | 否 | 提议 → 执行 | 否 |
| `dili_create_worktree(branch, from?)` | 否 | 提议 → 执行 | 否 |
| `dili_read_diff(worktree)` | 本项目 | 本项目 | 否 |
| `dili_route_to_project(projectId, text, source)` | 否 | 否 | 是 |
| `dili_list_projects()` | 否 | 否 | 是 |

- **令牌**：Dili 启动会话时发放只限该会话、空闲过期、会话停止即吊销的令牌，不落盘明文；bot 令牌随 bot 运行发放。参考 T3 的 `McpSessionRegistry`（按环境 / 线程 / provider 会话四元组发放）。
- **注入**：延续“按次启动注入、不写全局配置”的原则（`server/index.ts` 的 `--settings` / `-c notify` 做法）。Claude 用 `--mcp-config`（不加 `--strict-mcp-config`，保留用户自己的 MCP）；Codex 用 `-c mcp_servers.dili.*`；dsh / Pi 按各自方式，不支持的后端在能力里标 `mcp: false`，bot 只能用读原生记录的回退路径。具体参数在实现时按已安装 CLI 的 `--help` 核对，不凭记忆。
- **外部 agent**：终端里自己开的 Claude 也能接 `/mcp`，令牌由设置页生成，作用域可选。
- **可替换执行层**：若将来用 Orca / T3 当执行层，只换 MCP 工具背后的实现，两层 bot 与 IM 不动。

## 6. 适配层：从 Orca / T3 借的做法

1. **能力是观察来的，不是假设的。** 每个适配器上报版本化能力（`BackendInfo.capabilities` 扩成分组：sessions / fork / steering / toolCalling / mcp / approvals / statusReporting），按已安装 CLI 的版本探测；Orca 的 `acp-fork-support` 把结论和版本绑定，升级后旧结论失效，照做。能力为 false 的功能在界面**灰显并给原因**，不是隐藏。
2. **统一状态词汇**：`starting / ready / running / waiting / stopped / error`（T3 `ProviderAdapterV2SessionStatus`），映射到 Dili 现有 `status + statusSource`；界面字形固定：转圈=工作中、黄点=等待审批（需要你决定）、绿点=空闲 / 等待输入 / 已完成（靠徽标文字区分）、红点=失败或异常（Orca）。等待输入就是空闲，不再算“需要你”；“需要你”永远排最前。
3. **状态来源双保险**：hook（按次注入）+ 终端 OSC 标题，两者都没有时标“估测”。不写全局 hook；如用户同意写全局（为了感知 Dili 外启动的会话），hook 必须先判 Dili 是否在跑，否则立即退出。
4. **可编辑的启动参数**：设置里每个后端显示 Dili 实际使用的启动参数，允许覆盖、可重置（Orca Settings → Agents）。
5. **重启芯片**：会话进程退出后，卡片上一键以同目录、同身份重启。
6. **Chat 与终端互转**：保留 Dili “同一原生会话内切换”的优势；Claude 中途切换要中断的限制在界面上明确标注，不假装无缝。

## 7. 界面交互：借鉴清单

| 借鉴 | 来源 | 落地 |
| --- | --- | --- |
| 树状侧栏：项目 → 工作树 → 会话，项目行显示“需要你 / 工作中”计数 | Orca 侧栏、T3 按项目分组 | **已做**（项目行即联系人，戴嘀哩头像；工作中 / 需要你 / 未读三种标记） |
| 命令面板 `⌘K`：跳到任何项目 / 会话 / 动作 | T3、Orca Quick Open | 待做：现有搜索升级为可执行动作 |
| 键盘焦点区循环（F6）、列表上下键、Enter 打开、F2 改名 | T3 keyboard-focus | 待做 |
| 行批注 → 批量“发送给 agent”，批注跟随行移动，已解决可折叠 | Orca Annotate AI Diff | **已做**（2026-11-30 补齐跟随行移动与已发送折叠） |
| 反馈时长分级：<100ms 无、<1s 禁用、1–3s 转圈、3s+ 阶段文案；预留宽度 | Orca UX rules | 待写成 UI 规则并逐处核对 |
| 文案不夸大：未确认不用结果动词 | Orca、Dili 三问之三 | 已有原则，补到 UI 规则 |
| 工具调用折叠：隐藏成功 / 全部隐藏 / 只看最终回复（Zen） | T3 activity-log | **已做 2026-11-30**：`client/chat-fold.ts`，连续步骤分组，三档显示，图形对话与原生记录共用 |
| 已完成的会话自动收起、延后提醒（snooze）、审批时提前唤醒 | T3 settle / snooze | 待做 |
| 侧聊 `/side`：不打扰主会话问一句，可“加回主聊” | T3 side chats | 二期 |
| 后退路径安静：取消 / 关闭不用强调色 | Orca | 规则 |

### 7.1 Agent 会话界面对齐清单（2026-11-30 起，按顺序推进）

所有者要求各 agent 的会话界面在交互和鲁棒性上对齐 Orca 与 T3 Code。Dili 已有的部分：发送回执三态与“待确认”查询、排队消息、断线重连与草稿保留、对话目录、按页加载历史、快捷设置、中断。下列是差距，按价值排序：

| # | 项 | 来源 | 状态 |
| --- | --- | --- | --- |
| 1 | 工具调用折叠与步骤分组 | T3 activity log | 已做 |
| 2 | 统一状态字形：转圈=工作中、黄=等待审批、绿=空闲/等待输入/完成、红=失败/异常，四色收敛成常量；卡片、项目树、工作树行一致；“需要你”永远排最前 | Orca | 已做 2026-11-30（`client/session-state.ts` 的 `glyphTone()`）；预览标签页不显示状态 |
| 3 | 退出后的“重新启动”芯片：同目录、同原生身份一键重启；失败原因就地显示 | Orca restart | 已做 2026-11-30（卡片上） |
| 4 | 能力灰显给原因：Fork / 图形对话 / 图片 / Auto / MCP 按适配器上报能力灰显并说明，不隐藏 | Orca capability probe | 已做 2026-11-30（`client/capability.ts`）；能力分组与版本绑定（§6.1）待做 |
| 5 | 反馈时长分级与宽度预留；后退路径安静 | Orca UX rules | 排期，写成 `docs/agents/ui-rules.md` |
| 6 | 回复中的 diff 卡片：文件改动项直接显示 +/− 与可展开 diff，接入行批注 | Orca / T3 file change cards | 已做 2026-11-30（`client/ToolDiff.tsx`） |
| 7 | 键盘：列表上下键 / Enter / F2 / F6；命令面板升级为动作 | T3 | 排期 |
| 8 | 启动参数可见可改、可重置 | Orca Settings → Agents | 排期 |
| 9 | 自动收起已完成会话、snooze、审批提前唤醒 | T3 settle / snooze | 排期 |
| 10 | 项目页是纯 bot 单聊：没有 @ / 收件人选择器；派活折叠成执行卡（任务、各会话回复原文可展开、状态与核对入口），bot 的复述与汇总在对话流里 | Orca / T3 的“领导线程” | 已做 2026-11-30（`client/GroupChat.tsx` + `client/project-timeline.ts`） |

## 8. 分享

- 会话级：现状不变（三档权限、令牌、撤销即断）。
- 项目级：新令牌类型，范围 = 项目时间线 + 工作树 diff + 选定会话；访客消息进入待处理，由所有者决定发送或丢弃（T3 guest links 的做法），作为协作档的默认开关。

## 9. 迁移与退役

- 现有会话按 `cwd` 匹配已注册项目归入，其余进 Scratch；不自动注册项目。
- 群聊 / 话题：**已于 2026-11-30 退役**（所有者决定不做前向兼容）。旧群组记录原地升级为项目，不导出；群 prompt、入群说明、群卡片与 `group:` 路由已删除，`GroupChat` 组件只剩项目形态并沿用文件名。投递与回复回流保留，作为项目 bot 的派活与回报通道；项目页的输入框只对 bot 说话（不再有 @ 与收件人选择），成员回复折叠在执行卡里。
- 嘀哩协调员改为 `Coordinator(scope)`；IM hub 的“聊天 ↔ 话题”改为“聊天 ↔ Dili bot”。
- 每阶段带迁移脚本与备份；可回退到上一阶段的数据。

## 10. 阶段与验收（每阶段可停）

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| 0 | MCP 服务 + 会话令牌注入；只读工具 + `report_done`；路由质量验证脚本 | 任一 Dili 启动的 Claude / Codex 会话能 `dili_list_sessions` / `dili_read_session`；验证脚本在近期真实消息上路由正确率 ≥ 80% |
| 1 | Project / Worktree 实体，自动归类，树状侧栏，Scratch | 旧数据零丢失，新界面可用 |
| 2 | `Coordinator(scope)`、项目 bot、时间线；群聊 / 话题退役 | **已完成 2026-11-30**：项目页为 bot 单聊，bot 复述需求后直接派活或新建会话，回复折叠进执行卡 |
| 3 | Dili bot（只路由）+ IM 接入 | **已完成 2026-11-30**：`Coordinator.route` + `ImHub` 未固定聊天按内容分配项目，`/切换` 固定、`/自动` 取消 |
| 4 | diff 批注回发、项目级分享、自动收起 / 延后 | 2.4 **已完成 2026-11-30**（`client/diff-notes.ts`，经项目任务通道回发；批注暂不随行移动）；项目级分享与自动收起待做 |
| 5 | 命令面板、键盘焦点、工具调用折叠、能力分组与灰显、启动参数可编辑、重启芯片 | UI 打磨 |

## 11. 开放问题

- 项目 bot 的路由质量是整个方案最大的不确定性，阶段 0 的验证脚本先回答它。
- 阶段 0 只给 Claude 注入（`--mcp-config`，不加 `--strict-mcp-config`）。Codex 的 Dili 会话都经同一个 app-server 进程，`-c mcp_servers.*` 是进程级的，无法按会话发令牌；要像 T3 那样在 `thread/start` / `thread/resume` / `thread/fork` 的配置里按线程注入，待核对 app-server 协议后做。dsh / Pi 的注入方式待核对；不支持时的回退是读原生记录。
- 项目级分享的访客消息“待处理”在手机上的交互。
- bot 的长期记忆文件（`MEMORY.md`）有价值，骨架稳定后再做。
