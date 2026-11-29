import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createServer } from 'node:http';
import type { ConversationTranscript, Session, SessionReport } from '../shared/types.ts';
import { McpTokens, TOOLS, claudeMcpConfig, createMcpHandler, visibleSessions } from './mcp.ts';
import { Store } from './store.ts';

async function serve(deps: Parameters<typeof createMcpHandler>[0]) {
  const app = express();
  app.use(express.json({ limit: '128kb' }));
  app.all('/mcp', createMcpHandler(deps));
  const server = createServer(app).listen(0, '127.0.0.1');
  await new Promise<void>(done => server.once('listening', done));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/mcp`;
  const rpc = async (token: string | null, body: unknown) => {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    return { status: response.status, body: response.status === 202 ? null : await response.json() as { result?: { content?: { text: string }[]; isError?: boolean; tools?: unknown[]; protocolVersion?: string }; error?: { code: number; message: string } } };
  };
  const tool = async (token: string, name: string, args: object = {}) => {
    const { status, body } = await rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    assert.equal(status, 200);
    return { isError: !!body!.result!.isError, data: (body!.result!.isError ? body!.result!.content![0]!.text : JSON.parse(body!.result!.content![0]!.text)) as Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const close = async () => { server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); };
  return { url, rpc, tool, close };
}

test('a session token sees its own project, reads peers page by page and reports how it ended', async t => {
  const store = new Store(':memory:');
  const launches = new Map<string, string>();
  const tokens = new McpTokens((id, launch) => launches.get(id) === launch);
  const me = store.addSession({ backend: 'claude', title: '我', cwd: '/work/app', nativeSessionId: 'n-me' });
  const peer = store.addSession({ backend: 'codex', title: '同事', cwd: '/work/app/', nativeSessionId: 'n-peer' });
  const other = store.addSession({ backend: 'codex', title: '别处', cwd: '/elsewhere', nativeSessionId: 'n-other' });
  const group = store.addGroup('G', '');
  const groupmate = store.addSession({ backend: 'dsh', title: '群友', cwd: '/x', groupId: group.id, nativeSessionId: 'n-g' });
  store.updateSession(me.id, { groupId: group.id });
  const reports: Record<string, SessionReport> = {};
  const transcripts: Record<string, ConversationTranscript> = {
    'n-peer': { truncated: false, messages: Array.from({ length: 45 }, (_, index) => ({ id: `m${index}`, role: index % 2 ? 'assistant' : 'user', text: `消息 ${index + 1}` } as const)) },
  };
  const handler = await serve({ tokens, sessions: () => store.sessions(), session: id => store.session(id), read: async item => transcripts[item.nativeSessionId!] ?? { truncated: false, messages: [] }, report: (id, report) => { reports[id] = report; store.updateSession(id, { report }); } });
  t.after(async () => { await handler.close(); store.close(); });
  launches.set(me.id, 'L1');
  const token = tokens.issue({ kind: 'session', sessionId: me.id, launchId: 'L1' });

  // Handshake and catalogue.
  const init = await handler.rpc(token, { jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '0' } } });
  assert.equal(init.body!.result!.protocolVersion, '2025-03-26');
  assert.equal((await handler.rpc(token, { jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const list = await handler.rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.deepEqual((list.body!.result!.tools as { name: string }[]).map(item => item.name), TOOLS.map(item => item.name));

  // Scope: same directory (trailing slash tolerated) and same group; not elsewhere.
  const who = await handler.tool(token, 'dili_whoami');
  assert.deepEqual((who.data.peers as { title: string }[]).map(item => item.title).sort(), ['同事', '群友']);
  assert.deepEqual(visibleSessions(store.sessions(), store.session(me.id)!).map(item => item.id).sort(), [groupmate.id, me.id, peer.id].sort());
  const listed = await handler.tool(token, 'dili_list_sessions');
  assert.equal((listed.data.sessions as { id: string }[]).some(item => item.id === other.id), false);

  // Paging from the newest message backwards, with stable numbering.
  const first = await handler.tool(token, 'dili_read_session', { sessionId: peer.id });
  const page = first.data.messages as { n: number; text: string }[];
  assert.equal(page.length, 30); assert.equal(page[0]!.n, 16); assert.equal(page.at(-1)!.text, '消息 45');
  assert.equal(first.data.nextCursor, 15); assert.equal(first.data.total, 45);
  const second = await handler.tool(token, 'dili_read_session', { sessionId: peer.id, cursor: first.data.nextCursor as number });
  assert.equal((second.data.messages as unknown[]).length, 15); assert.equal(second.data.nextCursor, null);
  const denied = await handler.tool(token, 'dili_read_session', { sessionId: other.id });
  assert.equal(denied.isError, true); assert.match(String(denied.data), /范围/);

  // The report is stored on the caller only and shows up to peers.
  const done = await handler.tool(token, 'dili_report_done', { outcome: 'succeeded', summary: '  修好了登录  ', filesModified: ['a.ts', '', 'b.ts'], followUps: [] });
  assert.equal(done.isError, false);
  assert.deepEqual([reports[me.id]!.outcome, reports[me.id]!.summary, reports[me.id]!.filesModified], ['succeeded', '修好了登录', ['a.ts', 'b.ts']]);
  const bad = await handler.tool(token, 'dili_report_done', { outcome: 'maybe', summary: 'x' });
  assert.equal(bad.isError, true);
  const seen = await handler.tool(token, 'dili_list_sessions');
  assert.equal(((seen.data.sessions as { self: boolean; lastReport?: { outcome: string } }[]).find(item => item.self))!.lastReport!.outcome, 'succeeded');

  // Unknown method, malformed body, missing token.
  assert.equal((await handler.rpc(token, { jsonrpc: '2.0', id: 2, method: 'resources/list' })).body!.error!.code, -32601);
  assert.equal((await handler.rpc(token, { nope: true })).status, 400);
  assert.equal((await handler.rpc(null, { jsonrpc: '2.0', id: 3, method: 'ping' })).status, 401);
  assert.equal((await handler.rpc('wrong', { jsonrpc: '2.0', id: 3, method: 'ping' })).status, 401);
});

test('tokens follow the launch: a new launch replaces the token and an ended launch revokes it', () => {
  const launches = new Map<string, string>();
  let now = 1_000;
  const tokens = new McpTokens((id, launch) => launches.get(id) === launch, () => now);
  launches.set('s1', 'L1');
  const first = tokens.issue({ kind: 'session', sessionId: 's1', launchId: 'L1' });
  assert.equal(tokens.authenticate(`Bearer ${first}`)?.sessionId, 's1');
  assert.equal(tokens.authenticate(first), null, 'the scheme is required');
  // Relaunch: the old token is gone even though the new launch is alive.
  launches.set('s1', 'L2');
  const second = tokens.issue({ kind: 'session', sessionId: 's1', launchId: 'L2' });
  assert.equal(tokens.authenticate(`Bearer ${first}`), null);
  assert.equal(tokens.authenticate(`Bearer ${second}`)?.launchId, 'L2');
  assert.equal(tokens.size, 1);
  // The launch ends (any of the launchIds.delete paths): the token stops working.
  launches.delete('s1');
  assert.equal(tokens.authenticate(`Bearer ${second}`), null);
  assert.equal(tokens.size, 0);
  // Idle expiry.
  launches.set('s2', 'L3');
  const idle = tokens.issue({ kind: 'session', sessionId: 's2', launchId: 'L3' });
  now += 13 * 3600_000;
  assert.equal(tokens.authenticate(`Bearer ${idle}`), null);
});

test('the Claude launch config names an http server with the bearer header and nothing else', () => {
  const config = JSON.parse(claudeMcpConfig('http://127.0.0.1:4317/mcp', 'tok')) as { mcpServers: Record<string, { type: string; url: string; headers: Record<string, string> }> };
  assert.deepEqual(Object.keys(config.mcpServers), ['dili']);
  assert.deepEqual(config.mcpServers.dili, { type: 'http', url: 'http://127.0.0.1:4317/mcp', headers: { Authorization: 'Bearer tok' } });
});

test('a session in no group and a unique directory sees only itself', () => {
  const alone = { id: 'a', cwd: '/solo', archived: false, groupId: null } as Session;
  const others = [{ id: 'b', cwd: '/solo/sub', archived: false, groupId: null }, { id: 'c', cwd: '/solo', archived: true, groupId: null }] as Session[];
  assert.deepEqual(visibleSessions([alone, ...others], alone).map(item => item.id), ['a']);
});
