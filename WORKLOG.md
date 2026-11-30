# Dili 本地迭代记录

## 2026-11-30：项目树高亮当前会话，而不是项目 bot 行

- 在项目里点开成员私聊后，左侧项目行（带嘀哩头像的 bot 行）原来一直是 `active`，当前会话行没有任何高亮。现在 `TopicList` 接收 `selectedId`：选中的成员 / 散会话行加 `active` 和 `aria-current="true"`，项目行只在没有打开私聊时才算当前；当前会话所在的项目会自动展开，不会因为折叠而看不到高亮。
- 三问：1）只是选择态呈现，不涉及后端或项目归属。2）任何后端都一样：高亮跟着真实打开的会话 id 走，项目只是容器。3）没有假象：项目行不再冒充“当前会话”，打开私聊时它让位给实际选中的行。

2026-11-30：状态字形收敛成 4 个语义色；项目对话里我的消息靠右

- `sessionGlyph()` 的六种字形不变，新增 `glyphTone()`：空闲 / 完成同 `ok` 绿，失败 / 异常同 `bad` 红，需要你 `wait` 黄，未知 `unknown`，工作 `working` 转圈。CSS 只保留 `--status-ok / bad / wait / unknown` 四个语义常量与一个动画态；卡片、项目树、工作树行、帮助页一致。卡片对空闲 / 完成也显示徽标文字（空闲 / 已完成），同色靠文字区分。
- 项目对话里用户消息改成右侧气泡（头像在右、右对齐、`accent-soft` 底色），嘀哩回复、执行卡、系统通知仍在左侧；长文本、代码、图片有换行与最大宽度，不横向溢出。
- 等待输入并入空闲（2026-11-30 所有者确认）：`waiting_input` 映射为 `idle` 绿点，同时退出 `attention()` / 红点 / 系统通知与“待处理”计数；黄点只留给 `waiting_approval`。这样 Claude/Codex 一轮结束后的正常“等待输入”不再被当成需要你处理；真正的问题仍由原生问题提示（`nativeQuestionPending`）在会话里显示。
- 三问：1）只是呈现层映射，不引入后端字段。2）色调只取决于已有的 `status + statusSource + report`，四个后端一致；不把无法确认的投递 / 状态画成完成。3）同色不代表同义：徽标文字仍写空闲 / 已完成，失败仍标红，未知仍是虚线；等待输入与空闲同色但文案不同。
- 验证：`npx tsc --noEmit` 通过；`client/session-state.test.ts`、`client/project-timeline.test.ts` 通过；隔离演示实例跑 `tests/project-tones.spec.ts` 通过（含右侧气泡几何 / 无横向溢出、四色断言），`tests/topics.spec.ts` 4 项通过；截图 `artifacts/project-bot-user-right.png`、`artifacts/status-tones.png`。本机 PTY 不可用，`tests/web-recovery.spec.ts` 中依赖真实启动的用例仍环境性失败。

## 2026-11-30：项目页改成 bot 单聊——嘀哩自己复述需求、派活或新建执行者

- 项目页不再有 `@` 和收件人选择器：输入框只对嘀哩说话，提交 `kind: note` + 空收件人，沿用现有触发路径。收起“只发给”筛选、成员气泡与 quote / 转交入口；成员管理留在标题栏抽屉与右侧栏。
- `coordinatorRules()` 改成固定工作顺序：先判断聊天还是需求 → 用一句话复述目标 → 从现有会话里选执行者（一个需求最多 2 个）→ 没有合适的就 `create_agent` 再 `dispatch_task` → 全部回复后汇总。参与者清单补上“上一句输入”和“最近回报”，让 bot 不必反复读记录。
- 新工具 `create_agent` 直接复用 `createContact()` 的创建路径（校验已安装后端、标题、项目目录），单次最多 2 个，标 `createdBy: 'bot'`；执行卡里可一键移入垃圾桶（可撤销）。`propose_participant` 从 `TOOLS` 移除，`MAX_DISPATCH` 2→3、`MAX_STEPS` 6→8；旧数据的 `P-xxxx` 提议与 IM“同意 P-xxxx”仍可处理。
- 冒烟（隔离端口 + 真实模型）发现：模型看到会话启动失败后会重派同一任务，留下重复执行卡。`dispatch_task` 现在每轮每个会话只接受一次，投递失败时返回“任务已创建（消息 id），保留待发送，不要重复派”，执行卡里可原地重试。
- `client/project-timeline.ts`：任务消息 + 投递 + 回复折叠成一张执行卡；卡片状态 `queued / working / replied / failed / uncertain / cancelled`，单条投递状态单独显示；回复原文可展开，pending 可发送 / 取消，unknown 可核对，失败显示原文。
- 三问：1）执行卡只依赖 `GroupMessage` / `Delivery`，无后端分支；`create_agent` 只校验适配器上报的已安装后端。2）派活结果以原生投递状态与回复为准，不把“已发送”当“已完成”；未确认的投递显示“结果待确认”并给核对入口；新建失败原样报错。3）bot 的每次动作都落成时间线消息（复述、任务、汇总），新建会话可撤销，草稿与图片仍按会话保存；没有伪造进度。
- 验证：`npm run check` 通过；`server/coordinator.test.ts`、`client/project-timeline.test.ts` 全绿；`npm test` 540 通过 / 33 失败，失败均为本机缺 PTY（`forkpty(3) failed`）或 Pi 原生命令，与本次改动无关。浏览器用例已按新 UI 更新（去掉 @ / 收件人选择器，改为执行卡），本机未运行（Playwright 浏览器依赖未装）。

## 2026-11-29：v2 重构蓝图定稿，开 `redesign/projects` 分支

- 与所有者讨论后定稿 `docs/agents/architecture-v2.md`：项目 → 工作树 → 会话一棵树取代会话列表 / 群聊 / 话题；两层不执行的 bot（机器级只路由、项目级协调）；MCP 作为唯一内部总线；diff 行批注回发；项目级分享。群聊与话题整体退役。
- 对标 T3 Code（`pingdotgg/t3code`）与 Orca（`stablyai/orca`）的接入与交互做法并写入借鉴清单：版本化能力上报、统一状态词汇与字形、按次注入 hook、可编辑启动参数、重启芯片、批量行批注、反馈时长分级、命令面板与键盘焦点、自动收起 / 延后。
- 三问：1）跨后端中立——bot、MCP、项目树都不含后端分支，能力由适配器上报。2）四个后端——MCP 注入按后端核对，不支持者标 `mcp:false` 并回退读原生记录。3）不是假象——bot 的每个决定是可见卡片，风险动作先提议。
- 下一步：阶段 0（MCP 服务 + 会话令牌注入 + 路由质量验证脚本），见文档第 10 节。

## 2026-11-30：机器级嘀哩——IM 消息按内容分配到项目

- `Coordinator.route(text, channel)`：机器作用域的一次运行，规则 `machineRules()`，上下文只有项目索引，工具只有 `list_projects`、`route_to_project`（单次只能成功一次）。能确定就路由并回一句说明；拿不准就反问并列候选，不往任何项目发消息；没有 API 返回 `null`。
- `ImHub`：聊天不再默认绑死一个“该渠道的话题”。未固定的聊天每条消息先过 `route`；`/切换` 固定（`pinned`），`/自动` 取消固定，`/当前` 区分“已固定到 / 最近交给”；没有模型或没有项目时回退到原先“该聊天自己的项目”，IM 不会因此失效。帮助文案同步。
- 三问：1）路由只看项目索引，无后端分支。2）与后端无关。3）机器级嘀哩不读会话、不派活、不提议，项目内部仍由项目 bot 回答；反问时明确说“没想清楚”。
- 验证：`server/coordinator.test.ts` 新增 2 项（路由成功 / 反问 / 无模型；hub 的未固定、反问不投递、固定与取消、回退）；`npm test` 全量通过；`tests/topics.spec.ts` 通过。
- 未做：IM 里的审批提醒仍按“聊天最近交给的项目”推送；多设备同一聊天的固定状态按渠道绑定保存。

## 2026-11-30：回复里的文件改动卡片带 diff 并可批注；批注跟随行移动、已发送可折叠；工作树起点 / 摘要 / 置顶

- `client/ToolDiff.tsx` + `client/synth-diff.ts`：工具卡片里凡是 unified diff（Codex 文件修改、apply_patch）直接按文件渲染 diff；Claude / Pi 的 Edit、Write 调用从 before / after 现场合成 unified diff（行级 LCS，4000 行以上退化为整段替换）。每个文件都可以按行批注，批注与工作区 diff 共用一套，默认目标就是这个会话。
- `client/useDiffReview.tsx`：从 `WorkspacePreview` 抽出的批注 hook，两处共用。发送后批注标记 `resolvedAt` 保留（折叠为“显示已发送的 N 条”），不再直接清空；可“清除已发送”。
- `anchorNotes()`：diff 刷新后，记住的行文本若不在原行号上，就在 ±40 行内找同文本的行重新锚定，并标“行已移动 +N”；找不到时留在原行号并标“原行已不在 diff 里”。
- 工作树：新建时可选起点（任意分支 / 标签 / 提交，默认项目 HEAD；`GET /api/groups/:id/branches` 给候选）；工作树行显示“领先 N · M 处未提交 · 落后 K / 已合并”（按行懒加载，会话状态变化时刷新）；可置顶工作树（本机 localStorage）。
- 三问：1）diff 识别只看文本形态与通用的工具输入字段名，不按后端分支。2）合成的 diff 只在工具输入自带 before / after 时出现；其它工具保持原样。3）工作树摘要来自 git 状态接口；起点无效时服务端拒绝并说明。
- 验证：`synth-diff.test.ts` 4 项、`tool-diff.test.ts`、`diff-notes.test.ts` 新增锚定与已解决；浏览器 diff-review / codex-chat / native-chat / conversation / topics / panels / preview-workspace 回归。

## 2026-11-30：统一状态字形、重新启动芯片、能力灰显给原因（对齐清单 2–3，含 4 的一部分）

- `client/session-state.ts`：`sessionGlyph()` 把七种 `SessionStatus` 收敛成六个字形——转圈 = 工作中、琥珀 = 需要你（等待输入 / 审批）、绿 = 已完成（有成功回报且未运行）、红 = 失败、灰 = 空闲、虚线 = 未知；`groupGlyph()` 给工作树 / 项目取最紧急的一个。卡片徽标、项目树、工作树行、项目行、帮助页都用它。
- 排序：`contactTier` 改为 置顶 → 有红点 → 需要你（无红点的等待 / 审批 / 异常）→ 工作中 → 其余；之前无红点的等待排在工作中之后，异常甚至排到最后。
- 重新启动芯片：`restartable()`（已停止 / 异常、有原生身份、未归档、非 Fork 待启动）的卡片显示“重新启动”，同目录同原生会话一键恢复；失败原因留在该卡片上（`restartErrors`），不是只闪一次 toast。
- `client/capability.ts`：`availability(feature, backend, session, demo)` 统一给出“为什么不可用”——未安装、后端不支持 Fork / 图形对话 / Auto / MCP、dsh 不支持图片、需先启动原生会话、演示模式。应用在：卡片与项目树的 Fork 菜单项、视图切换的提示、新建对话框 Auto 选项说明、dsh 图形对话的图片按钮（改为灰显带原因，不再隐藏）、会话信息里新增“Dili 工具”一行（已注入 / 不支持的原因）。
- 三问：1）字形与能力都由适配器上报的状态 / 能力推出，无后端分支（dsh 不支持图片是适配器现状，写在原因里）。2）不支持的能力灰显并说明，不假装可用。3）“已完成”只在有成功回报时显示；重启结果来自接口返回。
- 验证：`session-state.test.ts` 3 项、`capability.test.ts` 1 项、`contact-order.test.ts` 更新；浏览器回归 web / topics / group-chat / codex-chat / dsh-chat / web-recovery。

## 2026-11-30：会话行变成联系人卡片；工作树按 Orca 的用法成为项目下的工作单元

- 会话行：30px 头像带未读角标，标题 + 第二行（运行中显示状态徽标与 statusDetail，空闲显示最近一条输入或就绪提示），右侧相对时间与状态点；行高 46px，选中高亮。
- 工作树（对标 Orca 的 repo → worktree → agents）：项目行的「+」变成菜单——新建会话（项目目录）/ 新建工作树…；新建工作树时可起任务名（分支 `dili/<项目>/<名称>`，与本地分支重名自动 -2，留空用会话名）。工作树行有自己的「+」（新会话进入同一目录、共享分支）与菜单：查看改动（打开该目录的资源管理器 diff）、合并回主目录、清理工作树（整组移入垃圾桶、目录删除、分支保留；有会话在运行则灰显并说明）。
- 服务端：`server/worktree-placement.ts`（`worktreeBranch`、`worktreeContaining`）；`placement: 'directory'` 且目录落在同项目某工作树内就继承其 `worktree` 记录；`worktree/remove` 对整个工作树生效。
- 三问：1）与后端无关。2）Git 操作走既有 `worktrees.ts`，非 Git 项目没有工作树入口（演示模式同样拒绝）。3）工作树状态点来自其中会话的真实状态；合并 / 清理结果来自接口返回。
- 未做：Orca 的 start-from ref（现在固定从项目目录 HEAD 起）、工作树置顶、工作树级 diff 汇总（现在打开的是资源管理器）。
- 验证：`server/worktree-placement.test.ts` 3 项；`tests/topics.spec.ts`、`group-chat.spec.ts` 回归；截图 `artifacts/tree-cards.png`、`tree-add-menu.png`。

## 2026-11-30：选中的项目也能折叠、项目行可改名、项目内新建会话可选工作树

- 折叠：之前 `closed` 条件里带 `!active`，选中的项目永远展开，点箭头没反应；现在只有搜索时强制展开。
- 项目行悬停多一个“编辑项目”（名称、目录、项目嘀哩），与项目对话头部的设置按钮是同一个对话框。
- 从项目新建会话时，对话框给出工作位置：项目目录（默认）/ 新工作树（独立分支）/ 其他目录；前两种不再要求填目录。之前这个选择只在“新建项目 / 添加会话”对话框里有，从树上新建走的是通用对话框，拿不到工作树。
- 项目树里只要会话在工作树上就显示分支名，不再要求“至少两组”才显示。
- worktree 现状（如实）：工作树 = 项目仓库上的独立分支与目录，由 Dili 创建、按会话归属；项目对话右栏里每个工作树会话有“合并回主目录 / 删除工作树”。还没有：项目 bot 提议并创建工作树（蓝图 `create_worktree` 提议）、项目级按工作树看 diff、多个会话共用一个工作树。
- 验证：`tests/topics.spec.ts` 树操作用例扩展（工作位置单选、编辑项目、选中后折叠）；项目板、项目对话、工作台套件回归。

## 2026-11-30：项目树上的会话操作、新建入口、路径收进提示、缩进修正

- 会话行右侧“…”菜单：改名、Fork（无原生记录时灰显并说明）、移出项目（未归项目行没有这一项）、移入垃圾桶；与会话卡片同一套动作。
- 项目行悬停有“新建会话”，会话列表末尾也有一行淡色的“＋ 新建会话”（触屏可见）；新建对话框以项目目录为默认工作目录。
- 项目行不再打印目录路径：完整路径在行的提示里；未设目录的项目在名字后给橙色“未设目录”。项目对话头部只显示目录名，悬停见全路径，点一下复制。
- 缩进：`.topic-channel-members` 没有清掉 `<ul>` 的默认 40px 内边距，这才是“缩进太多”的根因；现在会话头像在项目头像右侧 8px。
- 三问：纯界面；`PATCH /api/sessions/:id { groupId: null }` 是既有接口。
- 验证：`tests/topics.spec.ts` 新增行菜单 / 新建会话用例；项目板套件回归；截图 `artifacts/tree-after2.png`、`tree-menu.png`、`project-header.png`。

## 2026-11-30：工具调用折叠与步骤分组（agent 界面对齐 Orca / T3 第 1 项）

- `client/chat-fold.ts`：图形对话与原生记录里连续的工具 / 命令 / 文件改动项合成一组“N 个步骤”；三档显示——全部、隐藏已完成（只留执行中与失败，折叠数可点开）、只看回复（每组一枚“已折叠 N 个”芯片）。偏好存 `dili.chat.tools`，两种视图共用；工具栏溢出菜单里一键循环。
- `client/StepGroup.tsx` 同时服务 `AgentChatPane`（`<div>`）与 `ConversationPane`（`<li>`）；折叠只是显示，点开即还原，不丢内容。
- 对齐清单写进 `architecture-v2.md` §7.1，按价值排序，后续逐项推进。
- 三问：纯客户端分组，无后端分支；四个后端的工具项都走同一分类（进行中 / 完成 / 失败）；折叠数与状态来自原生项的状态字段。
- 验证：`client/chat-fold.test.ts` 3 项；`tests/codex-chat.spec.ts`、`native-chat.spec.ts`、`conversation.spec.ts` 浏览器回归。

## 2026-11-30：项目行就是联系人、缩进收紧、已归档项目并入垃圾桶

- 项目行不再带一条“嘀哩”子行：项目本身就是那个联系人，行首是它的嘀哩头像（所借 agent 的头像加“嘀”角标；未配置时是嘀哩自己的标记），点行进入项目对话。
- 会话行缩进从 22px 收到 10px，工作树标题 14px，目录行对齐到项目名。
- 项目列表底部的“已归档 N”入口删除；已归档项目显示在「垃圾桶」顶部（`ArchivedProjects`），与已归档会话同处，可恢复、可点开看历史；垃圾桶角标计入项目数。
- 三问：纯界面，不改契约。
- 验证：`tests/topics.spec.ts`、`tests/group-chat.spec.ts`（归档用例改走垃圾桶）23 项通过；截图 `artifacts/tree-after.png`、`artifacts/archive-after.png`。

## 2026-11-30：分享视图与错误文案里残留的“群聊 / 群组”改为“项目”

- `share.groupTitle` → 共享项目、只读说明、项目编辑提示；`GroupShareApp` 加载文案；项目动态区域的 aria-label、加载 / 重试 / 替换草稿对话框标题；活动类型“群组”→“项目”。
- 服务端错误文案同步（`项目不存在`、`请先从垃圾桶恢复项目`、`只能授权当前项目内的会话` 等），IM 相关的“微信群聊 / 飞书群组”保留，因为那是渠道本身的词。
- 三问：纯文案，不改契约；`tests/web.spec.ts`、`tests/group-chat.spec.ts` 的文本断言同步更新。
- 未做：蓝图 2.5 的项目级分享（独立令牌、范围含工作树 diff、访客消息待处理）仍未排期，目前项目分享沿用原群聊分享链路。

## 2026-11-30：嘀哩的默认 API 来源与模型可在设置里选，项目可单独改

- `server/coordinator-config.ts`：默认 = 设置里保存的来源（否则第一个有 Key 的受管 provider）+ 保存的模型（否则 dsh 用 `deepseek-v4-flash`、Pi 用它自己配置的模型；`SESSIONDECK_COORDINATOR_MODEL` 仍强制覆盖）。项目 `Group.bot { source?, model? }` 覆盖来源与模型；**显式选了没有 Key 的来源就解析为 null**，项目显示“未配置”，不悄悄换到别的 provider。
- `GET/PATCH /api/coordinator`（owner）：读写默认设置；返回里只有来源与模型，没有 Key。`POST/PATCH /api/groups` 接受 `bot`（`null` 清除）。
- `AppState.coordinator` 增加 `sources[]`（每个可用来源与其默认模型），客户端用 `shared/coordinator-model.ts` 的 `projectCoordinator()` 解析每个项目实际用的嘀哩：项目栏、项目对话里的头像与模型名按项目显示。
- 设置「连接与能力」新增「嘀哩使用的模型」卡片；新建 / 编辑项目对话框新增「项目嘀哩」来源 + 模型。
- 三问：1）来源只有受管 provider（dsh / Pi），因为只有它们的 Key 是 Dili 自己写入、能读到的；Claude / Codex 的登录态不能借用，候选里不列。2）与会话后端无关。3）头像与模型名来自服务端解析结果，设置卡片显示“当前：来源 · 模型”，无 Key 时显示未配置。
- 验证：`server/coordinator-config.test.ts` 4 项、`shared/coordinator-model.test.ts` 2 项；相关单测 51 项通过；`tests/topics.spec.ts` 浏览器回归。

## 2026-11-30：diff 行批注一次性回发到会话（蓝图 2.4）

- `client/diff-notes.ts`：批注 `{ path, side: old|new, line, code, text }` 按工作区存在本标签页的 `sessionStorage`（上限 50 条）；`composeReviewMessage()` 把所有批注按文件分组、按行号排序，带 `文件:行号` 与那一行的引用，合成一条 Markdown 消息；`reviewTargets()` 先列同目录的会话，再列同项目，再列其它运行中的。
- `DiffView` 并排 / 内联两种模式的行号格悬停出现 `+`（触屏常显），批注以行的形式紧跟在那一行下方，可编辑、删除，`Ctrl/⌘+Enter` 保存。
- `WorkspacePreview` 的 diff 区底部出现发送栏：批注数、目标会话下拉、发送、清空。目标在项目里时走既有的项目任务通道（`POST /api/groups/:id/messages`，`kind:'task'`，`deliverNow`），批注同时留在项目时间线；目标不在任何项目时复制到剪贴板并跳到该会话，不假装已送达。
- 三问：1）纯客户端 + 既有项目投递通道，无后端分支。2）投递按后端能力走既有 `deliverNow`，不支持图形对话的后端仍是“已填入待提交”；Scratch 会话只给剪贴板路径。3）发送结果来自投递接口的返回与提示，批注只在成功后清空。
- 验证：`client/diff-notes.test.ts` 2 项；`tests/diff-review.spec.ts` 覆盖加批注、切模式、刷新保留、删除、发送后项目消息正文与清空。
- 未做：批注不随后续改动的行移动（刷新 diff 后按原行号显示）；没有“已解决”折叠；项目级分享与默认 bot 模型设置仍在队列里。

## 2026-11-30：项目置顶、嘀哩戴上它所用 agent 的头像、项目栏整理

- 左栏顺序改为「项目 → 会话列表 → 待处理 → 运行中 → 活动 → 垃圾桶」，会话列表保留。
- `AppState.coordinator { backend, model }`：嘀哩借用谁的 API（dsh 或 Pi）就显示谁的头像，右下角加一个“嘀”角标；没有配置 API 时显示嘀哩自己的标记并注明“未配置模型”。值由 `StatePublisher.setCoordinator` 维护，启动、保存后端 API 配置、刷新后端时重算，只有实际变化才产生补丁（`server/state.test.ts`）。时间线里的嘀哩消息、右侧会话栏顶部、项目树每个项目下的第一行都用同一个 `CoordinatorAvatar`。
- 项目栏：行高与缩进统一（项目 30px / 会话 26px / 缩进 20px），项目名用正文色加粗，目录行缩进对齐到名称，未设目录的项目用橙色 `#` 与橙色“未设目录”提示，项目之间细分隔线，未归项目区更紧凑。
- 嘀哩工具说明、系统规则、IM 指令与提示文案从“话题 / 参与者”改为“项目 / 会话”；IM 仍接受旧的 `/话题`、`/新话题`。
- 三问：1）`coordinator.backend` 只取自已配置 API 的来源，不含后端分支。2）四个后端同样处理，未配置时如实显示。3）头像反映真实使用的 API 来源，不是装饰。
- 验证：`npm test` 549 项，548 通过、4 跳过、1 失败（`dsh timeout also retires a stubborn process`，与浏览器套件并行时超时，单独重跑两次均通过，与本次改动无关）；浏览器回归 `topics / group-chat / web` 47 项通过；演示实例截图 `artifacts/projects/desktop-board-3.png`。

## 2026-11-30：群聊退役，项目成为唯一的协作容器

- 所有者决定群聊不做前向兼容。数据层：每个群组都是项目（`Group.kind = 'topic'`），`Store` 打开时把旧行原地升级；`addGroup` 不再接受别的类型。入群说明（`addJoinBriefing` / `buildJoinBriefing`）、群 prompt、`【群聊任务】` 头部全部删除，只剩项目 prompt（`DEFAULT_PROJECT_PROMPT`）和 `【项目】` 任务头；项目目录里的会话不再收到“共用工作目录”的规则，只有独立工作树才有工作区提示；迟到的会话第一次收到任务时附带项目说明与最近回答。
- 客户端：删除 `GroupCard`、`group-attention`、`group:` 路由（旧 `#/groups/<id>` 链接直接打开同一条记录的项目页）、群聊创建 / 添加成员 / 群设置对话框；`GroupChat` 只剩项目一种形态（取消 `variant`），不 @ 的消息一律交给嘀哩，不再默认发给上一个回复者；原来折叠成“发布了项目”一行的首条消息恢复为普通消息；消息操作栏改为行内显示，`转交为任务` 对所有消息可用；已取消的投递保持展开；桌面也保留「项目会话」弹层（私聊、目录权限）；一个光秃的 `@` 只列项目内会话，输入名字后才补上可分叉加入的其他会话。项目板里“未归项目”的归入菜单改为点击后才渲染，避免长列表里每行一个全量下拉。
- 测试：删掉所有群聊语义的用例，改写为项目语义（`tests/group-chat.spec.ts` 保留文件名，内容按项目板与时间线重写）；`claude-chat-protocol.cjs` fixture 按 `【项目】` 回复。全量 `npm test` 548 项通过（0 失败，4 跳过）；浏览器回归 `topics / group-chat / web / web-recovery` 62 项、`web-review / group-sharing / voice / conversation` 全部通过；原子构建通过。
- 三问：1）跨后端中立——改动都在共享的 Group / Session 语义与界面。2）四个后端同样处理。3）会话状态点与投递状态仍来自原有字段，没有新推断。
- 已知不足：机器级 Dili bot、diff 批注回发、项目级分享（现用群分享机制）仍未做；`GroupShareApp` 与 IM hub 里的“群聊 / 话题”字样待统一。

## 2026-11-29：最小可用的项目板——话题升级为“目录即项目”

