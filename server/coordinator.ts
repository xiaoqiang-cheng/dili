import type { Backend, BackendInfo, ConversationTranscript, GroupMessage, ImChannelKind, Session } from '../shared/types.ts';
import type { Store } from './store.ts';
import { chatCompletion, LlmError, type LlmApi, type LlmMessage, type LlmTool } from './llm.ts';
import { coordinatorRules, machineRules, topicSnapshot } from './coordinator-context.ts';

/** Default model for the coordinator; the key and URL come from the user's
 * managed dsh/Pi API configuration. */
export const COORDINATOR_MODEL = 'deepseek-v4-flash';
const MAX_STEPS = 8, MAX_DISPATCH = 3, MAX_CREATE = 2, TOOL_RESULT = 12_000;

export type CoordinatorTrigger =
  | { type: 'message'; messageId: string; channel?: ImChannelKind }
  | { type: 'event'; text: string; channel?: ImChannelKind };

export interface CoordinatorOptions {
  store: Store;
  /** The configured API for a project's 嘀哩 (the default when no project is
   * given), or null when none is set up. The server resolves the owner's
   * default and the project's override; the coordinator never picks a source. */
  api(groupId?: string): Promise<Omit<LlmApi, 'model'> & { model?: string } | null>;
  model?: string;
  backends(): BackendInfo[];
  defaultCwd(): string;
  readTranscript(session: Session): Promise<ConversationTranscript>;
  /** Creates an executor session in the project without starting it. The bot
   * uses this instead of asking the user for approval; the card is undoable. */
  createAgent(groupId: string, input: { backend: Backend; title: string; cwd: string }): Promise<Session>;
  /** Sends one pending delivery to its member now (starting it if needed). */
  deliver(deliveryId: string): Promise<unknown>;
  onChange(): void;
  /** Called with every settled coordinator answer, e.g. to forward it to IM. */
  onAnswer?(groupId: string, message: GroupMessage, trigger: CoordinatorTrigger[]): void;
  fetcher?: typeof fetch;
}

const clip = (text: string, max = TOOL_RESULT) => text.length > max ? `${text.slice(0, max)}…（已截断）` : text;
const json = (value: unknown) => clip(JSON.stringify(value, null, 1));

/** What an IM message got routed to; `reply` is what 嘀哩 says back in IM. */
export interface RouteResult { projectId: string | null; reply: string }

const MACHINE_TOOLS: LlmTool[] = [
  { name: 'list_projects', description: '列出所有项目：id、名称、目录、会话数、正在工作的会话、最近一条消息。', parameters: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'route_to_project', description: '把用户这条消息交给某个项目的嘀哩处理。只能调用一次。', parameters: { type: 'object', properties: { project_id: { type: 'string' }, note: { type: 'string', description: '给用户的一句说明，例如“交给「Dili 工作台」处理”' } }, required: ['project_id'] } },
];

const TOOLS: LlmTool[] = [
  { name: 'read_messages', description: '读取当前项目更早的消息（每条截断到 600 字）。before 为消息编号 n（[#n]），返回它之前的消息。', parameters: { type: 'object', properties: { before: { type: 'integer', description: '只返回编号小于它的消息' }, limit: { type: 'integer', description: '条数，默认 20，最多 40' } } } },
  { name: 'read_message', description: '读取当前项目某条消息的全文。', parameters: { type: 'object', properties: { n: { type: 'integer', description: '消息编号，即 [#n] 里的 n' } }, required: ['n'] } },
  { name: 'read_participant_history', description: '读取某个参与者自己会话里最近的对话（含用户直接在它会话里说的话），用于了解它的进度和上下文。', parameters: { type: 'object', properties: { participant_id: { type: 'string' }, limit: { type: 'integer', description: '条数，默认 12，最多 30' } }, required: ['participant_id'] } },
  { name: 'list_topics', description: '列出用户的其他项目（标题、会话、最近消息），用于回答跨项目的问题。', parameters: { type: 'object', properties: { query: { type: 'string', description: '按标题或内容筛选，可省略' } } } },
  { name: 'dispatch_task', description: '把一项工作派给当前项目里的会话，直接发送并启动空闲的图形会话。用户提出需求时直接使用，不用先问。派完要告诉用户你派给了谁。', parameters: { type: 'object', properties: { participant_ids: { type: 'array', items: { type: 'string' } }, text: { type: 'string', description: '任务说明：要做什么、验收标准、不要做什么' }, reference_ns: { type: 'array', items: { type: 'integer' }, description: '要一并发给执行者的回答编号 [#n]' } }, required: ['participant_ids', 'text'] } },
  { name: 'create_agent', description: '在当前项目新建一个执行会话（不启动、不派活）。现有会话都不合适时使用；创建后拿到返回的 session_id，再用 dispatch_task 派活。用户会看到可撤销的新建记录。', parameters: { type: 'object', properties: { backend: { type: 'string', enum: ['claude', 'codex', 'dsh', 'pi'], description: '必须是已安装的后端' }, title: { type: 'string', description: '会话名，写成它负责的事' }, why: { type: 'string', description: '为什么现有会话不合适（一句话）' } }, required: ['backend', 'title'] } },
  { name: 'list_contacts', description: '列出可以拉进项目的现有会话（id、名称、后端、工作目录）。一般不需要：除非用户明确要求复用项目外的一个会话。', parameters: { type: 'object', properties: { query: { type: 'string' } } } },
];

