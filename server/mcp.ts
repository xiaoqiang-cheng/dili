import { randomBytes } from 'node:crypto';
import type express from 'express';
import type { ConversationTranscript, Session, SessionReport } from '../shared/types.ts';
import { validToken } from './security.ts';

/**
 * Dili's own MCP server (Streamable HTTP, JSON-RPC 2.0) at POST /mcp.
 *
 * Phase 0 of docs/agents/architecture-v2.md: every session Dili launches gets a
 * token scoped to itself. With it the agent can see the sessions working in the
 * same place, read their native transcripts page by page, and report how its
 * task ended. Nothing here sends to another session or runs anything: sessions
 * read each other, they do not command each other.
 *
 * "Same place" is the phase-0 stand-in for a project: the same group/topic or
 * the same working directory. Phase 1 replaces it with projectId.
 */

export type McpScope = { kind: 'session'; sessionId: string; launchId: string };
export interface McpGrant { token: string; scope: McpScope; issuedAt: number; lastUsedAt: number }

const IDLE_MS = 12 * 3600_000;

/** Tokens live in memory only: a restart stops every session anyway. A token is
 * valid while its launch is the session's current one, so every path that ends
 * a launch revokes it without a second bookkeeping list. */
export class McpTokens {
  private grants = new Map<string, McpGrant>();
  constructor(private readonly launchAlive: (sessionId: string, launchId: string) => boolean, private readonly now = () => Date.now()) {}
  issue(scope: McpScope): string {
    for (const [token, grant] of this.grants) if (grant.scope.kind === 'session' && grant.scope.sessionId === scope.sessionId) this.grants.delete(token);
    const token = randomBytes(32).toString('base64url');
    this.grants.set(token, { token, scope, issuedAt: this.now(), lastUsedAt: this.now() });
    return token;
  }
  authenticate(header: string | undefined): McpScope | null {
    const value = /^Bearer\s+(\S+)$/i.exec(header ?? '')?.[1];
    if (!value) return null;
    for (const [token, grant] of this.grants) {
      if (!validToken(value, token)) continue;
      const expired = this.now() - grant.lastUsedAt > IDLE_MS;
      if (expired || !this.launchAlive(grant.scope.sessionId, grant.scope.launchId)) { this.grants.delete(token); return null; }
      grant.lastUsedAt = this.now();
      return grant.scope;
    }
    return null;
  }
  revoke(sessionId: string) { for (const [token, grant] of this.grants) if (grant.scope.sessionId === sessionId) this.grants.delete(token); }
  get size() { return this.grants.size; }
}

export interface McpDeps {
  tokens: McpTokens;
  sessions(): Session[];
  session(id: string): Session | undefined;
  read(session: Session): Promise<ConversationTranscript>;
  report(sessionId: string, report: SessionReport): void;
  serverName?: string;
  version?: string;
}

type JsonRpcId = string | number | null;
interface JsonRpcRequest { jsonrpc: '2.0'; id?: JsonRpcId; method: string; params?: unknown }
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const PAGE = 30, CLIP = 2000, MAX_PAGE = 100;

const clip = (text: string, max = CLIP) => text.length > max ? `${text.slice(0, max)}\n…（已截断，共 ${text.length} 字）` : text;
const normalizeDir = (path: string) => path.replace(/[\\/]+$/, '');

/** Sessions visible to a caller: itself and live sessions in the same group or directory. */
export function visibleSessions(all: Session[], self: Session): Session[] {
  return all.filter(item => !item.archived && (item.id === self.id || (!!self.groupId && item.groupId === self.groupId) || normalizeDir(item.cwd) === normalizeDir(self.cwd)));
}