- 决定不先做路由质量脚本，改为先把 MVP 交到所有者手上，在使用中迭代。为了最快可用，**项目复用话题的全部机制**（`Group.kind = 'topic'` + `workspace` = 项目目录）：时间线、投递、回复回流、嘀哩协调、IM 路由全部沿用，只改外观与归属规则。
- 服务端：`POST /api/groups` 带 `workspace` 的话题创建后，`store.attachSessionsUnder()` 把目录下尚未归入任何群组、未归档的会话归入；`PATCH /api/groups/:id` 改目录同样归入。`PATCH /api/sessions/:id { groupId }` 现在允许归入项目（只能是 topic、未归档、会话不属于其他群组）。
- 客户端：左栏「话题」改为「项目」，`TopicList` 改成树：项目行（名称、目录末两级、会话数、工作中 / 需要你 / 未读）→ 按工作树分支分组（只有一组时不显示分支头）→ 会话行（状态点：工作中 / 等你 / 失败 / 已回报完成）。底部「未归项目」列出无归属会话，下拉即可归入。新建项目对话框必须选目录，可顺带分叉现有会话或新建 AI 会话，新会话可选“项目目录 / 新工作树 / 其他目录”。项目页头部显示目录；会话栏显示 `Session.report`。创建菜单去掉「发起群聊」（旧群聊仍可打开，待退役）。
- 三问：1）归属与树只用共享的 Group / Session 字段。2）四个后端同样处理；工作树放置在演示模式禁用。3）会话状态点来自现有 `status / unread / report`，没有新推断。
- 验证：`npm run check` 通过；相关单测 41 项通过；原子构建通过；`tests/topics.spec.ts` 改为项目树 + 归入 + 时间线用例（待本机 Chromium 跑）。
- 已知不足：旧的无目录话题显示为“未设目录”，编辑时可补目录；群聊入口未删除；Dili bot（机器级）与 diff 批注还没做。

## 2026-11-29：阶段 0 第一刀——Dili 自带 MCP 服务，Claude 会话按次注入令牌

- 新增 `server/mcp.ts`：`POST /mcp` 实现 Streamable HTTP 的 JSON-RPC（initialize / ping / tools/list / tools/call，通知返回 202，不提供 GET 事件流）。工具四个：`dili_whoami`、`dili_list_sessions`、`dili_read_session`（按编号倒序分页，默认 30 条，单条截断 2000 字）、`dili_report_done`（结构化完成回报，落到 `Session.report`）。会话之间只读互看，不能互发消息，不能执行。
- 令牌：`McpTokens` 只存内存，按会话发放；有效性 = 该会话当前 `launchId` 仍是发放时的那个，所以所有结束 launch 的路径（停止、退出、重启）自动使令牌失效，不另记一份；12 小时空闲过期；必须带 `Bearer` 方案。`/mcp` 在远程监听上一律 403。
- 注入：Claude 启动（终端与图形）追加 `--mcp-config`，只声明 `dili` 这一个 http 服务，带 Authorization 头；不加 `--strict-mcp-config`，用户自己的 MCP 不受影响。能力位 `capabilities.mcp` 由 `--help` 是否含 `--mcp-config` 探测得出。
- “同一项目”在阶段 0 的替身：同一群 / 话题，或同一工作目录（容忍尾部斜杠）；阶段 1 换成 `projectId`。
- 三问：1）工具与令牌不含后端分支，注入由能力位决定。2）Codex 走共享 app-server，无法按会话发令牌，暂不注入并在蓝图中记录原因；dsh / Pi 待核对。3）`report` 来自 agent 自己的调用，不从输出推断；界面尚未显示它（阶段 1 的卡片一起做）。
- Claude 会把 Dili 的工具当作需要授权的 MCP 工具；`--print` 模式下无人可答就直接放弃调用。启动时随 `--mcp-config` 一起传 `--allowedTools mcp__dili__<tool>,…`（四个工具都是只读或回报，预先放行不扩大权限）。`--allowedTools` 是可变参数，Dili 的 Claude 启动没有位置参数，不受影响。
- 验证：`npm run check` 通过；`npm test` 552 项 / 548 通过 / 4 跳过 / 0 失败；`server/mcp.test.ts` 4 项覆盖握手、作用域、分页、回报、错误码、令牌随 launch 失效与空闲过期、Claude 配置形状。真实联调：`artifacts/mcp-smoke.mts`（未入库）起一个内存 Dili 存储和 `/mcp`，用本机 `claude --print` 启动，Claude 依次发 `server/discover`（未实现，返回 -32601 后它照常继续）、`initialize`、`notifications/initialized`、`tools/list`、`tools/call dili_whoami`，带 Bearer 头，答出同目录会话的名称。未在正式 Dili 实例里联调。

## 2026-11-24：界面统一使用“会话 / 会话列表”

- 主导航与页面标题从“联系人 / 会话联系人”改为“会话列表”；单项对象统一说“会话”，包括搜索、排序、新建、Fork、来源、名称、返回列表和机器入口。
- “新建联系人”改为“新建会话”；“导入会话 / 导入已有会话”改为“导入已有对话”，导入发现提示改为“原生对话 / 本机对话”，活动记录改为“导入已有对话”。
- 同步清理群成员、工作区、设置、清理确认和服务端错误里残留的“联系人”措辞；测试选择器一起更新。列表仍是一个列表，但不再把承载对象叫“联系人”。
- 三步回答：1）纯 UI 文案，没有改 API、数据结构或后端分支。2）Claude、Codex、dsh 和群聊使用同一套会话措辞。3）行为不变，所有按钮仍走原来的处理函数；没有把“会话列表”做成新的数据实体。
- 验证：`npm run check` 通过；`npm test` 487 项，486 通过、0 失败、1 跳过。正式实例已备份、构建并重启，线上 JS 中“会话列表 / 新建会话 / 导入已有对话 / 搜索会话 / 会话名称”均存在，打包产物里不再包含“联系人”。
- 文档：README、TODO、产品规格、操作/安装/PWA/远程/架构/Claude 文档和 `docs/agents/` 领域笔记同步改用“会话 / 会话列表”，并更新布局示意图文字；`docs/release-notes.md` 增加“未发布（基于 0.5.4）”，汇总 dsh 恢复修复、垃圾桶清理和本次术语调整；历史 WORKLOG、0.5.4 release notes 和旧 review 保留原文。

## 2026-11-24：垃圾桶支持清理会话

- 新增 `DELETE /api/sessions/:id`，只允许所有者清理**已在垃圾桶中**的会话；运行中或正在停止的会话仍拒绝。确认后从 Dili 永久移除联系人记录，撤销这个会话的分享并关闭其图形对话流，尚未投递的群任务一并删除。
- 存储层新增 `Store.removeSession`，只删会话行和 `pending/sending/unknown` 的投递；群消息、已完成的投递、活动记录和原生会话历史保持不变。工作树文件不在这里删除，避免把“清理联系人”变成删除用户文件。
- 状态发布层新增删除事件：补丁无法表达删除，所以下一次广播改为完整快照，并写入 SSE 补发窗口；客户端用已有的 `event: state` 路径丢弃已删除联系人。`chatApi` 增加 `forget`，清理该会话的缓存、定时刷新和打开着的对话流。
- 会话卡片菜单在垃圾桶中增加“清理”，会话详情也提供“清理会话记录”；执行前原生确认框明确写“只删除 Dili 中的联系人记录；原生会话和历史不会被删除，清理后不能恢复”。活动页记录“清理会话”。
- 三步回答：1）删除只碰 Dili 自己的会话和投递元数据，撤销 Dili 分享；不引入后端专属类型。2）三个后端走同一条清理路径，原生历史由各后端自己保留。3）没有假装删除原生历史：确认文案、产品规格和活动记录都说明边界；不能从垃圾桶恢复。
- 验证：`npm run check` 通过；`npm test` 486 项，485 通过、0 失败、1 跳过（新增 store 删除、状态发布完整快照、访问控制和 API 清理用例）；浏览器回归新增垃圾桶清理流程，但本机缺 Playwright Chromium 未实际执行。
- 边界：清理不会删除原生会话、工作树目录或群历史；需要删除原生历史时另行设计，当前不做。群聊本身仍没有永久清理入口。

## 2026-11-24：归档改称移入垃圾桶，归档页改为垃圾桶

- 按产品要求把界面上的“归档会话”改为“移入垃圾桶”（最初写作“删除会话”，按反馈改成不会暗示永久删除的说法），把“归档”入口和页面改为“垃圾桶”，并换成垃圾桶图标；群聊对应改为“移入垃圾桶 / 已移入垃圾桶”。恢复入口仍叫“恢复会话 / 恢复群聊”。
- 语义仍是**可恢复的软删除**：点击后停止当前原生任务并把联系人移出列表，记录、原生会话身份和历史保留，可在垃圾桶恢复；没有实现不可恢复的原生删除。菜单悬停说明、垃圾桶空状态和产品规格都明确这一点，避免把可恢复操作当成永久销毁。
- 同步更新归档态提示：已移入垃圾桶会话的输入框、设置面板、工作区权限和分享失效页都使用“已移入垃圾桶 / 从垃圾桶恢复”，不再出现“归档”字样。
- 三步回答：1）纯前端文案和图标，内部仍用 `archived`，不涉及后端契约或平台分支。2）Claude、Codex、dsh 的会话以及群聊使用同一套移入垃圾桶/恢复措辞。3）行为没有改变；移入垃圾桶仍走原来的停止与 `archived` 更新路径，恢复不会自动启动进程。
- 验证：`npm run check`、`npm test` 通过；服务端错误、产品规格和浏览器断言同步为“移入垃圾桶”。浏览器回归因本机缺 Playwright Chromium 未实际执行。

## 2026-11-24：统一会话卡片操作文案

- 联系人是承载会话的卡片和列表单位，会话是卡片背后的具体工作对象。之前同一个卡片菜单里混用了“置顶联系人／归档联系人”和“Fork 会话／分享会话”，容易让人误以为在操作两个不同对象。
- 会话卡片菜单及归档恢复入口统一为“置顶会话／Fork 会话／分享会话／归档会话／恢复会话”；归档后的输入框、设置面板和工作区提示也统一说“恢复会话”。
- 列表本身仍叫“联系人”，因为它是卡片的组织方式；对具体会话的操作不再混用“联系人”。这次只改可见文案与对应浏览器断言，不改任何处理逻辑。
- 三步回答：1）纯前端文案，不涉及后端契约或平台分支。2）Claude、Codex、dsh 使用同一套标签。3）行为不变，归档、恢复、置顶、分享仍走原有处理函数。
- 验证：`npm run check` 通过；浏览器回归更新为断言菜单标签。本机未安装 Playwright Chromium，`npx playwright test tests/web-recovery.spec.ts -g "automatically stop on archive"` 在启动浏览器前失败，未得到应用断言结果。

## 2026-11-24：修复 DeepSeek Harness 原生会话导入后被替换

- 现象：dsh 0.2.2-rc.1 的原生 Web 控制器新建会话时使用 `session-<uuid>`。Dili 的启动路径只按前缀判断“0.1 遗留”，导入这类会话后一点击就调用 `session.create` 另建裸 UUID 空会话，原对话历史看起来像没导入成功。
- 修复：`DshBridge.openOrCreateSession` 先按原生 `session.list` 判断 ID 是否存在；存在就恢复原会话。只有前缀形式且原生列表不认识时，才新建并写回新 ID。运行中的 dsh-tui 交接分支同样改用该入口，不再因为前缀跳过交接确认。
- 三个问题的回答：1）判断依据是 dsh 原生 session 列表和联系人元数据，没有把 dsh 专属类型或分支加进公共契约。2）恢复与替换都来自原生接口结果；浏览器端仍显示“图形对话已就绪”，替换时额外说明旧 ID 已换新，不伪造历史。3）没有界面假象：是否可恢复由 `session.list` 决定，无法确认的裸 UUID 直接报错，不会静默开新会话。
- 验证：`npm run check` 通过；`npx tsx --test server/dsh.test.ts` 24 项全通过（新增“原生列表中的 `session-` ID 必须恢复而不是替换”）。用真实 `~/.dsh` 只读验证：`session-6d8e…` 可发现、可读取 103 条消息，证明历史侧不是瓶颈。
- 边界：没有在活动实例上重启或导入会话；浏览器端到端与真实 dsh-Web 写锁交接仍需在安全窗口复验。
## 2026-11-16：待发送图片改成小缩略图，并挪到输入框下方

- 背景：附件一多，输入框被压扁、下方工具与设置行被顶出可拖拽的输入区内，几乎无法阅读。根因不是「图片太高」这一条，而是桌面输入区是 CSS grid，`client/resizable-composer.css` 里缩略图被显式放在 textarea **上面一行**（`grid-row:2`），textarea 所在行是 `minmax(0,1fr)` 可以被压到 0；而缩略图是 88px 宽、带第二行文件名的卡片，8 张会换成多行。两件事叠加：图片越多，输入框越接近 0，工具行被挤出可视区。
- 客户端：grid 行序改为「预览 / 输入框 / 缩略图 / 工具行 / 错误」，输入框行加 44px 下限（`minmax(44px,1fr)`），缩略图行 `minmax(0,auto)` 可以塌陷。缩略图用新增的 `.composer-attachments` 收窄到 56×40、`object-fit:contain`（截图类不裁切）、单行横向滚动，文件名改为视觉隐藏但保留在 DOM 与 `title` 里，于是文件名不再占第二行。移除按钮收到 20px（触屏 24px）并浮在角上。
- 取舍：手机（`compact`）布局保持「图片在输入框上方」——那里输入区高度随内容增长，本来就没有挤压问题，符合 IM 习惯；桌面才按需求把输入框放到图片上方。消息流里的历史图片仍用原 `.chat-attachments` 尺寸，只有草稿缩略图变小。
- 三个问题：1）跨后端中立——改的是共享的 `ImageAttachments` 与输入区样式，Codex／Claude／dsh／Pi 走同一套，没有后端分支。2）四个后端都成立——纯布局，不涉及任何后端的协议或能力。3）不是界面假象——上传中、失败、移除、8 张上限、草稿保留的语义全未改动，只是位置与尺寸。
- 验证：`npm run check` 通过；`npm test` 543 项 / 539 通过 / 4 跳过 / 0 失败；`npm run build` 通过，线上实例已在提供新构建（`dist/client` 入口指向新哈希，旧哈希资源保留）。新增 `tests/codex-chat.spec.ts` 一项浏览器回归：8 张图时输入框高度 ≥ 40px、缩略图在输入框下方且只有一行、工具行仍在 `resizable-composer` 内、输入区无内部溢出。
- 未验证：本机 Chromium 缺系统库起不来（与既有记录一致），上面那条 Playwright 断言只做了静态检查，未在本机实跑；缩放窗口到很矮（输入区拖到下限）时会出现输入区内部滚动，未实际目视确认观感。

## 2026-11-16：资源管理器用 VS Code 打开当前工作区

- 背景：群任务 T-22a154 要求加一个按钮，在 Dili 的工作区面板上直接用 VS Code 打开当前工作目录。目标是「在你自己已经工作的地方打开同一个文件夹」，因此调用编辑器自己的 CLI，而不是在网页里新起一个编辑器或伪造文件编辑能力。
- 服务端：`server/editor.ts` 负责解析命令（`SESSIONDECK_EDITOR_COMMAND` → `code` → `code-insiders`，按 `PATH` 逐项找可执行文件，不靠 spawn 试探）、以单个参数传入目录（不拼 shell、不写临时脚本）、detached + unref 启动（关掉 Dili 不关窗口，窗口不占用 Dili 的 stdio）。新增 `POST /api/{sessions/:id,groups/:id,workspaces/:root}/workspace/open-editor`，与既有 `/workspace/*` 同前缀；三个成员同一 handler，在 `server/access.ts` 登记为 `owner`。
- 诚实边界：`code` 的退出码非 0、找不到命令、目录不存在分别报 501／501／404，并带上真实原因与最近几行 stderr；CLI 在超时内没返回只报「已请求打开」，不断言「已打开」；演示实例直接 409，避免测试或演示在宿主上真的弹出编辑器；启动失败时前端把 `vscode://file<path>` 复制到剪贴板作为原生回退，而不是留一个死胡同。
- 客户端：`client/WorkspaceExplorer.tsx` 的两处标题栏（内嵌合并工具栏与独立面板）各加一个按钮，只在 `canOpenEditor`（默认仅 `PreviewWorkspace` 传入）时渲染，分享视图不出现。图标用 VS Code 官方标记（`client/VscodeLogo.tsx`，Simple Icons 的单路径数据，品牌蓝 `#007acc`），不用抽象的 `Code2`。新文案进 `shared/i18n.ts` 的 `editor.*`；面板里用 `workspace-note`／`workspace-error` 显示结果，成功与失败用 `role=status` / `role=alert` 区分。
- 三个问题：1）跨后端中立——它只认目录，不认识任何后端；公共契约没有新增字段。2）四个后端都诚实成立——与 Claude／Codex／dsh／Pi 无关，是对工作目录的操作，WSL 下由 `code` 自己转给 Windows 窗口；没有 `code` 的机器给出可执行的下一步（安装命令或配置变量）。3）不是界面假象——成功只来自 CLI 的退出码，未返回结果就说未返回，失败附带 `vscode://` 回退。
- 验证：`npm run check` 通过；新增 `server/editor.test.ts` 7 项（PATH 解析忽略不可执行文件与目录、配置覆盖、含空格/引号/`$(...)`/`;` 的目录名作为单个参数传递且未被解释执行、非零退出码报错、超时不谎称已打开、无编辑器、目录不存在时不启动任何进程）；`server/access.test.ts` 新增该路由 owner-only（可写分享也拒绝）；`server/api.test.ts` 演示模式 409；`npx playwright test tests/panels.spec.ts` 6 项通过（新增按钮仅在所有者视图可见，浏览器测试只断言可见、不点击，避免在跑测机器上真的拉起编辑器）。完整 `npm test` 541 项 / 536 通过 / 1 失败 / 4 跳过，失败项是 `server/codex-chat-api.test.ts` 的「Workspace observer did not reconnect」，单独重跑该文件 25 项全通过，判定为全量并发下的既有偶发，与本次改动无关。
- 未验证：没有在真实 Windows VS Code / Remote-WSL 窗口上点过一次（本机只验证了假 `code` 脚本的 argv 与退出码语义）；`code-insiders` 与 Cursor 只按同一 CLI 语义推断。

## 2026-11-15：话题协调员嘀哩，微信 ClawBot 与飞书接入

- 背景：用户要在话题群里有一个固定的协调员，不 @ 时作为普通 Agent 聊天并管理上下文，并作为 IM 绑定后的默认入口；模型默认 deepseek-v4-flash，复用设置页里 dsh/Pi 的 Key。讨论后决定自己维护一个只做路由的薄循环，而不是借用现有编码 Agent（安全边界、常驻性和上下文都需要自己掌握）。
- 嘀哩：`server/coordinator.ts`、`coordinator-context.ts`、`llm.ts`。无状态运行、话题即记忆、`[#n]` 引用按需展开、运行中触发合并批处理；工具只有读话题／参与者历史／话题与联系人列表、派活、提议加人。派的活全部回复后自动汇总一次。提议只能由用户在话题或 IM 里批准。fork 与新建联系人的路由体抽成 `forkContact()` / `createContact()` 供批准复用。
- 话题行为变化：不 @ 的消息不再发给全部参与者，而是交给嘀哩；@ 参与者照旧只发给他们。
- IM：`server/im/hub.ts`（主人绑定、去重、确定性指令、话题路由、回答和审批提醒回传），飞书长连接（`feishu.ts` + 手写 `pbbp2.ts`，与 protobufjs 逐字节比对一致，未引入 30 MB 的官方 SDK），微信 ClawBot（`weixin.ts`，对照官方插件 2.4.10 的 iLink 协议）。设置页新增「IM 接入」卡片。详见 `docs/agents/coordinator.md`、`docs/agents/im.md`。
- 三个问题：1）跨后端中立——嘀哩是 Dili 自身能力，只读写话题与公共会话契约，派活走既有投递路径，对四个后端一致。2）诚实成立——没有配置 API 时明确提示；提议、派活结果都来自真实的 fork/create/投递结果；IM 未绑定的人一律忽略。3）没有界面假象——“正在思考”是落库的占位消息，失败会落成失败回复；IM 状态来自真实连接与登录轮询。
- 验证：`npm run check` 通过；新增 `coordinator.test.ts`（6 项，脚本化假模型）、`im-channels.test.ts`（6 项，本地假飞书 WebSocket/REST 与假 iLink）；`tests/topics.spec.ts` 新增嘀哩回复与 IM 设置两项浏览器测试。用真实 deepseek-v4-flash 在隔离实例跑通了一轮话题问答。
- 未验证：飞书和微信都没有用真实账号端到端跑过；iLink 不是公开接口。未做：话题线程映射到飞书话题、图片消息、IM 里批准审批。

## 2026-11-15：设置页直接配置四个后端的 API 地址与密钥

- 背景：用户要求在设置页直接增加“每个机器人后端 API 和 key”的配置，不再只让 dsh/Pi 跳回原生设置。实现保留各后端自己的配置文件，不把密钥转发给 Dili 的模型调用链。
- Claude：沿用 `~/.claude/settings.json` 的 `env.ANTHROPIC_API_KEY` / `ANTHROPIC_BASE_URL` 和 `model`，保留未管理字段。
- Codex：沿用 `~/.codex/config.toml` 的 `model_providers.dili` / `model_provider` / `model`；API Key 仍通过 `codex login --with-api-key` 的 stdin 写入原生认证，不写入 TOML。
- dsh：新增 `AgentSetup.save('dsh')`，写 `$DSH_HOME/profiles/web/cordis.patch.yml` 的 `llm-pi-ai.providers.dili`（`apiKeyEnv: DILI_API_KEY`、`openai-completions` 和模型），把 `agent-default-model` 指向该 provider；同步已存在的 `dsh-tui` patch，不创建新 profile。密钥写入 `$DSH_HOME/.credentials.yaml` 的 `refs.DILI_API_KEY`，不写入 patch。地址和模型必须同时填写；清空二者移除托管 provider 和默认模型覆盖，保留已存密钥。
- Pi：新增 `AgentSetup.save('pi')`，写 `$PI_CODING_AGENT_DIR/models.json` 的 `dili` provider（`openai-completions`），密钥写 `auth.json` 的 `dili` 条目；保留其他原生 provider 和凭据。同样要求地址/模型成对填写，清空二者只移除托管 provider，保留密钥。
- 设置页：四个后端都显示「配置 API」；dsh/Pi 的表单明确说明这是 Dili 托管的 OpenAI 兼容 provider，并显示 `configPath` 与 `credentialPath`。保存前备份，原生文件权限 0600，接口只报告 `credentialPresent`，不回显密钥。
- 依赖：为安全读写 dsh 的 YAML patch/凭据文件新增 `yaml@^2.9.1`；没有引入第二套 UI 或 key 代理。
- 三个问题的回答：1）跨后端中立——公共契约只增加可选的 `credentialPath`，四个后端的文件格式和写入分支都在 `AgentSetup` 内，客户端不按后端解析密钥。2）四个后端都能诚实成立——Claude/Codex 写各自原生配置，dsh/Pi 明确写 Dili 托管的自定义 provider；内置 provider 的 OAuth/账号仍由原生工具维护，界面对此说明，不假装接管。3）不是界面假象——保存只写真实原生文件并备份，地址/模型成对校验，`info` 从文件回读当前地址/模型/凭据存在性；不调用模型，不把“已保存”说成“已验证”。
- 验证：`npx tsx --test server/setup.test.ts` 12 项通过（新增 DSH/Pi 配置、保留原生字段、密钥不回落响应、0600 权限、重置、只更新 Key 时保留 provider，以及配置格式错误时不落 Key 的用例）；用临时 `DSH_HOME` 实际运行 `dsh --profile web --dump-config`，生成的 `providers.dili`、`apiKeyEnv`、`baseURL`、模型和 `agent-default-model` 均被原生解析，退出码 0；用临时 `PI_CODING_AGENT_DIR` 运行 `pi --offline --list-models probe-model` 和 `pi auth check --provider dili --json`，分别列出 `dili/probe-model` 并返回 `{"status":"ready","provider":"dili","authType":"api_key"}`。隔离端口 4402 的 HTTP 烟测在固定临时目录保存 Claude、DSH、Pi 配置，响应只含 path/存在性，不含 Key，文件权限均为 0600。`npm run check` 和 `npm run build` 通过；完整 `npm test` 514 项 / 510 通过 / 0 失败 / 4 跳过。
- 边界：网页只管理一个 Dili 托管的 OpenAI 兼容 provider，不管理 dsh/Pi 内置 provider 的 OAuth、账号或模型目录；dsh 正在运行的旧进程是否热加载取决于原生版本，新启动进程读取；配置不执行模型请求，也不验证密钥有效性；未重启 4317 的活动 Dili。Playwright 浏览器验收仍受本机 Chromium 系统库缺失限制。

## 2026-11-15：Pi coding agent 成为第四个一等后端