/** Dili's own topic coordinator: a thin tool-calling loop over Dili's topic
 * data. It never runs commands or touches files; work goes to participants. */
export class Coordinator {
  private queues = new Map<string, { running: Promise<void>; pending: CoordinatorTrigger[] }>();
  private closed = false;
  constructor(private readonly options: CoordinatorOptions) {}

  /** Answers in the topic. Triggers arriving while a run is in progress are
   * batched into the next run instead of queuing one run each. */
  trigger(groupId: string, trigger: CoordinatorTrigger): void {
    if (this.closed || !this.options.store.group(groupId)) return;
    const queue = this.queues.get(groupId);
    if (queue) { queue.pending.push(trigger); return; }
    const entry = { pending: [] as CoordinatorTrigger[], running: Promise.resolve() };
    this.queues.set(groupId, entry);
    entry.running = (async () => {
      let batch = [trigger];
      while (batch.length && !this.closed) {
        await this.run(groupId, batch).catch(() => undefined);
        batch = entry.pending.splice(0);
      }
      this.queues.delete(groupId);
    })();
  }
  /** The machine-level 嘀哩 decides which project an IM message belongs to.
   * The message is posted into that project (as the user) and the project's
   * 嘀哩 is triggered; the caller forwards `reply` to IM. Without a model the
   * caller falls back to a pinned project, so IM keeps working. */
  async route(text: string, channel: ImChannelKind): Promise<RouteResult | null> {
    const { store } = this.options;
    const configured = await this.options.api().catch(() => null);
    if (!configured || this.closed) return null;
    const api: LlmApi = { baseUrl: configured.baseUrl, apiKey: configured.apiKey, model: configured.model ?? this.options.model ?? COORDINATOR_MODEL };
    const projects = () => store.groups().filter(item => !item.archived).map(item => {
      const members = this.members(item.id);
      return { id: item.id, title: item.title, directory: item.workspace ?? '', sessions: members.length, working: members.filter(member => member.status === 'running').map(member => member.title), last: item.lastMessage ? `${item.lastMessage.senderName}：${clip(item.lastMessage.text, 120)}` : '' };
    });
    const messages: LlmMessage[] = [
      { role: 'system', content: machineRules(channel) },
      { role: 'user', content: `## 项目\n${json(projects())}\n\n## 用户的消息\n${clip(text, 4000)}` },
    ];
    let routed: string | null = null, note = '';
    try {
      for (let step = 0; step < 4; step++) {
        const reply = await chatCompletion(api, { messages, tools: MACHINE_TOOLS }, this.options.fetcher);
        if (!reply.toolCalls.length) return { projectId: routed, reply: reply.content.trim() || note || (routed ? '已交给项目处理。' : '嘀哩没有生成回复。') };
        messages.push({ role: 'assistant', content: reply.content, tool_calls: reply.toolCalls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) });
        for (const call of reply.toolCalls) {
          let result: string;
          try {
            const args = JSON.parse(call.arguments || '{}') as Record<string, unknown>;
            if (call.name === 'list_projects') result = json(projects());
            else if (call.name === 'route_to_project') {
              const target = typeof args.project_id === 'string' ? store.group(args.project_id) : undefined;
              if (!target || target.archived) result = '项目 id 无效，用 list_projects 里的 id';
              else if (routed) result = '这条消息已经路由过了';
              else { routed = target.id; note = typeof args.note === 'string' && args.note.trim() ? args.note.trim() : `已交给「${target.title}」处理。`; result = `已交给「${target.title}」`; }
            } else result = `未知工具：${call.name}`;
          } catch (cause) { result = `错误：${cause instanceof Error ? cause.message : '工具调用失败'}`; }
          messages.push({ role: 'tool', tool_call_id: call.id, content: result });
        }
        if (routed) return { projectId: routed, reply: note };
      }
      return { projectId: routed, reply: note || '嘀哩没想清楚这条消息属于哪个项目，请用「/切换 项目名」指定。' };
    } catch (cause) {
      return { projectId: null, reply: `嘀哩暂时无法判断归属：${cause instanceof LlmError ? cause.message : '未知错误'}。可以用「/切换 项目名」指定项目。` };
    }
  }
  /** Resolves when the topic has no run in progress (tests, shutdown). */
  async idle(groupId: string) { while (this.queues.get(groupId)) await this.queues.get(groupId)!.running; }

  /** Every recipient of a coordinator task has a settled answer: summarize once. */
  repliesChanged() {
    const { store } = this.options;
    for (const topic of store.groups()) {
      if (topic.archived) continue;
      const rows = store.db.prepare("SELECT data FROM messages WHERE json_extract(data, '$.groupId') = ? AND json_extract(data, '$.awaitSummary') = 1").all(topic.id).map(row => JSON.parse(String(row.data)) as GroupMessage);
      for (const task of rows) {
        const deliveries = store.deliveries().filter(item => item.messageId === task.id && item.status !== 'cancelled');
        const settled = deliveries.length > 0 && deliveries.every(item => { const reply = item.replyMessageId ? store.message(item.replyMessageId) : undefined; return reply && !reply.pending; });
        if (!settled) continue;
        store.updateCoordinatorMessage(task.id, { awaitSummary: false });
        const names = deliveries.map(item => store.session(item.sessionId)?.title ?? '参与者').join('、');
        this.trigger(topic.id, { type: 'event', text: `你派给 ${names} 的任务（${clip(task.text, 80)}）都已回复。请读取他们的回答，向用户汇总结论、分歧和待决事项。` });
      }
    }
  }

  close() { this.closed = true; }

  private async run(groupId: string, triggers: CoordinatorTrigger[]) {
    const { store } = this.options;
    const source = triggers.find((item): item is Extract<CoordinatorTrigger, { type: 'message' }> => item.type === 'message');
    const channel = triggers.find(item => item.channel)?.channel;
    const answer = store.addCoordinatorMessage(groupId, { text: '', pending: true, sourceMessageId: source?.messageId ?? null });
    this.options.onChange();
    const configured = await this.options.api(groupId).catch(() => null);
    if (!configured) {
      this.finish(answer.id, '嘀哩还没有可用的模型：请先在「连接与能力」里给 DeepSeek Harness 或 Pi 配置 API（地址、模型和 Key），嘀哩会复用它。', triggers, true);
      return;
    }
    const api: LlmApi = { baseUrl: configured.baseUrl, apiKey: configured.apiKey, model: configured.model ?? this.options.model ?? COORDINATOR_MODEL };
    const state = { dispatched: 0, created: 0, dispatchedTo: [] as string[], actions: [] as string[] };
    const messages: LlmMessage[] = [
      { role: 'system', content: coordinatorRules(channel) },
      { role: 'user', content: `${this.snapshot(groupId)}\n\n## 需要你回应的${triggers.length > 1 ? `（${triggers.length} 条，一并回应）` : ''}\n${triggers.map(item => this.describe(groupId, item)).join('\n')}` },
    ];
    try {
      for (let step = 0; step < MAX_STEPS; step++) {
        const reply = await chatCompletion(api, { messages, tools: TOOLS }, this.options.fetcher);
        if (!reply.toolCalls.length) {
          const text = reply.content.trim() || (state.actions.length ? state.actions.join('；') : '（嘀哩没有生成回复）');
          this.finish(answer.id, text, triggers);
          return;
        }
        messages.push({ role: 'assistant', content: reply.content, ...(reply.reasoning ? { reasoning_content: reply.reasoning } : {}), tool_calls: reply.toolCalls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } })) });
        for (const call of reply.toolCalls) {
          let result: string;
          try { result = await this.tool(groupId, call.name, JSON.parse(call.arguments || '{}'), state); }
          catch (cause) { result = `错误：${cause instanceof Error ? cause.message : '工具调用失败'}`; }
          messages.push({ role: 'tool', tool_call_id: call.id, content: result });
        }
      }
      this.finish(answer.id, state.actions.length ? `${state.actions.join('；')}。（已达到单次处理的步数上限）` : '这个问题需要的步骤太多，嘀哩先停下了。可以把问题拆小一点再问。', triggers, !state.actions.length);
    } catch (cause) {
      const reason = cause instanceof LlmError ? cause.message : '未知错误';
      this.finish(answer.id, `嘀哩暂时无法回复：${reason}${state.actions.length ? `。已完成：${state.actions.join('；')}` : ''}`, triggers, true);
    }
  }

  private finish(id: string, text: string, triggers: CoordinatorTrigger[], failed = false) {
    const message = this.options.store.updateCoordinatorMessage(id, { text, pending: false, failed });
    this.options.onChange();
    if (message) this.options.onAnswer?.(message.groupId, message, triggers);
  }

  private snapshot(groupId: string) {
    const { store } = this.options;
    const detail = store.groupDetail(groupId);
    const members = store.sessions().filter(item => item.groupId === groupId && !item.archived);
    const name = (id: string) => store.session(id)?.title ?? id;
    return topicSnapshot({ topic: detail.group, members, messages: detail.messages.filter(item => !(item.agent === 'coordinator' && item.pending)), total: detail.page?.total ?? detail.messages.length }, name);
  }

  private describe(groupId: string, trigger: CoordinatorTrigger) {
    if (trigger.type === 'event') return `- 系统通知：${trigger.text}`;
    const message = this.options.store.message(trigger.messageId);
    if (!message || message.groupId !== groupId) return '- （消息已不存在）';
    return `- 用户${message.channel ? `（来自${message.channel === 'weixin' ? '微信' : '飞书'}）` : ''}说：${clip(message.text, 4000)}`;
  }

  private members(groupId: string) { return this.options.store.sessions().filter(item => item.groupId === groupId && !item.archived); }

  private async tool(groupId: string, name: string, args: Record<string, unknown>, state: { dispatched: number; created: number; dispatchedTo: string[]; actions: string[] }): Promise<string> {
    const { store } = this.options;
    const int = (value: unknown, fallback: number, max: number) => Math.max(1, Math.min(max, Number.isInteger(value) ? value as number : fallback));
    const line = (message: GroupMessage & { sequence?: number }) => ({ n: message.sequence, from: message.senderName, kind: message.kind, ...(message.recipientIds.length ? { to: message.recipientIds.map(id => store.session(id)?.title ?? id) } : {}), text: clip(message.text, 600), at: message.createdAt });
    switch (name) {
      case 'read_messages': {
        const before = Number.isInteger(args.before) ? args.before as number : undefined;
        const page = store.groupDetail(groupId, before ? { before } : {});
        return json(page.messages.slice(-int(args.limit, 20, 40)).map(line));
      }
      case 'read_message': {
        const message = Number.isInteger(args.n) ? store.messageAt(groupId, args.n as number) : undefined;
        if (!message) return '没有这条消息';
        return json({ ...line(message), text: clip(message.text) });
      }
      case 'read_participant_history': {
        const member = this.members(groupId).find(item => item.id === args.participant_id);
        if (!member) return '这个会话不在当前项目里';
        const transcript = await this.options.readTranscript(member);
        const turns = transcript.messages.filter(item => !item.tool && item.text.trim()).slice(-int(args.limit, 12, 30));
        return json({ participant: member.title, status: member.status, turns: turns.map(item => ({ role: item.role === 'user' ? '用户' : member.title, text: clip(item.text, 800) })) });
      }
      case 'list_topics': {
        const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
        const topics = store.groups().filter(item => !item.archived && item.id !== groupId && (!query || `${item.title} ${item.goal} ${item.lastMessage?.text ?? ''}`.toLowerCase().includes(query)));
        return json(topics.slice(0, 30).map(item => ({ id: item.id, title: item.title, participants: store.sessions().filter(member => member.groupId === item.id && !member.archived).map(member => member.title), last: item.lastMessage ? `${item.lastMessage.senderName}：${clip(item.lastMessage.text, 120)}` : null })));
      }
      case 'list_contacts': {
        const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
        const contacts = store.sessions().filter(item => !item.archived && item.groupId !== groupId && (!query || `${item.title} ${item.cwd}`.toLowerCase().includes(query)));
        return json(contacts.slice(0, 40).map(item => ({ id: item.id, title: item.title, backend: item.backend, cwd: item.cwd })));
      }
      case 'dispatch_task': {
        if (state.dispatched >= MAX_DISPATCH) return '本次已经派过活了，先等参与者回复';
        const members = this.members(groupId);
        const ids = Array.isArray(args.participant_ids) ? [...new Set(args.participant_ids.filter((id): id is string => typeof id === 'string'))] : [];
        const recipients = ids.map(id => members.find(item => item.id === id)).filter((item): item is Session => !!item);
        if (!recipients.length || recipients.length !== ids.length) return '参与者 id 无效：只能派给当前项目的会话（用参与者列表里的 id）';
        // One task per session per run. Models sometimes retry a dispatch after
        // seeing a start failure, which used to leave duplicate tasks behind.
        const repeated = recipients.filter(item => state.dispatchedTo.includes(item.id));
        if (repeated.length) return `本轮已经给 ${repeated.map(item => item.title).join('、')} 派过任务了；投递失败的任务保留为待发送，用户可在执行卡里重试。不要重复派，改派给别的会话或等它回复。`;
        state.dispatchedTo.push(...recipients.map(item => item.id));
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        if (!text) return '任务说明不能为空';
        const references = (Array.isArray(args.reference_ns) ? args.reference_ns : []).filter(Number.isInteger).map(n => store.messageAt(groupId, n as number))
          .filter((item): item is GroupMessage & { sequence: number } => !!item && (item.kind === 'reply' || item.kind === 'result') && !item.failed && item.agent !== 'coordinator').map(item => item.id);
        const task = store.addMessage({ groupId, kind: 'task', agent: 'coordinator', senderId: null, senderName: '嘀哩', recipientIds: recipients.map(item => item.id), text, awaitSummary: true, ...(references.length ? { references } : {}) });
        state.dispatched++;
        this.options.onChange();
        let sent = 0;
        const results = await Promise.all(store.deliveries().filter(item => item.messageId === task.id).map(async delivery => {
          const member = store.session(delivery.sessionId)!;
          try { await this.options.deliver(delivery.id); sent++; return `${member.title}：已发送`; }
          catch (cause) { return `${member.title}：未发送（${cause instanceof Error ? cause.message : '投递失败'}）`; }
        }));
        state.actions.push(`已派给 ${recipients.map(item => item.title).join('、')}`);
        // A created task is never re-created just because its delivery failed:
        // the card keeps it pending and the user can retry it in place.
        if (!sent) return `任务已创建（消息 ${task.id}），但投递未成功：\n${results.join('\n')}\n它保留为待发送，用户可在执行卡里重试；不要重复派同一任务。`;
        return results.join('\n');
      }
      case 'create_agent': {
        if (state.created >= MAX_CREATE) return '本次已经新建过会话了，先用现有的执行者';
        const backend = args.backend as Backend;
        const installed = this.options.backends().filter(item => item.installed);
        if (!installed.some(item => item.id === backend)) return '后端无效或未安装；可选：' + installed.map(item => item.id).join('、');
        const title = typeof args.title === 'string' ? args.title.trim().slice(0, 120) : '';
        if (!title) return '新建会话需要名称（title）';
        // New executors work in the project directory like the rest of the project.
        const cwd = this.options.store.group(groupId)?.workspace ?? this.members(groupId)[0]?.cwd ?? this.options.defaultCwd();
        try {
          const member = await this.options.createAgent(groupId, { backend, title, cwd });
          state.created++;
          this.options.onChange();
          state.actions.push(`新建了会话「${member.title}」`);
          return json({ session_id: member.id, title: member.title, backend: member.backend, cwd: member.cwd });
        } catch (cause) {
          return `新建失败：${cause instanceof Error ? cause.message : '未知错误'}`;
        }
      }
      default: return `没有这个工具：${name}`;
    }
  }
}
