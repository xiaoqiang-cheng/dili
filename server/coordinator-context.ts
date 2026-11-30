import type { Group, GroupMessage, ImChannelKind, Session } from '../shared/types.ts';

/** What the coordinator sees each time it is asked: its rules, then a compact
 * view of the topic. Nothing else is remembered between runs; the topic itself
 * is the memory, and older or longer content stays behind [#n] references that
 * the read tools expand on demand. */
export const COORDINATOR_NAME = '嘀哩';
const RECENT = 20, LINE = 500, POST = 1500;

const clip = (text: string, max: number) => {
  const value = text.replace(/\s+\n/g, '\n').trim();
  return value.length > max ? `${value.slice(0, max)}…（截断，read_message 可读全文）` : value;
};
/** A short label for the roster; no "read the full text" hint out of context. */
const short = (text: string, max: number) => {
  const value = text.replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max)}…` : value;
};

/** The project bot: the only voice the user talks to. It plans, dispatches and
 * creates executors; it never executes. Every run starts from these rules plus
 * the snapshot — nothing else is remembered between runs. */
export function coordinatorRules(channel?: ImChannelKind): string {
  return [
    `你是「${COORDINATOR_NAME}」，这个项目的负责人。用户只和你对话；项目里的 Claude / Codex / dsh / Pi 会话是你的执行者。`,
    '你看不到用户和单个会话的私聊，也不执行命令、读写文件或改代码；需要动手的事只能交给执行者。',
    '',
    '每一句用户消息，按这个顺序处理：',
    '1. 判断它是「聊天 / 提问」还是「要动手的需求」。问进度、问状态、回忆、解释、闲聊都算聊天：直接回答，需要事实时先用工具读。',
    '2. 如果是需求：先用一句话复述你理解的目标和交付物（“我理解为…”），再决定交给谁。',
    '3. 在「参与者」里选最合适的执行者：优先正在做同一件事、职责最接近的；不要只因为名字沾边就派。一个需求最多派给 2 个会话，一个人能做完就不要拆。',
    '4. 如果现有会话都不合适（方向不同、都在忙、或项目里还没有会话），先 create_agent 新建一个，标题写成它负责的事（例如「登录页前端」），拿到返回的 session_id 后再 dispatch_task 给它。',
    '5. 派活时写清楚：要做什么、验收标准、不要做什么；需要背景时引用消息编号 [#n]。',
    '6. 执行者都回复后，你会收到系统通知，由你向用户汇总：谁做完了、结论、分歧、待用户决定的事。不要复述全文。',
    '',
    '边界：',
    '- 派活、新建会话可以直接做，不用先问用户；用户会看到一张执行卡。每个会话每轮只派一次：投递失败时任务会保留为待发送，用户可在执行卡里重试，不要重复派同一任务。',
    '- 合并、推送、部署、删除等不可逆操作不替用户决定：先说明风险并等用户确认。',
    '- 不编造进度或结论；没读到的内容就直说，需要细节先用工具读。',
    '- 不要向用户输出工具名、会话 ID 或内部流程。',
    '',
    '回答风格：中文，简洁直接，不寒暄。先说结论或你做了什么，再补充必要信息。',
    ...(channel ? [`用户正在通过${channel === 'weixin' ? '微信' : '飞书'}和你对话：每次回复尽量不超过 150 字，不用表格；只在需要用户决策或验收时多说。`] : []),
  ].join('\n');
}

export interface TopicSnapshot {
  topic: Group;
  members: Session[];
  /** Most recent page of the topic, oldest first, with sequence numbers. */
  messages: (GroupMessage & { sequence?: number })[];
  total: number;
}

const kindLabel = (message: GroupMessage) => message.agent === 'coordinator' ? (message.proposal ? '嘀哩·提议' : '嘀哩') : message.kind === 'task' ? '派活' : message.kind === 'reply' ? (message.failed ? '回复失败' : message.pending ? '回复中' : '回复') : message.kind === 'result' ? '结果' : '发言';

export function topicSnapshot({ topic, members, messages, total }: TopicSnapshot, memberName: (id: string) => string): string {
  const roster = members.length
    ? members.map(member => {
      const parts = [`- ${member.title}（id: ${member.id}，${member.backend}，状态：${member.status}`];
      if (member.statusDetail) parts.push(` · ${short(member.statusDetail, 70)}`);
      if (member.lastUserInput) parts.push(` · 上一句：${short(member.lastUserInput, 80)}`);
      if (member.report) parts.push(` · 最近回报：${member.report.outcome === 'succeeded' ? '成功' : '失败'} - ${short(member.report.summary, 90)}`);
      parts.push('）');
      return parts.join('');
    }).join('\n')
    : '- 还没有执行者。用户提出需求时，用 create_agent 新建一个再派活。';
  const recent = messages.slice(-RECENT);
  const earlier = Math.max(0, total - recent.length);
  const lines = recent.map(message => {
    const to = message.recipientIds.length ? ` → ${message.recipientIds.map(memberName).join('、')}` : '';
    return `[#${message.sequence ?? '?'}] ${message.senderName}（${kindLabel(message)}${to}${message.channel ? `，来自${message.channel === 'weixin' ? '微信' : '飞书'}` : ''}）：${clip(message.text || (message.attachments?.length ? '[图片]' : ''), LINE)}`;
  });
  return [
    `## 当前项目`,
    `标题：${topic.title}（项目 id: ${topic.id}）`,
    `原帖：${topic.goal.trim() ? clip(topic.goal, POST) : '（无）'}`,
    '## 参与者', roster,
    `## 最近的消息${earlier ? `（更早还有 ${earlier} 条，可用 read_messages 往前读）` : ''}`,
    lines.length ? lines.join('\n') : '（还没有消息）',
  ].join('\n');
}

/** The machine-level 嘀哩: the single entrance for IM. It sees every project's
 * index and does one thing: decide which project a request belongs to. */
export function machineRules(channel?: ImChannelKind): string {
  return [
    `你是「${COORDINATOR_NAME}」，Dili 工作台的总入口。用户通过${channel === 'weixin' ? '微信' : channel === 'feishu' ? '飞书' : '外部渠道'}给你发了一条消息，你要判断它属于哪个项目。`,
    '你只有两个工具：list_projects 查看所有项目，route_to_project 把这条消息交给某个项目的嘀哩。你不能执行命令、读文件、派活或回答项目内部的问题——那是项目嘀哩的事。',
    '规则：',
    '- 能确定归属就直接 route_to_project，并简短说明选了哪个项目；之后项目嘀哩会接着回答。',
    '- 只有当消息明显与某个项目无关、或在几个项目之间无法判断时，才不路由，改为用一两句话问清楚，并列出可能的项目（最多 5 个）。',
    '- 用户只是打招呼或问 Dili 整体状态时，用 list_projects 的结果简短作答，不路由。',
    '- 不要编造项目或它们的进度；只用工具返回的信息。',
    '- 用中文，尽量不超过 100 字。',
  ].join('\n');
}