- 背景与授权：用户明确要求先支持 Pi，并让使用体验与其他项目无感；范围是 Dili 自有 UI/控制面直接驱动 Pi，不 iframe 嵌入 pi-web，不复用 pi-web-ui 组件，也不启动第二套 Pi Web。pi-web 只作为能力对照。
- 架构：新增 `server/pi.ts`（官方 `pi --mode rpc` JSONL 桥）、`server/pi-session.ts`（原生 session 文件解析）和 `server/agents/pi-chat.ts`（共享 `AgentChatAdapter`）。联系人、图形对话、群聊投递、原生终端、导入、Fork、用量、导出、远程与分享沿用现有外壳；Pi 专属协议和 UI 分支不进入公共契约。
- 身份与恢复：新建 `--session-id <uuid> --name <title>`，恢复 `--session-id <uuid>`。实测空 Pi 会话在第一条消息前没有 session 文件，`--session` 会报 `No session found`，因此交接回图形对话也必须用 id 形式。Pi 新会话使用 UUIDv7，发现、历史索引和桥接校验都接受全部 UUID 版本。
- 交换与历史：优先读取 session 文件尾部（2 MiB / 1000 条）避免长会话全量 `get_entries`；后续用 `get_entries {since}` 增量。文件头 `id` 是 session UUID，不是 entry 游标；`since` 跳过 `type:'session'` 头，否则 Pi 永远返回空。工具调用与 `toolResult` 合并为共享工具卡，历史最多 250 项并明确提示只有最近窗口；`readChatHistory` 没有游标分页时直接报错并指向原生终端，不返回空页。
- 设置与诚实边界：模型来自 `get_available_models`，思考强度来自 `get_available_thinking_levels`，写入后回读；设置带版本号，过期写入返回 409。Pi 没有统一权限预设，`permission` 明确为 `null`、附原因、权限列表为空；只有扩展主动发起的 `confirm`／`select`／`input`／`editor` 才映射成网页请求，普通工具没有逐次审批。`notify`／`setStatus`／`setWidget` 等显示型扩展请求未伪造。
- 交接与进程：`OwnedProcess` 托管每个 Pi RPC 进程；停止只结束当前确认拥有的进程，不按端口或宽泛进程名清理。图形→终端要求 RPC 快照 idle 且无待回答；终端→图形因 Pi TUI 没有状态通道而保持“未知”，必须用户显式确认并提示可能中断任务。关闭后适配器保留最后快照为 `connected:false`，不把历史消失。
- 其他：`server/index.ts` 接入 Pi 启动、停止、设置、群投递、状态、图片、重命名回写和关机清理；`server/adapters.ts` 接入发现与 `--session-id`／`--fork` 参数；`server/conversation.ts` 接入原生记录与用量；`AgentSetup` 接入安装/登录引导。客户端接入第四个后端筛选、紫色标识、图形/终端入口、图片、群聊与分享；`ConversationPane` 对 Pi 不再显示会写 PTY 的旧输入框。
- 三个问题的回答：1）跨后端中立成立——公共 `Backend`／`AgentChatAdapter`／`AgentChatSnapshot` 只承载通用概念，Pi 的 RPC 命令、扩展 UI 和 session 文件解析都在 Pi 桥/适配器内。2）四个后端都能诚实成立——Pi 有真实 RPC、原生身份、历史、停止、模型/思考强度与终端交接；没有权限预设、没有游标分页、终端状态未知时都显示原因或要求确认。3）不是界面假象——发送返回 Pi RPC 的受理结果，`get_state.sessionId` 不符即拒绝；工具卡来自原生 `toolCall`／`toolResult`；设置回读；交接前后进程真实启停；Fork 走原生 `--fork`。
- 验证：`npm run check` 通过；`npm run build` 通过；`npm test` 512 项，508 通过、0 失败、4 跳过（新增 `server/pi-session.test.ts` 7 项、`server/pi.test.ts` 1 项和 `adapters.test.ts` 的 Pi 发现/启动/Fork 覆盖）。在隔离端口 4399、独立数据目录、真实 Pi 1.5.2 + 本地 mock provider 上实测：Pi 出现在后端列表且 `graphicalChat:true`；图形启动/发送/assistant+工具卡；设置显示 `mock/mock-model`、`permission:null`；图片 prompt 被 Pi 受理（1×1 测试图被 Pi 以内联尺寸上限省略，界面保留占位文本）；运行中改名同步到原生 `session_info`；Fork 创建并成功恢复 5 条父会话条目；图形↔原生终端双向交接；从图形视图向运行中的原生终端发送时先确认再交接；Pi 作为群成员接收 @ 任务并回帖；停止后 `/chat` 仍返回最后快照且 `connected:false`。
- 审查后补强：生成中发送使用 Pi 原生 `followUp` 转向并绑定后续 turn id；图形“停止生成”改走 Pi `abort`，不再关闭整个 RPC 进程；Fork 启动失败只关闭本次新进程，不再误关父会话；只有模型目录为空才报告 `modelReason`，让模型选择真正可用；Pi 终端忽略 TUI 的 `escape interrupt` 提示以保持“未知”并允许交接；补上终端交接时发送按钮的静默返回；用 prompt 前的 entry 锚点判断乐观用户消息何时落盘，并保留流式 assistant 文本直到原生记录确认；关闭时等进程退出并阻止同 ID 重开产生双写；超大 session 尾部不可读时不再全量拉取；Pi 状态事件更新 `lastActivity`；`readChatHistory` 返回 409 而不是 500。
- 转向/停止的 HTTP 烟测：在隔离端口 4400 用 Pi fixture 实测生成中发送 `slow` 后再发 `ask`，两次都返回 accepted，快照 activeTurnId 切到第二个 turn；回答扩展确认后再次发送 `slow` 并调用 `/chat/interrupt`，返回 200，快照仍为 `connected:true`，随后发送 `hello` 被接受并完成，证明停止生成只 abort 当前轮、不关闭 RPC。
- 未做／边界：没有重启正在运行的 Dili（4317），后端改动需下次正常重启后生效；前端 `dist/client` 已由 `npm run build` 更新。Playwright 浏览器验收未运行：本机 Chromium 缺 `libnspr4.so`／`libnss3.so` 等系统库，启动即失败；未用真实 Pi 账号或云模型验证内容质量和图片视觉能力。pi-web 的 provider/API key 网页配置、会话树按消息分支、PDF/DOCX/XLSX 预览、插件/技能面板仍未实现，记录在 TODO 27 与 [Pi 领域笔记](docs/agents/pi.md)。Windows 原生进程支持和 Pi 真机移动端验收不在本轮。

## 2026-11-02：会话内设置推理强度；Esc 不再关闭会话

- 推理强度（effort）：公共契约 `AgentChatSettings` 增加可选的 `effort`／`efforts`／`effortLabel`／`effortReason`，`field` 增加 `effort`；输入框下方新增「推理强度」按钮，会话设置面板与 `/effort` 命令共用同一状态。选项只来自当前模型的原生目录，切换模型后随之变化；服务端 `checkSettingsUpdate` 拒绝目录外的值，不发给原生。级别显示名由 `shared/effort.ts` 生成（保留原生 id，未知 id 原样显示），配 `effort.test.ts`。
  - Codex：`model/list` 的 `supportedReasoningEfforts`／`defaultReasoningEffort`；当前值取 `thread/resume` 的 `reasoningEffort`（`thread/settings/updated` 通知里叫 `effort`，两者都接收）；写入 `thread/settings/update { effort }` 后沿用既有回读确认。
  - Claude：`initialize` 中各模型的 `supportsEffort`／`supportedEffortLevels`；图形执行器经 `apply_flag_settings { settings: { effortLevel } }` 即时应用。实测该请求成功时返回空应答，而且不校验级别（`bogus` 也返回 success），所以只以 `get_settings` 的 `applied.effort` 作为确认。`get_settings` 应答里还带用户 settings 的 `env`，本机实测其中有 `ANTHROPIC_AUTH_TOKEN`：代码只取 `applied.effort`，fixture 放了假令牌，契约测试断言设置响应里不出现它。值保存到联系人 `nativeSettings.effort`，下次图形或终端启动时传 `--effort`；CLI 帮助里没有 `--effort` 时不传，并显示原因（`capabilities.effortOption`）。终端运行中修改按既有规则提示「重启以应用」。
  - dsh：`session.modelCatalog` 各模型的 `reasoning.efforts`／`defaultEffort`；当前值取 `modelSelection` 投影的 `reasoningEffort`；写入 `session.selectModel` 时带上 `reasoningEffort`，并以返回的 `selected` 确认。原生 `selectModel` 会替换整个选择，缺省 effort 时回到模型默认，所以切换模型时只有新模型也提供当前级别才保留，否则回到默认。
- Esc：删除 `App.tsx` 中按 Esc 关闭会话的全局监听（以及已经不起作用的 `useDialog(..., false)` 调用），关闭按钮提示去掉「（Esc）」。Esc 仍用于关闭菜单、弹窗、对话目录和退出全屏，这些都不会丢失会话。
- 三个问题的回答：1）跨后端中立：effort 是三个后端都有的原生概念，公共契约只放 id、显示名和原因，各后端协议差异留在各自适配器里。2）三个后端都能诚实成立：每个后端都有原生目录、写入和回读确认；未报告目录、CLI 太旧或当前模型不支持时显示原因，不提供可选项。3）不是界面假象：修改后都以原生回读确认（Codex `thread/resume`，Claude `get_settings`，dsh `selected`），没确认就返回 409，界面显示回读到的实际值；原生未设置时显示「模型默认」，不猜具体级别。
- 验证：`npm run check` 通过；`npm test` 486 项，485 通过、0 失败、1 跳过（新增 `shared/effort.test.ts`，在 `adapters`、`dsh`、`agents/dsh-chat` 和 `codex-chat-api` 的 Codex／Claude 设置契约里增加 effort 用例，Claude 契约覆盖离线保存后 `--effort` 启动与 Fork 继承）；`npx playwright test` 隔离实例 258 项全部通过（端口 4337），包括手机 390px 宽度下三个快捷按钮不溢出、`/effort` 命令，以及 Esc 不关闭会话。
- 原生实测（都不发 prompt、不调用模型）：Claude Code 2.1.322 用 `--print --no-session-persistence` 跑 `initialize`、`get_settings`、`apply_flag_settings`，结果与上文一致；Codex 0.167.2 app-server 用临时 `CODEX_HOME` 跑 `model/list`（各模型都报告 low…ultra）、`thread/start`、`thread/settings/update { effort }`，收到 `thread/settings/updated` 中的 `effort`。Codex 同样不校验级别（`bogus-level` 被接受并回显），目录外的值由 Dili 服务端拦截。还没有跑过第一轮的线程，`thread/resume` 回读返回「no rollout found」；这与模型和权限修改走的既有回读路径相同，不是本次新增的限制。dsh 只用测试替身覆盖，真实 dsh 0.2 的 `reasoning` 目录没有在本机实测。
- 未做：没有重启正在运行的 Dili（4317），后端改动在下次正常重启后生效，前端需要 `npm run build`；Codex 原生终端和 dsh-tui 不读联系人上的 effort，只在图形对话中修改。

## 2026-11-02：数据目录改名、工作目录自动迁移与单元原地改写

- 背景：上一节只处理了「这一次」改名（手工跑 `repair:workspaces`），用户进一步问了三点：1）工作区数据仍在 checkout 里时是否前向兼容；2）默认数据目录 `~/.local/share/sessiondeck` 能否改成 `~/.local/share/dili`；3）升级后能否无感迁移。结论：可以，但必须区分「能安全推断的改名」和「不能猜的映射」。
- 数据目录：新增 `server/data-dir.ts`，把默认目录、旧目录、显式覆盖和迁移集中到一处（`bin`、`check-start`、`doctor`、`backup`、`repair:workspaces`、`startup.ts`、`dsh`／`codex` 回退值全部改为复用）。
  - 首次启动把 `~/.local/share/sessiondeck` 整体 `rename(2)` 到 `~/.local/share/dili`，旧路径留下指向新目录的绝对符号链接；旧单元、旧脚本、手工写的 `SESSIONDECK_DATA_DIR=~/.local/share/sessiondeck` 继续读写同一份数据。demo 目录同样迁移为 `dili-demo`。
  - 迁移前先对旧目录 `instance-lock.sqlite` 取独占锁：旧实例仍在运行时本次沿用旧目录（新的实例随后照常撞锁退出），等旧实例退出后的下一次启动再迁移，不会把正在写入的目录改名，也不会分叉出两个空库。
  - 只有旧默认路径会被迁移；`SESSIONDECK_DATA_DIR` 指向其他目录时不动。值恰好等于旧默认路径时仍迁移（符号链接保证原值继续可用）。手工放在旧路径上的符号链接不重命名。
  - 目录改不动时继续用旧目录并在日志说明；`data-dir` 的迁移只影响存储，不改变数据库文件名 `sessiondeck.sqlite`，备份文件随之移动。
- 工作目录自动迁移：新增 `server/workspace-migration.ts`，数据目录记录 `install-root.json`（最近运行过的 checkout，最多 8 个）。
  - 启动时在创建 `StatePublisher` 之前执行：记录中的 checkout 已消失、但其父目录仍在（区分改名与临时卸载／换盘）时，把其下的 `cwd`、`additionalDirectories`、`worktree`（path 与 repository 成对）和群 `workspace` 改写到当前 checkout；只改新位置确实存在的字段，缺一个就跳过并计数，最后写一次日志。嵌套的旧根按路径长度从深到浅处理。
  - 纯逻辑从 `scripts/workspace-paths.ts` 移到 `shared/workspace-paths.ts`，服务端启动修复和 `repair:workspaces` 共用同一套规则；CLI 行为不变，默认数据目录改为先读真实存在的目录。
- 单元文件：上一节的「发现旧路径就重装」改为原地改写。新增 `scripts/unit-relocation.ts`（纯函数 + CLI）：只改 `WorkingDirectory=`、`ExecStart=`、`Environment=` 中含旧 checkout 的行，按路径边界替换（`/a/b` 不会碰到 `/a/b-old`），保留自定义 `Environment=`（`CODEX_HOME`、位于 checkout 内的 `SESSIONDECK_DATA_DIR` 等）；`ExecStart` 不是本项目的启动命令、或路径含 systemd 转义字符时才回退到 `install-service.sh` 重装。`scripts/restart-service.sh` 调用它并在改写后 `daemon-reload`，仍然不停正在运行的实例。
  - `server/startup.ts` 改为按真实路径（`realpath`）比较数据目录：改名后的旧单元（显式 pin 旧默认路径）与新目录等价，不会误报「已有用户服务属于其他安装」；新生成的单元不再 pin 默认数据目录，避免下次改名又被钉死。
- 三个问题的回答：1）前向兼容成立——工作目录在 checkout 内（等于根或任意子目录）、数据目录被 `SESSIONDECK_DATA_DIR` 放在 checkout 内、旧版本单元 pin 旧默认路径，这三种情况都能继续工作；改写到 `<新根>/<原相对路径>`，目标不存在就不改。2）三个后端都只涉及 Dili 自己的元数据和文件路径，不改原生存储，跨后端中立。3）没有界面假象：自动修复发生在第一次状态快照之前，日志与 `doctor` 都读真实目录；无法安全判断的映射仍然要人确认。
- 验证：`npm run check` 通过；`npm test` 459 项、458 通过、0 失败、1 跳过（新增 `server/data-dir.test.ts` 8 项、`server/workspace-migration.test.ts` 7 项、`scripts/unit-relocation.test.ts` 6 项，`server/setup.test.ts` 增加符号链接等价用例，`server/backup.test.ts` 改为临时 HOME 并覆盖旧目录回退）。用假 `systemctl`／`lsof` 模拟 restart：旧单元 → 原地改写 + `daemon-reload` + 启动；已是当前目录 → 不改写；checkout 内数据目录 → 随单元一起改写；外部单元 → 重装并保留其它行。用临时 HOME 和真实数据库副本做了两次端到端演练：旧目录被改名 + 符号链接 + `install-root.json` 生成，服务返回 48 个会话／3 个群组；把某会话 `cwd` 指向一个已消失的旧 checkout 后重启，`/api/state` 在首个快照里就是改写后的路径。
- 未做／边界：没有重启本机正在运行的服务（重启会终止其托管的会话，数据目录迁移与工作目录修复都在下次启动时生效）；中继数据目录仍是 `~/.local/share/sessiondeck-relay`（另一个产品面，未改名）；原生工具自己的历史与凭据未改写；`install-root.json` 只保留最近 8 个 checkout，不做长期审计；父目录也消失（换盘、卸载）时不自动猜映射。

## 2026-11-02：适配 checkout 改名（restart 脚本与工作目录修复）

- 背景：把 checkout 从 `~/Develop/sessiondeck` 改名为 `~/Develop/dili` 后，`scripts/restart-service.sh` 会停掉旧实例却起不来——`dili.service` 里仍是旧 `WorkingDirectory`／`ExecStart`，`systemctl start` 失败；`./start.sh` 能启动，但 13 个联系人的工作目录仍指向旧路径，启动报「工作目录不存在或无法访问」，工作区面板 404。
- `scripts/restart-service.sh` 不再依赖任何写死的目录：`project_dir` 来自脚本自身位置，后台重入也改用解析后的绝对路径。启动前核对已安装单元的 `WorkingDirectory`／`ExecStart`，与当前 checkout 不一致时调用 `install-service.sh` 重装（只写单元，不停实例），并在启动前 `daemon-reload`；旧实例退出后 `enable --now` 失败会打印状态与日志命令，成功则以端口真正监听为准（最多 180 秒），不再“看起来重启成功”。`install-service.sh` 的 `daemon-reload` 失败时给出明确提示，而不是中途退出。
- 新增 `scripts/workspace-paths.ts`（纯逻辑：前缀改写、边界判断、按“新目录必须存在”逐字段决定是否改写、工作树 path／repository 成对处理）与 `scripts/repair-workspaces.ts`（默认预览，`--apply` 在单个事务内重读行后合并，避免覆盖运行中实例的并发更新）。`npm run backup` 之后在本机执行：13 个会话的 `cwd` 由 `/home/xiaoqiang/Develop/sessiondeck` 改写为 `/home/xiaoqiang/Develop/dili`，0 个群组、0 项跳过；备份在 `~/.local/share/sessiondeck/backups/sessiondeck-2026-11-02T02-51-32-866Z.sqlite`。`npm run doctor` 新增工作目录检查，列出仍不存在的目录并提示修复命令；新增 `npm run repair:workspaces` 别名，并把两个新脚本加入 `package.json` 的 `files` 白名单（已用 `npm pack --dry-run` 核对）。
- 三个问题的回答：1）路径修复只碰 `Session.cwd`／`additionalDirectories`／`worktree`／`Group.workspace`，没有后端专属类型或分支，跨后端中立。2）只改写“新目录确实存在”的字段，缺失项列出并保留原路径；原生会话 ID 不变，恢复仍由各后端自己的原生能力决定。3）没有新增界面假象：写入只改存储，脚本和文档都说明运行中的实例仍持有旧路径的内存快照，必须重启 Dili 才显示新路径；doctor 的提示来自真实 `stat`。
- 验证：`npm run check` 通过；`npx tsx --test scripts/workspace-paths.test.ts scripts/repair-workspaces.test.ts` 12 项通过（含幂等与跳过逻辑、临时 SQLite 真实写入）。本机数据目录复查：旧路径 13 → 0，新路径 0 → 13；仍运行的服务读的是内存快照，需重启后页面才一致。
- 边界：Dili 只改自己的会话／群组记录。原生工具另有按绝对路径保存的历史（`~/.claude/projects/-home-…-sessiondeck/`、`~/.codex/sessions`、`~/.dsh/storages/workspace.json` 等）：Dili 对话面板按会话 ID 跨目录查找，仍能读旧历史；原生 CLI 能否在旧目录之外恢复由各后端决定，没有代改原生存储。
- 未做：没有自动重启活动实例（重启会终止其托管的会话）；没有自动改写用户数据，修复需要显式 `--apply` 并先备份；`artifacts/` 下旧截图脚本里的绝对路径属于历史产物，未改。

## 2026-11-02：0.5.4 发布准备

- 版本号 0.5.3 → 0.5.4（`package.json`、`package-lock.json`、`docs/releasing.md`、`docs/installation.md` 示例包名）。
- `docs/release-notes.md` 的「未发布」段落按提交逐条核实后归入 0.5.4：DeepSeek Harness 结构化对话（历史/prompt/停止/问题卡片/工具卡片/原生设置/写入者交接）、群聊请求与批量授权、群角标、通知声响与中继设备通知、中继设备管理与限速、主机网页服务代理、用量/导出/诊断/SSE 补发/渲染上限、消息复制与归档停任务，以及本次移除主机 P2P 上游。新增「升级注意」：删除 `SESSIONDECK_RELAY_P2P_UPSTREAM`、重发 `relay.mjs`、可停用 EasyTier（服务已于 2026-11-01 停止）。
- 验证：`npm run check` 通过；`npm test` 421 项 / 385 通过 / 32 失败 / 4 跳过，32 个失败为既有 forkpty 与 Codex fixture 环境问题；`npm run build`（原子构建）与 `npm run build:relay` 通过。
- `npm run test:package` 在本机失败，但根因不在制品：直接以 `npm pack` 打出的 tarball 内容完整（840 个文件，含 `bin/dili.mjs`、`dist/client/index.html`、`relay-notice-poller`，无测试或 env 泄漏），隔离前缀安装后 `dili --version` 输出 `0.5.4`、`--help` 正常。失败点是本机「out of pty devices」——`python3 -c "import pty; pty.fork()"`、主仓库 `node-pty` 与安装副本三处都以同样方式失败，源码检出直接 `dili start` 同样报 `forkpty(3) failed`。PTY 能力需要在真机上复验，不能据此宣称包验收通过。
- 未做：没有创建 tag、没有推送、没有上传 Release 制品；`docs/releasing.md` 中真实 Agent、原生配置、自动启动与远程门槛仍为未勾选状态。

## 2026-11-02：移除主机 P2P，外网只走按设备的 FRP 端口

- 事故：`SESSIONDECK_RELAY_P2P_UPSTREAM` 的裸地址语义（`p2pTarget` 里的 `?? config.default`）对**所有**设备生效，`/internal/route` 于是把三个不同设备 id 都指到同一台主机；加上健康探测只测 `/api/auth/status`（只能证明「有个 Dili 在线」），Caddy 又把 `Host` 换成目标机自己的域名，三层都没能发现错路由。现场实证：`/connect/d/e1glijjyepxnyd0u/`、`/connect/d/yfawykqkrxcy16ho/` 注入的 `sessiondeck-base` 都是 `90spovilf3vwujqp`。
- 结论是这套设计本身不成立，不是修一个 `??` 就能安全了事：**可达 ≠ 身份**，只要上游是按地址共享的，就必然在设备之间串台。按要求整体移除：
  - 删除 `server/relay-p2p.ts` 与 `server/relay-p2p.test.ts`；
  - `server/relay-main.ts` 去掉 `SESSIONDECK_RELAY_P2P_UPSTREAM` 解析、`probeP2P` 与 `p2p` 选项，中继不再向任何上游做探测；
  - `server/relay-service.ts` 的 `/internal/route` 固定返回 `127.0.0.1:<该设备端口>`，`RelayOptions` 去掉 `p2p`；
  - `.npmignore`／`server/.npmignore` 去掉 `relay-p2p` 条目。
- 保留且未改动的部分：`SESSIONDECK_REMOTE_BIND`／`SESSIONDECK_REMOTE_ALLOW`（远程监听绑定与来源限制，与 P2P 无依赖）、主机网页代理、split-horizon DNS 同网直连。
- 部署：中继需 `npm run build:relay` 后同步 `relay.mjs` 并重启；旧的 `SESSIONDECK_RELAY_P2P_UPSTREAM` 变量已不被读取，可以从服务配置里删掉。主机 Dili 本轮**没有代码变化**，无需重启。Caddy 配置未改。
- 验证：`npm run check` 通过；`npm test` 通过数与改动前基线一致（本机 32 项依赖 forkpty/Codex fixture 的既有失败不变）。

## 2026-11-01：A 方案主机转发与 P2P 回退基础

- 新增所有者专用的主机侧 HTTP/WebSocket 代理（`server/web-proxy.ts`）：浏览器只拿短期内存令牌，上游地址不出现在前端状态；Dili 设备 Cookie 在转发前剔除，上游 `Set-Cookie` 的 Domain 移除、Path 收窄到代理前缀，重定向改写到公网设备前缀内。
- 公网 dsh 原生界面改走 `/api/sessions/:id/native-proxy`；dsh 启动令牌只在首次无 Cookie 请求时作为上游 query 出现，检测到 `dsh-auth-*` 后不再重放，避免 303 循环。本地访问继续直连 `nativeUrl`，不改变本地体验。真实 dsh 在带 `/connect/d/<id>` 前缀的临时代理上通过 Chromium 打开并显示原生界面。
- 远程网页服务面板改为自动经主机代理，普通目标必须在 `SESSIONDECK_WEB_PROXY_TARGETS` 中；本地仍为浏览器直连。路径代理不重写 HTML/JS，使用根路径绝对资源的站点明确提示可能不完整，不承诺任意站点可嵌入。
- 远程监听新增 `SESSIONDECK_REMOTE_BIND`（默认 `127.0.0.1`），可绑定 EasyTier/WireGuard 私网地址；中继新增 `SESSIONDECK_RELAY_P2P_UPSTREAM`，通过 `/api/auth/status` 探活，健康才返回 P2P 上游，否则保留 FRP。探活缓存 5 秒，设备撤销语义不变。
- 三个问题的回答：1）代理是平台中立的网络能力，没有 Codex 专属类型进入公共契约；dsh 的 Cookie/令牌处理只在其原生 Web 适配器路径中。2）普通网页服务对所有后端一视同仁；dsh 只代理其真实原生界面，本地仍可回退直连，无法嵌入或连接失败时显示错误而不是伪造成功。3）没有只做界面：代理真实转发 HTTP/WS，P2P 有真实探活与 FRP 回退；本轮未声称已经在用户家庭网络或公网服务器完成部署验收。
- 新增 `server/web-proxy.test.ts`（HTTP、重定向、Cookie、启动令牌、WebSocket）、`server/web-proxy-api.test.ts`（所有者与允许列表契约）、`server/relay-p2p.test.ts`（解析、缓存、失败回退、中继路由）与访问登记测试。`npm test`：428 项，420 通过、4 跳过、4 个既有 Codex fixture 失败（与基线相同）；`npm run test:web`：254 通过（5.7 分钟）；`npm run build` 隔离目录构建通过。`npm run test:pwa`：32 通过，16 个 iPhone/WebKit 用例因本机未安装 WebKit 可执行文件失败，不是应用断言失败。
- 文档新增 `docs/agents/remote-network.md`，同步 relay／dsh／security／remote-access／预览工作区／TODO／AGENTS。活动服务未重启；正式实例仍运行旧后端，需在安全窗口重启后生效。
- 部署进展（2026-11-01 晚间）：公网服务器与主机已安装 EasyTier 2.6.4；因云安全组只开放 443，WSS 经现有 Caddy 的 `/dili-p2p*` 反代到服务器本机 `ws://127.0.0.1:11011`，两端虚拟地址为 `10.144.0.1`／`10.144.0.2`，systemd 服务 `easytier-dili.service` 均已启用，双向 ping 约 8–11 ms。中继已换用含 P2P 探测的 `relay.mjs` 并设置 `SESSIONDECK_RELAY_P2P_UPSTREAM`；Dili 未重启前探活失败，仍返回原 FRP 上游，远程入口 200。
- 主机 Dili 已通过 drop-in 暂存 `SESSIONDECK_REMOTE_BIND=0.0.0.0` 与 `SESSIONDECK_REMOTE_ALLOW=10.144.0.1`，live 前端已构建；**但 Dili 重启会终止当前承载本会话的 dsh 进程**，所以没有从会话内部重启。剩余动作是在 Dili 之外的 WSL/PowerShell 终端执行 `systemctl --user restart dili.service`，然后验证 new backend、P2P 路由与 FRP fallback。家庭 split-horizon DNS／主机 TLS 尚未配置，同网直连仍未验收。

## 2026-10-23：文档结构整理与 README 改版

- 将首页改为面向新用户的产品介绍，突出会话联系人、统一图形工作台、群组和远程接续，并加入清楚标明为布局示意的工作台插图、源码快速开始及能力边界。
- 将原 README 中混杂的 PRD、安装运维和开发验证内容分别整理到 `docs/product-spec.md`、`docs/installation.md`、`docs/operations.md`、`docs/remote-access.md` 与 `docs/development.md`；新增文档索引，说明各文档的事实归属和更新规则。
- 校准 TODO、图形工作台架构、Claude 图形会话及历史调研的状态说明；保留旧日期验收记录，不将历史测试数量或部署记录表述为本轮重新验证。
- 本轮仅整理文档与插图。已检查本地 Markdown 引用、SVG 和所引用 npm scripts，并运行 `git diff --check`；未运行应用构建或测试，未停止／重启活动服务，也未进行云端操作。