export const TOOLS = [
  { name: 'dili_whoami', description: '你在 Dili 中的会话身份：会话 ID、名称、后端、工作目录，以及同一位置还有哪些会话。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'dili_list_sessions', description: '列出与你在同一项目（同一群/话题或同一工作目录）里的会话：名称、后端、当前状态、最近活动、最近的完成回报。只读。', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'dili_read_session', description: '分页读取同一项目里某个会话的原生对话记录（只读）。默认返回最新 30 条，每条有编号 #n；传 cursor 读更早的。只用于了解别人做了什么，不要据此替它执行任务。', inputSchema: { type: 'object', properties: { sessionId: { type: 'string', description: '来自 dili_list_sessions 的会话 ID' }, cursor: { type: 'integer', description: '上一页返回的 nextCursor；读更早的消息' }, limit: { type: 'integer', minimum: 1, maximum: MAX_PAGE } }, required: ['sessionId'], additionalProperties: false } },
  { name: 'dili_report_done', description: '任务告一段落时，向 Dili 回报结构化结果：成功还是无法完成、改了哪些文件、遗留事项。它会显示在你的会话卡片上，并供协调者汇总。完成的工作即使结果不理想也是 succeeded，把问题写进 summary。', inputSchema: { type: 'object', properties: { outcome: { type: 'string', enum: ['succeeded', 'failed'] }, summary: { type: 'string', maxLength: 4000 }, filesModified: { type: 'array', items: { type: 'string', maxLength: 500 }, maxItems: 200 }, followUps: { type: 'array', items: { type: 'string', maxLength: 500 }, maxItems: 50 } }, required: ['outcome', 'summary'], additionalProperties: false } },
] as const;

class ToolError extends Error {}

export function createMcpHandler(deps: McpDeps): express.RequestHandler {
  const { tokens } = deps;
  const server = { name: deps.serverName ?? 'dili', version: deps.version ?? '0' };

  const text = (value: unknown) => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
  const summarize = (item: Session, selfId: string) => ({ id: item.id, title: item.title, backend: item.backend, self: item.id === selfId, cwd: item.cwd, ...(item.worktree ? { branch: item.worktree.branch } : {}), status: item.status, statusSource: item.statusSource, statusDetail: item.statusDetail, running: item.running, lastActivity: item.lastActivity, ...(item.report ? { lastReport: { outcome: item.report.outcome, summary: clip(item.report.summary, 300), at: item.report.at } } : {}) });

  async function call(scope: McpScope, name: string, args: Record<string, unknown>) {
    const self = deps.session(scope.sessionId);
    if (!self) throw new ToolError('会话已不存在');
    const visible = visibleSessions(deps.sessions(), self);
    switch (name) {
      case 'dili_whoami':
        return text({ sessionId: self.id, title: self.title, backend: self.backend, cwd: self.cwd, ...(self.groupId ? { groupId: self.groupId } : {}), peers: visible.filter(item => item.id !== self.id).map(item => ({ id: item.id, title: item.title, backend: item.backend, status: item.status })) });
      case 'dili_list_sessions':
        return text({ sessions: visible.map(item => summarize(item, self.id)) });
      case 'dili_read_session': {
        const id = typeof args.sessionId === 'string' ? args.sessionId : '';
        const target = visible.find(item => item.id === id);
        if (!target) throw new ToolError('会话不存在，或不在你的项目范围内');
        if (!target.nativeSessionId || target.forkPending) return text({ sessionId: id, messages: [], nextCursor: null, truncated: false, note: '这个会话还没有原生记录' });
        const transcript = await deps.read(target);
        const limit = Math.min(MAX_PAGE, Math.max(1, Number.isInteger(args.limit) ? Number(args.limit) : PAGE));
        const end = Number.isInteger(args.cursor) && Number(args.cursor) >= 0 ? Math.min(Number(args.cursor), transcript.messages.length) : transcript.messages.length;
        const start = Math.max(0, end - limit);
        const messages = transcript.messages.slice(start, end).map((message, index) => ({ n: start + index + 1, role: message.role, text: clip(message.text), ...(message.createdAt ? { createdAt: message.createdAt } : {}), ...(message.tool ? { tool: { name: message.tool.name, status: message.tool.status } } : {}) }));
        return text({ sessionId: id, title: target.title, total: transcript.messages.length, messages, nextCursor: start > 0 ? start : null, truncated: transcript.truncated, ...(transcript.notice ? { note: transcript.notice } : {}) });
      }
      case 'dili_report_done': {
        const outcome = args.outcome;
        if (outcome !== 'succeeded' && outcome !== 'failed') throw new ToolError('outcome 必须是 succeeded 或 failed');
        if (typeof args.summary !== 'string' || !args.summary.trim()) throw new ToolError('summary 不能为空');
        const list = (value: unknown, max: number) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0).map(item => item.trim().slice(0, 500)).slice(0, max) : [];
        const report: SessionReport = { outcome, summary: args.summary.trim().slice(0, 4000), filesModified: list(args.filesModified, 200), followUps: list(args.followUps, 50), at: new Date().toISOString() };
        deps.report(self.id, report);
        return text({ ok: true, recordedAt: report.at });
      }
      default:
        throw new ToolError(`未知工具：${name}`);
    }
  }

  async function handle(scope: McpScope, request: JsonRpcRequest): Promise<object | null> {
    const id = request.id ?? null;
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id, result });
    const error = (code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
    if (request.id === undefined) return null; // notification
    switch (request.method) {
      case 'initialize': {
        const asked = typeof (request.params as { protocolVersion?: unknown })?.protocolVersion === 'string' ? String((request.params as { protocolVersion: string }).protocolVersion) : '';
        return reply({ protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0], capabilities: { tools: { listChanged: false } }, serverInfo: server, instructions: '这些工具让你看到 Dili 里同一项目的其它会话在做什么，并在任务结束时回报结果。它们都是只读的，除了 dili_report_done。' });
      }
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        const params = (request.params ?? {}) as { name?: unknown; arguments?: unknown };
        const name = typeof params.name === 'string' ? params.name : '';
        const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments as Record<string, unknown> : {};
        try { return reply(await call(scope, name, args)); }
        catch (cause) {
          if (cause instanceof ToolError) return reply({ content: [{ type: 'text', text: cause.message }], isError: true });
          return reply({ content: [{ type: 'text', text: `读取失败：${cause instanceof Error ? cause.message : String(cause)}` }], isError: true });
        }
      }
      default: return error(-32601, `不支持的方法：${request.method}`);
    }
  }

  return (req, res) => {
    void (async () => {
      if (req.method === 'GET') { res.status(405).set('Allow', 'POST').json({ error: '此 MCP 服务不提供事件流，请用 POST' }); return; }
      if (req.method === 'DELETE') { res.status(200).end(); return; }
      if (req.method !== 'POST') { res.status(405).set('Allow', 'POST').end(); return; }
      const scope = tokens.authenticate(req.headers.authorization);
      if (!scope) { res.status(401).set('WWW-Authenticate', 'Bearer realm="dili"').json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: '令牌无效或已失效' } }); return; }
      const body = req.body;
      const requests = Array.isArray(body) ? body : [body];
      if (!requests.length || requests.some(item => !item || typeof item !== 'object' || item.jsonrpc !== '2.0' || typeof item.method !== 'string')) {
        res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: '请求不是有效的 JSON-RPC 2.0' } }); return;
      }
      const replies = (await Promise.all(requests.map(item => handle(scope, item as JsonRpcRequest)))).filter((item): item is object => item !== null);
      if (!replies.length) { res.status(202).end(); return; }
      res.status(200).type('application/json').send(JSON.stringify(Array.isArray(body) ? replies : replies[0]));
    })().catch(error => { if (!res.headersSent) res.status(500).json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: error instanceof Error ? error.message : '内部错误' } }); });
  };
}

/** Claude's permission names for Dili's tools, pre-allowed at launch so the
 * read-only tools and the completion report never interrupt with a prompt. */
export const CLAUDE_ALLOWED_TOOLS = TOOLS.map(tool => `mcp__dili__${tool.name}`).join(',');

/** The `--mcp-config` value handed to a Claude launch; phase 0 supports Claude only. */
export function claudeMcpConfig(url: string, token: string): string {
  return JSON.stringify({ mcpServers: { dili: { type: 'http', url, headers: { Authorization: `Bearer ${token}` } } } });
}