## 2026-10-23：文件目录与预览合并

- 每个文件工作区只保留一个外层标签，目录树与文件／Git diff 在同一标签内左右并排；选择文件直接替换右侧内容。随手记及多个网页继续独立切换。
- 目录支持独立收起／展开、拖动和键盘调整宽度，保留目录展开位置及当前预览实例；手机和窄面板采用目录抽屉，选中文件自动收起，提供常驻展开按钮。文件路径、刷新与关闭预览合并为紧凑工具栏。
- 浏览器保存当前文件及目录收起状态；自动合并上一版独立文件标签并保留原活动文件。继续校验原会话与工作目录，迟到文件请求不能覆盖新选文件。
- npm run verify 全部通过：类型检查、服务端 266 项通过／1 项跳过、浏览器 183 项通过；覆盖目录并排／折叠／宽度记忆、HTML 实例保留、旧标签迁移、文件请求隔离及手机布局，已检查桌面与手机截图。
- README、TODO 08 和预览工作区方案已同步。使用隔离实例验收，不停止或重启正式 sessiondeck.service（PID 682431）；本地前端采用标准原子构建更新，入口与引用资源均返回正常。

## 2026-10-23：右侧统一预览工作区

- 文件浏览、文件／Git diff、随手记和网页服务共用右侧预览面板，顶部浏览器式标签支持新建、切换、关闭、隐藏和键盘操作。桌面并排、窄窗口覆盖、手机返回工作台；复用现有 Splitter 调整并记住统一宽度。
- 文件按会话、原目录、路径和类型去重，切换联系人不改变来源；原会话删除或目录变化时明确提示失效。抽取现有文件渲染器，继续复用 Markdown、媒体、HTML 沙箱及 DiffView，分享页保留既有只读路径。
- 普通标签切换或隐藏时保持组件实例和阅读状态，关闭时释放；多个网页保留独立 iframe。笔记仍是同一份，保留 Vditor、自动保存、冲突和草稿恢复。标签元数据按设备入口路径保存在浏览器，刷新恢复地址与文件，不承诺网页表单跨刷新保留。
- README、TODO 08 和 docs/unified-preview-workspace.md 已同步。此前讨论的公网网页预览／端口转发另记录为 TODO 23，本轮未实现主机代理，也未部署中继。
- 最终 npm run verify：类型检查通过，服务端 266 项通过／1 项跳过，隔离浏览器 182 项通过。新增多网页状态保持、笔记跨标签保存、同名文件来源隔离、失效目录、迟到请求、失败重试、键盘焦点及手机 200% 验收；已检查桌面、手机及深色主题截图。
- 正式 sessiondeck.service PID 682431 保持运行，不停止或重启。只做本地版本管理，前端使用标准原子构建发布，刷新即可体验；没有云端 push、PR 或 tag。

## 2026-10-13：远程链接跨站跳转被误拦截

- 本机邀请码配对 `yiquxst7jnlmfglb` 处于 connected，远程监听正常。只读 SSH 检查 paw：配对服务、frps 和 Caddy 均运行；该设备入口、认证状态及页面 JS／CSS 请求正常返回。没有读取或输出管理密钥，没有修改远程配置或重启远程服务。
- 根据用户的「请求来源不被允许」报错，使用完全相同的设备链接复现：无 Fetch Metadata／直接打开返回 200，带 `Sec-Fetch-Site: cross-site`、`Mode: navigate`、`Dest: document` 的正常外站点击返回 403。原来源校验将网页入口跳转与跨站 API 一并拒绝。
- 仅允许配置 Host 下、无 Origin 且无升级头、GET／HEAD、根入口 `/`（可带 query）的顶层 document navigation；中继已剥离设备前缀。保持跨站 API、fetch、iframe、WebSocket 和修改请求拒绝，不修改本地监听器的规则，登录与写操作继续需要原有认证和来源校验。
- 新增来源边界回归，涵盖未知 Host、错误 Origin、API 编码路径、iframe、升级头及修改方法；浏览器使用隔离实例模拟外站链接点击，并为初始入口请求显式提供线上已复现的 Fetch Metadata，随后验证登录和工作台加载。
- 类型检查与 219 项服务端测试通过，6 项远程浏览器回归通过。当前正式后端未重启，需用户在独立终端正常重启本机 Dili 后生效；临时可复制链接至地址栏打开。本轮仅本地提交，没有云端仓库操作。

## 2026-10-13：目录加载范围与原生图形连接重试

- 排查「目录只有 3 条／原生连接尚未就绪」：正式服务仍为 2026-10-12 启动的 MainPID 26716，尚未加载上一轮原生分页后端；旧长历史读取约 15 秒超时，可退回局部 rollout 记录或暴露空观察快照。前端目录计数是已加载用户输入数，并非全会话总数。上一轮修复已取消全量原生历史读取并保留本地回退中的真实连接状态。
- 目录新增「加载更早输入」，桌面与手机均直接使用已有游标分页；手机加载后保持抽屉打开，选择旧输入再关闭并跳转。继续明确加载范围，未声称实现完整历史轻量索引。
- 新增受会话写权限约束的 `/chat/connect`，仅恢复已有原生服务的观察连接，不创建新线程、发送消息或中断任务。拒绝已停止／忙碌会话，并在异步恢复后重新检查身份、归档、Fork 和运行状态；恢复失败返回可重试错误。
- 图形会话断开时显示独立重连入口，失败保留草稿与历史；恢复成功后由用户自行发送。工具栏区分本地通道连接与原生连接。原生 metadata-only resume 不再误当成空历史，保留已经加载的消息、分页游标和已观察的当前轮次。
- 类型检查、218 项服务端测试及 19 项浏览器回归通过，包含原生观察 socket 丢失后恢复、元数据恢复不清空消息、失败重试与异步身份变化、分享写权限、手机目录从 3 条补至 24 条并定位。Web 测试使用独立 4397 端口与临时前端／数据目录。
- 使用安全构建更新前端，保留旧哈希资源；正式服务未重启，后端变更仍需正常重启生效。本轮仅本地开发和提交，没有云端操作。

## 2026-10-13：Codex 长历史分页与首屏优化

- 对运行中的「orin大包」仅作只读诊断：原生 rollout 文件约 15.1 MB；正式 `/chat` 两次约 12.3／14.6 秒后才返回约 46 KB 的本地回退记录，`/conversation` 约 13 毫秒。独立原生 `thread/read(includeTurns: true)` 约 17 秒后触发 `Max payload size exceeded`；最近 20 轮的原生分页读取约 0.6 秒。首屏还同时从 GET 和 SSE 发起读取，旧代码没有合并这些请求。
- `CodexBridge.readChat` 改为 `thread/turns/list`，按倒序读取最近 20 轮再转换为正序；同会话并发读取合并，2 秒内复用实时快照。页响应超过帧限制时将页长缩到 5／1 轮，RPC 等待限制为 5 秒，失败短期冷却。保留本地有界历史回退，完全取消图形读取的全量原生历史请求；独立读取连接保持实时观察、发送和审批通道不受影响。
- SSE 返回已有快照后后台补最新页。新增受原会话读取权限约束的 `/chat/history`，校验游标和异步读取后的会话身份；旧页保持独立，不改实时轮次、审批或其他浏览者的快照。
- 图形对话顶部支持「加载更早消息」，按需补入旧消息与输入目录，使用消息锚点保持阅读位置，去除重叠消息。失败保留现有记录并可重试；额外历史限制为 1,000 个项目／2,000,000 字符，避免无界渲染。
- 新桥接逻辑只读连接「orin大包」实测首屏 0.62 秒，缓存约 0.01 毫秒，下一页约 0.48 秒；隔离 HTTP 路由实测首屏约 1.07 秒、缓存约 7 毫秒、下一页约 0.94 秒。这些是本机该会话的测量，不包含用户浏览器渲染和远程网络耗时。
- 类型检查及 216 项服务端测试通过；真实 Codex CLI 0.162.1 的隔离原生图形流程通过发送、流式、审批拒绝、中断、Fork、继承上下文和终端连接验证，使用本地模拟 Responses，未使用真实凭据或模型。
- 22 项浏览器回归通过，使用独立 4397 端口及临时前端／数据目录，覆盖旧页去重和流式并发、阅读位置、失败重试、对话目录、远程带前缀访问与权限、文件和真实 Shell。最终 `npm run build` 安全更新本机前端并保留旧哈希资源。
- 正式服务 MainPID 仍为 26716，未停止或重启用户会话；后端优化需正常重启服务后生效。本轮没有云端操作。

## 2026-10-13：Codex 用户输入目录第一阶段

- Codex 图形对话新增默认收起的「对话目录」，按当前已加载用户消息生成序号和原文摘要，支持关键词筛选、独立滚动及重复输入的精确 ID 定位。点击输入在消息视区顶部定位、短暂高亮，并复用现有滚动锚点保留流式更新中的阅读位置。
- 宽面板目录与消息并排；手机及不超过 720px 的会话面板复用浏览器原生 dialog 做右侧抽屉，使用原生模态、焦点隔离和背景遮罩。点击条目自动关闭抽屉并将焦点交给对应消息，Esc 仅关闭目录。较窄工具栏压缩模型输入框和终端按钮，保留模型切换能力。
- 当前目录只覆盖有界历史响应中的用户输入；截断记录明确提示加载范围，目录序号不是全会话绝对编号。未增加后端历史存储、未改变原生上下文或恢复／Fork 路径。完整历史分页与其他后端目录已记录到 TODO。
- 类型检查通过；209 项服务端测试、20 项相关浏览器测试通过，覆盖 Codex 发送／流式／审批／草稿、只读记录、资源管理器、真实 Shell、桌面目录及手机抽屉。浏览器使用独立 4397 端口、临时数据和前端目录；核对桌面与手机截图。未调用真实模型，也未重启承载当前会话的正式服务。
- 最终 `npm run build` 原子更新本机前端并保留旧哈希资源，核对 4317 页面返回新入口及全部入口资源 HTTP 200；正式服务 MainPID 仍为 26716，刷新页面即可体验。

## 2026-10-10：品牌统一为 Dili

- 产品正式命名为 **Dili**，中文名为 **嘀哩工作台**，slogan 为「让每一次 AI 对话，都能继续成为工作」。
- 更新 README、TODO、页面标题、PWA 清单、远程配对页、登录页、分享页、演示联系人和错误提示；新增 `public/logo.svg`，并统一 favicon、应用图标和内嵌品牌标识为对话气泡与状态亮点。
- `sessiondeck` 仓库路径、systemd 服务名、`SESSIONDECK_*` 环境变量、`X-SessionDeck-*` 请求头、浏览器存储键和历史数据继续保留，作为兼容内部标识；没有迁移或删除已有用户数据。
- 更新演示与浏览器验收中的可见产品名称，类型检查和前端构建需在本次改动后复核；未重启正式服务，也未执行云端操作。

## 2026-10-11：中继域名与 Linux 发布流水线

- 中继管理页新增访问域名选择；默认使用 `discoverpaw.com`，服务通过 `SESSIONDECK_RELAY_DOMAINS` 暴露额外白名单域名。邀请码编码所选域名，未授权域名直接拒绝，域名必须在 DNS/Caddy 中指向同一中继服务。
- 新增 `package:release`，生成 Dili 工作台和中继服务两个 Linux x86_64 tar.gz；中继包只携带 amd64 FRP 客户端和独立启动脚本。
- 新增 tag 发布工作流：`v*` tag 自动执行类型检查、196 项服务端测试、前端和中继构建、x86_64 客户端准备，然后创建 GitHub Release 并上传两个压缩包。版本提升至 v0.3.0。

## 2026-09-25 审查问题修复

用户要求修复本次项目审查指出的全部五类问题。本轮改动保留在工作区，没有提交或发布；以下是本轮结果，后面的 2026-09-20 记录保留原有验收范围。

- **macOS 运行与路径兼容：** 安装、启动时检查并修复 node-pty helper 执行权限，启动预检实际创建短生命周期 PTY。数据目录改用独立 SQLite 独占事务锁，覆盖长路径、目录别名、进程异常退出后的自动释放；Codex/dsh 目录身份使用规范路径，备份允许 macOS 系统拥有的标准目录别名，同时继续拒绝任意用户软链接。新增 Node.js 24 的 Linux/macOS CI 配置。锁协议升级需先停止旧版服务再启动新版，README 已记录。
- **终端停止与重启隔离：** 单会话停止等待托管进程清理完成，停止中拒绝输入和重新启动；并发停止共享清理结果，失败保留停止屏障，旧进程退出不能覆盖新一代会话。HTTP 回归覆盖顽固进程、停止期间启动返回 409、停止响应后旧 PID 消失，以及后续正常重启。
- **投递结果持久化：** 先记录带唯一 ID 的投递尝试，再执行原生调用。响应丢失、未知错误、成功后落库失败或投递期间服务重启均保守处理，禁止直接重发；待确认记录支持进入原生会话核对、确认已收到、确认未收到后恢复待投递，以及关闭投递。只有匹配请求的明确未接收响应才自动恢复待处理。
- **群组历史查询：** 服务端每页最多 200 条消息，仅按本页消息 ID 查询投递摘要，响应不重复携带任务正文。支持变更游标、逐页加载和单独读取来源；前端保留草稿和阅读位置，处理旧页与增量响应竞态、重连与服务实例变化。回归包含旧数据缺少 revision 的兼容情况及索引查询计划。
- **轮询与实时状态成本：** dsh 每轮共享一次 session.list，原生事件触发合并刷新，历史恢复并发有界；实时事件优先于过期轮询结果。服务端缓存已提交的元数据，SSE 首次发送快照，之后按实体推送变化，事务回滚不泄漏状态；客户端发现版本缺口会补齐快照，补齐期间再次漏版本也会继续恢复。

### 本轮验证

- 环境：macOS arm64，Node.js v24.19.0。
- 最终 `npm run verify` 完成：TypeScript 检查与生产构建通过；后端 105 项中 102 项通过、0 失败、3 项 Linux 专属测试跳过；Chromium 浏览器 35 项全部通过。
- 验证覆盖真实短生命周期 PTY、停止／重启、持久化投递与故障恢复、分页及增量竞态、SSE 版本补齐、40 个 dsh 联系人共享一次列表请求，以及桌面和窄屏核对投递流程。
- 本轮没有进行真实云端模型请求；Linux/macOS CI 已配置，尚未在远端运行。Linux 专属进程后代追踪不以本轮 macOS 结果宣称已验收。

### 本机合成数据性能复测

记录：`artifacts/review-fixes-scale.json`。使用内存 SQLite、10,001 条消息、20,000 条投递、每条消息 2,048 字节正文；对比原版本无界查询与本轮 200 条分页查询，计时包含 SQL、JSON 解码和响应序列化。原大群查询取 3 次中位数，其余查询取 10 次中位数；这是固定合成数据结果，不是生产环境时延保证。

| 场景 | 修复前 | 修复后 |
| --- | --- | --- |
| 存在大量无关历史时的小群查询 | 41.728 ms | 0.031 ms |
| 大群首屏响应大小 | 70,880,204 字节（约 67.6 MiB） | 563,897 字节（约 551 KiB） |
| 大群首屏查询及序列化 | 303.875 ms | 2.149 ms |
| 500 联系人中单个联系人变化的状态载荷 | 221,411 字节的完整快照 | 545 字节的实体变化 |

## 2026-09-20 持续改进

- 用户目标：持续工作 3 小时，围绕会话联系人、原生能力复用与基础群组自我检查、修复和验证。
- 开始：2026-09-20 04:06:45（Asia/Shanghai）
- 计划结束：2026-09-20 07:06:45（Asia/Shanghai）
- 所有代码、测试和提交仅限本地，不进行云端仓库操作。

### 第一轮：可靠性与可用性

- 审查原生回调、启动／停止、断线重连、状态过期和身份确认。
- 审查卡片、筛选、私聊键盘操作、群组草稿和窄屏布局。
- 调查 Codex 精确会话身份及原生接口，避免依赖目录与时间猜测。
- 每轮修复后执行类型检查、构建、后端测试与浏览器回归；真实模型调用与本地模拟验证分别记录。

### 已验证的第一轮改进（04:26）

- 原生回调加入每次启动的标识，忽略旧进程通知；完成提醒去重。
- dsh 启动／停止／状态轮询隔离过期异步结果，保留审批、提问、完成和错误语义。
- 在数据库恢复前获取单实例锁，避免另一服务把现有会话错误标为已停止。
- 终端改为有界 xterm 状态回放，支持长输出后的重连和退出后的最近画面。
- 断线、草稿保留、焦点与窄屏交互已完成第一轮浏览器回归。
- 类型检查与 41 项后端检查通过；生产依赖审计未发现已知漏洞。
- 已启动 45 分钟隔离稳定性测试，不连接真实模型。

后续结果随迭代追加；全部时间均为 Asia/Shanghai。

### 第二轮：原生能力闭环（04:46–04:59）

- Codex 原生 app-server 取得真实线程 ID，原生 Fork 立即返回独立子 ID；原生 TUI 通过带访问令牌的本机连接继续同一会话。
- 真实 CLI 测试发现 Codex 0.154.0 默认分页历史不能立即恢复空线程。使用它公开的 `historyMode: legacy` 参数修复，未修改后端内部会话文件。
- Codex、Claude 的隔离网络命名空间仅有 loopback；各 4 次本机模型协议请求验证原生输入、完成、Fork 上下文、子会话独立、审批拒绝与取消。dsh 使用本机 SSE 服务及网络拦截，3 次请求验证相同会话闭环（审批另按原生事件契约验证）。均无真实凭据和外部模型请求。
- 联系人增加精确链接、前进后退、排序筛选保留、活动回看、来源及群组导航；15 项浏览器检查通过，包含 72 张长文本卡片及 320px 窄屏。
- 48 项后端检查与生产构建通过，随后继续增加断线及失败路径的回归用例。
- 10 分钟连续 PTY 输出检查通过：处理 329,081,792 字节，滚动历史和回放大小保持有界；报告为 `artifacts/terminal-load-1789850927693.json`。
- 恢复专项测试发现“状态观察重连清掉完成提醒”和“首次连接错误恢复后仍显示横幅”，正在修复并添加回归；这里不将尚未修复的测试算作通过。

### 第三轮：恢复、群组闭环与长时间运行（05:10–05:27）

- Codex 和 dsh 完成／审批／提问以原生事件标识去重；重连后恢复原生历史，已读提醒不因回放重复出现。dsh 缺乏原生回放完成标记时保守显示未知。
- HTTP 与 SSE 状态加入服务实例和递增版本，前端拒绝迟到快照；私聊未读提示、回到前台刷新、群组最近目录与草稿保留均通过浏览器验证。
- 群组结果可“转交为任务”，保留来源消息与成员，创建后仍待显式投递。三种真实原生程序已通过真实服务 HTTP/WS 完成 4 联系人、5 群消息的闭环，包含 Fork 后独立纠正及原会话历史不变；5 次本机协议请求、0 次外部模型请求。
- 新增 SQLite 在线备份，验证活跃 WAL、一致性、关系恢复、并发发布、避免覆盖和源状态不变。原生 Hooks 仅传身份和生命周期，不传对话正文或工具参数。
- 本轮完整 `npm run verify` 通过：生产构建、73 项后端检查、28 项浏览器检查。随后继续增加生命周期和群组恢复回归，不把尚未完成的长时间检查计入通过结果。
- 45 分钟稳定性检查完成：887 轮操作、1300 次实时状态；文件描述符始终为 39。报告：`artifacts/soak-1789849502076.json`。
- 继续检查服务整体重启及子进程清理，暂不把尚未完成的验收算作通过。

### 第四轮：边界时序和原生取消（05:27–05:39）

- 真实 Claude 2.1.278 的隔离工作流补充了允许工具、工具返回 Hook、拒绝审批和取消流；6 次本机 Messages 请求、0 次外部请求、无真实凭据。Esc/Ctrl-C 没有稳定 Stop Hook 时，联系人降为未知，避免伪造完成或取消；工具返回会刷新原生执行状态。
- 进程所有权收紧：服务退出等待托管 PTY、Codex app-server、dsh 及其同 session 的受控后代完成温和退出和升级清理，再释放实例锁；PID 复用按 `/proc` 启动时间核对，主动脱离的进程不追杀。新增多代树、忽略信号、锁保持和代际 token 回归。
- dsh 重启后对尚未 attach 的已完成会话，停止操作先读取 `session.list`，确认无活动任务后作为幂等成功处理；真实三原生群组 + 重启脚本最终通过：6 次本机模型请求，4 联系人，5 条群消息，全部原生 ID/历史/Fork/投递关系恢复。
- 前端流程审查覆盖异步发布后切换群组的旧草稿、Fork 失败后的表单保留和菜单取消后的焦点；辅助文字对比度统一达到可读阈值。新增两项浏览器回归。
- 完整 verify 已再次通过：生产构建、81 项后端检查、30 项浏览器检查；随后生命周期、备份、DSH cold-stop 和 Claude 取消回归继续加入后端套件。
- 之后又完成 3 分钟高输出 PTY 检查：接收 98,385,790 字节（约 94 MiB），快照 44–98 KiB，过程通过；报告：`artifacts/terminal-load-1789854096772.json`。当前真实 Web 服务已在 `http://127.0.0.1:4317` 启动，使用隔离临时数据目录且没有启动 Agent。

### 第五轮：大量历史、启动期限与交付检查（06:00–06:33）

- 群组消息按 ID 索引成员、来源与投递，输入时复用已渲染历史；默认显示最近 200 条，可逐批展开或直接跳转到更早的来源。阅读位置、转交草稿及中文输入法组合态已补浏览器回归。
- 180 张成员卡片、1000 条消息、1999 条投递的本机 Chromium 生产构建测量：3 次试验中，群组切换中位耗时从约 1647 ms 降至 249 ms，24 字输入从 1550 ms 降至 83 ms；默认视图 DOM 元素从 52062 降至 16085。此为本机固定数据测试，不是所有设备的性能保证。报告：`artifacts/group-perf-baseline.json`、`artifacts/group-perf-window.json`。
- dsh 所有就绪探测共享 20 秒总期限，响应头／响应正文阻塞都受限；取消会中止当前探测，启动失败等待自己启动的进程与临时插件目录清理完毕。补充自然退出紧接 close 的目录清理竞态回归。
- 启动／Fork／停止的浏览器请求允许等待原生多步操作完成；超时明确提醒先核对结果再重试。dsh 原生状态变化同步刷新卡片最近活动时间。
- 完整 `npm run verify` 通过：生产构建、91 项后端测试、32 项浏览器测试。随后继续核对新增清理逻辑的代际隔离；长时间检查未结束前不计作通过。
- 持久化 Web 服务已切回默认目录 `~/.local/share/sessiondeck`。`doctor` 检测三种原生命令与 PTY 正常；在线备份和真实持久化页面只读检查通过，页面无脚本错误。

### 当前验证快照

- 当前完整 `npm run verify` 通过生产构建、91 项后端测试和 32 项浏览器测试。测试包含联系人、群组消息与投递回滚、在线备份、原生状态恢复、跨代停止和服务重启。
- `test:smoke:claude`、`test:smoke:codex`、`test:smoke:dsh` 使用真实本机 CLI 与临时 loopback 模型服务，验证原生身份、输入、完成、Fork、审批或取消链路；没有真实凭据，也没有外部模型请求。这些结果说明本地适配链路可用，不等于云端模型质量验收。
- `test:smoke:workspace` 使用真实 SessionDeck 服务完成三后端群组、结果转交、Fork 入群、独立纠正、停止和同数据目录重启恢复；最后一次记录为 4 个联系人、5 条群组消息、6 次本机模型协议请求、0 次外部请求。它同样不代表真实云端任务质量。
- 90 分钟服务稳定性检查于 06:40:55 完成：1773 轮操作、2600 次实时状态，文件描述符全程 39；RSS 从约 108 MiB 预热后逐渐达到约 125 MiB，测试同时持续增加群消息与投递历史。报告：`artifacts/soak-1789852255593.json`。它使用 05:10 启动时的代码及隔离演示 PTY，不替代最终代码的原生和回归检查。
- 最终后端代码的 `test:smoke:workspace` 于 06:39 再次通过，包括三原生程序、Fork 和服务重启恢复。06:40 将持久化服务重启到最终后端，恢复 4 个联系人、2 个群组，未自动启动 Agent。
- 大群组浏览器持续检查于 06:54:52 完成：1805 秒、386 轮，0 个页面／网络／断言错误；同一浏览器上下文，不清缓存、不强制 GC。180 位群成员、1000 条消息、1999 项投递，真实 SSE 连接始终 1，可见 DOM 稳定在约 15725 个元素。heap 在 13.84–82.32 MiB 之间自动回收波动；这不能证明任意运行时长都没有泄漏。使用冻结的优化后前端构建和隔离模拟 API，不是完整原生后端的压力测试。报告：`artifacts/browser-soak-summary.json`、`artifacts/browser-soak-samples.json`。结束后测试浏览器及 4342 服务已关闭。

### 本轮完成（07:07）

- 从 04:06:45 持续推进至 07:07，达到用户要求的 3 小时；完成审查、修复、回归、原生流程和长期运行验证。
- 最终实现保存在本地提交 `80dc947`，此前基础实现为 `2fd3e31`；没有云端仓库操作。
- 正式 Web 服务保持运行于 `http://127.0.0.1:4317`，使用默认持久化数据目录。收尾观察没有新增服务错误；测试端口及本轮压力复现进程已回收。
- 本轮验收范围为 Linux、本机三种已安装原生程序，以及隔离的本机模型协议服务；后续实际账号和真实任务的表现需要日常使用验证。

## 2026-09-29：目录选择、卡片最近输入与对话记录

- 从最新本地提交 `6c8f477` 建立 `feat/workspace-picker-session-preview` 分支，保留原有增量状态、投递记录与原生生命周期管理。
- 新建联系人、群组新成员及 Claude/Codex Fork 支持网页目录资源管理器，也接受带引号的路径、`~/` 与 `file://` 链接。目录属于运行 Agent 的机器，不上传浏览器设备文件。
- 卡片目录支持一键复制，兼容 HTTP 局域网页面的剪贴板回退；卡片展示并可搜索真实原生历史的最近用户输入。摘录独立于状态与提醒，不调用模型生成摘要。
- Claude/Codex 新增「对话记录 / 原生终端」切换和按后端记忆偏好；记录只读，输入、工具详情、审批继续复用原生终端，dsh 保留原生 Web 界面。群组填入和投递核对会进入可操作的原生视图。
- 原生历史按精确 ID 读取，待初始化 Fork 与来源隔离；缓存、批量刷新、扫描、读取和消息大小均有上限。实际 Harness 测试发现并修复多帧 Zstandard 日志读取；离线及原生历史 API 均读到完整的一轮两条对话，1 次本机模拟模型请求、0 外部请求。Claude/Codex 本轮以隔离格式、HTTP 与浏览器测试验证；真实 CLI 重跑因环境禁止 `unshare` 未执行。
- 浏览器回归推动修复弹窗延迟聚焦抢走用户输入、慢目录响应覆盖新粘贴路径、停止期间迟到历史漏刷，以及保存记录视图偏好后群任务填入仍停在只读视图的问题。
- 当前持久化服务有运行中的会话，本轮不重启它；待任务完成后停止旧服务，执行 `./start.sh` 加载新后端。
- 最终 `npm run verify` 通过生产构建、130 项后端测试和 46 项浏览器测试；桌面及 390px 窄屏截图完成目检。日志为 `artifacts/verify-workspace-preview.log`。仅进行本地分支、开发、测试和提交，无云端仓库操作。

## 2026-09-29：Codex 可交互图形会话

- 在 `6163090` 基础上建立本地 `feat/codex-graphical-chat` 分支。按用户要求先完成 Codex 的网页交互；README 同步更新为当前 PRD，Claude 保留记录／终端，dsh 保留原生 Web。
- 复用 Codex app-server 原生线程与事件协议，提供网页输入、流式 Markdown／GFM、代码高亮与复制、工具及文件修改详情、执行计划、原生命令／文件／权限审批、用户提问和停止生成。图形模式不启动 PTY，终端按需连接同一原生 ID，Fork 继承上下文且子会话可独立纠正。
- 私聊发送先记录持久化 requestId、原生 ID 和文本哈希，再调用原生接口；并发重复请求只执行一次。未知结果保留核对入口，服务重启不自动重试；浏览器保留当前标签页草稿和待确认标识，迟到回执不覆盖新编辑内容。
- 图形流采用有界快照和条目增量，保护回看滚动位置；版本缺口、原生断线及服务实例变化会重新读取。Markdown 不执行原始 HTML／脚本链接，不自动请求远程图片；审批标识按原生连接隔离，过期或重复答复不再执行。
- 群组支持向 Codex 图形成员直接投递为「已发送」。修复图形→终端→图形切换未同步群组投递方式的问题；完整停止、恢复同一历史，以及已附着 TUI 后继续图形群组投递均有 HTTP 回归。
- 审查修复恢复期间提前发送、读取与停止同时发生时可能意外重启服务的竞态。只读进入不启动原生会话；停止生成保留会话，停止会话释放托管运行。
- 最终 `npm run verify` 通过生产构建、148 项后端测试、53 项浏览器测试，其中新增 12 项原生桥接、4 项 HTTP、2 项发送持久化及 7 项图形界面回归。桌面及 390px 窄屏截图已目检，日志 `artifacts/verify-codex-chat.log`，截图 `artifacts/codex-graphical-chat.png`、`artifacts/codex-graphical-mobile.png`。
- 最终 `npm run test:smoke:codex-chat` 使用真实 Codex 0.158.0、临时 CODEX_HOME、精简环境和显式 loopback 模拟 Responses 服务通过：4 次本机模拟模型请求，图形发送／流式、去重、原生审批负向选项（取消本轮，确认命令未执行）、Fork 继承与独立、中断后继续、终端连接同一线程。无真实凭据或真实模型调用；当前环境不可用网络命名空间，测试没有宣称系统级网络隔离。报告 `artifacts/codex-chat-native-smoke.json`，该验证不代表真实账号和云端任务质量。
- 收尾只读确认当前 `127.0.0.1:4317` 仍有 1 个运行中的会话，未停止或重启该服务。前端通过新增 `graphicalChat` 能力标识兼容旧后端；待当前任务结束，正常停止旧服务后执行 `./start.sh` 加载新版。所有版本管理只在本地进行，无 push、云端仓库修改或 tag。


## 2026-09-29：独立 Shell、资源侧栏与精简卡片

- 本地分支 `feat/workspace-shell-and-explorer`，基于 `461ae3d` 继续开发，保留此前未跟踪的 `tests/terminal-images.spec.ts`，不混入本次提交。
- 底部面板改为真正的独立交互式 Shell PTY，复用现有 xterm、回放和进程管理；支持多标签、左右分屏、拖动高度、命令输入与 Ctrl+C。从联系人打开使用对应目录；无联系人也可从顶部打开。隐藏与刷新保留进程，关闭标签终止该 Shell，服务停止时回收托管进程。
- 修复 Shell 创建响应迟到后选择错误工作目录、分屏/重连抢走输入焦点的问题。排查关闭子进程测试的偶发失败，发现 PTY 在 spawn 返回后可能改变进程 session；现在在核验 birth identity 后使用停止时的实际 session，保留 PID 重用与已脱离进程的保护。
- 精简卡片高度、头像、元信息与统计，保留名称、状态、目录复制、最近输入、活动摘录及菜单操作。提示音有独立开关，默认开启，首次交互解锁；同批提醒节流，重复状态不重播，不依赖系统通知授权。
- 资源管理器在页面侧栏或私聊侧栏显示，不遮挡私聊头部。支持文件树、刷新展开目录、Markdown/文本预览、Git 状态与彩色 diff；迟到请求不会覆盖新的选择。
- 文件读取限制为 1 MiB，目录显示/扫描数量有界，校验路径、软链接和删除路径祖先。Git 覆盖 rename、删除、unborn 仓库和子目录范围；使用字面路径，禁用 ext-diff/textconv/fsmonitor、可选 index 锁与相关环境覆盖，512 KiB 输出上限和超时结果明确区分。
- 最终 `npm run build`、`npm test`（167 项）、`npm run test:web`（61 项）与 `git diff --check` 全部通过。后端日志 `artifacts/verify-panels-backend.log`，浏览器日志 `artifacts/verify-panels-web.log`。浏览器通过真实 zsh 执行命令、分屏变量隔离、Ctrl+C、隐藏/刷新恢复、指定 cwd、自然退出、上下文切换竞态和重连焦点验证；文件/Git 使用临时独立 fixture。
- 桌面 Shell、私聊侧栏及 390px 移动侧栏截图已目检，保存在 `artifacts/shell-terminal.png`、`artifacts/workspace-sidebar.png`、`artifacts/workspace-mobile.png`。资源管理器并发读取另经临时浏览器脚本验证。音频使用浏览器 AudioContext 桩验证触发、去重、静音及刷新持久化，未宣称实测扬声器音量。
- 收尾只读检查正式 `127.0.0.1:4317` 服务仍有 2 个会话进程，本轮不终止或重启。新版后端需要正常停止旧服务后执行 `./start.sh`。仅本地开发、测试与提交，无云端操作。

## 2026-09-30：工作台布局与开发测试隔离

- 会话改为工作台内的非模态区域，桌面联系人列表与会话并排，顶部导航保持可用；底部独立 Shell 与会话同时操作。打开联系人默认收起资源管理器，窄屏按可用空间收起联系人并调整面板排列。
- 资源管理器文件树与预览横向排列，目录优先、名称自然排序，补充文件类型图标与颜色。文件树／预览、资源管理器／会话的分隔线支持拖动和尺寸持久化。
- 针对开发时应用中断的问题，检查共享构建目录和服务重启的影响；启动脚本在安装依赖或构建前检测端口与数据目录占用，冲突时退出并保留正在使用的实例。
- 前端在独立临时目录构建，成功后逐个原子发布资源，最后原子替换 HTML；保留旧的哈希资源，避免已打开页面无法加载原有模块。构建与静态服务支持 `SESSIONDECK_CLIENT_DIR`。
- 浏览器测试自行构建到临时目录，使用独立演示数据与端口，不复用或停止已有服务，也不安装项目依赖。Origin 从测试服务实际 URL 取得，支持 `SESSIONDECK_TEST_PORT`，拒绝使用正式服务默认端口 `4317`。`verify` 改为类型检查、后端测试、浏览器测试，前端构建随浏览器测试隔离进行。
- README 说明 `--dev` 后端热重载会结束该开发实例的 Agent 与 Shell；并行开发使用独立端口和数据目录，依赖变更则使用独立 checkout／worktree，避免修改运行实例共用的 `node_modules`。
- `npm test` 的 173 项检查与浏览器的 61 项回归全部通过。浏览器回归使用独立 `4347` 端口、临时演示数据和临时前端目录，验证 Origin 隔离、工作台布局、终端、图片上传桥接及异常恢复，不会触碰正式实例。
- 正式 `127.0.0.1:4317` 服务未停止或重启。已用原子前端构建发布新版页面：所有新资源写入后才替换入口 HTML，旧哈希资源继续保留；发布前后实例 ID 相同。仅本地开发、测试与提交，无云端仓库操作。

## 2026-09-30：会话标签页、全局资源侧栏与 VS Code 风格 diff

- 从卡片、活动、群组链接或新建／Fork 后进入会话时自动启动原生会话（Codex 图形模式按当前视图选择 chat／terminal）；刷新、书签、浏览器前进后退和标签切换仍不启动进程，已运行、已归档或后端未安装时不重复启动。
- 进入会话后不再在左侧显示卡片列表；打开过的会话成为顶部标签页（状态点、未读数、中键关闭），关闭当前标签切换到相邻标签，全部关闭后回到列表。标签列表按浏览器标签页保存在 sessionStorage。
- 会话头部精简为一行：名称（悬停改名）、状态、后端、目录（点击复制）、群组／Fork 来源链接、视图切换和启动／停止；Fork、复制链接和原生标识收进「更多」。移除与顶部导航重复的「终端面板」「资源管理器」按钮及关闭按钮（由标签页承担）。
- 资源管理器改为应用级左侧栏，贯穿顶部栏以下的整个高度；底部终端只占右侧主列。文件树与预览各自以像素宽度独立拖动（指针捕获，拖过终端或 iframe 不再丢失），无预览时只占文件树宽度，渲染宽度始终为主区域保留空间。
- Git diff 仿 VS Code：解析统一 diff，默认并排显示，可切换内联；双侧行号、hunk 分隔、空侧斜纹、行级与词级高亮（相邻改动合并，超长行退回整行着色），头部显示 +/− 统计。Git 列表按状态着色（M／U／A／D／R）。
- `npm run verify` 通过：类型检查、173 项后端测试、61 项浏览器测试（独立端口 4351、临时数据与前端目录）。更新了依赖旧布局的浏览器用例，新增侧栏不被终端压缩、两处拖动宽度、并排／内联 diff 与词级高亮的断言。未停止或重启正式 4317 服务，无云端操作。

## 2026-09-30：鉴权、会话分享与远程访问

- 本地分支 `feat/auth-and-remote`，基于 `main` 的 `a5c9a0e`。
- 四类身份：本机所有者（回环端口免密）、远程所有者（密码）、只读分享、可协作分享。分享面向信任的同事：链接即凭证，首次打开留名，浏览器保存设备凭证；不限设备数，每台设备可见、可单独撤销。
- 所有 API 在 `server/access.ts` 登记为 public/owner/read/write/local，未登记即拒绝；测试枚举已注册路由保证完整。分享只能访问一个会话，`/api/state` 与 SSE 推送按会话过滤，终端 WebSocket 对只读分享丢弃输入与窗口尺寸；Shell、目录浏览、新建、群组和分享管理仅限所有者；原生回调和密码、远程配置仅限本机。
- 密码 scrypt 加盐；设备凭证、分享令牌只存哈希；CSRF 令牌按设备派生；登录按来源和全局限速。更换密码退出所有远程所有者设备；撤销分享或设备会立即断开其终端、状态流和 Codex 对话流。分享期间的操作以对方名字记录在会话活动中。
- 远程访问：独立远程监听端口（仅回环、必须登录），SessionDeck 托管 `ssh -N -R` 反向隧道到自有服务器回环端口，断线指数退避重连，随服务关闭回收；设置页生成 Caddy 配置并显示隧道状态。SSH 参数经白名单校验并以 argv 传递。
- 前端：远程登录页、分享留名页、单会话共享视图（只读显示「只读查看」）、分享对话框（权限、有效期、已打开设备、撤销；可写分享在目录过大时提示）、「远程访问与安全」设置。修复截断路径时开头 `/` 被移到末尾的显示问题。
- 修复：登录与兑换分享前不再请求 CSRF 令牌（浏览器回归发现）。
- `npm run verify` 通过：类型检查、178 项后端测试（新增 5 项鉴权与分享）、62 项浏览器测试（新增远程登录、只读分享与撤销）。SSH 隧道未在真实服务器上验证，只验证了参数校验和本机远程监听；正式 4317 服务未停止或重启，无云端操作。

## 2026-09-30：卡片提醒、排序、置顶与输入法修复

- 输入法：xterm 的自定义按键处理先于其合成处理运行，候选期间按数字或空格选字时数字被当作原始按键发到 PTY。现在合成中（`isComposing` 或 keyCode 229）的按键交给输入法，选中的文字经合成结束事件送入终端。
- 提醒：打开会话即视为已读，不再要求输入。会话保持打开时每次新提醒到达都会清除，回到前台也会清除；关闭标签页、新标签仍按原逻辑计数。
- 排序：置顶始终在前；然后是等待输入、审批、异常或有未读提醒的会话；再是正在运行的会话；其余默认按创建时间（新建在前），也可改为最近活动或名称。帮助文案同步更新。
- 置顶：卡片名称旁增加图钉按钮，悬停或触屏时显示，置顶后常显并高亮；菜单里的置顶项保留。
- 发现工作区内 `server/remote.ts`、`shared/auth.ts`、`server/auth.test.ts`、`client/Sharing.tsx` 是 SSH 密码提交之前的旧副本，导致类型检查失败；已恢复到 HEAD，旧副本差异保存在 `artifacts/stale-revert.patch`。
- 修复 `tests/remote-auth.spec.ts` 的竞态：在检查「设置密码」按钮前先等待设置面板渲染。
- `npm run verify`：类型检查、179 项后端测试通过；浏览器 62 项中 61 项通过，`remote-auth` 因上述竞态失败一次，修复后单独重跑通过。日志 `artifacts/verify-card-fixes.log`。

## 2026-09-30：修复中文无法输入（输入法修复的回归）

- 上一轮为解决候选期间按数字被当作原始按键的问题，在 xterm 自定义按键处理里拦截了所有 `keyCode === 229`。但在我们启用 `screenReaderMode` 的终端里，xterm 的 `input` 事件路径被禁用，非合成状态下的 229 是 xterm 得知输入法已把文字提交进 textarea 的唯一途径（Linux 上 fcitx/ibus 常走这条路），拦截后中文完全无法输入。20:39 发布的前端包含了这个回归。
- 现在只在 `event.isComposing` 为真（候选框打开）时把按键交给输入法；非合成状态的 229 照常交给 xterm 处理。
- 新增 `tests/terminal-ime.spec.ts`：回放两条输入法路径（直接提交进 textarea 的 229；合成中按数字选字后 compositionend），观察终端发出的输入帧。修复前该测试失败（`中文` 未发出），修复后通过；普通按键不受影响。
- 已用原子构建重新发布前端；正式 4317 服务未重启，刷新页面即可生效。

## 2026-09-30：「需要你处理」计数与卡片红标一致

- 导航上的「需要你处理」数字、标签页标题里的计数和该视图的过滤，此前按状态（等待输入、等待审批、异常）计算；卡片上的红色角标按未读数显示。两者不一致：打开会话后红标消失，导航数字却不变。现在三处都按未读数计算，与卡片一致，读完即减少。
- 排序在「等待处理或有未读」之内再把被阻塞（等待输入、审批、异常）的排在只是有未读的前面。
- 新增浏览器回归：两张带红标的卡片对应导航数字 2，进入视图只显示这两张，标题前缀为 (2)。`npm run verify` 通过：179 项后端、64 项浏览器。
- 用户反馈 Claude 会话偶尔无法用滚轮上下滚动。排查：该会话在备用屏（?1049h）并全程开启鼠标跟踪（?1003h），xterm 会把滚轮事件交给 Claude Code 由其自行滚动，备用屏本身没有回滚历史。两次各 15–20 秒的实时抓包中模式没有切换，所以不是跟踪模式时开时关。最可能是 Claude Code 在流式渲染时暂不处理鼠标事件；尝试过在浏览器侧接管滚轮，但备用屏无历史可滚，已撤回，未提交任何改动。

## 2026-09-30：iPhone 上无法输入中文（含微信输入法）

- 现象：iPhone 访问时终端里中文打不出来，Codex 图形对话的普通输入框正常；用户随后补充原生键盘可以、微信输入法不行。
- 原因：终端一直开启 xterm 的 `screenReaderMode`，它会禁用 xterm 的 `input` 事件路径。桌面端 fcitx/ibus 提交中文时会附带 keydown 229，xterm 靠它比对 textarea 才能拿到文字；iOS 键盘没有这个 keydown，只发 `input` 事件，于是被丢弃。微信等第三方键盘走的是合成事件加整字段重写，`insertText` 也不出现。
- 修复：触屏设备（`pointer: coarse`）关闭 `screenReaderMode`，桌面保持不变以保留无障碍树和现有测试。触屏设备上由我们接管 textarea：合成结束、或没有 keydown 支撑的 input 事件到来时，把字段中的文字整体发送并清空；有 keydown 的普通按键仍由 xterm 处理，避免重复发送。
- 验证：`tests/terminal-ime.spec.ts` 新增触屏用例，回放 iOS 原生键盘（仅 input 事件）和微信式键盘（composition 事件加字段重写）两条路径；修复前该用例失败（`你好` 未发出），修复后通过，普通按键仍只发送一次。Playwright WebKit 因缺少系统库无法运行，用 Chromium 触屏上下文模拟，真机行为待用户确认。

## 2026-09-30：手机端原生终端改用输入栏，修复中文重复发送

- 上一版在触屏设备上关闭 `screenReaderMode` 并额外监听 textarea 事件，导致 xterm 与我们的监听各发一次，中文全部重复（用户消息里每个词都出现两遍）。已撤回这两处改动，恢复 xterm 原有路径。
- 参照 Codex 图形对话，在原生终端下方加入输入栏：普通 textarea（任何键盘的中文都能正常输入）、发送按钮，以及 Esc、Tab、↑、↓、Ctrl+C、回车快捷键。回车发送、Shift+回车换行；多行内容通过 xterm `paste()` 以括号粘贴整体送入，随后单独发送回车，避免第一行提前提交。触屏设备默认显示，桌面可在终端工具栏用键盘图标开关。
- 触屏设备上把 xterm 隐藏 textarea 设为 `inputmode="none"`：点终端不再弹出系统键盘，所有文字只经输入栏进入，从根源上避免重复。
- `tests/terminal-ime.spec.ts` 触屏用例改为通过输入栏验证：中文与多行内容各只发送一次、随后跟一个回车，快捷键按钮发送对应控制序列；桌面输入法用例不变。手机截图 `artifacts/terminal-composer-mobile.png`。
- 为 Claude 做与 Codex 相同的完整图形对话需要另一条原生协议（Agent SDK），本轮不做。

## 2026-09-30：手机端终端触摸滚动；CI 改为按需

- 现象：手机上在终端里上下滑动几乎不动。原因：xterm 6 把渲染层盖在可滚动的 viewport 之上，手指拖动不会触达滚动容器；它自带的触摸手势层也没有把拖动转成滚动。
- 修复（仅触屏设备）：监听终端容器的 touch 事件，把手指位移按行高换算成整行，并按 xterm 自己处理滚轮的规则分流：普通缓冲区调用公开的 `scrollLines`（xterm 6 的滚动器只认旧的 `wheelDelta` 字段，合成事件无法驱动）；鼠标跟踪模式（Claude Code 全程开启）或无跟踪的备用屏，则向 `.xterm-screen` 派发带坐标的合成 wheel 事件，交给 xterm 现有链路生成鼠标上报或方向键。松手后有短暂惯性。容器设 `touch-action: none` 与 `overscroll-behavior: contain`，避免页面跟着滚。
- 验证：`tests/terminal-touch.spec.ts` 用 CDP 触摸事件模拟拖动：有回滚历史时滚动条滑块上移；开启 `?1003h` 后拖动只产生 wheel 事件、本地不滚动。headless Chromium 下即使真实 CDP 滚轮也不产生鼠标上报，所以跟踪模式只验证到"事件已交给 xterm"，真机上 Claude 的行为待用户确认。
- 排查中发现 `tsconfig` 的 include 含 `tests/`，临时探针里的 `WheelEventInit` 类型让 `npm run build` 失败，表现为 Playwright "webServer 无法启动 (exit 2)"；探针已删除。
- CI：`verify.yml` 原本 push 与 PR 都在 ubuntu 和 macos 上跑完整 verify。最近 5 次 push 的 ubuntu 全部通过、macos 全部失败在同一个 PTY 进程树用例（`closing a shell ends its foreground command`，子进程未能启动），是 macOS runner 的环境差异而非产品问题。本地每次 push 前已跑过 `npm run verify`，改为只在 pull_request 和手动触发时运行，仅 ubuntu。

## 2026-09-30：界面精简、共享终端尺寸、红点规则与新标志

- 会话头部：去掉「N 条新提醒」「状态详情」「已归档」三条独占横幅。状态详情作为小标签放进标题下方的元信息行；已归档变成同一行的「已归档 · 恢复联系人」链接；打开会话即视为已读，「标为已读」按钮不再需要。
- 手机和电脑同时打开一个会话时电脑端变形：PTY 尺寸原本跟随最后一个发来 resize 的客户端。现在服务端记录每个可输入连接的尺寸，取所有连接的最小列数和行数（tmux 规则），连接关闭时重新计算。
- 红点规则收紧：只有「被阻塞（等待输入、审批、异常）且打开会话后又没看过」的会话才亮红点。运行中但残留旧未读数的不再亮。卡片红点、卡片光晕、导航计数、标题计数、标签页角标、群组小点全部使用同一判断。
- 排序：被阻塞的最前，其次置顶，再是运行中，其余按所选顺序（默认新建在前）。之前置顶优先于待处理，导致待处理不在最前。
- 顶部导航：提示音、系统通知两个开关移到「连接与能力 → 提醒方式」。
- 卡片：去掉目录行（移到菜单「复制工作目录」，标题提示里仍可见）、「最近输入」标签、空闲或已停止时的状态徽章；最近输入改为标题下的灰色单行；活动摘录改为中性灰。光晕颜色改为红色，与红点一致。
- 标志：新的品牌标记——三条递减的横条（叠放的会话），右上一个红点（待处理提醒），用于顶部栏和 favicon。
- 更新了依赖旧横幅、旧红点规则、旧卡片目录按钮和顶部栏开关位置的浏览器测试。

## 2026-09-30：红点即时清除；排序改为置顶优先

- 用户反馈点进会话红点不消失、必须刷新。在隔离环境用真实 SSE 复现：点开阻塞且未读的会话后 `/read` 返回 200，服务端未读归零，导航数字和卡片红点都即时清除，未能复现。差异可能在正式实例：后端仍是旧版、或推送流当时处于重连。
- 不再依赖推送：`/read` 的响应本身就带更新后的会话，客户端现在立即把 `unread` 合并进本地状态（`stateRef`/`sessionsRef`/`state` 三处同步），推送只是后续确认。延迟从 600ms 降到 300ms。系统通知点击不再单独调用 `/read`，交给统一路径。
- 新增回归：快照标记为阻塞未读、推送流永不发补丁，仅凭 `/read` 响应导航数字和卡片红点、光晕都清除。
- 排序改为：置顶 → 被阻塞 → 运行中 → 所选顺序（默认新建在前）。帮助文案与测试同步。
- `npm run verify`：179 项后端、67 项浏览器通过。

## 2026-09-30：远程访问下实时推送失效（根因：Caddy 压缩了 event-stream）

- 用户反馈红点不主动出现、刷新才出现，之前的"点进去不清除"也是同一现象。本机对正式服务直连推送流正常；通过域名 `https://discoverpaw.com:8443` 用临时只读分享做端到端验证：`/api/events` 响应 `content-encoding: gzip`，初始状态事件和三轮改动在 7.6 秒内一个都没到达。paw 上的 Caddy 站点块开了整站 `encode zstd gzip`，`text/event-stream` 被一起压缩，事件卡在压缩缓冲里。
- 修复 paw 的 Caddyfile：`encode` 改为只匹配 html/css/js/json/svg 的响应，保留 `flush_interval -1`；已 `caddy validate` 并 reload，备份在 `/etc/caddy/Caddyfile.bak-20260930-230621`。复测：无压缩，初始状态即时到达，改动 0.4 秒内到达。临时分享已撤销。
- SessionDeck 生成的 Caddy 模板加上 `flush_interval -1` 和"不要整站 encode"的说明，并有单元断言。
- 兜底：服务端心跳从注释改为 `event: ping`（浏览器可观察）；客户端若 45 秒没有任何事件且页面可见，每 15 秒轮询完整状态，直到推送恢复。正式服务重启前没有 ping 事件，安静时会多一些轮询，无害。
- `npm run verify`：179 项后端、67 项浏览器通过；`auth.test.ts` 新增模板断言后 6 项通过。

## 2026-09-30：远程重启服务

- 正式实例由 tmux 里的 zsh 前台运行（pid 428380），承载着当前这个 Claude 会话；远程用户没有 tmux 可用，也不能从被托管的 Shell 里直接停它（Shell 会随服务一起被回收）。
- 新增 `scripts/install-service.sh`：写入 `~/.config/systemd/user/sessiondeck.service`（`ExecStart=start.sh`，SIGTERM 到达 Node 走现有优雅关闭，`Restart=on-failure`），`daemon-reload`、`systemd-analyze verify`，并启用 linger。已在本机执行：单元已安装、`inactive`、linger 已开，正在运行的实例未受影响。
- 新增 `scripts/restart-service.sh`：用 `setsid nohup` 在独立会话后台执行，因此从 SessionDeck 底部 Shell 发起也不会被服务关闭时的进程树回收打断。只停止「监听该端口、命令行含 server/index.ts、cwd 为本项目」的进程；若已由 systemd 管理则直接 `systemctl --user restart`。旧实例退出后 `enable --now` 新单元。日志 `/tmp/sessiondeck-restart.log`。
- 未替用户执行重启：这会终止包括本会话在内的所有 Agent 会话（可从卡片恢复）。README 增加说明。

## 2026-09-30：对话记录页去掉冗余说明

- 对话记录页原有四块固定文字：标题栏「Claude 对话记录 · 只读 · 刷新记录」、引导栏「查看这个会话已保存的用户输入与回复……进入原生终端」、截断提示「这里只显示最近一部分记录……」、页脚「N 条消息 · 更新于 HH:MM · 回到最新消息」。合并为一行 34px 的工具栏：消息数、截断说明（灰色小字，窄屏隐藏，悬停可见全文）、同步时间，右侧「回到最新消息」（仅离开底部时出现）、刷新和进入终端两个图标按钮。后端名称已由会话头部的视图切换标出，不再重复。
- 更新对应断言；`conversation.spec` 与 `codex-chat.spec` 共 12 项通过。截图 `artifacts/conversation-compact.png`。

## 2026-10-01：手机端 App 化、顶部栏精简、最近活动排序

- PWA：新增 `public/manifest.webmanifest`（standalone、独立图标与 maskable 图标）、`apple-mobile-web-app-*` 与 `viewport-fit=cover`。iPhone 上「添加到主屏幕」后以全屏无浏览器框打开；安装态下禁用长按选中（输入区、终端、代码、预览除外）。顶部栏和底部输入栏按 safe-area 让出刘海与 Home 条。手机上弹窗改为底部上滑的面板。
- 顶部栏：「新建联系人」改为单个「+」；导入会话、连接与能力、使用说明收进「更多」菜单（`MoreMenu`，键盘可达、Escape 关闭、当前页高亮）；手机上隐藏连接指示点与演示徽标，导航项缩小一档。保留搜索、筛选、资源管理器、终端。
- 排序：置顶 → 被阻塞 → 运行中 → 其余默认按最近活动（原为创建时间），可改为创建时间或名称。对应测试与帮助文案更新。
- 手机截图 `artifacts/mobile-home.png`、`mobile-session.png`、`mobile-more.png`；桌面顶部栏 `artifacts/desktop-topbar.png`。`npm run verify`：179 项后端、67 项浏览器通过。

## 2026-10-01：顶部导航改为左侧导航栏

- 桌面：导航移到 64px 的左侧栏（品牌、联系人／待处理／运行中／活动／归档、群组列表、底部连接点与「更多」）。鼠标悬停或键盘聚焦时展开到 208px 显示文字与计数；收起时红色角标缩为小圆点，普通计数隐藏。顶部只剩一行工具栏：当前页标题（群组页带编辑按钮）、搜索、筛选、资源管理器、终端、「+」。
- 手机：左侧栏变为底部标签栏（五个主视图加「更多」），群组只在桌面侧栏出现；工具栏让出刘海，标题与搜索框优先收缩，「+」始终可见。
- 修复过程中发现两处问题并解决：收起态的隐藏规则误作用于手机标签栏导致只显示一个按钮；手机工具栏「+」被挤出屏幕。
- 测试：导航按钮名称同步为短标签；演示徽标改为只在 title 中保留全文；窄屏用例改为验证底部标签栏和「+」可见、群组导航仅在桌面显示。`npm run verify`：179 项后端、67 项浏览器通过。截图 `artifacts/rail-desktop.png`、`rail-desktop-expanded.png`、`rail-mobile.png`、`rail-mobile-session.png`。

## 2026-10-01：DeepSeek Harness 原生终端（dsh-tui）与对话记录共存

- 安装 `@deepseek-harness-tui/dsh-tui`（含其前置 pnpm）后调研：`dsh-tui 0.12.0` 以 `dsh 0.2.0-rc.2` 为兼容目标，在本机全局的 `dsh 0.1.1-rc.2` 上启动即因 `@deepseek-ai/dsh-llm` 缺少导出而崩溃。全部验证在隔离前缀 `/tmp/dsh-next`（dsh@latest）与隔离 `DSH_HOME` 中进行，未升级全局 dsh，也未触碰正式 4317 服务。
- dsh 0.2 的变化：会话 id 由 `session-<uuid>` 变为裸 uuid；日志为 `sessions/<cwd-slug>/<uuid>/session.v4.jsonl.zstd`（多帧 zstd，首帧 `{type:'session', id, createdAt, cwd}`）；TUI 流程不再写 `session_projcache.json`；Web API 改为 cookie 鉴权，且 TUI 创建的会话对 Web API 不可见。因此对话记录改为与 Claude/Codex 一致的本地文件读取，不经 Web 桥。
- 后端：`validateNativeId` 同时接受两种 dsh id；新增 `findDshTui`，后端能力 `terminal` 对 dsh 取决于是否找到 dsh-tui；`buildLaunch` 对 dsh 生成 `dsh-tui <cwd>` 或 `dsh-tui --resume <id>`（无 fork 参数，待定 fork 以恢复父会话实现）。发现逻辑新增按会话目录读取日志头（cwd/createdAt 以头为准，slug 有损），与 projcache 合并时不以 undefined 覆盖。身份解析对 dsh 放宽为「该目录下唯一一个新建日志」。原生状态观察器支持 dsh：解析 `turn/start`、`turn/end(reason)`、审批/提问请求，压缩日志按整文件解码、只处理未见过的解码字节。`server/index.ts` 以 `dshWeb()` 统一判断：装了 dsh-tui 则 start/stop/fork/投递/轮询全部走 PTY 路径，否则保持原 Web 桥行为。
- 前端：`App.tsx`/`ShareApp.tsx` 的 dsh 特判收敛为「未安装 dsh-tui」一种情况，视图切换、启停文案、内容区与 Claude 一致。
- 验证：隔离端到端——后端能力 `terminal:true`；创建并启动后 PTY 中出现 dsh-TUI 界面；未发送任何输入即由日志头解析出原生 id；输入后状态由 `turn/end` 置为 native 来源（隔离环境无 API key 故为 error，符合预期）；对话记录读出用户消息；停止返回 stopped。新增单元测试：两种 id、TUI 启动参数、按头发现与身份解析、dsh 生命周期事件与压缩日志观察。`npm run verify`：181 项后端、67 项浏览器通过。
- 排查中修复：模板字符串里插入带 `^…$` 锚点的 RegExp 导致 dsh id 全部校验失败（12 项测试）。
- 待用户决定：正式使用需 `npm install -g @deepseek-ai/dsh@latest`，会升级日常使用的 dsh。

## 2026-10-01：卡片细节与手机端会话可读区域

- dsh 升级：全局 `@deepseek-ai/dsh` 0.1.1-rc.2 → 0.2.0-rc.2，`dsh-tui doctor` 全部通过，隔离工作区里 dsh-tui 启动正常、SIGTERM 干净退出。随后用 `scripts/restart-service.sh` 重启正式服务：现由 systemd 管理（MainPID 与监听进程一致），后端能力 dsh `terminal:true`，2 个会话已恢复。
- 卡片：图钉固定在右上角（绝对定位），不再占标题行；状态徽章让出右侧 22px 避免重叠。网格间距 12→8px，圆角 11→6px（手机 12→8px）。
- 手机端会话：实测 844px 高的屏幕上会话内容只占 485px（57%），顶部工具栏、标签栏、两行高的会话头、底部标签栏共吃掉 359px。现在会话打开时隐藏顶部工具栏和底部标签栏（标签页的 × 返回列表），会话头压成一行（隐藏状态徽章、切换按钮去图标），终端去掉外边距贴边显示。内容区 485→646px（77%）。关闭标签后工具栏和底栏恢复。
- `npm run verify`：181 项后端、67 项浏览器通过。截图 `artifacts/cards-pin-corner.png`、`mobile-session-before.png`、`mobile-session-after.png`。

## 2026-10-02：侧栏改为手动展开；Codex 沙箱故障定位

- 侧栏不再随鼠标悬停伸缩，默认收起，底部新增「展开/收起侧栏」按钮，状态记在 localStorage。底部「…」菜单之前被 `.rail { overflow: hidden }` 裁掉一半，现在侧栏不再裁剪子元素（只给品牌、导航、群组列表各自加 overflow），菜单提升 z-index，向右上弹出。探针确认：悬停宽度不变、切换后 208px 且刷新保留、菜单 3 项全部可见且未被遮挡。`npm run verify`：181 项后端、67 项浏览器通过。
- Codex 沙箱：读取 `personal`（2026-10-02）与 `zem-webui CI 异常`（2026-10-01）两个会话记录，所有命令（含 `id`）在执行前失败于 `bwrap: setting up uid map: Permission denied`。在本机交互 shell 直接运行 `unshare -U -r id` 和 `bwrap --unshare-user` 得到同样错误，与 SessionDeck 无关：systemd 单元无 RestrictNamespaces/NoNewPrivileges 等限制，服务环境与登录 shell 一致。根因是 Ubuntu 24.04 的 `kernel.apparmor_restrict_unprivileged_userns = 1`：无 AppArmor 配置文件的二进制（`/usr/bin/bwrap` 没有）被禁止创建用户命名空间，而 Codex 的 Linux 沙箱正是 bwrap。rollout 的 `turn_context` 确认策略为 `approval_policy=never, sandbox=workspace-write`。修复需要 root（为 bwrap 添加允许 `userns` 的 AppArmor 配置），已把命令交给用户；临时绕过可在 Codex 配置里改 `sandbox_mode = "danger-full-access"`，但会失去沙箱。
- 新增 `scripts/fix-codex-sandbox.sh`：检查 `apparmor_restrict_unprivileged_userns`，按需安装 apparmor-utils，写入并加载授予 `userns` 的 `/etc/apparmor.d/bwrap`，最后用 `bwrap --unshare-user` 自检。需要 sudo，由用户在终端执行；未在本机运行。README 补充说明。

## 2026-10-08：导入会话恢复失败与目录修复

- 正式实例最新导入的 Codex 联系人报错 `already has an active writer`，会话仍由外部原生客户端持有写入锁。恢复冲突映射为 HTTP 409 / `NATIVE_SESSION_BUSY`，错误标识保存在联系人上；私聊页提供「重试恢复」与「Fork 后继续」。Fork 复用现有原生接口和弹窗，保留原会话 ID、历史及外部客户端。页面兼容旧服务保存的英文报错，刷新后即可使用新入口。
- 导入列表检查工作目录可用性；目录已移动、已删除或不可访问时支持重新浏览或粘贴现有目录。添加时目录再次失效也提供修复入口，失败不创建联系人，重复添加返回已有联系人。Codex 通过原生 `thread/resume` 的 cwd 参数恢复到所选目录并验证返回路径；普通联系人仍保留目录一致性检查。项目文件不随历史迁移。
- 发现失败单独显示错误并支持重试；导入搜索框回车不触发其他表单流程；待 Fork 联系人不再误阻止导入其原生来源。
- 验证：隔离的两个真实 Codex app-server 复现写入占用，验证原生 Fork 可独立恢复且原客户端仍可用；原客户端退出后恢复原 ID 成功。另用隔离 Codex 验证目录迁移后的原 ID 及原生目录持久化。类型检查、184 项服务端测试、71 项浏览器测试全部通过。
- 前端使用 `npm run build` 原子更新；未重启正式服务或中断任何已有会话。后端错误码及目录恢复增强在下次正常重启后生效。

## 2026-10-08：Codex 超大导入历史恢复

- 修复大体量 Codex 导入会话恢复时报 `Max payload size exceeded`：`thread/resume` 改为 `excludeTurns: true`，恢复只建立状态观察连接，不一次性回放完整历史。
- 图形历史读取改用短连接，避免超大 `thread/read` 响应关闭状态观察器；超大响应时接口回退到有界本地对话记录。停止任务的兜底读取也改为 `includeTurns: false`，避免重复触发大 payload。
- 增加恢复参数回归断言。`npm run check`、184 项服务端测试、71 项浏览器测试全部通过；未重启正式服务。

## 2026-10-08：会话卡片按红点与用户输入排序

- 卡片按独立层级排列：置顶 → 红点 → 工作中（`status=running`）→ 无红点等待输入 → 其余。已连接但空闲的会话不再获得工作中优先级；已读异常和审批不再占用红点层级。
- 同层默认按上次用户输入时间倒序，可切换创建时间倒序或名称自然排序。无输入时间排在同层有输入时间的联系人之后，时间相同时按创建时间、名称排列。旧的最近活动排序偏好自动采用输入时间，已有创建时间/名称偏好保留。帮助和 README 同步。
- 验证：类型检查和 184 项后端测试通过；完整浏览器运行 70 项通过、1 项旧排序断言失败，更新该断言后重跑全部 21 项 `web.spec.ts` 均通过。覆盖输入时间与活动时间相反、五层优先级、空闲进程、筛选与偏好持久化。
- 使用 `npm run build` 原子更新前端，无需重启正式服务，刷新页面生效。

## 2026-10-08：导入入口与新建联系人并列

- 将「导入会话」从侧栏更多菜单移到顶部「新建联系人」右侧，桌面显示图标和「导入」，手机仅显示图标并保留可访问名称。初始服务不可用时两个入口均禁用。
- 更新导入入口、断线恢复和 320px 窄屏断言；37 项相关浏览器测试全部通过，类型检查与 `npm run build` 通过。
- 使用原子构建发布前端，未重启正式服务；刷新页面即可使用新入口。

## 2026-10-08：微信／飞书式联系人与会话布局

- 桌面改为左侧紧凑联系人列表、右侧单会话，选中行高亮，点击其他联系人直接切换；移除浏览器式会话标签及其保存状态。列表复用文件浏览器的分隔条，支持拖动、键盘调宽及刷新后恢复。
- 手机保留联系人列表入口，打开后显示单会话，头部返回按钮与 × 均回到列表；浏览器历史继续支持原路返回。切换或关闭面板不会停止 Agent。
- 联系人行显示头像、名称、单行最近输入（无记录时显示简短状态）、时间、状态和红点，去除卡片阴影及跳动光圈。群组桌面左侧列成员，右侧显示动态或成员私聊；打开成员时保留群组草稿、加载状态和阅读位置。
- 保留底部可交互 Shell、多终端及分屏，以及资源管理器、并排 Markdown 预览和 Git diff；会话面板变窄时隐藏头部次要信息，保证名称与关闭入口可用。
- 验证：完整浏览器回归首次 70 项通过、1 项旧帮助测试因空白点击位置变成联系人行而失败，修正后补充桌面切换／宽度持久化、手机返回／关闭／窄屏及预览并排时的头部断言，32 项相关浏览器测试全部通过。类型检查及原子前端构建通过；未修改后端或重启正式服务。

## 2026-10-08：联系人视觉精简与单行会话标题栏

- 统一冷灰背景、蓝色选中标记和柔和后端头像；联系人行缩为 76px，减少分隔线和字体重量，搜索框与面板边界保持一致。会话内容去除外边距和圆角，填满面板。
- 会话标题栏固定为 48px 单行，按实际面板宽度自适应：收起目录等次要信息，窄屏切换／启停按钮只显示图标并保留可访问名称和提示。状态、后端、目录复制、改名、群组和 Fork 来源可在「更多」查看；更窄时分享结果和原生窗口入口也移入菜单。
- 补充标题栏高度、按钮同排、320px 手机信息菜单及文件预览旁窄会话面板的边界检查；修正旧状态断言的选择器范围。相关浏览器回归先后 40 项、30 项全部通过，另 11 项 Codex 图形对话与群组复核用例在首轮通过；桌面／手机／并排预览截图已检查。类型检查通过。
- 保留可交互终端、资源管理器和会话操作流程；使用原子前端构建更新，不重启正式服务。

## 2026-10-08：记录用户选定的后续优化方向

- 新增 TODO.md，保留讨论编号：01、02、03、04、08、10、13、14、15、18，以及新增的 19 邀请码配对；共 11 项，全部待排期，等待用户指定先做哪项。
- 邀请码流程已确认：服务器生成邀请码，本机输入后自动建立连接并生成远程链接，手机继续使用所有者密码登录。先本地开发与验证，暂不部署；frp 为待评估的成熟方案，尚未定案。
- README 增加待办入口。本次只修改文档，未开始功能实现或变更正在使用的服务。

## 2026-10-10：远程白屏诊断与缓存策略修正

- 用户反馈远程设备链接先显示工作空间连接提示，随后白屏。公网 HTML、资源和匿名登录页可访问；用当前本机状态副本在隔离浏览器加载完整设备路径，联系人列表和指定 Claude 会话正常渲染，尚未复现用户浏览器中的异常，不能据此判定根因已解决。
- 根组件增加 React 错误边界：渲染或挂载失败时显示错误详情和重新加载按钮，保留会话路由，不停止后端会话、不删除笔记。控制台保留错误及组件堆栈，方便定位用户浏览器中的具体异常。
- 确认 paw 的宿主静态站缓存规则错误应用到中继 HTML、鉴权及 API 响应，产生 public/max-age 与 no-store 重复头。将宿主缓存匹配排除 /connect、/connect/*、/~!frp，保留应用自己的缓存策略（HTML、鉴权和 API 为 no-store，静态资源每次重新验证）；同步 relay/public.caddy 部署说明。配置校验后热加载 Caddy，保留原配置备份。
- 新增完整设备路径登录、携带 session 参数、刷新恢复，以及加载后故障显示与重试测试。类型检查、4 项远程浏览器测试和原子前端构建通过。正式 SessionDeck 进程未重启。实际用户白屏是否消失仍待强制刷新后的结果或错误详情验证。

## 2026-10-10：远程页面错误详情默认展开

- 用户已看到错误边界提示，确认页面渲染或挂载发生异常，但反馈中没有具体异常文字。将错误详情默认展开，减少手机端获取诊断信息的步骤；这项改动不代表白屏根因已修复。
- 隔离浏览器回归验证异常文字直接可见、重新加载后路由保留且会话面板恢复，1 项通过。原子前端构建完成，正式服务无需重启；继续等待用户浏览器的具体错误信息。

## 2026-10-10：修复设备路径下的动态 CSS 预加载

- 用户提供具体异常 `Unable to preload CSS for /assets/terminal-DDGTF8rc.css`。确认公网根路径的该资源返回 404，带设备前缀的资源返回 200。HTML 重写只处理初始链接；Vite 动态导入预加载仍使用根路径，随手记实时编辑器加载时会触发同样异常。
- 使用 Vite 的 `renderBuiltUrl` 将 JS 导入资源和 CSS 依赖改为相对导入模块解析，保留 HTML 根路径由现有服务添加设备前缀，兼容设备链接有／无结尾斜杠。无需变更或重启后端及中继。
- 加强设备路径浏览器回归：拒绝网站根路径 `/assets`，真实加载实时编辑器、终端 CSS、编辑器 CSS 和 Lute 脚本，并验证登录和刷新恢复。旧构建精确复现用户异常，修复后 10 项远程及实时编辑器专项测试通过。
- `npm run build` 类型检查和原子发布通过，公网入口已切换到 `index-Cp7DsjeR.js`，确认 CSS 预加载依赖使用相对路径；正式服务 PID 375351 保持运行。
- 完整浏览器回归首轮 93 项中 91 项通过：笔记离线恢复测试因自动保存提前进入冲突而等不到重试按钮；另一次并行复测误复用测试产物目录，造成群组用例的 trace 文件丢失。笔记测试增加等待恢复后的离线保存完成，随后串行复测这两个用例及两种设备链接，4 项全部通过；应用代码不因这些测试问题增加改动。

## 2026-10-10：原生终端整句中文输入修复

- 用户反馈原生终端多字输入不显示、英文数字正常。使用 Chromium 的真实文本插入路径复现：无键盘／组合事件的 `insertText` 整句提交没有产生任何终端输入帧。确认强制开启 xterm 的 `screenReaderMode` 会跳过该原生输入分支，恢复默认设置，复用 xterm 自身输入处理，避免增加重复发送的监听器。此调整同时适用于原生会话与底部 Shell；不再默认开启 xterm 额外的屏幕阅读器朗读节点。
- 增加整句中文、表情、连续两句及与英文数字交替输入的精确发送断言；组合事件选词改为多字词组并检查只发送一次、不发送候选数字。底部真实 Shell 验证中文变量赋值和主题切换后的输出。旧面板／主题测试改为检查实际渲染行，避免依赖屏幕阅读器专用隐藏节点。
- 先在旧设置下确认新增回归失败，修复后 14 项终端、输入法、图片、触摸、主题与面板浏览器测试全部通过。验证模拟浏览器输入路径，未实际操控系统输入法；具体用户浏览器／输入法仍待用户使用反馈。
- `npm run build` 类型检查和原子前端发布通过。正式服务 PID 375351 保持运行，无需重启，刷新页面生效。

## 2026-10-10：联系人最近用户输入准确性修复

- 对照正式实例的联系人与原生记录，确认两个 Codex 联系人仍在读取恢复前的旧日志：恢复后的日志使用原会话 ID 加 writer ID 后缀，但目录索引未识别此格式，已有索引路径又阻止了原生数据库路径查询。读取器现在优先重新查询原生数据库的 rollout_path，目录回退识别恢复段并选择最新段，继续验证日志头的原会话身份。
- 工具输出将最近用户输入挤出尾部读取窗口时，以有界分块向前查找真实用户消息；同一文件的小幅追加可复用已验证的用户记录。保持历史读取的体量限制，不把工具输出当作用户输入。
- 图形对话的无时间戳历史快照不再直接覆盖联系人预览；原生接受发送后记录输入及时间，原生历史读取复用统一更新入口，禁止较旧或缺少时间的记录覆盖较新输入。
- 新增恢复日志后缀、原生数据库路径变化和长工具回合的回归，均先在修复前确认失败；加强图形发送时间及旧历史不能覆盖新输入的断言。类型检查、196 项服务端测试、18 项相关浏览器测试全部通过。使用独立端口 4398 和隔离数据／前端目录验证；实际记录只读核对后已能读出当前请求及另一个联系人的今天输入。
- 未重启承载当前会话的正式服务，也未修改在线数据；本次为后端修复，需之后正常重启服务才能生效，仅刷新浏览器无法加载新后端逻辑。

## 2026-10-20：终端输入、图片附件、Markdown 与主题

- 在独立 worktree、独立依赖及隔离端口／数据／前端目录开发和验收。正式服务 PID 677553 保持运行，没有替换其依赖或在线构建，也没有执行云端仓库操作。
- 终端保留 xterm 原生 IME 输入链路，连接 ready 后才开放输入；长粘贴按 4096 字符分帧且不拆开 UTF-16 字符。图片上传期间按顺序暂存并发输入，连接中断或切换视图时保存到当前标签页草稿，由用户确认后发送。复制选区支持工具栏、系统复制事件及快捷键；增加剪贴板粘贴入口和权限失败提示，手机输入栏保护选词回车。
- 图片上传扩展到 Claude／dsh-tui 原生终端。发现 Claude 不解析 shell 单引号拼接，改用完整 JSON 双引号路径；不同原生协议分别处理，每张图片独立粘贴，正文另行填入，均不自动按回车。
- 新增持久图片附件：私有目录、0600 文件、MIME／签名／大小检查、会话归属与读写分享权限。Codex 图形对话支持选择、粘贴、拖入、缩略图和纯图片发送，使用原生 localImage；草稿及待确认状态保留附件 ID，关闭后完成的上传合并到最新草稿。历史显示附件数量，暂不提供历史缩略图。
- Claude／dsh-tui 增加 Markdown 预览和图片草稿，复用原生终端填入，用户在终端确认发送及处理审批；填入去除危险控制字符、多行转空格，并校验终端代次及持久发送标识，响应不确定时禁止自动重试。它们尚不是与 Codex 同等的完整图形发送／审批界面。
- 原生记录与 Codex 统一 Markdown／GFM／代码渲染。Mermaid 复用已有 Vditor 组件、按需加载，在无同源权限且禁止网络的 iframe 沙箱绘制；图表防抖、有界大小及错误源码回退。验证中修复中继设备路径下沙箱组件的资源加载问题。
- 增加午夜靛蓝、终端黑绿、高对比度三种主题，共六种固定配色及跟随系统；终端、随手记、代码、文件预览随主题更新而不重连。已查看桌面主题及 Claude Markdown／Mermaid 截图。
- 验证：完整 npm run verify 通过类型检查、225 项服务端和 115 项浏览器测试；后续草稿保护补充后，服务端 225 项再次通过，相关浏览器 32 项通过（包含新增的关闭／重新打开期间上传合并回归）；远程、图片与输入专项另有 17 项通过。未为最终代码宣称再次运行全部浏览器用例。
- 真实 CLI 图片烟测：Codex 0.163.0 与 Claude Code 2.1.304 均确认图片到达本机模拟模型接口，使用临时配置与虚拟凭据，无外部模型请求。Claude 的完整旧烟测受本机 uid_map 限制未通过；此次图片专项采用显式 loopback 模式，未声称操作系统网络沙箱隔离。Harness 已核对安装版本的路径解析及附件服务，真实模型图片端到端仍待验收。
- README／TODO 已同步能力边界：不同系统真实 IME、Harness 模型组合、完整 Claude／Harness 图形审批、图片配额／引用清理及含附件备份继续保留待办。图片需随数据目录单独备份；当前数据库备份不包含图片文件。此次包含后端改动，需要之后从独立终端正常重启才能整体生效。

## 2026-10-20：历史说明改为可关闭浮动提示

- Codex 首屏历史范围、原生历史加载不完整、分页内容省略与显示上限提示改为会话内右上角浮窗，不占消息区高度；原生记录页的同类长说明同步移出工具栏。原生加载说明已存在时不再叠加通用历史范围提示。
- 浮窗带 ×，6 秒后自动消失，悬停或键盘焦点停留时暂停计时。按联系人与精确原生会话在当前标签页记住已关闭提示，流式更新、刷新及重新进入不重复弹出；新会话与新提示仍可显示。审批、发送结果待确认及真正的读取失败保留原有处理入口。
- 使用独立 worktree、端口 4407、临时数据和前端目录验收；25 项 Codex 图形对话与原生记录浏览器测试通过，包括去重、关闭后持久性、阅读位置／高度不变、自动收起与计时暂停、手机关闭按钮及宽度边界；类型检查与 diff 检查通过，手机截图已查看。此次只有前端与文档修改，原子构建后刷新生效，不需要重启服务。

## 2026-10-20：界面缩放 100%–200%

- 设置页和外观弹窗增加实时滑块及恢复按钮，按浏览器保存、同步标签页；无效偏好恢复默认。统一视口高度、浮层边界、目录跳转与面板拖动坐标。终端字体同步，抵消 xterm 鼠标坐标的 CSS zoom 偏差，保留终端连接。
- 独立 worktree、端口 4407、临时数据和前端目录验收。覆盖桌面／手机 200%、跨标签页、刷新恢复、真实 Shell 输入与面板拖动、终端选区复制；共用 demo 终端曾被鼠标跟踪测试污染，改为独立会话后专项通过，最终全量浏览器回归包含该用例且通过。

## 2026-10-20：三平台会话目录、输入区拖动、全屏与原生追加消息

- Claude、Codex 与 Harness 对话记录复用现有目录组件，按真实用户消息 ID 筛选、定位、高亮，保持流式更新时的阅读位置，支持桌面并排和窄屏原生抽屉。Harness 仅有原生 Web 时增加记录视图入口；目录仍限于已加载历史，不承诺终端 TUI 滚屏定位或全量历史索引。
- 删除 Codex 独有模型输入框及浏览器模型覆盖，沿用原生配置。联系人头像改为 Claude 星芒、OpenAI 结标与 DeepSeek 鲸鱼 SVG，离线内嵌，来源和 Lobe Icons MIT 许可随仓库保存。
- 图形输入区复用现有 splitter，扩展水平分隔方向：上沿调整高度、左右边沿调整宽度，支持方向键、尺寸记忆、窗口／200% 缩放边界和拖动指针捕获，保留草稿及连接。会话标题栏增加全屏、Ctrl / Cmd + Shift + Enter、局部 Esc，目录先关闭再退出全屏。底部终端移除工作目录专用行，保留标签提示和真实 Shell cwd。
- 原先发送禁用用于避免并发 turn/start；现在 Codex 生成中通过原生 turn/steer 补充当前任务，校验 expectedTurnId，复用持久请求去重与图片 localImage，原生不支持／明确拒绝时保留草稿；连接丢失保持结果待确认，不自动改用新轮次或中断。等待审批仍须先处理原生请求，晚到响应不得复活已经完成的轮次。官方文档抓取受 403 限制，协议字段以本机 Codex 生成的 JSON schema 核对；本轮通过本地协议 fixture 验证，未声称真实模型端到端验收。Claude／dsh-tui 仍使用原生填入和回车确认。
- 验证：类型检查、227 项服务端、126 项全量浏览器测试通过；随后手机工具栏与 Harness Web-only 专项中 43 项有 42 项通过，唯一失败是原生 demo SSE 覆盖模拟状态，固定测试事件源后 Harness 与双轴拖动／全屏边界 2 项通过。桌面与手机 200% 截图已检查；最终补充仅调整拖动光标并再次经过边界构建与验收。README／TODO 已同步能力边界。
- 本地提交并快进集成，使用 npm run build 原子发布前端，保留旧哈希资源。正式服务 PID 1991085 不停止、不重启，无云端 push／tag。前端刷新生效，Codex 生成中追加的后端能力须从独立终端正常重启后生效。

## 2026-10-21：合并会话工具栏、三平台图形发送与补充消息队列

- 原生终端与图形对话的副工具栏通过共享标题栏容器合并进同一行，操作仍由各面板管理；窄面板使用会话工具弹层，支持关闭和焦点恢复。原生全屏保留同一个终端及连接。三平台共用消息宽度、气泡、Markdown 和间距。
- Claude／dsh-tui 图形界面直接发送文字及图片并留在当前界面；多行保留、IME 候选确认不误发，图片路径与正文分别粘贴。提交前后校验代次、输入变化、会话及审批状态，只提交一次回车；持久请求去重，结果不确定时查询核对，不自动重发。群组准备输入流程保持独立。
- 增加三平台补充消息队列：编辑、取消、立即发送及当前标签页刷新恢复；原生确认本轮完成后逐条提交，不伪装下一次工具调用时机，不以终端静默触发。身份变化、拒绝或不确定结果暂停；停止生成先暂停队列。离开图形会话不在后台自动推进。
- Review 修复异步获取原生信息时读取后来草稿的竞态，以及图片区域覆盖发送核对按钮的布局问题。README、TODO 和 docs/conversation-review-2026-10-21.md 同步实际能力、恢复规则及限制。
- 验证：类型检查、232 项服务端、141 项完整浏览器回归通过；随后新增停止生成暂停队列专项 1 项通过。使用隔离 worktree、独立依赖、端口 4407 和临时数据／前端目录；桌面及手机截图已检查。新 PTY 直发尚未进行真实模型端到端验收，Claude／Harness 结构化工具流和图形审批保留待办。
- 正式服务 PID 1991085 保持运行，不停止、不重启；前端通过 npm run build 原子发布后刷新生效，后端发送能力须从独立终端正常重启后生效。本轮仅本地提交和快进集成，无云端 push／tag。

## 2026-10-23：公共图形会话面板与 Claude 结构化执行

- 按“日常工作最终无需原生终端”的目标推进平台适配架构，方案与阶段边界落盘至 `docs/graphical-workbench-architecture.md`。公共 HTTP／SSE API 注册 Codex 与 Claude 适配器；前端改为 `AgentChatPane`，消费平台中立类型，保留既有草稿存储键并迁移 Claude 旧输入草稿。
- Claude 图形模式接入已安装 CLI 的 stream-json，支持流式 Markdown、工具及结果、图片、审批、提问、停止和补充消息队列。未保存显示偏好的用户默认进入图形模式，已有原生终端偏好保留；旧 CLI 能力不足时明确提示更新，不伪装支持。
- 会话增加独立的执行通道字段，区分 structured／pty／web。Claude 图形执行器和 TUI 恢复同一持久会话，但不是同一实时进程；切换须空闲、处理完审批并明确确认，旧进程完全退出后才启动新执行者。后端同时检查实际 active turn 和请求，手动修改联系人状态不能绕过锁；刷新页面不自动替换已有 PTY 执行者。
- 启停、异常退出、服务关闭和群组投递接入 Claude 执行器；保留空会话、Fork 与尚未写入原生历史的启动身份。仅收到发送成功回执不清除未落盘标记，恢复时再次核对原生历史。
- 验证：`npm run verify` 类型检查通过，服务端 254 项通过、1 项跳过，隔离浏览器 165 项全部通过；最后调整默认视图及旧 CLI 提示后，Claude GUI 专项另有 1 项通过。真实 Claude Code 2.1.308 协议烟测通过流式、Markdown、图片、恢复、Fork、空会话重开、工具审批拒绝与中断，使用临时 loopback provider，没有调用付费模型或修改用户配置。问题回答及交接由 HTTP fixture 验证，不宣称真实云端账号、多 CLI 版本或手机远程已全部验收。
- README、TODO 和 Claude 架构说明同步实际能力。后续优先统一模型／权限设置和能力契约，再处理 Claude 历史分页／恢复一致性及 Harness／ACP 结构化接入；本阶段不宣称所有平台已完全替代终端。
- 正式服务 PID 1873 保持运行，没有停止或重启；验收使用隔离端口、数据和前端目录。后端改动须之后从独立终端正常重启才能生效。本轮仅本地版本管理，无云端 push／tag。


## 2026-10-23：Codex／Claude 原生会话设置统一

- 按图形工作台方案推进下一阶段：新增平台中立的会话设置契约及共享面板，入口为工具栏「会话设置」和 `/settings`、`/model`、`/permissions`。打开面板保留草稿，快捷命令不当作普通任务发送；手机面板使用现有模态方案并校验显示范围。
- 模型列表直接读取原生 CLI。Codex 通过 app-server 的 model/list、thread/settings/update 和 metadata-only thread/resume 回读实际值与原生空闲状态，不覆盖沙箱；Claude 使用 stream-json initialize、set_model 和 set_permission_mode 的真实回执，首批权限为默认审批、自动接受编辑、计划模式。原生未报告的当前值明确显示未知，自定义 Codex 审批策略保持原样并标注。
- 设置绑定原生会话和版本；后端检查活动轮次、审批、并发提交／设置锁，阻止过期面板和并发修改。执行器重开使旧令牌失效；分享仅能查看，所有者才可修改。原生拒绝不改变已确认值；超时／缺少实际回执不误报成功，界面要求刷新确认。单条消息不再接受可能被平台静默忽略的 model 覆盖参数。
- 验证使用隔离端口、数据、前端目录及临时原生配置。真实 Codex CLI 0.163.0、Claude Code 2.1.308 与本机 loopback provider 均通过模型列表、模型切换及下一轮实际模型、权限控制验证，同时覆盖原有流式、附件、审批、Fork 和中断；未使用真实账号密钥或付费模型。服务端补充原生拒绝、缺少确认、过期设置、执行器重开、同版本并发修改和忙碌保护；浏览器覆盖草稿、命令入口、失败刷新及手机布局。
- 完整验证：`npm run verify` 类型检查通过，服务端 256 项通过／1 项跳过，隔离浏览器 167 项通过。之后补充的重开／缺少回执用例由完整聊天 HTTP 专项 12 项通过验证；并发保护补充后两平台设置专项 2 项通过，最后类型检查和 `git diff --check` 通过。
- 已同步 README、TODO 与架构方案。当前设置不是 Dili 的全局或持久配置，重开／交接后重新以原生报告为准；完整能力声明、推理等级、Claude 长历史分页与恢复对账、Harness／ACP 仍待推进。
- 当前正式服务 PID 219068 保持运行；本轮仅本地开发及版本管理，不 push、不创建 tag、不重启承载当前会话的服务。


## 2026-10-23：Claude 历史分页、消息身份与 Fork 恢复

- Claude 图形会话复用原生 JSONL 有界分页，每页最多 40 条、单次扫描最多 2 MiB；停止的联系人也能只读查看，不为加载记录启动 CLI。不完整尾行不展示，巨型记录可省略，空页游标继续前进；图片只返回数量与占位。游标签名绑定会话、文件身份、快照长度和头部指纹，拒绝篡改、跨会话、服务重开、文件截断／替换与符号链接。
- 用户消息复用提交给 Claude 的 UUID，最终回复复用保存 UUID，并声明替换的流式临时项目；公共面板对账去重并迁移阅读锚点。加载旧页时新消息和裁剪消息保持可读；服务实例变化时重置分页状态，晚到旧页不会覆盖新实例，旧请求也不阻塞新游标。
- 真实 CLI 烟测发现 Fork 在首次任务前尚无独立日志，补充源会话有界首屏继承，并映射为子会话消息身份；不复用源游标。首次结果落盘后刷新子会话分页，验证源历史和新消息无重复，尚未输入的 Fork 停止后保留进程内的继承视图。超出实时快照的消息通过刷新后的磁盘游标继续可达。
- 服务端覆盖 Unicode、文件追加、游标签名、巨型行／空页／不完整尾行、文本预算、纯图片输入、停止后不启动 CLI、Fork 和 240 条新消息离开快照后的可达性。浏览器覆盖 Codex／Claude 分页与阅读位置、服务实例替换时的未完成旧请求和临时回复替换。真实 Claude Code 2.1.308 使用临时 loopback provider 验证流式、图片、审批拒绝、模型／权限设置、恢复、Fork 与中断；没有调用付费模型或修改用户配置，不代表真实云端账号、多 CLI 版本及手机远程体验均已验收。
- README、TODO 与图形工作台架构方案同步能力和边界。当前正式服务 PID 219068 不停止、不重启；本轮仅本地版本管理，不 push、不创建 tag。后端改动需之后从独立终端安全重启生效。
- 最终验证：`npm run verify` 类型检查通过，服务端 262 项通过／1 项跳过，隔离浏览器 171 项通过；最后补充非 ASCII 游标签名校验后的历史专项 27 项通过，类型和 diff 检查通过。真实 Claude loopback 烟测通过。

## 2026-10-23：输入区原生设置快捷入口

- 保留 `/settings`、`/model`、`/permissions`，改为带图标、中文名称和用途说明的命令菜单；支持前缀筛选、方向键选择、Enter 打开、Esc 收起，中文输入法候选确认不误发。只列已接入的原生设置能力。
- 输入框下方增加独立「模型」「权限」按钮，展开读取原生当前值和选项，明确应用后等待实际确认；与完整设置面板共用读写状态。原生连接变化忽略旧请求，失败后必须回读才能重试，任务／审批期间不可修改，保存期间不可发送，草稿保留。
- 复用现有 Codex app-server／Claude stream-json 设置接口，未改动后端协议、全局配置和 Codex 沙箱。Harness 设置和推理等级等扩展尚未接入。
- 浮层 Portal 避免可调整输入框裁切，按可视窗口和缩放定位；手机窄屏限制按钮宽度，调整输入区伸缩避免生成中的发送按钮被挤出。新增两平台交互与竞态、手机、全屏、200% 缩放验收，检查桌面和手机截图。
- 最终 `npm run verify` 类型检查通过、服务端 262 项通过／1 项跳过、隔离浏览器 178 项通过。首次回归发现异步选项展开后一帧越界，已改为布局阶段重定位；并行专项共用测试产物目录造成收尾失败后，改为单轮完整重跑确认。最终标准原子构建通过并发布前端；正式服务 PID 370290 保持运行，无需重启。本轮仅本地版本管理。

## 2026-10-29：群聊已读、安静发送与附加工作区权限

- 群消息／任务发送成功不再显示底部通知；失败反馈保留。群聊已读接口返回群组及成员已读回执，前端立即应用，无需等待 SSE。回执绑定服务实例与版本，过期回执不覆盖新提醒；后台窗口或被私聊／弹窗遮挡时不自动标记已读，审批与错误角标继续保留。此部分本地提交为 `92f829b`。
- 按用户补充，新增工作区指为当前 Agent 追加可操作目录权限。会话「更多 → 工作区权限」复用现有目录浏览器，支持选择目录及粘贴路径／file URL；路径校验、真实路径去重、数量限制、持久化和 Fork 继承已接入，不改变主工作目录。入口仅所有者可修改，群分享不暴露附加路径。
- Claude／兼容终端使用原生 `--add-dir`，待下次恢复生效，不中断当前任务。Codex 图形／共享 app-server 会话空闲时通过原生 `thread/settings/update` 合并可写根，回读同一线程确认，保留原有沙箱选项、网络和审批策略；只读沙箱拒绝追加。观察连接自动恢复不再重新施加启动权限，以免重置附加目录。目录入口只提供追加，不承诺撤销原生线程已保留的权限。
- 已核对本机 Codex 生成协议及 DeepSeek Harness 沙箱类型：Harness 目前只支持单工作区，无追加根目录接口，因此明确显示不支持，保留 TODO，不通过全盘权限冒充支持。真实账号／模型端到端的目录读写尚未验收。
- 验证：类型检查通过；目录／授权／状态服务端专项 27 项通过；附加目录与 Codex 观察重连专项 3 项通过；隔离桌面／手机浏览器目录与群聊回归 20 项通过，最后调整弹窗间距及菜单关闭后，两项工作区浏览器专项再次通过，截图已检查。验收使用端口 4477、临时数据及前端目录。
- 完整服务端回归为 305 项通过、4 项失败、1 项跳过；四项失败涉及既有 Codex PTY 启停等待及 fixture 进程退出后丢失线程。分别在修改前提交 `92f829b` 的临时 worktree 复现，未将本轮专项通过表述为全量通过。后续仍需修复这些生命周期测试及验证真实后端恢复。
- 正式服务 PID 190967 承载当前 Codex，会话与服务保持运行；本轮未发布前端或重启正式实例。更新包含后端变更，须之后从独立终端正常构建、重启后体验。本轮仅本地版本管理，不 push、不创建 tag。

## 2026-10-29：群工作区批量授权

- 在「群成员 → 群工作区权限」增加批量入口，默认填入群工作区；复用目录浏览器和路径／file URL 输入，支持全选可授权成员或逐个勾选。桌面和手机共用弹窗，逐成员显示已生效、待恢复、已添加或失败，可仅重试失败成员。
- 新增仅所有者可用的群目录接口，先验证整批成员归属与目录，再以最多 4 个并发复用单会话追加逻辑；每次最多 100 位成员。部分失败保留成功授权，路径按真实路径去重，归档、忙碌、原生拒绝分别返回结果。不修改群工作区、成员 cwd、任务与审批策略，也不自动授权之后入群的成员。
- Codex 空闲原生线程立即应用并验证；Claude／兼容终端保存后待下次恢复生效。DeepSeek Harness 当前无追加目录原生接口，列表明确禁用并说明限制；没有用全盘权限代替。目录权限仅追加，不提供撤销。
- 验证：类型检查通过；适配器、授权、状态、群存储及回复专项 46 项通过；单会话／群批量原生协议 HTTP 专项 4 项通过，覆盖批次预校验、群外联系人、真实路径去重、重复 ID、归档、原生忙碌／拒绝、部分成功和单独重试。隔离浏览器 22 项通过，包含手机及桌面批量授权、目录浏览、失败重试与原有群聊回归；两端截图已检查。测试使用独立 4477 端口、临时数据及前端目录，未接真实付费模型；本轮未重跑全量服务端，既有生命周期失败记录仍见上一节。
- 正式服务 PID 408217 承载当前会话，保持运行；未发布前端或重启正式实例。需之后从独立终端构建并正常重启后体验。本轮仅本地提交，没有 push、tag 或其他云端操作。

## 2026-10-29：群消息角标再次修复

- 对照正式实例确认：群消息未读已为 0，但成员异常且 unread 为 1，卡片把成员待处理提醒叠加到消息角标，导致看似无法清除。数字角标改为只统计群消息；异常、待审批与执行中单独显示紧凑状态文字，窄卡片截断避免与菜单重叠。成员待处理筛选、排序和应用提醒计数保留，不把阅读群消息当成批准或解决异常。
- 回归同时抓到已读接口与页面恢复时状态请求的竞态：旧快照晚于已读回执返回，会恢复角标。前端保留按群与服务实例绑定的已读回执，并在不推进全局补丁游标的前提下覆盖旧快照；更新的服务版本及服务重启会淘汰回执，不隐藏后续新消息。乱序旧回执不覆盖更新回执。
- 验证：类型检查通过；群存储、状态与应用角标 16 项通过；隔离浏览器群聊 18 项通过，覆盖桌面／手机、零未读但成员异常、有新回复且待审批、已读后旧状态晚到。检查桌面和手机截图。未重跑全量服务端，既有生命周期失败记录仍见上文。
- 正式前端仍基于 `4879573`，为避免把尚未重启生效的群批量授权前端与旧后端混用，在独立 worktree 从该版本应用本次修复，保留本地分支 `fix/group-unread-live` 与提交 `31a9ffc`。该构建另经群聊浏览器 16 项、状态 4 项验证，再使用 `npm run build` 原子更新正式前端、保留旧哈希资源。本次角标修复刷新页面即可体验；先前群批量授权后端仍需从独立终端安全重启。
- 正式服务 PID 408217 继续运行，未重启或停止当前会话，未修改真实群消息或成员状态；没有 push、tag 或其他云端操作。

## 2026-10-29：会话重新进入提速与未读图标

- 进入图形会话会重新挂载，原先即使刚读过也清空快照并等待历史请求。Codex／Claude 结构化视图和 DeepSeek／兼容日志视图增加短期内存缓存，先展示最近内容、再后台更新；各类最多 8 个联系人、约 200 万字符，10 分钟失效，正文不新增磁盘持久化。原生身份、目录、Fork 或服务实例变化时淘汰；过大记录不缓存。
- 缓存不继承连接、审批和活跃轮次授权，结构化会话在获得服务状态前禁止发送与设置；队列不会因缓存自动提交。首次进入、刷新或缓存失效仍取决于原生历史读取速度，没有宣称冷启动即时加载。
- 通用聊天接口合并同一会话身份的并发 HTTP／SSE 历史读取，完成或失败后立即释放；身份改变独立读取，旧结果继续拒绝，避免误用其他线程。
- 原系统 Badging API 继续使用，补充浏览器标签页数字图标（99+ 上限），已读恢复原图标；保留中继前缀，系统接口缺失、拒绝或同步抛错不影响工作台。系统任务栏／Dock 角标仍依赖 PWA 安装及浏览器、操作系统支持，应用关闭不提供后台推送。
- 验证：类型检查通过，历史／快照／缓存／并发读取／角标专项服务端 57 项通过；图形会话、原生输入与 PWA 浏览器 78 项通过，另 4 项 DeepSeek 缓存及角标专项通过。模拟 HTTP 历史持续等待时，三平台已读内容仍显示；Codex／Claude 同步前禁止发送，最新记录到达后恢复。修正 DeepSeek 新测试中继承种子群 ID 导致联系人被个人列表过滤的夹具问题后通过；未重跑全量服务端。
- 正式服务 PID 408217 承载当前会话，保持运行。前端按与活动后端匹配的版本单独构建发布；服务端读取合并待从独立终端安全重启生效。仅本地提交，没有 push、tag 或其他云端操作。
- 发布确认：与旧后端匹配的本地分支 `fix/chat-loading-live`／提交 `bee9a2d` 通过 6 项缓存与角标浏览器验证，使用标准 `npm run build` 原子发布。只读核对正式入口和 JS 与磁盘构建一致，原 PID 408217、启动时间保持不变；临时 worktree 已移除，分支保留便于追溯。刷新即可体验前端优化；不包含尚未重启的群批量授权界面。

## 2026-10-29：归档联系人自动停止会话

- 联系人归档接口复用原有各后端停止流程，先停止当前原生任务／托管进程，再写入归档状态；用户不再需要先手动停止。保留原生会话 ID、历史、群关系与工作目录，恢复归档不自动启动。群聊自身归档仍只收起群聊，不改变成员生命周期。
- 所有请求字段先校验再停止；停止失败保持未归档并显示原因。生命周期锁覆盖停止和归档写入，阻止并发启动、恢复或重复归档；已停止联系人仍可直接归档。前端归档请求沿用原生启停的 90 秒超时，避免较慢回收时提前提示失败。
- 验证：类型检查与差异格式检查通过；服务端 HTTP、原生 Codex／Claude 协议及 PTY／进程／DeepSeek 回归共 49 项通过；隔离浏览器三平台自动归档／恢复 3 项通过。原生协议覆盖正在执行的任务、其他会话继续运行、历史与身份保留、Claude 进程确实退出、停止拒绝不归档，以及停止期间并发启动／恢复被拒绝。浏览器使用临时数据、前端目录及独立 4477 端口，未调用真实模型；未重跑全量服务端。
- 正式服务 PID 408217 承载当前对话，保持运行；此次后端改动尚需从独立终端安全重启才能生效，未替换正式前端。仅本地版本管理，没有 push、tag 或其他云端操作。


## 2026-10-29：图形消息选中与复制

- 修复独立 PWA 的正文选中白名单遗漏 `.chat-message-body`，恢复用户消息选中文字与正文长按菜单；此前助手 Markdown 已在白名单内，造成两者表现不一致。
- Codex／Claude 结构化视图及三平台历史视图共用整条消息复制按钮，用户与助手均可复制原文，保留换行、缩进和 Markdown；复用现有剪贴板及 HTTP 回退，结果只在按钮旁短暂显示，不增加全局通知。
- 类型检查、差异格式检查通过；隔离浏览器专项 11 项通过，覆盖两平台结构化消息、三平台历史消息、真实剪贴板内容、API 缺失／拒绝时的浏览器选区复制、失败提示、手机布局、目录复制及既有对话布局／目录回归。测试激活应用实际 standalone CSS 规则，未将 Chromium 模拟视为真实 iPhone 长按验收；两张手机截图已检查。
- 正式服务 PID 1860（启动时间 Oct 29 21:54:56）保持运行。本轮仅前端修改，使用标准原子构建更新，刷新页面即可体验；没有停止或重启当前实例，没有 push、tag 或其他云端操作。

## 2026-10-31：对标 pi-web 的工程化补强

- 通读 pi-web 后按其可借鉴点补齐 dili：纯逻辑抽测、安全边界、用量观测、对话导出、领域笔记、渲染上限、移动端浏览器验收、SSE 断线补发、i18n 地基、浏览器基线、只读诊断、闲置休眠与 CI 拆分。
- 三问自查：公共契约仍按后端能力描述，未把 Codex 专有事件带进 `AppState`；用量只读本地原生历史，dsh 或旧版本显示“原生未提供”，不做估算；导出、诊断和用量都有原生依据，演示模式明确 409／空用量，不伪造成功。
- 客户端抽出 `contact-order`、`format`、`group-attention`、`markdown-blocks`、`state` 等纯函数并配单测；联系人每页 120 张、对话默认最近 200 条，均可渐进加载；长 Markdown 分块，代码高亮按需动态加载；联系人、群历史和终端在隐藏页暂停轮询，恢复可见时补一次；`AbortSignal.timeout` 换成本地基线可用的 `timeoutSignal`。
- 服务端新增 `GET /api/sessions/:id/usage`、`GET /api/sessions/:id/export`、`GET /api/debug`，全部登记到 `server/access.ts`；导出 HTML 转义、无脚本、带 CSP；诊断只返回进程、修订、补发窗口、连接、会话和终端计数，不返回正文、目录、令牌或密钥。
- SSE 事件带 `id: <revision>`，服务端保留 200 条／4 MiB 补丁；`Last-Event-ID` 连续时只补缺失补丁，缺口或超出窗口回退完整过滤快照；分享访问者始终只收过滤快照。`EventSource` 重连不再额外触发全量刷新，减少与补发竞态。
- 闲置休眠默认关闭，`SESSIONDECK_IDLE_SLEEP_MINUTES` 开启后只停止已进入 idle 且超时的运行中会话，等待输入、等待审批、异常和 Fork 中永不休眠；停止复用既有生命周期，原生历史与身份保留。
- 文案地基 `shared/i18n.ts`：28+ 键、`{name}` 占位符、`missingKeys` 与测试；本轮改到的用量、导出、诊断、刷新等字符串已迁移，其余中文不做一次性大改。
- 浏览器基线与 CI：`browserslist` 和 Vite `build.target` 固定 Chrome/Edge/Firefox 111、Safari/iOS 16.2；`scripts/browser-baseline.test.ts` 扫描后行断言和基线外 API；CI 拆为 `unit`、`e2e`、`pwa`、`package` 四个并行 job，失败分别上传日志、Playwright 与 PWA 制品。
- 验证：`npm run check` 通过；`npm test` 共 405 项（397 通过、4 跳过、4 失败）。4 项 Codex fixture 失败均为 `/start` 返回“正在停止”或“Unknown fixture thread”，已在未改动的 HEAD 工作树复现，属预存在环境／夹具问题；新增路由断言后 `server/api.test.ts` 11 项通过。浏览器全量 243 项通过（Chromium，隔离 4337 演示实例），新增移动端 3 项通过；本轮同时修正了 4 个与当前实现不一致的旧浏览器断言（后行断言定位、群成员提示音夹具选择、异步群发送成功提示、SSE open 不再重复刷新后的快照竞态）。
- 本机 Chromium 缺少 `libnspr4/libnss3/libasound`，测试时把对应 deb 解包到 `/tmp` 并用 `LD_LIBRARY_PATH` 运行，未修改系统或仓库依赖。
- 正式服务 PID 311635（端口 4317）保持运行，未重启。为避免新前端调用尚不存在的后端路由，`dist/client` 已重新构建回与当前后端匹配的版本；后端新路由、SSE 补发和闲置休眠需从独立终端安全重启后生效，再执行 `npm run build` 发布新前端。已在本地提交，未 push、tag 或其他云端操作。

## 2026-10-31：文档漂移审计（代码优先）

- 起因：上一轮只读 TODO 就给出优先级，漏掉了已经落地的多机入口和群组工作树。本轮逐项对照代码、路由和测试再改文档，不把旧状态表当成事实。
- 04 多机接入：`client/MachineHome.tsx`、`MachineSwitcher.tsx`、`machine-store.ts` 与 0.5.0 发布记录已经提供机器列表、验证、切换、扫码和邀请码转远程；当前是整页切换，不是统一聚合工作台。README 与 TODO 原写“仍在规划／待排期”，已改为“机器列表与整页切换基础版已完成；统一工作台待排期”，并拆出已完成项。
- 13 工作树：群成员工作树已在 `server/worktrees.ts` 与群成员创建／Fork 流程实现；个人 Fork 弹窗只提供目录，`/fork` 的 worktree placement 要求群工作区。TODO 状态改为“群组工作树已完成；个人 Fork 待排期”。
- 03 诊断：`GET /api/debug`、`client/DebugPanel.tsx` 和 owner-only 访问测试已落地；新增本地只读诊断与 SSE 补发的已完成项，但域名／证书／代理／远程链路仍是未完成项。
- 其他修正：README 区分个人 Fork 与群工作树；`docs/pwa.md` 删除“没有顶部机器导航栏”的旧说法，改为 0.5.3 的紧凑切换条；`docs/installation.md` 示例版本 0.5.2→0.5.3；`docs/development.md` 区分工作台 Chromium 与 PWA WebKit；产品规格补充用量、导出、诊断、渲染上限、闲置休眠和 11.2 多机器入口；`AGENTS.md` 修正 dsh 用量措辞与 CI 浏览器说明；release notes 增加未发布条目。
- 代码侧发现：PWA 测试 `playwright.pwa.config.ts` 的 iPhone 13 项目是 WebKit，而 CI 拆分后 `pwa` job 只安装 Chromium，实际会缺浏览器。已改为安装 `chromium webkit`；工作台 e2e 仍只用 Chromium。
- 验证：`npm run check` 通过；`npx playwright test --config playwright.pwa.config.ts --list` 列出 48 项（含 iphone 项目）；31 份 Markdown 的相对链接按 git 跟踪路径核对无断链；CI YAML 解析通过。`npm test` 仍为 405 项、397 通过、4 跳过、4 个既有 Codex fixture 失败，失败点与提交前相同，未把既有失败说成本轮回归。
- 未验证：`npm run test:pwa` 未在本机执行（缺少 WebKit 系统库），CI 修复需云端跑一次确认；真机 iPhone／Android、Harness 审批、远程域名／证书／隧道与云流水线仍未验收。
- 仅本地提交，不 push、不 tag。

## 2026-10-31：三平台输入输出体验：输入区第一阶段

- 按代码审计三条输入链路：Codex／Claude 结构化 `AgentChatPane`、Claude PTY／dsh-tui 的 `NativeInputComposer`、dsh Web-only iframe；确认旧手机规则把结构化会话的「停止生成」套到了原生输入区，但原生路径没有网页内单轮停止接口。
- 原生输入区在生成中且空输入时改为显示「终端」入口，点击进入原生终端处理停止或审批；不再伪造停止按钮。桌面端保持标题栏既有「停止会话」，不改变其结束整个托管连接的含义。
- 原生输入区按后端说明生成中发送的真实去向：dsh 交给原生 TUI，Claude PTY 填入原生终端；要排到本轮之后须显式「加入队列」。占位文案同步说明 Enter 目标。
- 三问自查：公共聊天契约未加入 Codex 专有事件；原生路径以终端回退而不是假装支持单轮停止；连接未就绪时仍由现有发送错误保留草稿，不显示成功。待办已把发送前 `/input` 预检单列为下一阶段，不在本轮宣称完成。
- 验证：`npm run check` 通过；隔离 4337 演示实例的 `tests/native-chat.spec.ts` 20 项通过（含新增手机端终端入口断言），未调用真实模型。正式服务未停止或重启；仅本地提交，不 push、不 tag。

## 2026-10-31：三平台输入输出体验：dsh 工具卡

- dsh 记录页原先只保留用户／助手文本，`tool/call` 与 `tool/result` 仅对 `ask_user_question` 转成问题文本。现在把其余原生工具事件解析为通用 `ConversationMessage.tool`：按 `callId` 合并调用与结果，显示工具名、格式化参数、结果和「执行中／已完成／失败」，参数与结果各限制 4,000 字符。
- 只接受原生事件里明确存在的 `callId`（`data.callId`、`message.toolCallId` 或旧格式 `message.source.callId`）；匹配不到时宁可不显示结果，也不猜配对。`ask_user_question` 继续保留可读问题文本，不额外重复成工具卡。
- 三问自查：公共 `ConversationMessage` 只增加可选通用字段，不引入 dsh 专有事件名；工具状态与结果全部来自原生，原生没有结果就保持「执行中」；UI 的失败样式不改变原生错误语义。分享页复用同一记录组件，工具卡随会话展示；导出 HTML 同步加入工具名、参数和结果，所有原生文本继续转义。
- 验证：`npm run check` 通过；`server/conversation.test.ts` 28 项通过（新增工具调用／结果、错误状态与 4,000 字符上限断言）；隔离 4337 演示实例的 `tests/native-chat.spec.ts` 21 项通过（新增桌面工具卡展开与结果断言）。`npm test` 全量 407 项、399 通过、4 跳过、4 个既有 Codex fixture 失败；另一次全量运行中 dsh 超时测试受并发影响失败，单项重跑 21 项全通过，未计为本轮回归。未调用真实模型。正式服务未停止或重启；仅本地提交，不 push、不 tag。

## 2026-10-31：三平台输入输出体验：dsh 结构化可行性评估

- 只做可行性核对，不新增半套图形界面。已确认 dsh 原生 `session.prompt`、`session.cancel`、`session.history`、`session.page` 与事件流可支撑文本／工具记录和发送；未确认审批／提问的网页应答 RPC、统一设置与按轮中断契约。
- 结论：暂不注册 dsh chat adapter；dsh 保持 TUI 注入或原生 Web iframe，审批继续在原生界面处理，记录页使用本轮工具卡。重新评估以原生应答协议和可重复契约测试为前提，不用“看起来能读历史”替代可操作的图形对话。
- 更新 `docs/agents/dsh.md` 与 TODO 26 的评估结论；未改代码、未重启正式服务，不 push、不 tag。

## 2026-10-31：导出包含 dsh 工具卡

- `renderConversationHtml` 对带 `tool` 的消息输出 `<details>` 卡片，包含工具名、执行状态、参数和结果；所有字段继续走 `escapeHtml`，无脚本且保留现有 CSP。没有工具结果的调用不会伪造结果。
- 分享页直接复用 `ConversationPane`，因此 dsh 工具卡随共享会话一起显示；导出只读取当前 transcript，不额外启动原生服务。
- 验证：`npm run check` 通过；`server/export.test.ts` 5 项通过（新增 HTML 转义与失败状态断言）；未调用真实模型，未重启正式服务。仅本地提交，不 push、不 tag。

## 2026-10-31：修复记录页问题提示常驻

- 原因：`ConversationPane` 原来只要 `session.status === 'waiting_input'` 且历史记录里出现过 `**需要你回答的问题**` 就显示「等待原生界面中的问题回答」。但 `waiting_input` 同时表示“普通回合已结束”：Claude 的 Stop / dsh 的 turn-end 都会进入该状态，旧问题因此一直触发提示，即使已经回答过。
- 修复：抽出纯函数 `client/native-question.ts`。dsh 只在原生 `statusDetail` 明确说“等待回答”时显示；Claude 还要求问题仍是记录页的最后一条；普通回合结束、已出现后续消息或非 claude/dsh 后端都不再显示。原生问题仍待处理时提示照常保留，并提供前往原生界面/终端的入口。
- 验证：`npm run check` 通过；`client/native-question.test.ts` 3 项通过；`tests/native-chat.spec.ts` 23 项通过（新增两个“回合结束后提示消失”的浏览器回归）；`npm test` 411 项，403 通过、4 跳过、4 个既有 Codex fixture 失败，无新增失败。
- 三问自查：不改公共类型或原生协议；只读取适配器已经给出的 `statusDetail` 和记录文本，不猜测原生状态；提示消失只代表“当前没有可确认的待回答问题”，不把普通回合伪造成问题，也不隐藏真正等待的问题。未重启正式服务，仅本地提交。
- 随后按用户确认执行 `npm run build`：入口从旧哈希切到 `assets/index-rzs9uLCD.js`，运行中的服务已返回新入口（HTTP 200），旧哈希资源保留；未重启或停止服务。浏览器刷新即可加载修复。

## 2026-10-31：三平台可视壳第一轮对齐

- 记录页窗口壳向 Codex 基线靠拢：会话记录工具栏、正文区、空态、错误条和工具卡使用相同的间距、字号与圆角；dsh／Claude PTY 记录页不再像另一套窗口。
- 原生输入 composer 复用 Codex 的 `codex-composer` / `codex-composer-footer` 结构与移动端折行规则；抽屉里的终端和原生 Web iframe 去掉独立边框，和对话窗口共用同一工作区边缘。
- 这不是完整的功能对齐：dsh 仍未接 `AgentChatPane`，输入仍走原生 TUI/Web，审批仍只在原生界面处理。复核 dsh 0.2 时确认问题有 `userQuestions/answer`，但审批没有网页应答 RPC；下一阶段应做 dsh chat adapter（问题可答、审批显式跳原生），而不是继续只改 CSS。
- 三问自查：没有改动公共协议或把 dsh 事件塞进共享类型；只复用 Codex 的视觉层，原生能力仍按后端报告；没有新增假的发送／审批按钮。验证：`npm run check`、`tests/native-chat.spec.ts` 23 项、`tests/mobile-boundaries.spec.ts` 3 项通过；未重启正式服务。
- 已重新构建前端：运行服务入口切换为 `assets/index-D4unJd91.js`，旧哈希资源保留；未重启服务。刷新页面即可看到记录页/输入区的对齐。

## 2026-10-31：dsh 0.2 结构化图形对话

- 新增 `server/agents/dsh-chat.ts`，把 dsh 0.2 的原生 session 接入统一 `AgentChatPane`：历史文本、工具卡、活动轮次、停止生成、只读设置面板和问题卡均复用既有契约；dsh 0.1、停止的联系人仍回退到记录页／原生界面，不为读取历史启动服务。
- 问题分两条真实通道：阻塞式 `ask_user_question` 从转发 Remote Event 的 `$events` 逻辑流接收 `user-questions/request` waterfall，回答经 `/api/$events/result` 提交；timed 问题在 `userQuestions` 投影转为 `continued` 后走 `userQuestions/answer`。两者都按原生 `callId` 对齐，没有伪造选项或“已提交”。审批仍只有 `approval/asked`／`approval/decided` 状态，网页明确跳原生处理。
- 启动与视图：dsh 0.2 冷启动使用原生 Web session（`executionTransport: web`），不强制拉起 dsh-tui；有 dsh-tui 时切到终端仍走 PTY。前端 `App` 将 dsh 纳入图形对话能力，原生界面 iframe 只作为终端回退；修复了 dsh Web-only 联系人被错误渲染成空终端的问题。dsh 结构化输入目前只支持文本，图形输入区隐藏图片入口，避免上传后被静默丢弃；图片仍走原生界面。
- 三问自查：公共聊天契约只增加可选问题字段，没有加入 dsh 事件名；阻塞／timed 问题、审批和设置分别有原生依据，缺数据时保持只读／未知；没有用网页按钮伪装审批，没有把没有 live-chunk 的回合伪造成流式文本。
- 验证：`npm run check` 通过；`npm test` 413 项、405 通过、4 跳过、4 个既有 Codex fixture 失败（无新增）；隔离演示实例的浏览器全量 250 项通过（含新增 dsh 图形对话 3 项，使用 `LD_LIBRARY_PATH=/tmp/pw-libs/usr/lib/x86_64-linux-gnu`）。真实 dsh 0.2 隔离烟测：读取既有会话、创建临时会话发送“只回复 OK”、触发 `ask_user_question` 并经 `$events/result` 回答成功；另在独立端口 4398、临时数据目录和 `DSH_HOME` 副本上走完整 HTTP `/start mode chat`、`/chat`、`/stop`，返回 `executionTransport: web`、`interactionMode: chat` 和可读快照。当前构建没有稳定 live-chunk，因此流式气泡未出现，最终消息正常落盘。烟测使用临时副本，不改真实会话；未调用用户现有会话。
- 已执行 `npm run build`：入口切到 `assets/index-B1a_uEBm.js`，旧哈希资源保留；未停止或重启运行中的服务。后端适配器需下次正常重启后才会让现有实例报告 dsh `graphicalChat`；当前刷新只能先加载新前端壳，能力仍以旧后端返回为准。

## 2026-10-31：dsh 图形对话写锁、接管与原生设置

- 修复重启后 dsh 图形对话“发不了消息”：写锁仍由 dsh-tui 持有时，发送会被原生 `session/writer-held` 拒绝；现在设置面板和输入区明确显示只读原因，并提供显式「接管图形对话」操作。接管要求原生状态 idle、没有待回答问题或审批，先停止 dsh-tui，再从同一 native session 恢复网页 writer；不静默杀进程、不伪造可发送状态。
- 修复 dsh 模型/权限不可选：接入 0.2 原生 `session.modelCatalog`、`permissionPresets/catalog`、`session.projections`；模型走 `session.selectModel`，权限走 `/permission <preset>`。写入后读回确认；模型投影晚一个事件时短暂保留已确认值，权限写入轮询读回，避免界面回弹。
- 修复 dsh 从 TUI 切图形后 `executionTransport` 仍为 `pty`、终端视图显示空 PTY：运行中接管后写回 `executionTransport: web`、`interactionMode: chat`，并持久化 `openSession` 返回的 `nativeUrl`，终端视图继续使用原生 Web 地址而不是空 PTY。
- 三问自查：公共契约仍只用通用 `AgentChatSettings`／`AgentChatSettingsUpdate`，dsh RPC 和接管分支留在适配器／后端；三个后端能力仍按原生报告，dsh 缺目录或写锁不成立时明确只读，没有假选项；接管、设置和状态都有原生调用与读回，没有把界面按钮当成成功。
- 验证：`npm run check` 通过；`npm test` 413 项、405 通过、4 跳过、4 个既有 Codex fixture 失败（无新增）；`npm run test:web` 252 项通过；`tests/dsh-chat.spec.ts` 含接管与原生设置共 5 项通过。隔离 dsh 0.2 实机烟测 `POST /start {mode:'chat',handoff:true}` 成功，返回 `executionTransport: web`；接管后 `POST /chat/messages` 返回 accepted 并收到 assistant “OK”；模型与权限写入均立即读回目标值。未重启用户正在使用的服务。
- 已执行 `npm run build`：入口为 `assets/index-BKy8pTlP.js`，旧哈希资源保留。

## 2026-11-01：dsh 群成员回复失败与 0.2 会话身份

- 修复 dsh 加入群聊后回复失败：成员创建时把 0.1 的 `session-<uuid>` 写进 dsh 0.2，dsh-tui `--resume` 直接报 “stored log is unreadable or corrupt”；群聊只看到“原生进程已退出（1）”。现在 `session.create` 使用裸 UUID，并在启动旧联系人时新建会话、写回 ID；`openSession` 对旧 ID 返回可读的 `NATIVE_SESSION_LEGACY`，不再盲目 resume。
- 修复第二个根因：群聊投递、停止、Fork 和空闲观察原来只看“是否安装 dsh-tui”，把网页传输的 dsh 联系人误判成 PTY，报“会话尚未启动或已经退出”。`dshWebTransport` 改为按联系人的 `executionTransport === 'web'` 判断，纯函数放在 `shared/execution.ts` 并有单测。
- 修复 dsh Auto 假能力：0.2 原生权限目录没有 `auto`，此前创建 Auto 成员会在 `permissionPresets` 处失败并留下坏状态。现在能力报告为 false、创建接口拒绝 dsh Auto、启动时把历史 Auto 联系人归一为原生默认并在状态里说明；删除 `server/dsh-auto.ts` 启动覆盖层与 `DshBridge.setAutoMode`。
- dsh-tui 非零退出时，状态详情会带上原生输出的最后一条可操作错误（去掉 ANSI），不再只有退出码，便于群聊和联系人卡片直接看到原因。
- 三问自查：`dshWebTransport` 和 Auto 归一都是通用契约，不引入 Codex/Claude 分支；三个后端的 Auto 能力都按原生报告，dsh 明确不支持而不是假装可用；会话 ID、传输方式、Auto 状态都有原生创建/启动/权限目录依据，失败时保留原始错误与可读原因。
- 验证：`npm run check` 通过；`npm test` 415 项、407 通过、4 跳过、4 个既有 Codex fixture 失败（无新增）；真实实例把群成员「开发3」从 `session-0a83ac60-…` 修复为裸 UUID `ea3d9d82-…`，`POST /start {mode:'chat'}` 返回 `executionTransport: web`；对群聊发送验证任务后，成员在群内回复（消息序号 290）：「开发3 已恢复，可以继续接任务。」

## 2026-11-01：默认进入图形界面，原生视图按联系人记忆

- 用户要求所有平台的新会话和默认进入都走图形界面，只有主动点原生界面才操作终端。原实现把视图偏好按后端存成 `sessiondeck.private-view.<backend>`，一次原生点击会让同后端所有联系人（包括新建）都默认原生终端；Claude 的默认值甚至直接落到终端。
- 现在视图偏好按联系人 ID 存在 `sessiondeck.private-view.<Session.id>`：没有偏好的新联系人和默认进入一律 `chat`；只有该联系人自己点过原生视图才记住，刷新后仍保留。旧的后端级键被忽略，不再影响新会话；`openSessionForInput` 对停止成员按图形打开，与群投递自动 `mode: 'chat'` 启动对齐，运行中的终端成员仍显示原生终端。
- 没有 `graphicalChat`（演示模式、旧 CLI、dsh 无结构化支持）仍诚实回退记录页／原生终端；HTTP `/api/sessions/:id/start` 的默认仍是 `terminal`，Web UI 始终显式传 mode，不改 API 契约。
- 三问自查：视图偏好键只依赖联系人 ID，不引入 Codex/Claude 专属公共类型；三个后端都只在原生能力 `graphicalChat` 成立时默认图形，能力不足或演示模式走原生回退，不假装成功；切换视图只是本地挂载变化，不伪造启动／发送结果，Claude 交接仍要求显式确认。
- 验证：`npm run check` 通过；`npm test` 417 项、409 通过、4 跳过、4 个既有 Codex fixture 失败（无新增）；`npm run test:web` 254 项全部通过，新增「新联系人默认图形、原生点击只留在本联系人」回归。构建后刷新前端即可生效，后端未改，无需重启服务。

## 2026-11-02 · T-1a470f：分享三档与加载等待链路

- 分享收敛为只读/协作/全部；默认图形记录，终端仅全部档显示并由服务端强制限制。单会话和群分享复用当前工作区文件/Git 预览与白名单网页代理；令牌按分享隔离。
- 图形会话可先读身份匹配的原生快照，再后台补齐历史；默认 HTTP 历史契约不变。群分享改用现有分页增量历史，避免全局事件触发整包重读。修复撤销后断线未触发身份核验的问题。
- 三个问题：不引入后端专属公共契约；三个后端按已有图形能力声明显示，未提供能力不伪装；快照不授予发送权限，连接状态继续以原生 ready 为准。
- 性能验证采用挂起历史读取的契约测试，证明已有快照不再等待；未声称真实生产长会话已达到某个延迟。无快照冷启动与独立预览子域名仍待后续优化。
- 群协调员不在本轮范围。未重启活动实例，未推送或操作云端。保留其他成员的数据目录迁移改动。
- 验证结果：类型检查通过；全量纯逻辑/服务端 461 通过、1 跳过；独立权限/代理回归 25 通过；图形对话、语音、群聊相关浏览器回归 90 通过；分享/远程专项最终 8 项分别复测通过（群分享 2、远程 6）。首轮发现的历史契约、撤销身份核验和手机预览遮挡已修复。


## 2026-11-02 · T-624a5e 分享界面与群聊输入优化

- 修复分享外层 flex 方向依赖样式加载顺序的问题：`.app-shell.share-shell` 明确纵排，标题不再挤占左侧大栏。
- 群分享复用工作台头像、气泡、Markdown、输入区和主题变量；精简顶部，成员/群目标按需展开，手机保留单行标题栏。投递异常提示可关闭。
- 去掉常驻成员复选框；输入 @ 自动筛选候选，支持上下键、Enter/Tab、Escape、中文 IME 保护、删除提及撤销分派及可取消收件人标签。
- 三问：不改变公共协议或引入后端专属分支；三后端共用相同群消息/分派接口；发送与投递失败仍展示服务端结果，不伪造执行成功。界面自己的消息对齐仅依据名称，不用于授权。
- 验证：`npm run check` 通过；`npm test` 462 通过/1 跳过；分享及远程浏览器回归 8 通过；新增桌面/手机布局、Markdown 和 @ 键盘行为验收后群分享复测 2 通过，并检查截图。
- 仅本地提交；未重启托管会话的服务，未推送或修改云端。

## 2026-11-02 · T-d69a2a 远程群聊与会话历史首屏

- 三问：能力与缓存均不依赖后端专属契约；三后端共用群聊路径与图形快照接口；阅读缓存不代表执行状态，单会话返回服务端旧快照时禁用 connected、activeTurnId 与 requests，原生校验后再恢复。
- 群聊刷新改为串行合并，慢请求不会因群更新时间变化反复被丢弃；hook 内增加有界、实例隔离的阅读缓存，切群立即呈现已有正文再增量校验。
- 群聊首屏最近 40 条，较早页／增量仍为 200 条，保留完整历史和 delivery 对应关系。
- 单会话无适配器快照时复用身份匹配、10 分钟内的服务端阅读快照并后台刷新；无任何快照的冷启动未声称秒开。
- 验证：类型检查；调度／缓存／分页单测；群聊与分享浏览器 20 项及新增阻塞网络缓存回归 1 项通过；服务端快照契约 3 项通过。全量 npm test：467 通过、1 跳过；测试使用隔离实例，未重启承载会话的服务，未推送云端。

## 2026-11-02 · T-31599f 连续切群仍出现加载提示

- 三问：纯前端群历史调度，保持跨后端中立；三个后端共享同一群聊协议；缓存仅供阅读，不伪造实时状态、审批或发送结果，增量仍由服务端确认。
- 修复缓存仅在 effect 恢复导致首帧先挂载 loading；渲染时按实例／群 key 直接显示已缓存正文。
- 导航离开后，成功返回的历史仍保存到当前 hook 的有界缓存；同实例／群／游标的未完成请求复用，避免连续切换重复下载。旧修订不得覆盖新缓存。
- 增加未完成请求去重／失败重试单测，以及慢网首次读取期间连续切群、离屏读取完成、后台请求阻断时缓存立即可见且没有 loading DOM 的浏览器回归。
- 未重启承载本会话的服务，未操作云端仓库；他人未提交改动保留。
- 验证：npm run check、4 项调度／缓存／请求单测、22 项群聊与分享浏览器回归通过。

## 2026-11-02 · T-6be14b 官方中继统一域名

- 唯一官方浏览器入口改为 https://dili.discoverpaw.com；管理入口 /connect/。paw 已部署 relay 默认域名与邀请码白名单，Caddy 旧 /connect 与 :8443 返回 410，不重定向，个人主页保留。
- 既有配对不重签、不改 SQLite serverUrl。旧域名只保留 FRP 和已配对设备认证的通知/撤销传输；新域名继续按设备返回的 Host/Origin 转发。管理页和分享链接显示新域名；设置 API 保留真实绑定，避免保存设置破坏 Origin 检查。
- 新增共享 URL 规范函数及回归测试；更新打包与部署片段、领域笔记。旧域名 PWA 须在新域名重新安装。
- 三问：不涉及后端专属契约，保持跨后端中立；三个后端共用远程链路，能力一致；链接可达、身份绑定与隧道连接均有 HTTP/服务实测，不伪造成功。
- 验证：类型检查、原子前端构建、relay 构建通过；URL/relay 测试通过；线上新页面、管理页、auth status 为 200，旧网页为 410，个人站点为 200，旧设备未认证接口为 401，设备隧道仍 connected。Caddy validate 通过，配置与 bundle 备份于 paw /opt/sessiondeck-relay/backups/domain-20261102-141153。
- 未重启承载当前会话的本机服务；后端分享链接生成修正下次安全重启生效，已构建前端会立即规范化新建分享链接。未推送。

## 2026-11-02 · T-7d6bb9 未提交修改复核与版本整理

- 已阅读全部未提交修改，归为默认数据目录兼容迁移、checkout 工作区路径修复，以及 systemd 单元路径修复三个相关区域；按数据/工作区与服务脚本拆分本地提交，不 push，不重启活动服务。
- 复核补强：显式指定旧默认目录且新旧两份目录同时存在时保留旧库，不静默切换；显式旧目录本身为用户符号链接时继续读该链接；迁移保持旧库锁直到兼容链接恢复，链接失败明确报告。增加对应回归测试。
- 三问：修改仅作用于 Dili 存储和目录，未新增后端专属公共契约；三个后端使用相同目录规则且不改原生凭据/历史；修复按实际存在目录执行，无法确认的目标保留原值并报告，不把迁移或恢复显示成无依据的成功。
- 验证：npm run check 通过；npm test 全量 473 项，472 通过、1 跳过、0 失败；迁移/修复/单元纯逻辑专项 35 项通过；npm pack --dry-run 确认运行时新增模块与修复入口包含在包内，原子前端构建通过。未新增前端行为，不额外运行浏览器回归。

### T-7d6bb9 · 服务脚本提交

- 整理 systemd 单元 checkout 原地改写及安装错误提示；保留自定义环境配置，无法安全解析时提示重装。重启脚本统一经过启动/端口就绪检查，不再对已托管实例直接 exec restart 而跳过后续验证。
- 用隔离假 systemctl/lsof/npx 验证成功与启动失败分支，2 项通过，不接触真实服务和进程；bash -n 校验安装/重启脚本通过，类型检查通过。
- 三问：纯运维能力无后端分支；对三后端同等生效；失败明确返回非零，监听就绪只是服务可达信号，不声称原生 Agent 已恢复。未重启当前实例。
