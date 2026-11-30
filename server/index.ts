import { OFFICIAL_RELAY_URL, relayPublicUrl } from '../shared/relay-public-url.ts';
import express from 'express';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isIP } from 'node:net';
import { resolve, join } from 'node:path';
import { statSync, realpathSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chmod, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { Store } from './store.ts';
import { renderConversationHtml, exportFileName } from './export.ts';
import { canAccessWebProxy, WebProxy, parseProxyTarget } from './web-proxy.ts';
import { groupCost } from '../shared/group-cost.ts';
import { parseServicePreviewUrl } from '../shared/service-preview.ts';
import { SseReplayBuffer } from './sse-replay.ts';
import { shellQuote } from './shell-quote.ts';
import { IDLE_SLEEP_ENV, idleSleepMinutes, shouldSleep } from './idle-sleep.ts';
import { openInEditor } from './editor.ts';
import { FunAsr, VoiceConnections } from './voice.ts';
import { VOICE_MAX_FRAME } from '../shared/voice.ts';
import { ScratchpadStore } from './scratchpad.ts';
import { Terminals, type LaunchCommand } from './terminal.ts';
import { ShellTerminals } from './shell-terminals.ts';
import { dshWebTransport, executionMode } from '../shared/execution.ts';
import { AgentSetup } from './agent-setup.ts';
import { StartupService } from './startup.ts';
import { allowedRemoteRequest, allowedRequest, parseRemoteSources, readCookie, remoteSourceAllowed, validToken } from './security.ts';
import { AuthStore, type Principal } from './auth.ts';
import { authorize } from './access.ts';
import { FrpTunnel } from './frp.ts';
import { RelayNoticePoller } from './relay-notice-poller.ts';
import type { RelayNotice } from './relay-notices.ts';
import { decodeInvite } from './invite.ts';
import { ensureFrp } from './frp-install.ts';
import { pendingPairing, redeemPairing, revokePairing, type PendingPairing } from './pairing.ts';
import type { RelayPairing } from '../shared/pairing.ts';
import { inviteRequestState, submitInviteRequest, type InviteReceipt } from './invite-request.ts';
import { remoteBase, remoteHtml, remoteManifest } from './remote-base.ts';
import { caddyConfig, DEFAULT_REMOTE, normalizeRemote, SecretBox, secretKey, Tunnel } from './remote.ts';
import type { AuthStatus, RemoteSettings, RemoteStatus, ShareMode } from '../shared/auth.ts';
import { demoBackends, seedDemo, demoCommand } from './demo.ts';
import { getBackendInfo, buildLaunch, discoverSessions, resolveNativeSessionId, validateNativeId, findExecutable, effectiveClaudeSettings } from './adapters.ts';
import { DshBridge } from './dsh.ts';
import { DshChatAdapter } from './agents/dsh-chat.ts';
import { PiBridge } from './pi.ts';
import { PiChatAdapter } from './agents/pi-chat.ts';
import { submitDshInject } from './dsh-inject.ts';
import { NativeStatusWatcher } from './native-status.ts';
import { nativeHookPatch } from './native-events.ts';
import { acquireInstanceLock } from './instance-lock.ts';
import { migrateDataDir, resolveDataDir } from './data-dir.ts';
import { relocateStoredWorkspaces } from './workspace-migration.ts';
import { CodexBridge } from './codex.ts';
import { ClaudeChatBridge, probeClaudeModels } from './claude-chat.ts';
import { TopicMirror } from './topic-mirror.ts';
import { CLAUDE_ALLOWED_TOOLS, McpTokens, claudeMcpConfig, createMcpHandler } from './mcp.ts';
import { Coordinator } from './coordinator.ts';
import { worktreeBranch, worktreeContaining } from './worktree-placement.ts';
import { CoordinatorConfig, parseCoordinatorSettings } from './coordinator-config.ts';
import { ImHub, type ImBinding } from './im/hub.ts';
import { FeishuChannel, type FeishuCredentials } from './im/feishu.ts';
import { WeixinChannel, type WeixinAccount } from './im/weixin.ts';
import type { ImChannelState, ImStatus } from '../shared/im.ts';
import { forkTitle } from '../shared/topic-names.ts';
import { GroupReplies } from './group-replies.ts';
import { createWorktree, git, localBranches, mergeWorktree, removeWorktree, repositoryOf, worktreeStatus } from './worktrees.ts';
import { sameDirectory } from './paths.ts';
import { DeliveryNotAcceptedError, sendDelivery } from './delivery.ts';
import { StatePublisher } from './state.ts';
import { listDirectories, normalizeDirectoryInput } from './directories.ts';
import { ConversationReader, conversationPreview, handoffPrompt } from './conversation.ts';
import { gitDiff, gitStatus, listWorkspace, openWorkspaceContent, parseByteRange, readWorkspaceFile, streamWorkspaceContent } from './workspace.ts';
import { Attachments, registerAttachments, hasImageSignature, groupAttachmentScope } from './attachments.ts';
import { ChatSubmissions } from './chat-submissions.ts';
import { registerAgentChat } from './chat-api.ts';
import { createAgentChatAdapters } from './agents/chat.ts';
import { MAX_TERMINAL_IMAGE_BYTES, TERMINAL_IMAGE_TYPES, type TerminalImageType } from '../shared/terminal-images.ts';
import type { Backend, BackendInfo, CoordinatorSettings, GroupDirectoryResult, MemberWorktree, NativeSettings, Session, AppState, SessionStatus, ConversationTranscript, DiscoveredSession, GroupMessage, ImChannelKind } from '../shared/types.ts';
import { normalizeClaudePermission } from '../shared/permissions.ts';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const port = Number(process.env.PORT || process.env.SESSIONDECK_PORT || 4317);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('SESSIONDECK_PORT 必须是 1024–65535 的端口号');
const host = (process.env.HOST || process.env.SESSIONDECK_HOST || '127.0.0.1').trim().replace(/^\[(.*)\]$/, '$1');
if (!host.trim()) throw new Error('SESSIONDECK_HOST 不能为空');
const wildcardHost = host === '0.0.0.0' || host === '::';
const demo = process.env.SESSIONDECK_DEMO === '1';
// One start moves a pre-rename default directory to ~/.local/share/dili; the
// old path stays a symlink so older units and scripts keep working.
const dataDirMigration = await migrateDataDir(resolveDataDir(), {
  demo, explicit: Boolean(process.env.SESSIONDECK_DATA_DIR), log: message => console.log(message),
});
if (dataDirMigration.note) console.log(`数据目录：${dataDirMigration.note}`);
const dataDir = dataDirMigration.dataDir;
const instanceLock = await acquireInstanceLock(dataDir);
const store = new Store(join(dataDir, 'sessiondeck.sqlite'));
// Before the first snapshot: rewrite contacts that point at a vanished checkout.
relocateStoredWorkspaces(store, { dataDir, root, log: message => console.log(message) });
const scratchpad = new ScratchpadStore(store.db);
const submissions = new ChatSubmissions(store.db);
const attachments = new Attachments(store.db, join(dataDir, 'chat-images'));
// Uploaded images live outside every workspace. They intentionally survive a
// service restart so the native Codex composer can still read a pasted path.
const terminalImageDir = join(dataDir, 'terminal-images');
mkdirSync(terminalImageDir, { recursive: true, mode: 0o700 });
const token = randomBytes(32).toString('hex');
const instanceId = randomUUID();
const auth = new AuthStore(store.db, token);
const DEVICE_COOKIE = 'sessiondeck_device';
const LOCAL_OWNER: Principal = { kind: 'owner', local: true };
// The remote listener binds loopback only; the SSH tunnel carries it to the
// server's loopback and the reverse proxy there terminates TLS.
const envRemotePort = process.env.SESSIONDECK_REMOTE_PORT ? Number(process.env.SESSIONDECK_REMOTE_PORT) : null;
if (envRemotePort !== null && (!Number.isInteger(envRemotePort) || envRemotePort < 1024 || envRemotePort > 65535 || envRemotePort === port)) throw new Error('SESSIONDECK_REMOTE_PORT 必须是与 Web 端口不同的 1024–65535 端口');
// Loopback by default: FRP and the server's SSH tunnel both arrive there. A
// fixed private address is still allowed when an operator wants one.
const envRemoteBind = process.env.SESSIONDECK_REMOTE_BIND?.trim() || '127.0.0.1';
const remoteSources = parseRemoteSources(process.env.SESSIONDECK_REMOTE_ALLOW?.trim() || '');
if (!isIP(envRemoteBind)) throw new Error('SESSIONDECK_REMOTE_BIND 必须是 IP 地址，例如 127.0.0.1、10.144.0.2 或 0.0.0.0');
// A random key file beside the database seals the saved SSH password.
const secretKeyFile = join(dataDir, 'secret.key');
if (!existsSync(secretKeyFile)) writeFileSync(secretKeyFile, randomBytes(32), { mode: 0o600, flag: 'wx' });
const secrets = new SecretBox(secretKey(readFileSync(secretKeyFile)));
function sshPassword(): string | null {
  const sealed = auth.setting<string>('remote-ssh-password');
  if (!sealed) return null;
  try { return secrets.open(sealed); } catch { return null; }
}
function remoteSettings(): RemoteSettings {
  const { hasPassword: _stale, ...saved } = auth.setting<Partial<RemoteSettings>>('remote') ?? {};
  return { ...DEFAULT_REMOTE, localPort: envRemotePort ?? port + 1, ...saved, ...(envRemotePort ? { localPort: envRemotePort } : {}), hasPassword: !!auth.setting('remote-ssh-password') };
}
function sealedSetting<T>(key: string): T | null {
  const value = auth.setting<string>(key);
  if (!value) return null;
  try { return JSON.parse(secrets.open(value)) as T; } catch { return null; }
}
const pairing = () => sealedSetting<RelayPairing>('remote-pairing');
const tunnel = new Tunnel(dataDir);
const frpTunnel = new FrpTunnel(dataDir);
// Notices the relay admin sent this device. Open owner pages show them at once; if
// none is open they wait (up to a day) for the next page to connect.
let heldNotices: RelayNotice[] = [];
function deliverNotices(notices: RelayNotice[]) {
  const chunk = `event: notice\ndata: ${JSON.stringify(notices)}\n\n`;
  let shown = false;
  for (const [client, viewer] of sse) if (!client.destroyed && viewer.principal.kind === 'owner') { client.write(chunk); shown = true; }
  heldNotices = shown ? [] : [...heldNotices, ...notices].filter(notice => Date.now() - Date.parse(notice.createdAt) < 86400_000).slice(-20);
}
const relayNotices = new RelayNoticePoller(() => {
  const settings = remoteSettings();
  return !demo && settings.mode === 'invite' && settings.enabled ? pairing() : null;
}, deliverNotices);
let remoteBusy = false;
let pairingStage: RemoteStatus['pairingStage'] = null;
async function changeRemote<T>(operation: () => Promise<T>): Promise<T> {
  if (remoteBusy) throw Object.assign(new Error('远程设置正在处理中，请稍候再试'), { status: 409 });
  remoteBusy = true;
  try { return await operation(); } finally { remoteBusy = false; }
}
function cookiePath(req: express.Request) {
  return isRemote(req) ? `${remoteBase(remoteSettings())}/` : '/';
}
const terminals = new Terminals();
const shells = new ShellTerminals();
const nativeStatus = new NativeStatusWatcher();
const dsh = new DshBridge({ dataDir });
// Host-side web services are proxied only after an explicit owner request and,
// for generic preview URLs, only when the host operator allowlisted the origin.
const webProxy = new WebProxy();
const webProxyAllowlist = (process.env.SESSIONDECK_WEB_PROXY_TARGETS ?? '')
  .split(',').map(value => value.trim()).filter(Boolean).flatMap(value => {
    try { return [new URL(value).origin]; } catch { return []; }
  });
function proxyTargetAllowed(url: URL): boolean {
  return webProxyAllowlist.includes(url.origin);
}
const dshChat = new DshChatAdapter(dsh, {
  shouldStart: nativeId => store.sessions().some(item => item.backend === 'dsh' && item.nativeSessionId === nativeId && item.running),
  writerWritable: nativeId => store.sessions().some(item => item.backend === 'dsh' && item.nativeSessionId === nativeId && item.running && item.executionTransport === 'web'),
});
const conversations = new ConversationReader({ dshHistory: id => dsh.readHistory(id) });
// Pi is the fourth executor. Its official RPC process is owned by Dili per
// contact; the native session file stays the source of truth for history.
const piBridge = new PiBridge();
const piChat = new PiChatAdapter({ bridge: piBridge, onStatus: (nativeId, event) => {
  const item = store.sessions().find(candidate => candidate.backend === 'pi' && candidate.nativeSessionId === nativeId && !candidate.forkPending);
  if (!item || closing) return;
  // A close removes the connection before emitting its final event. Do not
  // resurrect a card that another path already marked stopped.
  if (event.status === 'stopped' && !item.running) return;
  status(item.id, { status: event.status, statusSource: 'native', statusDetail: event.detail, lastActivity: event.timestamp, ...(event.status === 'stopped' || event.status === 'error' ? { running: false } : {}), ...(event.status === 'waiting_input' || event.status === 'waiting_approval' ? { lastAttentionKey: `pi:${nativeId}:${event.timestamp}` } : {}) });
  if (event.status === 'idle' || event.status === 'waiting_input') void conversations.readLatest(item).then(transcript => updatePreview(item, transcript)).catch(() => undefined);
} });
// Codex's app-server is lazy-started on the first Codex contact. This keeps a
// Claude/dsh-only installation usable when an older Codex CLI lacks the bridge
// flags, while preserving exact native IDs whenever the installed CLI supports it.
const codexBridge = new CodexBridge({ dataDir });
const codexViewerTerminals = new Set<string>();
const codexRuns = new Map<string, { nativeId: string; launchId: string }>();
// Settings each running Claude terminal was launched with, by contact ID.
const claudeTerminalSettings = new Map<string, NativeSettings>();
const claudeContact = (nativeId: string) => nativeId ? store.sessions().find(item => item.backend === 'claude' && !item.forkPending && item.nativeSessionId === nativeId) : undefined;
const claudeBridge = new ClaudeChatBridge((id, cursor) => conversations.readClaudePage(id, cursor), {
  permissionModes: () => info('claude').capabilities.permissionModes ?? [],
  stored: nativeId => { const item = claudeContact(nativeId); return item ? effectiveClaudeSettings(item) : undefined; },
  save: (nativeId, patch) => {
    const item = claudeContact(nativeId);
    if (!item) return;
    const next = { ...effectiveClaudeSettings(item), ...patch };
    if (JSON.stringify(next) === JSON.stringify(item.nativeSettings ?? {})) return;
    store.updateSession(item.id, { nativeSettings: next }); broadcast();
  },
  terminal: nativeId => { const item = claudeContact(nativeId); return item?.running && item.executionTransport === 'pty' ? claudeTerminalSettings.get(item.id) : undefined; },
  probeModels: async () => { const file = await findExecutable('claude'); return file ? probeClaudeModels(file) : []; },
  effortOption: () => !!info('claude').capabilities.effortOption,
});
const claudeRuns = new Map<string, { nativeId: string; launchId: string }>();
const chatAdapters = createAgentChatAdapters([['codex', codexBridge], ['claude', claudeBridge], ['dsh', dshChat], ['pi', piChat]]);

const groupReplies = new GroupReplies({
  store,
  read: item => conversations.readLatest(item),
  turnOpen: item => !!item.nativeSessionId && item.executionTransport === 'structured' && !!chatAdapters[item.backend]?.chatSnapshot(item.nativeSessionId)?.activeTurnId,
  onReply: () => { broadcast(); coordinator.repliesChanged(); },
});
// Dili's own topic coordinator (嘀哩). It reuses the API the user configured
// for dsh/Pi and has topic tools only: no shell, no files.
// Which managed API 嘀哩 borrows (default + per-project override): see coordinator-config.ts.
const coordinatorSettings = (): CoordinatorSettings => auth.setting<CoordinatorSettings>('coordinator') ?? {};
const coordinatorConfig = new CoordinatorConfig({
  settings: coordinatorSettings,
  managedApi: only => demo ? Promise.resolve(null) : agentSetup.managedApi(only),
  managedSources: () => demo ? Promise.resolve([]) : agentSetup.managedSources(),
  projectBot: groupId => store.group(groupId)?.bot,
  ...(process.env.SESSIONDECK_COORDINATOR_MODEL?.trim() ? { envModel: process.env.SESSIONDECK_COORDINATOR_MODEL.trim() } : {}),
});
const coordinator = new Coordinator({
  store,
  api: groupId => coordinatorConfig.api(groupId),
  backends: () => backends,
  defaultCwd: () => process.cwd(),
  readTranscript: item => conversations.readLatest(item),
  // The project bot creates its own executors; the card it leaves in the
  // timeline is the undo point, so no approval step stalls the conversation.
  createAgent: async (groupId, input) => {
    const created = await createContact({ backend: input.backend, title: input.title, cwd: input.cwd, groupId, placement: 'directory' });
    return store.updateSession(created.id, { createdBy: 'bot' });
  },
  deliver: id => deliverNow(id, { autoStart: true }),
  onChange: () => broadcast(),
  onAnswer: (groupId, message, triggers) => imHub.coordinatorAnswered(groupId, message, triggers),
});
// IM chats bound to topics (WeChat ClawBot, Feishu). Bindings are sealed settings.
const imBinding = (kind: ImChannelKind): ImBinding => sealedSetting<ImBinding>(`im-binding-${kind}`) ?? { owners: [], chats: {} };
const imHub = new ImHub({
  store, coordinator,
  binding: imBinding,
  saveBinding: (kind, binding) => auth.setSetting(`im-binding-${kind}`, secrets.seal(JSON.stringify(binding))),
  decideProposal: (groupId, proposalId, approve) => decideProposal(groupId, proposalId, approve),
  onChange: () => broadcast(),
});
const appVersion = (() => { try { return String(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version); } catch { return 'dev'; } })();
// Channels: Feishu over its long connection, WeChat through ClawBot's iLink API.
type FeishuSettings = FeishuCredentials & { enabled: boolean };
const feishuSettings = () => sealedSetting<FeishuSettings>('im-feishu');
const feishu = new FeishuChannel({ receive: message => imHub.receive(message), onStatus: () => broadcast() });
const weixin = new WeixinChannel({
  receive: message => imHub.receive(message),
  save: account => auth.setSetting('im-weixin', account ? secrets.seal(JSON.stringify(account)) : null),
  loggedIn: userId => { const binding = imBinding('weixin'); if (!binding.owners.includes(userId)) imHub.saveOwner('weixin', userId); },
  onStatus: () => broadcast(),
  botAgent: `Dili/${appVersion}`,
});
imHub.register(feishu); imHub.register(weixin);
const topicMirror = new TopicMirror({
  store,
  read: item => conversations.readLatest(item),
  turnOpen: item => !!item.nativeSessionId && item.executionTransport === 'structured' && !!chatAdapters[item.backend]?.chatSnapshot(item.nativeSessionId)?.activeTurnId,
  onChange: () => broadcast(),
});
const app = express();
const server = createServer(app);
const remoteServer = createServer(app);
const remoteSockets = new WeakSet<object>();
remoteServer.on('connection', socket => remoteSockets.add(socket));
const isRemote = (req: { socket: object }) => remoteSockets.has(req.socket);
const voiceEngine = new FunAsr(dataDir, { enabled: () => !demo && auth.setting('voice-enabled') === true, enable: () => auth.setSetting('voice-enabled', true) });
const voiceConnections = new VoiceConnections(voiceEngine);
const voiceWss = new WebSocketServer({ noServer: true, maxPayload: VOICE_MAX_FRAME, perMessageDeflate: false });
const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });
// Remote viewers keep their device token in memory so a revoked or expired
// device is disconnected instead of continuing to receive live output.
type Viewer = { principal: Principal; device?: string };
const sse = new Map<express.Response, Viewer>();
const viewers = new WeakMap<WebSocket, Viewer>();
const starting = new Set<string>();
const stopping = new Set<string>();
const expectedNativeIds = new Map<string, string>();
// Native hooks and async observations from a previous launch must never attach
// to a new run of the same contact, even when the native session ID is unchanged.
const launchIds = new Map<string, string>();
// Dili's MCP tokens die with the launch they were issued for (docs/agents/architecture-v2.md §5).
const mcpTokens = new McpTokens((sessionId, launchId) => launchIds.get(sessionId) === launchId);
let closing = false;
let backends: BackendInfo[] = demo ? demoBackends : await getBackendInfo();
if (demo) seedDemo(store, process.cwd());
const publisher = new StatePublisher(store, { instanceId, backends, defaultCwd: process.cwd(), demo, coordinator: null });
/** 嘀哩 borrows dsh's or Pi's API; the page shows that agent's avatar. Re-read
 * whenever a backend's API config can have changed. */
async function refreshCoordinatorInfo() {
  if (demo) return;
  publisher.setCoordinator(await coordinatorConfig.info());
  scheduleBroadcast();
}
const botPatch = (value: unknown) => parseCoordinatorSettings(value, fail);
app.get('/api/coordinator', async (_req, res) => res.json({ settings: coordinatorSettings(), coordinator: await coordinatorConfig.info() }));
app.patch('/api/coordinator', async (req, res) => {
  const next = botPatch(req.body) ?? {};
  auth.setSetting('coordinator', next);
  await refreshCoordinatorInfo();
  res.json({ settings: next, coordinator: await coordinatorConfig.info() });
});
const replay = new SseReplayBuffer();

function state(): AppState {
  return publisher.snapshot();
}
function broadcast() {
  if (closing) return;
  // Hard deletion cannot be represented as an upsert patch; send a full state
  // once so every connected client drops the removed contact.
  const full = publisher.takeFull();
  if (full) {
    const revision = full.state.revision ?? 0;
    const chunk = `id: ${revision}\nevent: state\ndata: ${JSON.stringify(full.state)}\n\n`;
    replay.push(revision, full.baseRevision, chunk);
    for (const [client, viewer] of sse) {
      if (client.destroyed || client.writableLength > 2_097_152) { sse.delete(client); client.destroy(); }
      else client.write(viewer.principal.kind === 'share' ? `event: state\ndata: ${JSON.stringify(viewState(viewer.principal))}\n\n` : chunk);
    }
    return;
  }
  const patch = publisher.takePatch();
  if (!patch) return;
  const chunk = `id: ${patch.revision}\nevent: patch\ndata: ${JSON.stringify(patch)}\n\n`;
  replay.push(patch.revision, patch.baseRevision, chunk);
  for (const [client, viewer] of sse) {
    // A sleeping tab must not retain an unbounded queue of obsolete full states.
    if (client.destroyed || client.writableLength > 2_097_152) { sse.delete(client); client.destroy(); }
    // A share sees one session. Its tiny filtered snapshot replaces patches
    // that could otherwise mention other contacts, groups or activities.
    else client.write(viewer.principal.kind === 'share' ? `event: state\ndata: ${JSON.stringify(viewState(viewer.principal))}\n\n` : chunk);
  }
}
function viewState(principal: Principal): AppState {
  const full = state();
  if (principal.kind !== 'share') return full;
  return {
    ...full, defaultCwd: '', groups: principal.groupId ? full.groups.filter(group => group.id === principal.groupId).map(group => ({ ...group, workspace: '', prompt: '' })) : [],
    sessions: full.sessions.filter(item => (principal.groupId ? item.groupId === principal.groupId : item.id === principal.sessionId) && !item.archived).map(item => principal.groupId ? { ...item, cwd: '', nativeSessionId: null, nativeUrl: undefined, worktree: undefined, parentId: null, statusDetail: '', lastUserInput: null, lastAttentionKey: null, claudeUnwritten: undefined, nativeSettings: undefined, additionalDirectories: undefined, directoriesPending: undefined, groupBriefing: undefined } : item),
    activities: full.activities.filter(activity => !principal.groupId && activity.sessionId === principal.sessionId),
  };
}
function principalOf(res: express.Response): Principal { return res.locals.principal as Principal; }
/** Drops live connections whose device was revoked, expired or re-keyed. */
function revalidateViewers() {
  for (const [client, viewer] of sse) if (viewer.device && !auth.principal(viewer.device)) { sse.delete(client); client.end(); }
  for (const socket of wss.clients) { const viewer = viewers.get(socket); if (viewer?.device && !auth.principal(viewer.device)) socket.close(4401, '访问已撤销'); }
  voiceConnections.revalidate(device => !!auth.principal(device));
  chatApi.revalidate(device => !!auth.principal(device));
}
function terminalEvent(id: string, event: unknown, channel: 'sessionId' | 'shellId' = 'sessionId') {
  const message = JSON.stringify(event);
  for (const socket of wss.clients) {
    if ((socket as WebSocket & { sessionId?: string; shellId?: string })[channel] !== id || socket.readyState !== WebSocket.OPEN) continue;
    const viewer = viewers.get(socket);
    if (viewer?.principal.kind === 'share' && viewer.principal.groupId && store.session(id)?.groupId !== viewer.principal.groupId) { socket.close(4403); continue; }
    // Reconnection reconstructs the terminal snapshot; dropping a stalled viewer
    // is safer than dropping arbitrary ANSI chunks or accumulating unlimited output.
    if (socket.bufferedAmount > 2_097_152) socket.terminate();
    else socket.send(message);
  }
}
let scheduled: NodeJS.Timeout | null = null;
function scheduleBroadcast() {
  if (closing || scheduled) return;
  scheduled = setTimeout(() => { scheduled = null; broadcast(); }, 180);
}
function fail(message: string, status = 400): never { throw Object.assign(new Error(message), { status }); }
function text(value: unknown, name: string, max = 200, required = true): string {
  if (typeof value !== 'string' || (required && !value.trim()) || value.length > max || /\x00/.test(value)) fail(`${name}无效（最多 ${max} 字符）`);
  return value.trim();
}
function backend(value: unknown): Backend {
  if (typeof value !== 'string' || !['claude', 'codex', 'dsh', 'pi'].includes(value)) fail('未知后端');
  return value as Backend;
}
function directory(value: unknown) {
  const path = normalizeDirectoryInput(value);
  try { if (!statSync(path).isDirectory()) fail('工作目录不是目录'); }
  catch { fail('工作目录不存在或无法访问'); }
  return path;
}
function session(id: string) { return store.session(id) || fail('会话不存在', 404); }
function updatePreview(item: Session, transcript: ConversationTranscript, persisted = true) {
  if (closing || demo || item.forkPending || !item.nativeSessionId) return;
  const current = store.session(item.id);
  // An in-flight read may complete after a pending Fork gets its own identity.
  if (!current || current.forkPending || current.backend !== item.backend || current.nativeSessionId !== item.nativeSessionId) return;
  const preview = conversationPreview(transcript);
  if (!preview || (current.lastUserInput === preview.text && current.lastUserInputAt === (preview.createdAt ?? null))) return;
  // A saved rollout can lag a just-accepted graphical message, or an older
  // async read can finish after the next input. Never move a preview backward.
  if (current.lastUserInputAt && (!preview.createdAt || Date.parse(preview.createdAt) < Date.parse(current.lastUserInputAt))) return;
  store.updateSession(item.id, { lastUserInput: preview.text, lastUserInputAt: preview.createdAt ?? null, ...(persisted && current.backend === 'claude' ? { claudeUnwritten: undefined } : {}) });
  scheduleBroadcast();
}
function groupId(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const id = text(value, '项目 ID');
  if (!store.group(id)) fail('项目不存在', 404);
  return id;
}
function info(id: Backend) { return backends.find(b => b.id === id)!; }
/** DeepSeek Harness runs in a PTY like Claude/Codex when dsh-tui is installed; otherwise through its native Web UI.
 * SESSIONDECK_DSH_PREFER_WEB=1 forces the Web bridge even when dsh-tui is on PATH — needed when the TUI
 * mounts but cannot accept prompts (version skew / GenUI focus), which otherwise breaks share send. */
// A dsh contact can be attached through the native Web session (structured chat)
// or through dsh-tui. The transport is per contact; the installed TUI must not
// force every dsh contact onto the terminal delivery path. PREFER_WEB keeps the
// documented escape hatch for a TUI that mounts but cannot accept prompts.
const dshWeb = (item: Pick<Session, 'backend' | 'executionTransport'>) => !demo
  && (dshWebTransport(item) || (item.backend === 'dsh' && process.env.SESSIONDECK_DSH_PREFER_WEB === '1'));
function status(id: string, patch: Partial<Session>, activity?: string) {
  if (closing) return;
  const old = session(id);
  const attention = patch.status && ['waiting_input', 'waiting_approval', 'error'].includes(patch.status)
    && (patch.lastAttentionKey ? patch.lastAttentionKey !== old.lastAttentionKey : patch.status !== old.status)
    // The generic native waiting flag can arrive before its item-specific
    // approval request. Enriching the identity is still the same interruption.
    && !(patch.status === 'waiting_approval' && old.status === 'waiting_approval');
  const updated = store.updateSession(id, { ...(patch.status && patch.status !== 'error' ? { errorCode: null } : {}), ...patch, ...(attention ? { unread: old.unread + 1 } : {}) });
  if (activity) store.activity(id, 'status', activity);
  if (patch.status) { groupReplies.statusChanged(updated); if (!demo) { topicMirror.statusChanged(updated); void imHub.memberChanged(updated); } }
  scheduleBroadcast();
  return updated;
}
function codexStatus(nativeId: string, event: { status: SessionStatus; detail: string; timestamp: string; attentionKey?: string }) {
  if (closing) return;
  const item = publisher.sessions().find(s => s.backend === 'codex' && s.nativeSessionId === nativeId && s.running && !s.forkPending && codexRuns.get(s.id)?.launchId === launchIds.get(s.id) && codexRuns.get(s.id)?.nativeId === nativeId);
  if (!item || stopping.has(item.id)) return;
  if (item.status !== event.status || item.statusDetail !== event.detail || item.statusSource !== 'native' || (event.attentionKey && item.lastAttentionKey !== event.attentionKey))
    status(item.id, { status: event.status, statusSource: 'native', statusDetail: event.detail, lastActivity: event.timestamp, ...(event.attentionKey ? { lastAttentionKey: event.attentionKey } : {}) });
}
codexBridge.onStatus(codexStatus);
claudeBridge.onStatus((nativeId, event) => {
  if (closing) return;
  const item = publisher.sessions().find(s => s.backend === 'claude' && s.nativeSessionId === nativeId && claudeRuns.get(s.id)?.nativeId === nativeId && claudeRuns.get(s.id)?.launchId === launchIds.get(s.id));
  if (!item || stopping.has(item.id)) return;
  status(item.id, { status: event.status, statusSource: 'native', statusDetail: event.detail, lastActivity: event.timestamp, ...(event.attentionKey ? { lastAttentionKey: event.attentionKey } : {}), ...(event.running === false ? { running: false } : {}) });
  if (event.attentionKey && event.status === 'waiting_input') void conversations.readLatest(item).then(transcript => updatePreview(item, transcript)).catch(() => {});
  if (event.running === false) { claudeRuns.delete(item.id); launchIds.delete(item.id); }
});
async function ensureCodexBridge() {
  await codexBridge.start();
  return codexBridge;
}
/** Drop one thread's observer; when nothing else is running, park the app-server
 * so Codex releases zombie writers Desktop would otherwise see as "另一个应用". */
async function releaseCodexNative(nativeId: string, sessionId?: string) {
  codexBridge.releaseSession(nativeId);
  if (sessionId) {
    codexRuns.delete(sessionId);
    launchIds.delete(sessionId);
    expectedNativeIds.delete(sessionId);
  }
  if (codexRuns.size === 0) await codexBridge.stop().catch(() => undefined);
}
function observeNative(item: Session) {
  if (demo || !item.running || closing || codexRuns.has(item.id) || claudeRuns.has(item.id)) return;
  const launchId = launchIds.get(item.id);
  nativeStatus.start(item, event => {
    if (closing || stopping.has(item.id) || launchIds.get(item.id) !== launchId || !store.session(item.id)?.running) return;
    status(item.id, { status: event.status, statusSource: 'native', statusDetail: event.detail, lastActivity: event.timestamp });
  });
}

app.disable('x-powered-by');
app.use((req, res, next) => {
  const remote = isRemote(req);
  if (remote && !remoteSourceAllowed(req.socket.remoteAddress, remoteSources)) return res.status(403).json({ error: '请求来源不被允许' });
  if (remote ? !allowedRemoteRequest(req, remoteSettings().publicUrl, remoteSettings().localPort) : !allowedRequest(req, port, wildcardHost)) return res.status(403).json({ error: '请求来源不被允许' });
  const device = remote ? readCookie(req.headers.cookie, DEVICE_COOKIE) : undefined;
  res.locals.remote = remote;
  res.locals.device = device;
  res.locals.principal = remote ? auth.principal(device) : LOCAL_OWNER;
  if (req.path.startsWith('/api/')) {
    const decision = authorize(res.locals.principal, remote, req.method, req.path);
    if (!decision.allowed) return res.status(decision.status).json({ error: decision.error, code: decision.status === 401 ? 'AUTH_REQUIRED' : undefined });
    const principal = res.locals.principal as Principal | null;
    if (principal?.kind === 'share' && req.method === 'POST') shareActivity(principal, req.path);
  }
  if (remote && req.headers['x-forwarded-proto'] === 'https') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});

// Every action taken through a share is attributed in the session's activity.
const shareActions: [RegExp, string][] = [
  [/\/start$/, '启动了会话'], [/\/stop$/, '停止了会话'], [/\/chat\/messages$/, '发送了消息'],
  [/\/attachments$/, '添加了图片附件'], [/\/input$/, '填入了原生输入'],
  [/\/chat\/requests\//, '处理了审批'], [/\/chat\/interrupt$/, '停止了生成'], [/\/terminal\/image$/, '粘贴了图片'],
];
function shareActivity(principal: Extract<Principal, { kind: 'share' }>, path: string) {
  const action = shareActions.find(([pattern]) => pattern.test(path))?.[1];
  if (action) { store.activity(principal.sessionId, 'share', `${principal.name}（分享）${action}`); scheduleBroadcast(); }
}
function csrfValid(req: express.Request, res: express.Response) {
  const principal = res.locals.principal as Principal | null;
  return !!principal && validToken(req.headers['x-sessiondeck-token'], auth.csrf(principal));
}

type PendingTerminalImage = { id: string; generation: string; type: TerminalImageType };
const pendingTerminalImages = new WeakMap<express.Request, PendingTerminalImage>();
const imageExtension: Record<TerminalImageType, string> = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };
function imageType(value: unknown): TerminalImageType | null {
  const type = typeof value === 'string' ? value.split(';', 1)[0].trim().toLowerCase() : '';
  return (TERMINAL_IMAGE_TYPES as readonly string[]).includes(type) ? type as TerminalImageType : null;
}
function captureTerminalImage(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!csrfValid(req, res)) return res.status(403).json({ error: '操作凭证已过期，请刷新页面' });
  const type = imageType(req.headers['content-type']);
  if (!type) return res.status(415).json({ error: '仅支持 PNG、JPEG、GIF 或 WebP 图片' });
  const length = req.headers['content-length'];
  if (typeof length === 'string' && /^\d+$/.test(length) && Number(length) > MAX_TERMINAL_IMAGE_BYTES)
    return res.status(413).json({ error: '图片不能超过 10 MiB' });
  const id = String(req.params.id);
  const item = store.session(id);
  const generation = terminals.generation(id);
  const suppliedGeneration = req.headers['x-sessiondeck-terminal'];
  if (typeof suppliedGeneration !== 'string' || !generation || suppliedGeneration !== generation)
    return res.status(409).json({ error: '原生终端已重启，请重新连接后粘贴图片' });
  if (!item || !['codex', 'claude', 'dsh', 'pi'].includes(item.backend) || !item.running || item.backend !== 'claude' && item.interactionMode === 'chat')
    return res.status(409).json({ error: '只有正在运行的 Agent 原生终端可以接收图片' });
  if (item.status === 'waiting_approval') return res.status(409).json({ error: '原生会话正在等待审批，请先完成审批后再添加图片' });
  pendingTerminalImages.set(req, { id, generation, type });
  next();
}
// This route must precede express.json and the generic JSON-body guard. The
// capture middleware runs before the raw parser receives any request bytes.
app.post('/api/sessions/:id/terminal/image', captureTerminalImage,
  express.raw({ type: () => true, limit: MAX_TERMINAL_IMAGE_BYTES }),
  async (req, res, next) => {
    const pending = pendingTerminalImages.get(req);
    const body = Buffer.isBuffer(req.body) ? req.body : null;
    let temporary: string | null = null;
    let target: string | null = null;
    try {
      if (!pending || !body?.length) fail('图片正文为空');
      if (body.length > MAX_TERMINAL_IMAGE_BYTES) fail('图片不能超过 10 MiB', 413);
      if (!hasImageSignature(body, pending.type)) fail('图片内容与声明的格式不匹配', 415);
      const name = randomUUID();
      temporary = join(terminalImageDir, `.upload-${name}${imageExtension[pending.type]}`);
      target = join(terminalImageDir, `${name}${imageExtension[pending.type]}`);
      await writeFile(temporary, body, { mode: 0o600 });
      await chmod(temporary, 0o600);
      // The PTY may have been stopped/replaced while the body was buffered.
      const current = store.session(pending.id);
      if (!current || !current.running || current.backend !== 'claude' && current.interactionMode === 'chat' || terminals.generation(pending.id) !== pending.generation)
        fail('原生终端已重启，请重新粘贴图片', 409);
      await rename(temporary, target);
      temporary = null;
      terminals.stagePath(pending.id, target, pending.generation, current.backend);
      res.json({ staged: true });
    } catch (error) {
      if (temporary) await unlink(temporary).catch(() => undefined);
      if (target) await unlink(target).catch(() => undefined);
      next(error);
    }
  });
registerAttachments(app, express.raw, attachments, { csrf: csrfValid, allowedGroup: id => !!store.group(id), allowed: id => { const item = store.session(id); return !demo && !!item && !item.archived && ['codex', 'claude', 'dsh', 'pi'].includes(item.backend); } });
const jsonBody = express.json({ limit: '128kb' });
// A proxied web app owns its own request body. Parsing it here would consume the
// stream before /web-proxy can pipe it to the local service.
app.use((req, res, next) => req.path.startsWith('/web-proxy') ? next() : jsonBody(req, res, next));
// Agents reach Dili's own tools here with a per-launch bearer token; browsers
// never do, so it is local-only and outside the cookie/CSRF path.
app.all('/mcp', (_req, res, next) => {
  if (res.locals.remote) return res.status(403).json({ error: 'MCP 只在运行 Dili 的电脑上可用' });
  next();
}, createMcpHandler({
  tokens: mcpTokens,
  sessions: () => store.sessions(),
  session: id => store.session(id),
  read: item => conversations.read(item),
  report: (id, report) => { if (!store.session(id)) return; store.updateSession(id, { report }); store.activity(id, 'report', `回报任务${report.outcome === 'succeeded' ? '完成' : '未能完成'}：${report.summary.slice(0, 80)}`); scheduleBroadcast(); },
  version: appVersion,
}));
// Login and share redemption run before a device exists; the remote listener
// already requires a matching Origin for them, and SameSite blocks the cookie.
const preAuth = new Set(['/api/auth/login', '/api/auth/redeem', '/api/auth/logout']);
app.use('/api', (req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) && !preAuth.has(req.originalUrl.split('?')[0]) && !csrfValid(req, res))
    return res.status(403).json({ error: '操作凭证已过期，请刷新页面' });
  if (!['GET', 'HEAD'].includes(req.method) && (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)))
    return res.status(400).json({ error: '请求正文必须是 JSON 对象' });
  next();
});

app.get('/api/config', (_req, res) => res.json({ csrfToken: auth.csrf(principalOf(res)) }));
app.get('/api/state', (_req, res) => res.json(viewState(principalOf(res))));
app.get('/api/debug', (_req, res) => {
  const snapshot = publisher.snapshot();
  res.json({
    instanceId, pid: process.pid, node: process.versions.node, platform: process.platform,
    uptimeSeconds: Math.round(process.uptime()), memoryRssBytes: process.memoryUsage().rss,
    demo, revision: snapshot.revision ?? 0,
    replay: { retained: replay.size, latestRevision: replay.latestRevision },
    sessions: {
      total: snapshot.sessions.length,
      running: snapshot.sessions.filter(item => item.running).length,
      attention: snapshot.sessions.filter(item => !item.archived && (item.status === 'waiting_input' || item.status === 'waiting_approval' || item.status === 'error')).length,
      archived: snapshot.sessions.filter(item => item.archived).length,
    },
    groups: snapshot.groups.length,
    connections: { stateStreams: sse.size, websockets: wss.clients.size },
    terminals: { sessions: terminals.size, shells: shells.size },
    idleSleepMinutes: idleSleep,
    dataDir,
    backends: backends.map(item => ({ id: item.id, installed: item.installed, version: item.version, graphicalChat: item.capabilities.graphicalChat === true, terminal: item.capabilities.terminal })),
  });
});
app.get('/api/scratchpad', (_req, res) => res.json(scratchpad.read()));
app.patch('/api/scratchpad', (req, res) => res.json(scratchpad.save(req.body)));

function authStatus(res: express.Response): AuthStatus {
  const principal = res.locals.principal as Principal | null;
  const remote = res.locals.remote as boolean;
  if (!principal) return { kind: 'anonymous', remote: true, passwordSet: auth.hasPassword() };
  if (principal.kind === 'share') return { kind: 'share', remote, sessionId: principal.sessionId, ...(principal.groupId ? { groupId: principal.groupId } : {}), mode: principal.mode, name: principal.name };
  const deviceName = remote ? pairing()?.name?.trim() : undefined;
  return { kind: 'owner', remote, passwordSet: auth.hasPassword(), ...(deviceName ? { deviceName } : {}) };
}
function setDevice(req: express.Request, res: express.Response, token: string, expiresAt: string | null) {
  const secure = req.headers['x-forwarded-proto'] === 'https';
  const maxAge = expiresAt ? Math.max(0, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)) : 10 * 365 * 86400;
  res.setHeader('Set-Cookie', `${DEVICE_COOKIE}=${encodeURIComponent(token)}; Path=${cookiePath(req)}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}
const clientAddress = (req: express.Request) => String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
const userAgent = (req: express.Request) => String(req.headers['user-agent'] ?? '').slice(0, 200);
app.get('/api/auth/status', (_req, res) => res.json(authStatus(res)));
app.post('/api/auth/login', async (req, res) => {
  if (!res.locals.remote) return res.json(authStatus(res));
  const { token: device, device: info } = await auth.login(req.body.password, clientAddress(req), userAgent(req));
  setDevice(req, res, device, info.expiresAt);
  res.locals.principal = auth.principal(device);
  res.json(authStatus(res));
});
app.post('/api/auth/redeem', (req, res) => {
  const { token: device, device: info } = auth.redeemShare(req.body.token, req.body.name, userAgent(req));
  // Redeeming on the loopback listener would be pointless: it is always owner.
  if (!res.locals.remote) fail('分享链接需要通过远程地址打开', 409);
  setDevice(req, res, device, info.expiresAt);
  res.locals.principal = auth.principal(device);
  res.json(authStatus(res));
});
app.post('/api/auth/logout', (req, res) => {
  const principal = res.locals.principal as Principal | null;
  if (principal) auth.logout(principal);
  res.setHeader('Set-Cookie', `${DEVICE_COOKIE}=; Path=${cookiePath(req)}; HttpOnly; SameSite=Lax; Max-Age=0`);
  revalidateViewers();
  res.json({ ok: true });
});
app.post('/api/auth/password', async (req, res) => {
  await auth.setPassword(req.body.password);
  revalidateViewers();
  res.json(authStatus(res));
});
app.get('/api/auth/devices', (_req, res) => res.json(auth.ownerDevices()));
app.delete('/api/auth/devices/:id', (req, res) => { auth.revokeDevice(String(req.params.id)); revalidateViewers(); res.json({ ok: true }); });

function remoteStatus(): RemoteStatus {
  const settings = remoteSettings();
  const pair = pairing();
  return { settings, tunnel: settings.mode === 'invite' ? frpTunnel.status() : tunnel.status(), listening: remoteServer.listening, caddy: settings.mode === 'invite' ? '' : caddyConfig(settings), pairing: pair ? { deviceId: pair.deviceId, name: pair.name, serverUrl: pair.serverUrl, pairedAt: pair.pairedAt } : null, pairingStage };
}
async function applyRemote() {
  const settings = remoteSettings();
  const wanted = settings.enabled || envRemotePort !== null;
  const address = remoteServer.address();
  const boundPort = address && typeof address === 'object' ? address.port : null;
  if (remoteServer.listening && (!wanted || boundPort !== settings.localPort)) {
    remoteServer.closeAllConnections();
    await new Promise<void>(accept => remoteServer.close(() => accept()));
  }
  if (wanted && !remoteServer.listening && !closing) {
    await new Promise<void>((accept, reject) => {
      const failed = (error: NodeJS.ErrnoException) => reject(Object.assign(new Error(error.code === 'EADDRINUSE' ? `远程监听端口 ${settings.localPort} 已被占用` : error.message), { status: 409 }));
      remoteServer.once('error', failed);
      remoteServer.listen(settings.localPort, envRemoteBind, () => { remoteServer.off('error', failed); accept(); });
    });
  }
  await tunnel.configure(settings.mode !== 'invite' && settings.enabled && remoteServer.listening ? settings : null, sshPassword());
  const pair = pairing();
  if (settings.mode === 'invite' && settings.enabled && !pair) fail('配对信息不可用，请重新输入邀请码', 409);
  await frpTunnel.configure(settings.mode === 'invite' && settings.enabled && remoteServer.listening ? pair : null, settings.localPort);
  relayNotices.wake();
}
app.get('/api/remote', (_req, res) => res.json(remoteStatus()));
app.post('/api/remote', async (req, res) => res.json(await changeRemote(async () => {
  const current = remoteSettings();
  const mode = req.body.mode ?? current.mode ?? 'ssh';
  if (!['ssh', 'invite'].includes(mode)) fail('远程连接方式无效');
  const pair = pairing();
  let next: RemoteSettings;
  if (mode === 'invite') {
    if (!pair) fail('请先输入邀请码完成配对', 409);
    // The relay assigns these values; never accept a URL or port from the browser.
    next = { ...current, mode, publicUrl: pair!.publicUrl, serverPort: pair!.serverPort, enabled: req.body.enabled === true };
  } else next = { ...normalizeRemote(req.body, { ...current, mode: 'ssh' }), mode: 'ssh' };
  if (next.localPort === port) fail('远程监听端口不能与本机 Web 端口相同');
  if (next.enabled && !auth.hasPassword()) fail('请先设置所有者密码');
  if (typeof req.body.sshPassword === 'string') auth.setSetting('remote-ssh-password', req.body.sshPassword ? secrets.seal(req.body.sshPassword) : null);
  const { localPort, hasPassword: _hasPassword, ...saved } = next;
  auth.setSetting('remote', envRemotePort ? saved : { ...saved, localPort });
  await applyRemote();
  return remoteStatus();
})));
// Asking the relay for an invite from here keeps the code on this machine: once
// approved it fills the pairing form, nothing to copy between devices. Local only.
const inviteRelay = process.env.SESSIONDECK_INVITE_RELAY_URL?.trim() || OFFICIAL_RELAY_URL;
const inviteReceipt = () => sealedSetting<InviteReceipt>('remote-invite-request');
app.get('/api/remote/invite-request', async (_req, res) => {
  const receipt = inviteReceipt();
  if (!receipt) return res.json({ request: null });
  try { res.json({ request: await inviteRequestState(receipt) }); }
  catch (cause) {
    // The relay no longer knows it (or the receipt is wrong): forget it here too.
    if ((cause as { status?: number }).status === 404) { auth.setSetting('remote-invite-request', null); return res.json({ request: null, error: (cause as Error).message }); }
    throw cause;
  }
});
app.post('/api/remote/invite-request', async (req, res) => {
  if (inviteReceipt()) fail('已有一条申请，请先查看结果或撤回', 409);
  const receipt = await submitInviteRequest(inviteRelay, req.body.email, req.body.name);
  auth.setSetting('remote-invite-request', secrets.seal(JSON.stringify(receipt)));
  res.status(201).json({ request: await inviteRequestState(receipt) });
});
// Forgets the receipt on this machine; the relay keeps the request for its admin.
app.delete('/api/remote/invite-request', (_req, res) => { auth.setSetting('remote-invite-request', null); res.json({ request: null }); });
app.post('/api/remote/pair', async (req, res) => res.json(await changeRemote(async () => {
  if (!auth.hasPassword()) fail('请先设置所有者密码');
  if (pairing()) fail('请先解除已有配对，再使用新的邀请码', 409);
  const input = pendingPairing(req.body.invite, req.body.name);
  const saved = sealedSetting<PendingPairing>('remote-pairing-pending');
  const pending = saved?.invite === input.invite ? saved : input;
  // Persist the claim before redeeming: a lost HTTP response can be retried safely.
  auth.setSetting('remote-pairing-pending', secrets.seal(JSON.stringify(pending)));
  try {
    pairingStage = 'installing';
    await ensureFrp(dataDir, 'frpc', decodeInvite(pending.invite).serverUrl);
    pairingStage = 'redeeming';
    const pair = await redeemPairing(pending);
    auth.setSetting('remote-pairing', secrets.seal(JSON.stringify(pair)));
    auth.setSetting('remote-pairing-pending', null);
    auth.setSetting('remote-invite-request', null);
    auth.setSetting('remote', { ...remoteSettings(), mode: 'invite', enabled: true, publicUrl: pair.publicUrl, serverPort: pair.serverPort });
    pairingStage = 'connecting';
    await applyRemote();
    return { ...remoteStatus(), pairingStage: null };
  } finally { pairingStage = null; }
})));
app.delete('/api/remote/pair', async (_req, res) => res.json(await changeRemote(async () => {
  const pair = pairing();
  if (!pair) fail('尚未配对', 409);
  // Stop exposure even if the relay is offline; retain credentials for retrying revoke.
  auth.setSetting('remote', { ...remoteSettings(), enabled: false });
  await applyRemote();
  await revokePairing(pair!);
  auth.setSetting('remote-pairing', null);
  auth.setSetting('remote', { ...remoteSettings(), mode: 'ssh', enabled: false, publicUrl: '' });
  return remoteStatus();
})));

const shareUrl = (secret: string) => `${remoteSettings().publicUrl ? relayPublicUrl(remoteSettings().publicUrl).replace(/\/$/, '') : `http://127.0.0.1:${remoteSettings().localPort}`}/#/share/${secret}`;
app.get('/api/sessions/:id/shares', (req, res) => { session(String(req.params.id)); res.json(auth.shares(String(req.params.id))); });
app.post('/api/sessions/:id/shares', (req, res) => {
  const item = session(String(req.params.id));
  const mode = req.body.mode as ShareMode;
  if (mode !== 'read' && mode !== 'write' && mode !== 'full') fail('分享权限无效');
  const ttl = req.body.ttlDays === null ? null : Number(req.body.ttlDays);
  if (ttl !== null && (!Number.isInteger(ttl) || ttl < 1 || ttl > 365)) fail('有效期无效');
  const { token: secret, share } = auth.createShare(item.id, mode, ttl, text(req.body.label ?? '', '备注', 80, false));
  store.activity(item.id, 'share', `创建了${mode === 'full' ? '全部权限' : mode === 'write' ? '协作' : '只读'}分享链接`); broadcast();
  res.status(201).json({ share, url: shareUrl(secret), remoteReady: !!remoteSettings().publicUrl && remoteSettings().enabled });
});
app.get('/api/groups/:id/shares', (req, res) => {
  const id = String(req.params.id);
  if (!store.group(id)) fail('项目不存在', 404);
  res.json(auth.shares(undefined, id));
});
app.post('/api/groups/:id/shares', (req, res) => {
  const id = String(req.params.id);
  if (!store.group(id)) fail('项目不存在', 404);
  const mode = req.body.mode as ShareMode;
  if (mode !== 'read' && mode !== 'write' && mode !== 'full') fail('分享权限无效');
  const ttl = req.body.ttlDays === null ? null : Number(req.body.ttlDays);
  if (ttl !== null && (!Number.isInteger(ttl) || ttl < 1 || ttl > 365)) fail('有效期无效');
  const { token, share } = auth.createShare('', mode, ttl, text(req.body.label ?? '', '备注', 80, false), id);
  res.status(201).json({ share, url: shareUrl(token), remoteReady: !!remoteSettings().publicUrl && remoteSettings().enabled });
});
app.delete('/api/shares/:id', (req, res) => { auth.revokeShare(String(req.params.id)); revalidateViewers(); broadcast(); res.json({ ok: true }); });
app.get('/api/shells', (_req, res) => res.json(shells.list()));
app.post('/api/shells', (req, res) => {
  if (closing) fail('终端服务正在关闭', 503);
  const source = req.body.sessionId === undefined ? undefined : session(text(req.body.sessionId, '会话 ID'));
  res.status(201).json(shells.create(directory(source?.cwd ?? process.cwd()), source?.id));
});
app.delete('/api/shells/:id', async (req, res) => {
  const id = String(req.params.id);
  if (!shells.get(id)) fail('终端不存在', 404);
  await shells.remove(id);
  for (const socket of wss.clients) if ((socket as WebSocket & { shellId?: string }).shellId === id) socket.close(1000, 'Shell removed');
  res.json({ removed: true });
});
const chatApi = registerAgentChat(app, {
  store, adapters: chatAdapters, conversations, instanceId, demo, updatePreview, attachments, submissions,
  closing: () => closing,
  supported: item => !!info(item.backend).capabilities.graphicalChat,
  contactSettings: item => item.backend === 'claude' || item.backend === 'dsh',
  ready: item => item.backend === 'dsh' ? dsh.readyState : item.backend === 'pi' ? piBridge.has(item.nativeSessionId) : (() => { const run = (item.backend === 'claude' ? claudeRuns : codexRuns).get(item.id); return run?.nativeId === item.nativeSessionId && run?.launchId === launchIds.get(item.id); })(),
  busy: id => starting.has(id) || stopping.has(id),
  sessions: () => publisher.sessions(),
  broadcast: scheduleBroadcast,
});
app.post('/api/directories/list', async (req, res) => {
  res.json(await listDirectories(req.body.path, { showHidden: req.body.showHidden === true }));
});
/** PTY sessions use the live terminal generation; Web DeepSeek has no PTY, so
 * mint a stable token from the launch so the composer can enable Send. */
function inputGeneration(item: Session): string | null {
  return terminals.generation(item.id) ?? (dshWeb(item) && item.running && item.nativeSessionId ? `web:${launchIds.get(item.id) ?? item.nativeSessionId}` : null);
}
app.get('/api/sessions/:id/input', (req, res) => {
  const item = session(String(req.params.id));
  const requestId = req.query.requestId;
  if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId))) fail('发送标识无效');
  res.json({ generation: inputGeneration(item), nativeSessionId: item.nativeSessionId, directSubmit: true, ...(typeof requestId === 'string' ? { submission: submissions.get(item.id, requestId) ?? null } : {}) });
});
/** PTY paste can look successful while dsh-tui ignores the bytes (GenUI focus,
 * mid-turn UI, etc.). Only native status/history proves the prompt landed. */
async function confirmDshTerminalSubmit(item: Session, text: string, startedAt: number): Promise<boolean> {
  const needle = text.replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!needle || !item.nativeSessionId) return false;
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    if (closing) return false;
    const current = store.session(item.id);
    if (!current?.running || current.nativeSessionId !== item.nativeSessionId) return false;
    if (current.status === 'running' && current.statusSource === 'native' && Date.parse(current.lastActivity || '') >= startedAt - 500) return true;
    await new Promise<void>(accept => setTimeout(accept, 200));
  }
  try {
    const current = store.session(item.id);
    if (!current?.nativeSessionId) return false;
    const transcript = await conversations.read(current);
    return transcript.messages.some(message => message.role === 'user'
      && message.text.replace(/\s+/g, ' ').includes(needle)
      && (!message.createdAt || Date.parse(message.createdAt) >= startedAt - 2_000));
  } catch { return false; }
}

app.post('/api/sessions/:id/input', async (req, res) => {
  const item = session(String(req.params.id));
  if (demo || item.backend === 'codex' || item.backend === 'pi' || item.archived || !item.running || item.forkPending || starting.has(item.id) || stopping.has(item.id)) fail('该会话请使用图形对话或原生终端发送消息',409);
  if (req.body.submit !== undefined && typeof req.body.submit !== 'boolean') fail('发送方式无效');
  const submit = req.body.submit === true;
  if (item.status === 'waiting_approval') fail('请先在原生终端中处理审批',409);
  const generation = inputGeneration(item);
  if (!generation || req.body.generation !== generation) fail('原生终端已变化，请核对后重新填入',409);
  if (typeof req.body.text !== 'string' || req.body.text.length > 30000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(req.body.text)) fail('内容无效或超过 30000 字符');
  if (typeof req.body.requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(req.body.requestId)) fail('发送标识无效');
  const images = attachments.resolve(item.id, req.body.attachments);

  if (!req.body.text.trim() && !images.length) fail('内容不能为空');
  // Keep hashes of older staging requests compatible; a send cannot reuse a staging ID.
  const payload = [req.body.text,req.body.attachments ?? [], ...(submit ? [true] : [])];
  const { created, submission } = submissions.begin(item.id,req.body.requestId, generation, JSON.stringify(payload));
  if (!created) return res.json({ ...submission, staged:!submit, submitted:submit && submission.status === 'accepted' });
  const inputAt = new Date().toISOString();
  try {
    if (submit) {
      const validateLive = () => {
        const current = store.session(item.id);
        if (!current || current.archived || !current.running || current.nativeSessionId !== item.nativeSessionId || starting.has(item.id) || stopping.has(item.id)) fail('会话状态已变化，请核对原生会话',409);
        if (current.status === 'waiting_approval') fail('请先在原生终端中处理审批',409);
      };
      // dsh-tui holds the native write handle, so session.prompt from a second
      // Web bridge is refused. Prefer the RPC only when no PTY is attached
      // (Web-only DeepSeek). With a live TUI, use its inject socket (same path
      // as dsh.nvim) instead of PTY paste — GenUI focus/dialogs often swallow
      // bracketed paste. Images still need the terminal paste path.
      const preferNativePrompt = item.backend === 'dsh' && !!item.nativeSessionId && !!req.body.text.trim() && !images.length && !terminals.has(item.id);
      const preferInject = item.backend === 'dsh' && !!item.nativeSessionId && !!req.body.text.trim() && !images.length && terminals.has(item.id);
      if (preferNativePrompt) {
        validateLive();
        await dsh.prompt(item.nativeSessionId!, req.body.text);
      } else if (preferInject) {
        validateLive();
        const startedAt = Date.now();
        await submitDshInject(item.nativeSessionId!, req.body.text);
        if (!await confirmDshTerminalSubmit(item, req.body.text, startedAt)) {
          throw new Error('原生会话未确认收到这条消息。请到终端核对是否已出现后再决定是否重发');
        }
      } else {
        if (!terminals.has(item.id)) fail('请先启动会话后发送消息', 409);
        const startedAt = Date.now();
        await terminals.submit(item.id, req.body.text, images, generation, item.backend, validateLive);
        if (item.backend === 'dsh' && !await confirmDshTerminalSubmit(item, req.body.text, startedAt)) {
          throw new Error('原生会话未确认收到这条消息。请到终端核对是否已出现后再决定是否重发');
        }
      }
    } else {
      // Group/task staging remains a separate, user-confirmed operation.
      if (!terminals.has(item.id)) fail('请先启动会话后填入', 409);
      for (const image of images) terminals.stagePath(item.id, image, generation, item.backend);
      if (req.body.text.trim()) terminals.stage(item.id, (images.length ? ' ' : '') + req.body.text);
    }
    const accepted = submissions.finish(item.id,req.body.requestId,{status:'accepted'});
    if (submit) updatePreview(item, { messages: [{ id: req.body.requestId, role: 'user', text: req.body.text.trim() || '[图片]', createdAt: inputAt }], truncated: false }, false);
    res.json({ ...accepted, staged:!submit, submitted:submit });
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : '原生发送结果未知';
    const rejected = cause instanceof DeliveryNotAcceptedError || (cause as { status?: number }).status === 409;
    const result = submissions.finish(item.id,req.body.requestId,{status: rejected ? 'rejected' : 'unknown', error});
    // Pasted content may already be native: keep the request ID pending unless
    // the native API clearly refused before queueing.
    if (rejected) res.status(409).json({ ...result, staged:!submit, submitted:false, error });
    else res.status(202).json({ ...result, staged:!submit, submitted:false });
  }
});
app.get('/api/sessions/:id/conversation', async (req, res) => {
  const item = session(String(req.params.id));
  if (demo) return res.json({ messages: [], truncated: false, notice: '演示终端不保存原生对话；真实会话的已保存记录会显示在这里。' });
  const transcript = await conversations.read(item);
  const current = closing ? undefined : store.session(item.id);
  if (!current || current.nativeSessionId !== item.nativeSessionId || current.forkPending !== item.forkPending) return res.status(409).json({ error: '会话身份已更新，请重新读取对话' });
  updatePreview(item, transcript);
  res.json(transcript);
});
app.get('/api/sessions/:id/usage', async (req, res) => {
  const item = session(String(req.params.id));
  if (demo) return res.json({ usage: null, note: '演示会话没有原生用量记录。' });
  const transcript = await conversations.read(item);
  const current = closing ? undefined : store.session(item.id);
  if (!current || current.nativeSessionId !== item.nativeSessionId || current.forkPending !== item.forkPending) return res.status(409).json({ error: '会话身份已更新，请重新读取用量' });
  res.json({ usage: transcript.usage ?? null, note: transcript.usage ? '来自本地原生历史。' : '当前原生版本未提供用量信息。' });
});
app.get('/api/sessions/:id/export', async (req, res) => {
  const item = session(String(req.params.id));
  if (demo) fail('演示模式没有可导出的原生记录', 409);
  const transcript = await conversations.read(item);
  const current = closing ? undefined : store.session(item.id);
  if (!current || current.nativeSessionId !== item.nativeSessionId || current.forkPending !== item.forkPending) fail('会话身份已更新，请重新读取对话', 409);
  if (!transcript.messages.length) fail('没有可导出的对话记录', 409);
  const html = renderConversationHtml({ session: item, transcript });
  const name = exportFileName(item.title);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="dili-conversation.html"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(html);
});
app.get(['/api/groups/:id/workspace/tree', '/api/sessions/:id/workspace/tree', '/api/workspaces/:root/workspace/tree'], async (req, res) => {
  const cwd = req.params.root !== undefined
    ? (principalOf(res).kind === 'owner' ? directory(String(req.params.root)) : fail('仅所有者可以打开目录', 403))
    : req.path.startsWith('/api/groups/') ? (store.group(String(req.params.id))?.workspace || fail('群工作区尚未设置', 409)) : session(String(req.params.id)).cwd;
  res.json(await listWorkspace(cwd, req.query.path));
});
app.get(['/api/groups/:id/workspace/file', '/api/sessions/:id/workspace/file', '/api/workspaces/:root/workspace/file'], async (req, res) => {
  const cwd = req.params.root !== undefined
    ? (principalOf(res).kind === 'owner' ? directory(String(req.params.root)) : fail('仅所有者可以打开目录', 403))
    : req.path.startsWith('/api/groups/') ? (store.group(String(req.params.id))?.workspace || fail('群工作区尚未设置', 409)) : session(String(req.params.id)).cwd;
  res.json(await readWorkspaceFile(cwd, req.query.path));
});
app.get(['/api/groups/:id/workspace/raw/*path', '/api/sessions/:id/workspace/raw/*path', '/api/workspaces/:root/workspace/raw/*path'], async (req, res) => {
  const cwd = req.params.root !== undefined
    ? (principalOf(res).kind === 'owner' ? directory(String(req.params.root)) : fail('仅所有者可以打开目录', 403))
    : req.path.startsWith('/api/groups/') ? (store.group(String(req.params.id))?.workspace || fail('群工作区尚未设置', 409)) : session(String(req.params.id)).cwd;
  // Express 5 exposes `*path` as a segment array; join it back for workspace paths.
  const rawPath = req.params.path;
  const relative = (Array.isArray(rawPath) ? rawPath.join('/') : String(rawPath ?? '')).replace(/^\/+/, '');
  const content = await openWorkspaceContent(cwd, relative);
  const range = parseByteRange(typeof req.headers.range === 'string' ? req.headers.range : undefined, content.size);
  if (range === 'invalid') {
    await content.handle.close().catch(() => {});
    res.setHeader('Content-Range', `bytes */${content.size}`);
    return res.status(416).end();
  }
  res.setHeader('Content-Type', content.mime);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'private, no-store');
  // Keep HTML previews framed only by this origin. Opaque-origin iframe sandbox
  // on the client is the main isolation; this CSP also blocks form/API exfil if
  // the same URL is opened outside the sandbox.
  if (content.kind === 'html') {
    res.setHeader('Content-Security-Policy', "default-src 'self' https: data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline' https:; img-src 'self' https: data: blob:; font-src 'self' https: data:; media-src 'self' https: data: blob:; connect-src 'none'; form-action 'none'; frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
  } else if (content.kind === 'other') {
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(content.path.split('/').pop() || 'file')}`);
  }
  if (content.size === 0) {
    await content.handle.close().catch(() => {});
    res.setHeader('Content-Length', '0');
    return res.status(200).end();
  }
  if (range) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${range.start}-${range.end}/${content.size}`);
    res.setHeader('Content-Length', String(range.end - range.start + 1));
  } else {
    res.setHeader('Content-Length', String(content.size));
  }
  const stream = streamWorkspaceContent(content, range);
  stream.on('error', () => { if (!res.headersSent) res.status(500); res.end(); });
  req.on('close', () => stream.destroy());
  stream.pipe(res);
});
app.get(['/api/groups/:id/workspace/git/status', '/api/sessions/:id/workspace/git/status', '/api/workspaces/:root/workspace/git/status'], async (req, res) => {
  const cwd = req.params.root !== undefined
    ? (principalOf(res).kind === 'owner' ? directory(String(req.params.root)) : fail('仅所有者可以打开目录', 403))
    : req.path.startsWith('/api/groups/') ? (store.group(String(req.params.id))?.workspace || fail('群工作区尚未设置', 409)) : session(String(req.params.id)).cwd;
  res.json(await gitStatus(cwd));
});
app.get(['/api/groups/:id/workspace/git/diff', '/api/sessions/:id/workspace/git/diff', '/api/workspaces/:root/workspace/git/diff'], async (req, res) => {
  const cwd = req.params.root !== undefined
    ? (principalOf(res).kind === 'owner' ? directory(String(req.params.root)) : fail('仅所有者可以打开目录', 403))
    : req.path.startsWith('/api/groups/') ? (store.group(String(req.params.id))?.workspace || fail('群工作区尚未设置', 409)) : session(String(req.params.id)).cwd;
  res.json(await gitDiff(cwd, req.query.path));
});
app.post(['/api/groups/:id/workspace/open-editor', '/api/sessions/:id/workspace/open-editor', '/api/workspaces/:root/workspace/open-editor'], async (req, res) => {
  const cwd = req.params.root !== undefined
    ? (principalOf(res).kind === 'owner' ? directory(String(req.params.root)) : fail('仅所有者可以打开目录', 403))
    : req.path.startsWith('/api/groups/') ? (store.group(String(req.params.id))?.workspace || fail('群工作区尚未设置', 409)) : session(String(req.params.id)).cwd;
  if (demo) fail('演示模式没有可打开的本机工作区', 409);
  // The path is one argv entry: no shell, no quoting, no interpolation.
  const launch = await openInEditor(cwd).catch((error: unknown) => {
    fail(error instanceof Error ? error.message : '无法启动编辑器', (error as { status?: number })?.status ?? 501);
  });
  res.json(launch);
});
app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  const principal = principalOf(res);
  // EventSource reconnects with Last-Event-ID; replay the missing patches when
  // the window is intact, and fall back to a full filtered snapshot otherwise.
  const rawLastId = req.headers['last-event-id'];
  const lastEventId = Number(Array.isArray(rawLastId) ? rawLastId[0] : rawLastId);
  const replayed = principal.kind === 'owner' && Number.isSafeInteger(lastEventId) && lastEventId >= 0 ? replay.after(lastEventId) : null;
  if (replayed?.length) {
    for (const chunk of replayed) res.write(chunk);
  } else {
    const snapshot = viewState(principal);
    res.write(`id: ${snapshot.revision ?? 0}\nevent: state\ndata: ${JSON.stringify(snapshot)}\n\n`);
  }
  sse.set(res, { principal, device: res.locals.device });
  if (principal.kind === 'owner' && heldNotices.length) { res.write(`event: notice\ndata: ${JSON.stringify(heldNotices)}\n\n`); heldNotices = []; }
  // A named ping (not a comment) lets the browser notice a stalled stream,
  // for example behind a proxy that buffers or compresses event streams.
  const heartbeat = setInterval(() => res.write('event: ping\ndata: {}\n\n'), 20_000);
  req.on('close', () => { sse.delete(res); clearInterval(heartbeat); });
});

app.get('/api/voice', (_req, res) => res.json(voiceEngine.status()));
app.get('/api/groups/:id/voice', (req, res) => { if (!store.group(String(req.params.id))) fail('项目不存在', 404); res.json(voiceEngine.status()); });
app.get('/api/sessions/:id/voice', (req, res) => { session(String(req.params.id)); res.json(voiceEngine.status()); });
app.post('/api/voice', (req, res) => {
  if (demo) fail('演示模式不修改语音设置', 409);
  if (typeof req.body.enabled !== 'boolean') fail('无效的语音设置');
  if (req.body.enabled && !voiceEngine.status().installed) fail('请先安装语音插件', 409);
  auth.setSetting('voice-enabled', req.body.enabled);
  if (!req.body.enabled) { voiceConnections.close(); voiceEngine.disable(); }
  res.json(voiceEngine.status());
});
app.post('/api/voice/install', (_req, res) => {
  if (demo || closing) fail('当前模式不能安装语音插件', 409);
  voiceEngine.install(); res.status(202).json(voiceEngine.status());
});
app.post('/api/voice/warmup', (_req, res) => {
  if (demo || closing) fail('当前模式不能启动语音插件', 409);
  if (!voiceEngine.status().enabled || !voiceEngine.status().installed) fail('请先安装并启用语音插件', 409);
  void voiceEngine.ready().catch(() => {});
  res.status(202).json(voiceEngine.status());
});

const agentSetup = new AgentSetup();
const startupService = new StartupService({ root, dataDir, port, host });
app.get('/api/setup/agents', async (_req, res) => {
  // Demo instances must not read the owner's real authentication/config files.
  if (demo) return res.json([]);
  res.json(await agentSetup.list());
});
app.post('/api/setup/agents/:id/config', async (req, res) => {
  if (demo) fail('演示模式不修改原生配置', 409);
  const saved = await agentSetup.save(backend(req.params.id), req.body);
  void refreshCoordinatorInfo();
  res.json(saved);
});
app.post('/api/setup/agents/:id/terminal', async (req, res) => {
  if (demo) fail('演示模式不安装或登录真实 Agent', 409);
  if (closing) fail('终端服务正在关闭', 503);
  if (process.platform !== 'linux') fail('安装引导终端目前支持 Linux / WSL2，请使用页面中的命令手动配置', 409);
  const command = await agentSetup.command(backend(req.params.id), req.body.action);
  res.status(201).json(shells.create(directory(homedir()), null, command));
});
app.get('/api/setup/startup', async (_req, res) => {
  if (demo) return res.json({ supported: false, enabled: false, active: false, wsl: false, linger: false, conflict: false, unitPath: '', note: '演示模式不修改本机启动设置' });
  res.json(await startupService.status());
});
app.post('/api/setup/startup', async (req, res) => {
  if (demo) fail('演示模式不修改本机启动设置', 409);
  if (typeof req.body.enabled !== 'boolean') fail('无效的自动启动设置');
  res.json(await startupService.change(req.body.enabled));
});

app.post('/api/backends/refresh', async (_req, res) => { backends = demo ? demoBackends : await getBackendInfo(); publisher.setBackends(backends); broadcast(); void refreshCoordinatorInfo(); res.json(backends); });
app.get('/api/discover', async (req, res) => {
  const filter = req.query.backend ? backend(req.query.backend) : undefined;
  const existing = new Set(publisher.sessions().filter(s => !s.forkPending).map(s => `${s.backend}:${s.nativeSessionId}`));
  const found: DiscoveredSession[] = demo
    ? !filter || filter === 'codex' ? [{ backend: 'codex', nativeSessionId: 'demo-import', title: '可导入的演示会话', cwd: process.cwd(), lastActivity: new Date().toISOString() }] : []
    : await discoverSessions(filter);
  const sessions = await Promise.all(found.filter(s => !existing.has(`${s.backend}:${s.nativeSessionId}`)).map(async item => ({
    ...item, cwdAvailable: await stat(item.cwd).then(value => value.isDirectory(), () => false),
  })));
  res.json({ sessions });
});
app.post('/api/import', (req, res) => {
  const id = backend(req.body.backend);
  const nativeSessionId = text(req.body.nativeSessionId, '原生会话 ID', 200);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(nativeSessionId)) fail('原生会话 ID 格式无效');
  if (!demo) validateNativeId(id, nativeSessionId);
  if (!info(id).capabilities.resume) fail('这个后端尚不支持恢复会话');
  const existing = publisher.sessions().find(s => s.backend === id && s.nativeSessionId === nativeSessionId && !s.forkPending);
  if (existing) return res.json(existing);
  const title = text(req.body.title, '名称');
  let cwd: string;
  try { cwd = directory(req.body.cwd); }
  catch (cause) { throw Object.assign(cause instanceof Error ? cause : new Error('工作目录不可用'), { code: 'IMPORT_CWD_UNAVAILABLE' }); }
  const item = store.addSession({ backend: id, title, cwd, nativeSessionId, origin: 'imported', status: 'unknown', statusDetail: '已导入历史，启动后通过原生能力恢复' });
  store.activity(item.id, 'import', `导入了 ${item.title}`); broadcast(); res.status(201).json(item);
});
/** A new contact may preset a permission mode the installed Claude CLI offers. */
function claudeSettingsInput(value: unknown): NativeSettings | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) fail('原生设置无效');
  const permission = (value as { permission?: unknown }).permission;
  if (permission === undefined || permission === null || permission === '') return undefined;
  if (typeof permission !== 'string') fail('权限模式无效');
  const mode = normalizeClaudePermission(permission as string);
  if (!(info('claude').capabilities.permissionModes ?? []).includes(mode)) fail('当前 Claude CLI 不支持该权限模式，请重新检测后端');
  return { permission: mode };
}
/** Where a new or forked group member works: the group workspace, a directory
 * the user picked (or the fork source's), or an isolated worktree of the group repository. */
async function memberPlacement(targetGroup: string | null, value: unknown, member: string, chosen?: string, worktreeName?: unknown, worktreeFrom?: unknown): Promise<{ cwd: string; worktree?: MemberWorktree }> {
  const placement = value ?? (targetGroup && !chosen ? 'group' : 'directory');
  if (!['group', 'directory', 'worktree'].includes(String(placement))) fail('成员工作位置无效');
  const group = targetGroup ? store.group(targetGroup) : undefined;
  if (placement === 'directory') {
    const cwd = chosen ?? fail('请选择工作目录');
    // A directory inside a sibling's worktree joins that worktree (Orca: several
    // sessions in one worktree); the worktree is one unit of work, not one session.
    const shared = group ? worktreeContaining(cwd, store.sessions().filter(item => item.groupId === group.id && !item.archived)) : undefined;
    if (shared) return { cwd, worktree: shared };
    // A group's first member defines the shared workspace when none was chosen.
    if (group && !group.workspace) store.updateGroup(group.id, { workspace: cwd });
    return { cwd };
  }
  if (!group) fail('只有项目会话可以使用项目工作区');
  const workspace = group!.workspace ? directory(group!.workspace) : chosen ?? fail('请先在群设置中选择群工作区');
  if (placement === 'group') return { cwd: workspace };
  if (demo) fail('演示模式不创建 Git 工作树');
  if (worktreeName !== undefined && worktreeName !== null && (typeof worktreeName !== 'string' || worktreeName.length > 80)) fail('工作树名称无效');
  const id = randomUUID();
  const repo = await repositoryOf(workspace);
  const taken = repo ? await localBranches(repo.root) : [];
  if (worktreeFrom !== undefined && worktreeFrom !== null && (typeof worktreeFrom !== 'string' || worktreeFrom.length > 200)) fail('起点引用无效');
  return createWorktree({ dataDir, workspace, group: group!.title, member, id, branch: worktreeBranch(group!.title, typeof worktreeName === 'string' ? worktreeName : undefined, member, id, taken), ...(typeof worktreeFrom === 'string' && worktreeFrom.trim() ? { from: worktreeFrom } : {}) });
}
app.post('/api/sessions', async (req, res) => { res.status(201).json(await createContact(req.body)); });
/** Creates a contact (optionally a group or topic member) from a request body. */
async function createContact(body: Record<string, unknown>): Promise<Session> {
  const req = { body } as { body: Record<string, any> };
  const id = backend(req.body.backend);
  const nativeSettings = id === 'claude' ? claudeSettingsInput(req.body.nativeSettings) : undefined;
  const targetGroup = groupId(req.body.groupId);
  const title = text(req.body.title, '名称');
  const placed = await memberPlacement(targetGroup, req.body.placement, title, req.body.cwd ? directory(req.body.cwd) : undefined, req.body.worktreeName, req.body.worktreeFrom);
  const wantedMode = executionMode(req.body.executionMode);
  if (id === 'dsh' && wantedMode === 'auto') fail('DeepSeek Harness 没有原生 Auto 权限预设，请使用原生默认权限');
  const item = store.addSession({ backend: id, title, cwd: placed.cwd, ...(placed.worktree ? { worktree: placed.worktree } : {}), groupId: targetGroup, executionMode: wantedMode, ...(nativeSettings ? { nativeSettings } : {}) });
  store.activity(item.id, 'create', `创建了 ${item.title}`); broadcast();
  return session(item.id);
}
app.patch('/api/sessions/:id', async (req, res) => {
  const item = session(String(req.params.id));
  const patch: Partial<Session> = {};
  if ('title' in req.body) patch.title = text(req.body.title, '名称');
  for (const key of ['pinned', 'archived'] as const) if (key in req.body) {
    if (typeof req.body[key] !== 'boolean') fail('无效的布尔值');
    patch[key] = req.body[key];
  }
  // Leaving a group keeps the contact and its private session; only membership ends.
  // Leaving keeps the contact; moving in is allowed only into a project (topic),
  // where membership carries no shared-workspace rules to brief.
  if ('groupId' in req.body) {
    if (req.body.groupId === null) patch.groupId = null;
    else {
      const target = store.group(text(req.body.groupId, '项目'));
      if (!target) fail('项目不存在', 404);
      if (target.archived) fail('请先恢复归档的项目', 409);
      if (item.groupId && item.groupId !== target.id) fail('会话已属于其他项目，请先移出', 409);
      patch.groupId = target.id;
    }
  }
  if ('status' in req.body) {
    const choice = req.body.status as SessionStatus;
    if (!['idle', 'waiting_input', 'waiting_approval', 'unknown'].includes(choice)) fail('不支持的手动状态');
    Object.assign(patch, { status: choice, statusSource: 'manual', statusDetail: '由你手动标记' });
  }
  if (patch.archived === true) {
    // Keep the lifecycle lock through the archive write: a concurrent start
    // must never slip between native shutdown and the archived flag.
    return res.json(await stopSession(item.id, () => store.updateSession(item.id, {
      ...patch, status: 'stopped', running: false, errorCode: null,
      statusSource: 'process', statusDetail: '已停止并移入垃圾桶，原生会话历史保留',
    })));
  }
  if ('archived' in patch && (starting.has(item.id) || stopping.has(item.id))) fail('会话正在连接或停止，请稍后重试', 409);
  const updated = store.updateSession(item.id, patch);
  if (updated.backend === 'pi' && patch.title && updated.nativeSessionId && piBridge.has(updated.nativeSessionId)) {
    void piBridge.setName(updated.nativeSessionId, updated.title).catch(() => undefined);
  }
  broadcast(); res.json(updated);
});
app.post('/api/sessions/:id/read', (req, res) => { const item = store.updateSession(session(String(req.params.id)).id, { unread: 0 }); broadcast(); res.json(item); });
/** Empty one trashed contact from Dili. Native history, group messages and
 * worktree files are intentionally outside this hard-delete boundary. */
app.delete('/api/sessions/:id', (req, res) => {
  const item = session(String(req.params.id));
  if (!item.archived) fail('请先移入垃圾桶，再清理会话', 409);
  if (item.running || starting.has(item.id) || stopping.has(item.id) || terminals.isStopping(item.id)) fail('会话正在运行或停止，请稍后再清理', 409);
  auth.revokeSessionShares(item.id);
  chatApi.forget(item.id);
  store.removeSession(item.id);
  store.activity(null, 'purge', `清理了 ${item.title}`);
  revalidateViewers();
  broadcast();
  res.json({ ok: true });
});

// Append only: revoking a native permission cannot be promised by simply
// removing it from our metadata (the native session may already retain it).
async function appendSessionDirectory(id: string, path: string): Promise<{ session: Session; status: GroupDirectoryResult['status'] }> {
  const item = session(id);
  if (item.backend === 'dsh') fail('当前 DeepSeek Harness 原生沙箱只支持单工作区，暂不支持追加目录权限', 409);
  if (item.backend === 'pi') fail('Pi 当前没有在 Dili 中接入 --add-dir；请使用 Pi 原生工具配置或在目标目录新建会话', 409);
  if (!info(item.backend).capabilities.additionalDirectories) fail('当前 CLI 不支持附加目录，请更新后刷新后端检测', 409);
  if (item.archived) fail('请先从垃圾桶恢复会话', 409);
  if (starting.has(item.id) || stopping.has(item.id) || terminals.isStopping(item.id)) fail('会话正在连接或停止，请稍后重试', 409);
  const directories = item.additionalDirectories ?? [];
  if ([item.cwd, ...directories].some(value => {
    try { return realpathSync(value) === path; } catch { return value === path; }
  })) return { session: item, status: 'unchanged' };
  if (directories.length >= 20) fail('每个会话最多添加 20 个附加工作区');
  starting.add(item.id);
  try {
    const additionalDirectories = [...directories, path];
    const live = !demo && item.backend === 'codex' && item.running && !!item.nativeSessionId && codexRuns.has(item.id);
    if (live) await codexBridge.addDirectories(item.nativeSessionId!, additionalDirectories);
    const updated = store.updateSession(item.id, { additionalDirectories, directoriesPending: !live });
    broadcast(); return { session: updated, status: live ? 'applied' : 'pending' };
  } finally { starting.delete(item.id); }
}
app.post('/api/sessions/:id/directories', async (req, res) => {
  const result = await appendSessionDirectory(String(req.params.id), realpathSync(directory(req.body?.path)));
  res.json(result.session);
});

app.post('/api/native-event/:id', (req, res) => {
  const item = session(String(req.params.id));
  if (demo || !item.running || stopping.has(item.id) || req.body?.source !== item.backend || typeof req.query.launch !== 'string' || launchIds.get(item.id) !== req.query.launch) return res.json({ ok: true });
  const patch = nativeHookPatch(item, req.body?.payload, expectedNativeIds.get(item.id));
  if (!patch || publisher.sessions().some(other => other.id !== item.id && other.backend === item.backend && !other.forkPending && other.nativeSessionId === patch.nativeSessionId)) return res.json({ ok: true });
  if (item.backend === 'claude' && req.body?.payload?.hook_event_name === 'UserPromptSubmit') patch.claudeUnwritten = undefined;
  // Shift+Tab in the TUI changes the live mode; keep the contact aligned.
  const reported = item.backend === 'claude' && typeof req.body?.payload?.permission_mode === 'string' ? normalizeClaudePermission(req.body.payload.permission_mode) : undefined;
  if (reported && (info('claude').capabilities.permissionModes ?? []).includes(reported)) {
    claudeTerminalSettings.set(item.id, { ...claudeTerminalSettings.get(item.id), permission: reported });
    if (effectiveClaudeSettings(item).permission !== reported) { store.updateSession(item.id, { nativeSettings: { ...effectiveClaudeSettings(item), permission: reported } }); broadcast(); }
  }
  // Replayed Stop notifications should not repeatedly increment unread counts.
  const changed = item.status !== patch.status || item.nativeSessionId !== patch.nativeSessionId || item.forkPending;
  if (!changed) return res.json({ ok: true });
  status(item.id, { ...patch, lastActivity: new Date().toISOString() }, patch.statusDetail);
  observeNative(session(item.id));
  res.json({ ok: true });
});

app.post('/api/sessions/:id/fork', async (req, res) => { res.status(201).json(await forkContact(String(req.params.id), req.body)); });
/** Forks a contact through its backend's native fork; the source stays untouched. */
async function forkContact(parentId: string, body: Record<string, unknown>): Promise<Session> {
  const req = { body } as { body: Record<string, any> };
  const parent = session(parentId);
  if (!info(parent.backend).capabilities.fork) fail('当前后端没有可用的原生 Fork 能力');
  if (!parent.nativeSessionId || parent.forkPending) fail('原生会话 ID 尚未确定，请先启动来源会话并完成初始化');
  const title = text(req.body.title || `${parent.title} · 分支`, '名称');
  const targetGroupId = groupId(req.body.groupId);
  const placed = await memberPlacement(targetGroupId, req.body.placement ?? 'directory', title, req.body.cwd ? directory(req.body.cwd) : parent.cwd);
  const cwd = placed.cwd;
  // DeepSeek Harness forks keep the source directory natively.
  if (parent.backend === 'dsh' && !await sameDirectory(cwd, parent.cwd)) { if (placed.worktree) await removeWorktree(placed.worktree).catch(() => {}); fail('DeepSeek Harness 原生 Fork 保留原工作目录，不能放入群工作区或独立工作树'); }
  let child!: Session;
  try {
  if (dshWeb(parent)) {
    const native = await dsh.forkSession(parent.nativeSessionId, cwd);
    child = store.addSession({ backend: parent.backend, title, cwd, groupId: targetGroupId, parentId: parent.id, additionalDirectories: parent.additionalDirectories, directoriesPending: !!parent.additionalDirectories?.length, executionMode: parent.executionMode ?? 'default', ...(parent.nativeSettings ? { nativeSettings: parent.nativeSettings } : {}), origin: 'forked', ...native, running: true, status: 'idle', statusSource: 'native', statusDetail: '已通过原生能力 Fork，点击进入' });
  } else if (parent.backend === 'codex' && !demo && info('codex').capabilities.nativeControl) {
    if (!parent.nativeSessionId || parent.forkPending) fail('Codex 原生会话 ID 尚未确定，请先启动来源会话');
    const bridge = await ensureCodexBridge();
    // Codex's native fork returns a new exact thread immediately. Persist that
    // identity before exposing the card; a failed fork never becomes a fake child.
    const native = await bridge.forkSession(parent.nativeSessionId, cwd, parent.executionMode);
    child = store.addSession({ backend: parent.backend, title, cwd, groupId: targetGroupId, parentId: parent.id, additionalDirectories: parent.additionalDirectories, directoriesPending: !!parent.additionalDirectories?.length, executionMode: parent.executionMode ?? 'default', ...(parent.nativeSettings ? { nativeSettings: parent.nativeSettings } : {}), origin: 'forked', nativeSessionId: native.nativeSessionId, running: false, status: 'idle', statusSource: 'native', statusDetail: '已通过 Codex 原生能力 Fork，点击进入' });
    await releaseCodexNative(native.nativeSessionId);
  } else {
    child = store.addSession({ backend: parent.backend, title, cwd, groupId: targetGroupId, parentId: parent.id, additionalDirectories: parent.additionalDirectories, directoriesPending: !!parent.additionalDirectories?.length, executionMode: parent.executionMode ?? 'default', ...(parent.nativeSettings ? { nativeSettings: parent.nativeSettings } : {}), origin: 'forked', nativeSessionId: demo ? `demo-${randomUUID()}` : parent.nativeSessionId, forkPending: !demo, statusDetail: demo ? '演示分支已创建' : '待启动：将调用原生 Fork，原会话保持独立' });
  }
  } catch (error) { if (placed.worktree) await removeWorktree(placed.worktree).catch(() => {}); throw error; }
  if (placed.worktree) child = store.updateSession(child.id, { worktree: placed.worktree });
  store.activity(child.id, 'fork', `从 ${parent.title} 分叉为 ${child.title}`); broadcast();
  return session(child.id);
}

app.post('/api/sessions/:id/handoff', async (req, res) => {
  const parent = session(String(req.params.id));
  const target = backend(req.body?.backend);
  if (target === parent.backend) fail('同平台请使用原生 Fork');
  const title = text(req.body?.title || `${parent.title} · ${info(target).label}`, '名称');
  const cwd = req.body?.cwd ? directory(req.body.cwd) : parent.cwd;
  const transcript = demo ? { messages: [], truncated: false } : await conversations.read(parent);
  const prompt = handoffPrompt(parent, transcript, target, typeof req.body?.summary === 'string' ? req.body.summary : undefined);
  const child = store.addSession({ backend: target, title, cwd, groupId: parent.groupId, parentId: parent.id, origin: 'handoff', statusDetail: '已创建跨平台交接会话，等待继续工作' });
  store.activity(child.id, 'handoff', `从 ${parent.title} 交接到 ${info(target).label}`); broadcast();
  res.status(201).json({ session: child, prompt, source: parent.id, target: target });
});

/** Starts or switches a contact's executor; shared by the HTTP route and group @-delivery. */
async function startSession(id: string, body: { mode?: unknown; restart?: unknown; handoff?: unknown } = {}): Promise<Session> {
  let item = session(id);
  // Only close a process opened by this attempt; a forkPending child temporarily
  // carries the parent's id and must never tear down the parent's live RPC.
  let piOpened: string | undefined;
  // Older releases advertised a native dsh Auto preset that 0.2 does not
  // ship. Normalize such contacts once instead of stranding them on every start.
  let dshAutoNote = '';
  if (item.backend === 'dsh' && item.executionMode === 'auto') {
    store.updateSession(item.id, { executionMode: 'default' });
    item = session(item.id);
    dshAutoNote = 'DeepSeek Harness 没有原生 Auto 权限预设；已按原生默认权限启动';
    store.activity(item.id, 'start', dshAutoNote);
  }
  const requested = body.mode ?? 'terminal';
  if (requested !== 'terminal' && requested !== 'chat') fail('未知会话交互方式');
  const mode = requested as 'terminal' | 'chat';
  if (mode === 'chat' && (demo || !info(item.backend).capabilities.graphicalChat)) fail('这个后端目前不支持原生图形化聊天');
  if (item.archived) fail('请先从垃圾桶恢复会话');
  if (stopping.has(item.id) || terminals.isStopping(item.id)) fail('会话正在停止，请稍后再启动', 409);
  if (starting.has(item.id)) fail('会话正在连接，请稍后重试', 409);
  // Claude cannot attach its TUI to stream-json. A confirmed, idle handoff
  // closes the current writer completely before resuming the saved identity.
  if (item.running && !demo && item.backend === 'claude') {
    const structured = claudeRuns.has(item.id);
    if ((mode === 'chat') === structured && body.restart !== true) {
      status(item.id, { interactionMode: mode, executionTransport: structured ? 'structured' : 'pty' });
      broadcast(); return session(item.id);
    }
    const snapshot = structured ? claudeBridge.chatSnapshot(item.nativeSessionId!) : undefined;
    if (!['idle', 'waiting_input'].includes(item.status) || snapshot?.activeTurnId || snapshot?.requests.length || terminals.isSubmitting(item.id)) fail('请先完成或停止当前任务，并处理审批后再切换执行方式', 409);
    if (body.handoff !== true) fail(body.restart === true ? '重启将退出当前 Claude 进程，并用会话设置恢复同一份已保存的会话；需要确认' : '切换将退出当前 Claude 进程，并恢复同一份已保存的会话；需要确认交接', 409);
    starting.add(item.id); stopping.add(item.id);
    try {
      if (structured) await claudeBridge.closeSession(item.nativeSessionId!);
      else await terminals.stop(item.id);
      claudeRuns.delete(item.id); launchIds.delete(item.id); expectedNativeIds.delete(item.id);
      status(item.id, { running: false, status: 'stopped', statusSource: 'process', statusDetail: '旧执行者已退出，正在恢复会话' });
      item = session(item.id);
    } finally { starting.delete(item.id); stopping.delete(item.id); }
  }
  // Pi's RPC process and its TUI cannot both write the same session. Handoff
  // is explicit and only from an idle state, then the saved native file is
  // reopened by the other executor.
  if (item.running && !demo && item.backend === 'pi') {
    const structured = item.executionTransport === 'structured' && piBridge.has(item.nativeSessionId);
    if ((mode === 'chat') === structured && body.restart !== true) {
      status(item.id, { interactionMode: mode, executionTransport: structured ? 'structured' : 'pty' });
      broadcast(); return session(item.id);
    }
    const snapshot = structured ? await piBridge.snapshot(item.nativeSessionId!) : undefined;
    // A Pi TUI has no status channel. After an explicit handoff confirmation we
    // may stop it while its status is unknown, and say so in the activity log;
    // the chat side still requires a provably idle RPC snapshot.
    const terminalStateUnknown = !structured && item.status === 'unknown';
    if ((!terminalStateUnknown && !['idle', 'waiting_input'].includes(item.status)) || snapshot?.activeTurnId || snapshot?.requests.length || terminals.isSubmitting(item.id)) fail('请先完成或停止当前任务，并处理 Pi 的确认后再切换执行方式', 409);
    if (body.handoff !== true) fail(body.restart === true ? '重启将退出当前 Pi 进程，并用会话设置恢复同一份已保存的会话；需要确认' : '切换将退出当前 Pi 进程，并恢复同一份已保存的会话；需要确认交接', 409);
    starting.add(item.id); stopping.add(item.id);
    try {
      if (structured) await piBridge.close(item.nativeSessionId!);
      else await terminals.stop(item.id);
      launchIds.delete(item.id); expectedNativeIds.delete(item.id);
      status(item.id, { running: false, status: 'stopped', statusSource: 'process', statusDetail: 'Pi 旧执行者已退出，正在恢复同一份会话' });
      if (terminalStateUnknown) store.activity(item.id, 'start', 'Pi 原生终端没有报告任务状态；已按你的切换确认关闭终端并恢复图形对话');
      item = session(item.id);
    } finally { starting.delete(item.id); stopping.delete(item.id); }
  }
  if (item.running && mode === 'terminal' && !demo && item.backend === 'codex' && codexRuns.has(item.id) && !terminals.has(item.id)) {
    if (starting.has(item.id)) fail('原生终端正在连接，请稍后重试', 409);
    starting.add(item.id);
    try {
      const executable = await findExecutable('codex');
      if (!executable) fail('未找到 Codex 原生命令');
      codexViewerTerminals.add(item.id);
      try { terminals.start(item, codexBridge.remoteLaunch(item.nativeSessionId!, executable, item.cwd)); }
      catch (error) { codexViewerTerminals.delete(item.id); throw error; }
      status(item.id, { interactionMode: 'terminal' });
      broadcast(); return session(item.id);
    } finally { starting.delete(item.id); }
  }
  if (item.running && !demo && item.backend === 'codex' && codexRuns.has(item.id)) {
    if (starting.has(item.id)) fail('会话正在连接，请稍后重试', 409);
    // Switching the preferred interface must also update group routing. An
    // already attached terminal can stay connected to the same native thread.
    if (item.interactionMode !== mode) { status(item.id, { interactionMode: mode }); broadcast(); }
    return session(item.id);
  }
  if (item.running && !demo && item.backend === 'dsh') {
    if (mode === 'chat') {
      if (starting.has(item.id)) fail('会话正在连接，请稍后重试', 409);
      if (!item.nativeSessionId) fail('DeepSeek Harness 会话标识尚未就绪', 409);
      const nativeSessionId = item.nativeSessionId;
      // dsh-tui owns the session writer. Reading through the web bridge is
      // safe, but sending/settings would be rejected with session/writer-held.
      // An old `session-<uuid>` id is not enough to assume it is dead: dsh 0.2.2
      // also mints that form, so membership in session.list decides later.
      if (item.executionTransport !== 'web') {
        if (body.handoff !== true) fail('接管图形对话会退出当前 dsh-tui，并从同一份已保存会话恢复；需要确认交接', 409);
        if (item.status === 'running' || item.status === 'waiting_approval') fail('请先等待当前 dsh-tui 任务结束，再接管图形对话', 409);
        // dsh-tui may not report a hook transition while idle. Read the native
        // observer before killing it so an active turn is never silently lost.
        if (!dsh.readyState) await dsh.start();
        const nativeStatus = await dsh.getStatus(nativeSessionId);
        if (nativeStatus.status === 'running') fail('请先等待当前 dsh-tui 任务结束，再接管图形对话', 409);
        const pending = dsh.pendingRequests(nativeSessionId);
        if (pending.questions.length || pending.approvals.length) fail('请先处理原生待回答问题或审批，再接管图形对话', 409);
        starting.add(item.id); stopping.add(item.id);
        try {
          await terminals.stop(item.id);
          launchIds.delete(item.id); expectedNativeIds.delete(item.id);
          status(item.id, { running: false, status: 'stopped', statusSource: 'process', statusDetail: 'dsh-tui 已退出，正在恢复图形会话' });
          item = session(item.id);
        } finally { starting.delete(item.id); stopping.delete(item.id); }
      }
      const resumed = await dsh.openOrCreateSession(nativeSessionId, item.cwd, item.title);
      const native = resumed.native;
      if (resumed.replacedLegacy) {
        // Never carry two contacts on one native writer.
        if (store.sessions().some(other => other.backend === 'dsh' && other.id !== item.id && other.nativeSessionId === native.nativeSessionId)) fail('新建的 DeepSeek Harness 会话与其他会话冲突，请重新尝试', 409);
        store.updateSession(item.id, { nativeSessionId: native.nativeSessionId, forkPending: false });
      }
      status(item.id, { ...native, nativeSessionId: native.nativeSessionId, forkPending: false, running: true, interactionMode: 'chat', executionTransport: 'web', status: 'idle', statusSource: 'native', statusDetail: [resumed.replacedLegacy ? '已把 dsh 0.1 的旧会话 ID 替换为新的原生会话；图形对话已就绪' : 'DeepSeek Harness 图形对话已就绪；输入现在归网页会话所有', dshAutoNote].filter(Boolean).join('；') });
      broadcast(); return session(item.id);
    }
    // The terminal view is a client-side attachment to the same native session;
    // switching does not create a second writer.
    if (item.interactionMode !== mode) { status(item.id, { interactionMode: mode }); broadcast(); }
    return session(item.id);
  }
  if (item.running || starting.has(item.id)) return item;
  if (item.executionMode === 'auto' && !info(item.backend).capabilities.autoMode) fail('当前后端版本不支持原生 Auto，请更新后端并刷新检测');
  if (!info(item.backend).installed) fail(`${info(item.backend).label} 尚未安装或不可用`);
  directory(item.cwd);
  for (const path of item.additionalDirectories ?? []) directory(path);
  starting.add(item.id);
  const launchId = randomUUID();
  launchIds.set(item.id, launchId);
  expectedNativeIds.delete(item.id);
  try {
    if (!demo && item.backend === 'pi' && mode === 'chat') {
      const native = await piBridge.open({
        nativeSessionId: item.forkPending ? null : item.nativeSessionId,
        ...(item.forkPending ? { forkFrom: item.nativeSessionId } : {}),
        cwd: item.cwd,
        title: item.title,
      });
      piOpened = native.nativeSessionId;
      if (item.forkPending && publisher.sessions().some(other => other.id !== item.id && other.backend === 'pi' && !other.forkPending && other.nativeSessionId === native.nativeSessionId)) {
        await piBridge.close(native.nativeSessionId);
        fail('Pi Fork 生成的原生会话与其他会话冲突，请重试', 409);
      }
      store.updateSession(item.id, { nativeSessionId: native.nativeSessionId, forkPending: false, directoriesPending: false });
      status(item.id, { nativeSessionId: native.nativeSessionId, forkPending: false, running: true, interactionMode: 'chat', executionTransport: 'structured', status: 'idle', statusSource: 'native', statusDetail: 'Pi 图形对话已就绪；可切换原生终端，两者通过同一份已保存会话交接', lastActivity: new Date().toISOString() });
      store.activity(item.id, 'start', `打开了 ${item.title}`); broadcast(); return session(item.id);
    }
    if (dshWeb(item) || (item.backend === 'dsh' && mode === 'chat')) {
      const resumed = await dsh.openOrCreateSession(item.nativeSessionId, item.cwd, item.title);
      const native = resumed.native;
      if (resumed.replacedLegacy) {
        if (store.sessions().some(other => other.backend === 'dsh' && other.id !== item.id && other.nativeSessionId === native.nativeSessionId)) fail('新建的 DeepSeek Harness 会话与其他会话冲突，请重新尝试', 409);
        store.updateSession(item.id, { nativeSessionId: native.nativeSessionId, forkPending: false });
      }
      // Keep the identity even if the native permission command is unavailable.
      status(item.id, { ...native, forkPending: false });
      status(item.id, { ...native, running: true, interactionMode: mode, executionTransport: 'web', status: 'idle', statusSource: 'native', statusDetail: [mode === 'chat' ? 'DeepSeek Harness 图形对话已就绪' : '原生 Web 会话已就绪', resumed.replacedLegacy ? '已把当前 DeepSeek Harness 不认识的原生会话 ID 替换为新的原生会话；旧会话记录仍保留在本机' : '', dshAutoNote].filter(Boolean).join('；'), forkPending: false, lastActivity: new Date().toISOString() });
    } else if (item.backend === 'codex' && !demo && info('codex').capabilities.nativeControl) {
        const bridge = await ensureCodexBridge();
        const executable = await findExecutable('codex');
        if (!executable) fail('Codex 原生命令已不可用，请重新检测后端');
        let native;
        if (item.forkPending) {
          if (!item.nativeSessionId) fail('Codex Fork 来源 ID 尚未确定');
          native = await bridge.forkSession(item.nativeSessionId, item.cwd, item.executionMode);
        } else if (item.nativeSessionId) {
          native = await bridge.openSession(item.nativeSessionId, item.cwd, { allowCwdChange: item.origin === 'imported', executionMode: item.executionMode });
        } else {
          native = await bridge.createSession(item.cwd, item.title, item.executionMode);
        }
        // Persist native identity even if the subsequent PTY fails. Retrying
        // this card must resume the created thread instead of making another.
        status(item.id, { nativeSessionId: native.nativeSessionId, forkPending: false });
        try { await bridge.addDirectories(native.nativeSessionId, item.additionalDirectories ?? []); }
        catch (error) { await releaseCodexNative(native.nativeSessionId); throw error; }
        store.updateSession(item.id, { directoriesPending: false });
        codexRuns.set(item.id, { nativeId: native.nativeSessionId, launchId });
        status(item.id, { running: true, interactionMode: mode, executionTransport: 'structured', status: 'unknown', statusSource: 'process', statusDetail: mode === 'chat' ? '正在连接 Codex 图形化会话' : '正在连接 Codex 原生终端', lastActivity: new Date().toISOString() });
        if (mode === 'terminal') terminals.start(session(item.id), bridge.remoteLaunch(native.nativeSessionId, executable, item.cwd));
        await bridge.getStatus(native.nativeSessionId);
    } else {
      // A server shutdown may happen after stdin accepts input but before the
      // completion event. Consult native storage before reusing empty-session flags.
      if (!demo && item.backend === 'claude' && item.claudeUnwritten) {
        const saved = await conversations.readLatest({ ...item, forkPending: false });
        if (saved.messages.some(message => message.role === 'user')) {
          store.updateSession(item.id, { claudeUnwritten: undefined });
          item = session(item.id);
        }
      }
      const command: LaunchCommand = demo ? demoCommand() : await buildLaunch(item, dataDir, info(item.backend).capabilities);
      if (!demo && item.backend === 'pi') {
        status(item.id, { nativeSessionId: command.nativeSessionId, forkPending: false });
      }
      if (!demo && item.backend === 'claude' && info('claude').capabilities.mcp) {
        // Dili's own tools, scoped to this launch; the user's MCP servers stay.
        command.args.push('--mcp-config', claudeMcpConfig(`http://127.0.0.1:${port}/mcp`, mcpTokens.issue({ kind: 'session', sessionId: item.id, launchId })), '--allowedTools', CLAUDE_ALLOWED_TOOLS);
      }
      if (!demo && item.backend === 'claude') {
        // Persist the preallocated identity before the first hook/history write.
        // Reopening an empty TUI or fork must reuse its original launch shape.
        status(item.id, { nativeSessionId: command.nativeSessionId, forkPending: false, claudeUnwritten: item.claudeUnwritten ?? (!item.nativeSessionId || item.forkPending ? { sourceId: item.forkPending ? item.nativeSessionId : null } : undefined) });
        if (mode === 'chat') {
          claudeRuns.set(item.id, { nativeId: command.nativeSessionId!, launchId });
          status(item.id, { running: true, interactionMode: 'chat', executionTransport: 'structured', status: 'unknown', statusSource: 'process', statusDetail: '正在连接 Claude 流式图形会话', lastActivity: new Date().toISOString() });
          await claudeBridge.start(command.nativeSessionId!, item.cwd, command);
          store.updateSession(item.id, { directoriesPending: false });
          store.activity(item.id, 'start', `打开了 ${item.title}`); broadcast(); return session(item.id);
        }
        claudeTerminalSettings.set(item.id, effectiveClaudeSettings(item));
        const hookCommand = [process.execPath, join(root, 'server/native-hook.cjs'), `http://127.0.0.1:${port}/api/native-event/${item.id}?launch=${launchId}`, token, 'claude'].map(shellQuote).join(' ');
        const hooks = Object.fromEntries(['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'Notification', 'PermissionRequest'].map(event => [event, [{ hooks: [{ type: 'command', command: hookCommand, timeout: 3 }] }]]));
        command.args.push('--settings', JSON.stringify({ hooks }));
      }
      if (!demo && item.backend === 'codex') {
        const notify = [process.execPath, join(root, 'server/native-hook.cjs'), `http://127.0.0.1:${port}/api/native-event/${item.id}?launch=${launchId}`, token, 'codex'];
        command.args.push('-c', `notify=${JSON.stringify(notify)}`);
      }
      if (command.nativeSessionId) expectedNativeIds.set(item.id, command.nativeSessionId);
      status(item.id, { running: true, interactionMode: 'terminal', executionTransport: 'pty', status: 'unknown', statusSource: 'process', statusDetail: '正在连接原生终端' });
      terminals.start(item, command);
      if (!demo && item.backend === 'pi') status(item.id, { status: 'unknown', statusSource: 'process', statusDetail: 'Pi 原生终端运行中；Pi 不报告任务状态，切换图形对话前请确认终端已空闲' });
      store.updateSession(item.id, { directoriesPending: false });
      status(item.id, { lastActivity: new Date().toISOString() });
      observeNative(session(item.id));
      if (!demo) void resolveIdentity(item.id, new Date().toISOString(), launchId);
    }
    store.activity(item.id, 'start', `打开了 ${item.title}`); broadcast(); return session(item.id);
  } catch (error) {
    if (launchIds.get(item.id) === launchId) launchIds.delete(item.id);
    expectedNativeIds.delete(item.id);
    const nativeRun = codexRuns.get(item.id);
    if (nativeRun) await releaseCodexNative(nativeRun.nativeId, item.id);
    const claudeRun = claudeRuns.get(item.id);
    if (claudeRun) {
      await claudeBridge.closeSession(claudeRun.nativeId);
      claudeRuns.delete(item.id);
    }
    if (piOpened) await piBridge.close(piOpened).catch(() => undefined);
    const errorCode = error instanceof Error && 'code' in error && error.code === 'NATIVE_SESSION_BUSY' ? error.code : null;
    status(item.id, { running: false, status: 'error', errorCode, statusSource: 'process', statusDetail: error instanceof Error ? error.message : '启动失败' });
    throw error;
  } finally { starting.delete(item.id); }
}
app.post('/api/sessions/:id/start', async (req, res) => {
  const principal = principalOf(res);
  if (principal.kind === 'share' && principal.mode !== 'full' && req.body?.mode !== 'chat') fail('仅全部权限可以启动原生终端', 403);
  res.json(await startSession(String(req.params.id), req.body ?? {}));
});

async function stopSession(id: string, afterStop?: () => Session): Promise<Session> {
  const item = session(id);
  if (starting.has(item.id)) fail('会话正在启动，请稍后再停止');
  if (stopping.has(item.id)) fail('会话正在停止，请等待回收完成', 409);
  stopping.add(item.id);
  try {
    // Already stopped in the UI can still leave a Codex writer inside app-server.
    // Force-release so Desktop is not blocked by a "stopped" contact.
    if (!item.running) {
      if (item.backend === 'pi' && !demo && item.nativeSessionId && piBridge.has(item.nativeSessionId)) await piBridge.close(item.nativeSessionId);
      if (item.backend === 'codex' && !demo && item.nativeSessionId) {
        await releaseCodexNative(item.nativeSessionId, item.id);
        status(item.id, { status: 'stopped', statusSource: 'native', statusDetail: '已停止 Codex 当前任务，点「恢复原生会话」才会重新占用' });
      }
      const result = afterStop?.() ?? session(item.id);
      broadcast(); return result;
    }
    status(item.id, { status: 'unknown', statusSource: 'process', statusDetail: '正在停止，等待原生任务和进程退出' });
    broadcast();
    if (dshWeb(item)) {
      if (item.nativeSessionId) await dsh.stopSession(item.nativeSessionId);
      launchIds.delete(item.id);
      status(item.id, { running: false, nativeUrl: null, status: 'stopped', statusSource: 'native', statusDetail: '已取消当前原生任务，可重新进入会话' });
    } else if (item.backend === 'claude' && !demo && claudeRuns.has(item.id) && item.nativeSessionId) {
      await claudeBridge.closeSession(item.nativeSessionId);
      claudeRuns.delete(item.id); launchIds.delete(item.id); expectedNativeIds.delete(item.id);
      status(item.id, { running: false, status: 'stopped', statusSource: 'native', statusDetail: '已停止 Claude 图形会话，可恢复原生上下文' });
    } else if (item.backend === 'pi' && !demo && item.nativeSessionId && piBridge.has(item.nativeSessionId)) {
      await piBridge.close(item.nativeSessionId);
      launchIds.delete(item.id); expectedNativeIds.delete(item.id);
      status(item.id, { running: false, status: 'stopped', statusSource: 'native', statusDetail: '已停止 Pi 图形会话，可恢复原生上下文' });
    } else if (item.backend === 'codex' && !demo && item.nativeSessionId) {
      // Interrupt only this thread's active turn, then close its TUI and park
      // the app-server when idle so zombie writers cannot block Desktop.
      if (codexRuns.has(item.id)) await codexBridge.stopSession(item.nativeSessionId);
      await terminals.stop(item.id);
      await releaseCodexNative(item.nativeSessionId, item.id);
      status(item.id, { running: false, status: 'stopped', statusSource: 'native', statusDetail: '已停止 Codex 当前任务，点「恢复原生会话」才会重新占用' });
    } else {
      await terminals.stop(item.id);
      status(item.id, { running: false, status: 'stopped', statusSource: 'process', statusDetail: '已停止，点「恢复原生会话」才会重新占用' });
    }
    const result = afterStop?.() ?? session(item.id);
    broadcast(); return result;
  } catch (error) {
    status(item.id, { status: 'error', statusSource: 'process', statusDetail: `停止未完成：${error instanceof Error ? error.message : '请核对原生进程'}` });
    throw error;
  } finally { stopping.delete(item.id); }
}
app.post('/api/sessions/:id/stop', async (req, res) => { res.json(await stopSession(String(req.params.id))); });

function memberWorktree(id: string) {
  const item = session(id);
  return { item, worktree: item.worktree ?? fail('这个成员没有独立工作树', 404) };
}
app.get('/api/sessions/:id/worktree', async (req, res) => { res.json(await worktreeStatus(memberWorktree(String(req.params.id)).worktree)); });
app.post('/api/sessions/:id/worktree/merge', async (req, res) => {
  const { item, worktree } = memberWorktree(String(req.params.id));
  const result = await mergeWorktree(worktree, item.title);
  store.activity(item.id, 'worktree', `已将 ${worktree.branch} 合并到群工作区`); broadcast(); res.json(result);
});
/** Finishing a worktree member: archive it and remove the directory; the branch stays. */
app.post('/api/sessions/:id/worktree/remove', async (req, res) => {
  const { item, worktree } = memberWorktree(String(req.params.id));
  // Every session in this worktree goes with it: the directory is shared.
  const occupants = store.sessions().filter(other => !other.archived && other.worktree?.path === worktree.path);
  const busy = occupants.find(other => other.running || starting.has(other.id));
  if (busy) fail(busy.id === item.id ? '请先停止这个成员，再清理工作树' : `请先停止 ${busy.title}，它也在这个工作树里工作`);
  await removeWorktree(worktree);
  let updated = item;
  for (const other of occupants) {
    updated = store.updateSession(other.id, { archived: true, worktree: undefined, statusDetail: `工作树已清理，分支 ${worktree.branch} 保留` });
    store.activity(other.id, 'worktree', `已清理工作树，保留分支 ${worktree.branch}`);
  }
  broadcast(); res.json(store.session(item.id) ?? updated);
});
app.post('/api/groups', (req, res) => {
  const created = store.addGroup(text(req.body.title, '项目名称'), text(req.body.goal ?? '', '项目说明', 30_000, false));
  const prompt = text(req.body.prompt ?? '', '项目 prompt', 8000, false);
  const workspace = req.body.workspace ? directory(req.body.workspace) : undefined;
  const bot = 'bot' in req.body ? botPatch(req.body.bot) : undefined;
  const group = prompt || workspace || bot ? store.updateGroup(created.id, { ...(prompt ? { prompt } : {}), ...(workspace ? { workspace } : {}), ...(bot ? { bot } : {}) }) : created;
  // A project adopts the loose sessions already working in its directory.
  const adopted = workspace ? store.attachSessionsUnder(group.id, workspace) : 0;
  store.activity(null, 'group', `创建了项目 ${group.title}${adopted ? `，归入 ${adopted} 个会话` : ''}`); broadcast(); res.status(201).json(group);
});
app.patch('/api/groups/:id', (req, res) => {
  const patch: { title?: string; goal?: string; prompt?: string; workspace?: string; bot?: CoordinatorSettings; pinned?: boolean; archived?: boolean } = {};
  if ('title' in req.body) patch.title = text(req.body.title, '项目名称');
  if ('bot' in req.body) patch.bot = botPatch(req.body.bot);
  if ('goal' in req.body) patch.goal = text(req.body.goal, '项目说明', 30_000, false);
  if ('prompt' in req.body) patch.prompt = text(req.body.prompt ?? '', '项目 prompt', 8000, false);
  if ('workspace' in req.body) patch.workspace = req.body.workspace ? directory(req.body.workspace) : '';
  if ('pinned' in req.body) { if (typeof req.body.pinned !== 'boolean') fail('无效的布尔值'); patch.pinned = req.body.pinned; }
  if ('archived' in req.body) { if (typeof req.body.archived !== 'boolean') fail('无效的布尔值'); patch.archived = req.body.archived; }
  const group = store.updateGroup(String(req.params.id), patch);
  if (patch.workspace) store.attachSessionsUnder(group.id, patch.workspace);
  broadcast(); res.json(group);
});
app.post('/api/groups/:id/directories', async (req, res) => {
  const groupId = String(req.params.id);
  const group = store.group(groupId);
  if (!group) fail('项目不存在', 404);
  if (group!.archived) fail('请先从垃圾桶恢复项目', 409);
  const path = realpathSync(directory(req.body?.path));
  const ids: unknown = req.body?.sessionIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => typeof id !== 'string' || !id)) fail('请选择 1–100 个群成员');
  const selected = [...new Set(ids as string[])];
  // Reject an invalid selection before granting any member access.
  for (const id of selected) if (session(id).groupId !== groupId) fail('只能授权当前项目内的会话', 409);
  const results: GroupDirectoryResult[] = new Array(selected.length);
  let next = 0;
  const worker = async () => {
    while (next < selected.length) {
      const index = next++, sessionId = selected[index];
      try {
        if (store.group(groupId)?.archived || session(sessionId).groupId !== groupId) fail('项目或会话归属已变化，请刷新后重试', 409);
        const { status } = await appendSessionDirectory(sessionId, path);
        results[index] = { sessionId, status };
      } catch (error) {
        results[index] = { sessionId, status: 'failed', error: error instanceof Error ? error.message : '授权失败' };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, selected.length) }, worker));
  res.json({ path, results });
});
app.post('/api/groups/:id/read', (req, res) => {
  const group = store.markGroupRead(String(req.params.id));
  broadcast();
  const snapshot = state();
  const members = snapshot.sessions.filter(item => item.groupId === group.id)
    .map(({ id, unread, updatedAt }) => ({ id, unread, updatedAt }));
  res.json({ ...group, members, instanceId, revision: snapshot.revision });
});
/** Branches a new worktree can start from, with the current HEAD; empty outside git. */
app.get('/api/groups/:id/branches', async (req, res) => {
  const group = store.group(String(req.params.id)) ?? fail('项目不存在', 404);
  const repo = group!.workspace && !demo ? await repositoryOf(group!.workspace) : null;
  if (!repo) { res.json({ git: false, head: '', current: '', branches: [] }); return; }
  const current = await git(repo.root, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '');
  res.json({ git: true, head: repo.head, current: current === 'HEAD' ? '' : current, branches: await localBranches(repo.root) });
});
app.get('/api/groups/:id', async (req, res) => {
  if (req.query.since !== undefined && typeof req.query.since !== 'string') fail('历史版本无效');
  if (req.query.before !== undefined && typeof req.query.before !== 'string') fail('历史游标无效');
  const id = String(req.params.id);
  const detail = store.groupDetail(id, {
    ...(req.query.before !== undefined ? { before: Number(req.query.before) } : {}),
    ...(typeof req.query.since === 'string' ? { since: req.query.since } : {}),
  });
  if (principalOf(res).kind === 'share') return res.json({ ...detail, group: { ...detail.group, workspace: '', prompt: '' }, deliveries: [], cost: null });
  // Cost is read-only native usage. A member that cannot be read reports
  // nothing rather than an estimate; one failing member must not fail the page.
  const memberIds = [...new Set(detail.deliveries.map(delivery => delivery.sessionId))];
  const members = await Promise.all(memberIds.map(async memberId => {
    const member = store.session(memberId);
    if (!member) return null;
    let usage = null;
    if (!demo) {
      try {
        const transcript = await conversations.read({ ...member, forkPending: false });
        const current = store.session(memberId);
        // Ignore a read that raced an identity change; it describes another session.
        if (current && current.nativeSessionId === member.nativeSessionId) usage = transcript.usage ?? null;
      } catch { /* unreadable native history stays unknown for this member */ }
    }
    return { id: member.id, title: member.title, usage };
  }));
  res.json({ ...detail, cost: groupCost(id, detail.messages, detail.deliveries, members.filter(member => member !== null)) });
});
app.get('/api/groups/:id/messages/:messageId', (req, res) => {
  const message = store.message(String(req.params.messageId));
  if (!message || message.groupId !== String(req.params.id)) fail('来源消息不存在', 404);
  res.json(message);
});
app.post('/api/groups/:id/messages', async (req, res) => {
  const id = String(req.params.id);
  const principal = principalOf(res);
  if (principal.kind === 'share' && (req.body.senderId || req.body.kind === 'result')) fail('不能冒充群成员发布结果', 403);
  const kind = req.body.kind ?? 'note';
  if (!['note', 'task', 'result'].includes(kind)) fail('消息类型无效');
  const ids = req.body.recipientIds ?? [];
  if (!Array.isArray(ids) || ids.length > 50 || ids.some(x => typeof x !== 'string')) fail('收件人无效');
  const senderId = req.body.senderId ? text(req.body.senderId, '来源会话') : null;
  const sourceMessageId = req.body.sourceMessageId ? text(req.body.sourceMessageId, '转交来源') : null;
  const references = req.body.references ?? [];
  if (!Array.isArray(references) || references.length > 20 || references.some(x => typeof x !== 'string')) fail('引用无效');
  const scope = groupAttachmentScope(id);
  attachments.resolve(scope, req.body.attachments);
  const images = (req.body.attachments ?? []).map((imageId: string) => attachments.get(scope, imageId));
  const messageText = text(req.body.text ?? '', '消息', 30_000, !images.length);
  const message = store.addMessage({ groupId: id, kind, text: messageText, ...(images.length ? { attachments: images } : {}), recipientIds: ids, senderId, senderName: principal.kind === 'share' ? principal.name : senderId ? session(senderId).title : '你', sourceMessageId, ...(references.length ? { references } : {}) });
  broadcast();
  // A message that names nobody is for the project's coordinator.
  if (principal.kind === 'owner' && kind === 'note' && !ids.length && !senderId && messageText.trim()) coordinator.trigger(id, { type: 'message', messageId: message.id });
  // @-assignment sends immediately. Each recipient is independent: a failure
  // leaves that delivery pending or awaiting confirmation, never retried here.
  const errors: { sessionId: string; error: string }[] = [];
  if (req.body.deliverNow === true && kind === 'task') {
    const deliveries = store.deliveries().filter(item => item.messageId === message.id);
    await Promise.all(deliveries.map(item => deliverNow(item.id, { autoStart: true }).catch(error => { errors.push({ sessionId: item.sessionId, error: error instanceof Error ? error.message : '投递失败' }); })));
  }
  res.status(201).json({ ...message, ...(errors.length ? { deliveryErrors: errors } : {}) });
});
/** Approves or rejects a coordinator proposal. Only the user can: from Dili, or
 * from a bound IM chat through the deterministic "同意 P-xxxx" command. */
async function decideProposal(groupId: string, proposalId: string, approve: boolean): Promise<GroupMessage> {
  const message = store.db.prepare("SELECT data FROM messages WHERE json_extract(data, '$.groupId') = ? AND json_extract(data, '$.proposal.id') = ?").get(groupId, proposalId);
  const found = message ? JSON.parse(String(message.data)) as GroupMessage : undefined;
  if (!found?.proposal) fail('提议不存在', 404);
  const proposal = found!.proposal!;
  if (proposal.status !== 'pending') fail('这个提议已经处理过了', 409);
  if (!approve) { const updated = store.updateCoordinatorMessage(found!.id, { proposal: { ...proposal, status: 'rejected' } })!; broadcast(); return updated; }
  const topic = store.group(groupId)!;
  try {
    const member = proposal.fork
      ? await forkContact(proposal.fork.contactId, { title: forkTitle(proposal.fork.title, topic.title), groupId, placement: 'directory', briefing: 'none' })
      : await createContact({ backend: proposal.create!.backend, title: proposal.create!.title, cwd: proposal.create!.cwd, groupId, placement: 'directory', briefing: 'none' });
    const updated = store.updateCoordinatorMessage(found!.id, { proposal: { ...proposal, status: 'approved', memberId: member.id, result: `${member.title} 已加入` } })!;
    // The new participant catches up on the topic, like one added by hand.
    const welcome = store.addMessage({ groupId, kind: 'task', agent: 'coordinator', senderId: null, senderName: '嘀哩', recipientIds: [member.id], text: '你刚加入这个话题。请阅读上面的话题说明和讨论，然后给出你的看法。' });
    broadcast();
    for (const delivery of store.deliveries().filter(item => item.messageId === welcome.id)) void deliverNow(delivery.id, { autoStart: true }).catch(() => {});
    return updated;
  } catch (cause) {
    const updated = store.updateCoordinatorMessage(found!.id, { proposal: { ...proposal, status: 'failed', result: cause instanceof Error ? cause.message : '加入失败' } })!;
    broadcast(); return updated;
  }
}
app.post('/api/groups/:id/proposals/:proposal', async (req, res) => {
  if (typeof req.body.approve !== 'boolean') fail('请选择同意或拒绝');
  res.json(await decideProposal(String(req.params.id), String(req.params.proposal), req.body.approve));
});
function imChannelState(kind: ImChannelKind, state: { state: ImChannelState['state']; error?: string; since?: string }): ImChannelState {
  const binding = imBinding(kind);
  const pair = binding.pairCode && Date.parse(binding.pairCode.expiresAt) > Date.now() ? binding.pairCode : undefined;
  return { state: state.state, ...(state.error ? { error: state.error } : {}), ...(state.since ? { since: state.since } : {}), owners: binding.owners.length,
    chats: Object.values(binding.chats).map(chat => ({ topic: store.group(chat.topicId)?.title ?? '已删除的话题' })), ...(pair ? { pairCode: pair } : {}) };
}
app.get('/api/im', async (_req, res) => {
  const api = await coordinatorConfig.base();
  const feishuState = feishu.status(), weixinState = weixin.status();
  const status: ImStatus = {
    feishu: { ...imChannelState('feishu', feishuState), ...(feishuSettings()?.appId ? { appId: feishuSettings()!.appId } : {}), ...(feishuState.botName ? { botName: feishuState.botName } : {}) },
    weixin: { ...imChannelState('weixin', weixinState), ...(weixinState.qr ? { qr: weixinState.qr } : {}), ...(weixinState.login ? { login: weixinState.login } : {}), ...(weixinState.account ? { account: weixinState.account } : {}) },
    coordinator: api ? { model: api.model, source: api.api.source } : null,
  };
  res.json(status);
});
app.post('/api/im/feishu', async (req, res) => {
  if (demo) fail('演示模式不连接 IM', 409);
  const current = feishuSettings();
  const appId = text(req.body.appId ?? current?.appId ?? '', 'App ID', 100);
  if (!/^cli_[a-zA-Z0-9]{8,40}$/.test(appId)) fail('App ID 应以 cli_ 开头');
  const appSecret = typeof req.body.appSecret === 'string' && req.body.appSecret ? text(req.body.appSecret, 'App Secret', 200) : current?.appSecret ?? fail('请填写 App Secret');
  if (typeof req.body.enabled !== 'boolean') fail('无效的布尔值');
  const next: FeishuSettings = { appId, appSecret: appSecret!, enabled: req.body.enabled };
  auth.setSetting('im-feishu', secrets.seal(JSON.stringify(next)));
  await feishu.configure(next.enabled ? next : null);
  res.json({ ok: true });
});
app.delete('/api/im/feishu', async (_req, res) => { await feishu.configure(null); auth.setSetting('im-feishu', null); imHub.unbind('feishu'); res.json({ ok: true }); });
const imKind = (value: string): ImChannelKind => value === 'feishu' || value === 'weixin' ? value : fail('未知的 IM 渠道', 404);
app.post('/api/im/:kind/pair', (req, res) => { const kind = imKind(String(req.params.kind)); imHub.newPairCode(kind); res.json(imBinding(kind).pairCode); });
app.delete('/api/im/:kind/owners', (req, res) => { imHub.unbind(imKind(String(req.params.kind))); res.json({ ok: true }); });
app.post('/api/im/weixin/login', async (_req, res) => { if (demo) fail('演示模式不连接 IM', 409); await weixin.startLogin(); res.json({ ok: true }); });
app.post('/api/im/weixin/verify', (req, res) => { weixin.submitVerifyCode(text(req.body.code, '数字', 12)); res.json({ ok: true }); });
app.delete('/api/im/weixin/login', (_req, res) => { weixin.cancelLogin(); res.json({ ok: true }); });
app.delete('/api/im/weixin', (_req, res) => { weixin.logout(); imHub.unbind('weixin'); res.json({ ok: true }); });
const deliveryLocks = new Set<string>();
/** Sends one pending delivery. A stopped member that supports graphical chat is
 * started first (the user explicitly @-assigned it); terminal members are staged. */
async function deliverNow(id: string, options: { autoStart?: boolean } = {}) {
  const delivery = store.delivery(id) || fail('投递记录不存在', 404);
  if (delivery.status !== 'pending' || deliveryLocks.has(id)) fail('消息已处理或正在处理');
  let target = session(delivery.sessionId);
  if (target.archived) fail('目标成员已移入垃圾桶，请先恢复');
  if (!target.running && options.autoStart && !demo && info(target.backend).capabilities.graphicalChat && !starting.has(target.id)) target = await startSession(target.id, { mode: 'chat' });
  if (!target.running) fail('请先进入并启动目标会话');
  if (stopping.has(target.id) || terminals.isStopping(target.id)) fail('目标会话正在停止');
  if (target.status === 'waiting_approval') fail('请先在原生会话中处理当前审批，再填入任务');
  const targetWeb = dshWeb(target);
  if (targetWeb && !target.nativeSessionId) fail('原生会话尚未准备好');
  const chatAdapter = chatAdapters[target.backend];
  const agentChat = !demo && !!chatAdapter && target.interactionMode === 'chat' && !!target.nativeSessionId && (target.backend === 'pi' ? piBridge.has(target.nativeSessionId) : target.backend === 'dsh' ? dsh.readyState : (target.backend === 'claude' ? claudeRuns : codexRuns).has(target.id));
  if (!targetWeb && !agentChat && !terminals.has(target.id)) fail('会话尚未启动或已经退出');
  const message = store.message(delivery.messageId);
  const images = message?.attachments?.length ? attachments.resolve(groupAttachmentScope(message.groupId), message.attachments.map(item => item.id)) : [];
  if (images.length && targetWeb) fail('DeepSeek Harness 网页会话暂不支持图片任务，请使用终端会话接收；图片已保留在项目中');
  deliveryLocks.add(id);
  try {
    // Web-only DeepSeek uses session.prompt; dsh-tui already owns the write
    // handle, so those contacts stay on terminal staging for the user to submit.
    const deliveryStatus = targetWeb || agentChat ? 'sent' : 'staged';
    const pending = sendDelivery(store, id, deliveryStatus, async () => {
      if (agentChat) {
        try { await chatAdapter!.sendPrompt(target.nativeSessionId!, delivery.text, undefined, images); }
        catch (error) {
          if ((error as { deliveryUnknown?: boolean }).deliveryUnknown === false) throw new DeliveryNotAcceptedError(error instanceof Error ? error.message : `${info(target.backend).label} 未接收任务`);
          throw error;
        }
      } else if (deliveryStatus === 'sent') await dsh.prompt(target.nativeSessionId!, delivery.text);
      else {
        const generation = terminals.generation(target.id);
        for (const image of images) terminals.stagePath(target.id, image, generation ?? undefined, target.backend);
        terminals.stage(target.id, (images.length ? ' ' : '') + delivery.text);
      }
    });
    broadcast();
    const updated = await pending;
    store.activity(target.id, 'delivery', deliveryStatus === 'staged' ? '项目消息已填入终端，等待你按回车发送' : '项目消息已发送到原生会话');
    return updated;
  } finally { deliveryLocks.delete(id); broadcast(); }
}
app.post('/api/deliveries/:id/send', async (req, res) => { res.json(await deliverNow(String(req.params.id))); });
app.post('/api/deliveries/:id/resolve', (req, res) => {
  const resolution = req.body.resolution;
  if (!['confirmed', 'not_received', 'cancelled'].includes(resolution)) fail('请选择核对后的投递结果');
  const item = store.resolveDelivery(String(req.params.id), text(req.body.attemptId, '投递尝试'), resolution);
  store.activity(item.sessionId, 'delivery', resolution === 'confirmed' ? '已人工确认投递成功' : resolution === 'not_received' ? '已确认未收到，恢复待投递' : '已关闭待确认的投递');
  broadcast(); res.json(item);
});
app.post('/api/deliveries/:id/cancel', (req, res) => {
  const id = String(req.params.id);
  if (deliveryLocks.has(id)) fail('消息正在发送，请稍后再操作');
  const item = store.updateDelivery(id, 'cancelled'); broadcast(); res.json(item);
});

const identityTimers = new Set<NodeJS.Timeout>();
async function resolveIdentity(id: string, startedAt: string, launchId: string, attempt = 0) {
  if (closing || launchIds.get(id) !== launchId) return;
  const item = store.session(id);
  if (!item || !item.running || (item.nativeSessionId && !item.forkPending)) return;
  // A timestamp/cwd match is not proof of identity: another CLI may start there.
  // Claude is launched with a chosen --session-id and Codex reports its thread
  // ID through the native notification, so both must match an expected ID.
  // dsh-tui mints its own ID; the only evidence is a single new session log in
  // this contact's directory created after launch, which is what the resolver
  // already requires (one candidate, cwd equal, created at or after start).
  const expected = expectedNativeIds.get(id);
  if (!expected && item.backend !== 'dsh') return;
  try {
    const exclude = publisher.sessions().filter(s => s.id !== id && s.nativeSessionId && !s.forkPending).map(s => s.nativeSessionId!);
    const nativeSessionId = await resolveNativeSessionId(item, startedAt, exclude);
    if (closing || launchIds.get(id) !== launchId || !store.session(id)?.running) return;
    const alreadyLinked = publisher.sessions().some(other => other.id !== id && !other.forkPending && other.nativeSessionId === nativeSessionId && other.backend === item.backend);
    if (nativeSessionId && (expected ? nativeSessionId === expected : item.backend === 'dsh') && !alreadyLinked && (!item.forkPending || nativeSessionId !== item.nativeSessionId)) {
      status(id, { nativeSessionId, forkPending: false }); observeNative(session(id)); return;
    }
  } catch { /* Not persisted yet; keep the card honest and retry. */ }
  const timer = setTimeout(() => { identityTimers.delete(timer); void resolveIdentity(id, startedAt, launchId, attempt + 1); }, attempt < 30 ? 2000 : 10_000);
  identityTimers.add(timer);
}

terminals.on('data', (id: string, data: string) => {
  terminalEvent(id, { type: 'data', data });
  const item = store.session(id);
  if (item && Date.now() - Date.parse(item.lastActivity) > 2000) { store.updateSession(id, { lastActivity: new Date().toISOString() }); scheduleBroadcast(); }
});
terminals.on('hint', (id: string, hint: { status: SessionStatus; detail: string }) => {
  if (stopping.has(id) || terminals.isStopping(id)) return;
  const item = session(id);
  // Pi's TUI prints "escape interrupt" even at an idle prompt; never turn that
  // terminal estimate into a native "running" state that blocks handoff.
  if (item.backend === 'pi') return;
  if (item.statusSource === 'native') return;
  if (session(id).status !== hint.status) status(id, { status: hint.status, statusSource: 'terminal', statusDetail: hint.detail }, hint.detail);
});
terminals.on('input', (id: string, data: string) => {
  const item = session(id);
  // Claude does not emit Stop when Escape interrupts a turn or rejects a tool.
  // A key press is not proof of cancellation (it can also dismiss a menu), so
  // stop asserting the preceding execution state and wait for native evidence.
  // Escape sequences such as arrow keys and bracketed paste are not cancels.
  if (!demo && !codexRuns.has(id) && item.statusSource === 'native'
    && ['running', 'waiting_approval'].includes(item.status) && (data === '\x1b' || data === '\x03')) {
    status(id, { status: 'unknown', statusSource: 'process', statusDetail: '已发送取消键，请在原生界面确认是否中断', lastActivity: new Date().toISOString() });
    return;
  }
  // Typing in a native prompt is not evidence that its agent started a turn.
  // Keep authoritative approval/execution state until the backend changes it.
  if (session(id).statusSource !== 'native' && session(id).status !== 'unknown') status(id, { status: 'unknown', statusSource: 'process', statusDetail: '已发送输入，等待后端状态', lastActivity: new Date().toISOString() });
});
/** The last actionable line dsh-tui printed before exiting, or an empty string. */
function dshExitReason(output: string): string {
  const lines = output.split(/\r?\n/).map(line => line.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '').trim()).filter(Boolean);
  // The first actionable line carries the real reason; later lines are generic
  // "profile exited / try safe mode" hints and must not replace it.
  const candidate = lines.find(line => /failed|cannot|error|denied|占用|失败|无法/.test(line) && !/可运行 dsh-tui safe|异常退出（码|profile 已退出/.test(line));
  return (candidate ?? '').slice(0, 300);
}
terminals.on('exit', (id: string, exitCode: number) => {
  // A viewer attached to a graphical executor does not own that executor.
  if (codexViewerTerminals.delete(id) && codexRuns.has(id) && !stopping.has(id)) {
    status(id, { interactionMode: 'chat' });
    terminalEvent(id, { type: 'exit', exitCode });
    return;
  }
  nativeStatus.stop(id);
  launchIds.delete(id);
  expectedNativeIds.delete(id);
  const nativeRun = codexRuns.get(id);
  codexRuns.delete(id);
  // A remote TUI and its app-server have different process lifetimes. If a
  // TUI dies, interrupt its thread before releasing the observer. A restart is
  // held until that cleanup finishes, so a late interrupt cannot hit a new turn.
  if (nativeRun && !stopping.has(id)) {
    stopping.add(id);
    void codexBridge.stopSession(nativeRun.nativeId).catch(error => {
      if (!closing) status(id, { status: 'error', statusSource: 'native', statusDetail: `终端已退出，无法确认任务取消：${error instanceof Error ? error.message : '连接异常'}` });
    }).finally(() => { void releaseCodexNative(nativeRun.nativeId).finally(() => { stopping.delete(id); }); });
  }
  // dsh-tui prints its reason (bad resume id, occupied session, missing
  // credential) before exiting. Prefer that native line over a bare exit code.
  const failure = exitCode !== 0 && session(id).backend === 'dsh' ? dshExitReason(terminals.buffer(id)) : '';
  status(id, { running: false, status: exitCode === 0 ? 'stopped' : 'error', statusSource: 'process', statusDetail: failure ? `原生进程已退出（${exitCode}）：${failure}` : `原生进程已退出（${exitCode}）` }, '会话进程已退出');
  terminalEvent(id, { type: 'exit', exitCode });
});
shells.on('data', (id: string, data: string) => terminalEvent(id, { type: 'data', data }, 'shellId'));
shells.on('exit', (id: string, exitCode: number) => terminalEvent(id, { type: 'exit', exitCode }, 'shellId'));
// A phone and a desktop can watch the same PTY. Sizing it to whichever
// viewer resized last reflows the native TUI under everyone else, so the PTY
// takes the smallest width and height among the viewers that may type.
function applySharedSize(id: string) {
  let cols = Infinity, rows = Infinity;
  for (const socket of wss.clients) {
    const client = socket as WebSocket & { sessionId?: string; size?: { cols: number; rows: number } };
    if (client.sessionId !== id || client.readyState !== WebSocket.OPEN || !client.size) continue;
    cols = Math.min(cols, client.size.cols); rows = Math.min(rows, client.size.rows);
  }
  if (Number.isFinite(cols) && Number.isFinite(rows)) terminals.resize(id, cols, rows);
}
function upgrade(req: import('node:http').IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) {
  const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
  const voiceMatch = /^\/api\/(sessions|groups)\/([^/]+)\/voice$/.exec(url.pathname);
  if (voiceMatch) {
    const remote = isRemote(req);
    const device = remote ? readCookie(req.headers.cookie, DEVICE_COOKIE) : undefined;
    const principal = remote ? auth.principal(device) : LOCAL_OWNER;
    const allowed = remote ? allowedRemoteRequest(req, remoteSettings().publicUrl, remoteSettings().localPort) : allowedRequest(req, port, wildcardHost);
    const decision = authorize(principal, remote, 'GET', url.pathname);
    const item = voiceMatch[1] === 'groups' ? store.group(voiceMatch[2]!) : store.session(voiceMatch[2]!);
    if (remote && !remoteSourceAllowed(req.socket.remoteAddress, remoteSources)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    if (!allowed || !decision.allowed || !principal || !validToken(url.searchParams.get('token'), auth.csrf(principal))) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    if (demo || closing || !item || ('archived' in item && item.archived)) { socket.write('HTTP/1.1 409 Conflict\r\n\r\n'); socket.destroy(); return; }
    voiceWss.handleUpgrade(req, socket, head, ws => voiceConnections.attach(ws, device));
    return;
  }
  const proxyMatch = /^\/web-proxy\/([A-Za-z0-9_-]+)(\/.*)?$/.exec(url.pathname);
  if (proxyMatch) {
    const remote = isRemote(req);
    const device = remote ? readCookie(req.headers.cookie, DEVICE_COOKIE) : undefined;
    const principal = remote ? auth.principal(device) : LOCAL_OWNER;
    const allowed = remote ? allowedRemoteRequest(req, remoteSettings().publicUrl, remoteSettings().localPort) : allowedRequest(req, port, wildcardHost);
    if (!remoteSourceAllowed(req.socket.remoteAddress, remoteSources) || !allowed || !canUseWebProxy(principal, proxyMatch[1]!)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    const suffix = proxyMatch[2]?.replace(/^\//, '') ?? '';
    if (!webProxy.handleUpgrade(req, socket, head, { token: proxyMatch[1]!, suffix, search: url.search, stripCookies: [DEVICE_COOKIE] })) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
    }
    return;
  }
  const shellMatch = /^\/api\/shells\/([^/]+)\/terminal$/.exec(url.pathname);
  if (!url.pathname.startsWith('/api/terminal/') && !shellMatch) return; // Vite owns its own HMR upgrade.
  const remote = isRemote(req);
  const device = remote ? readCookie(req.headers.cookie, DEVICE_COOKIE) : undefined;
  const principal = remote ? auth.principal(device) : LOCAL_OWNER;
  const allowed = remote ? allowedRemoteRequest(req, remoteSettings().publicUrl, remoteSettings().localPort) : allowedRequest(req, port, wildcardHost);
  // Shells are owner-only; a session terminal needs at least read access to it.
  const scope = shellMatch ? 'owner' : 'session';
  const sessionTarget = shellMatch ? null : decodeURIComponent(url.pathname.slice('/api/terminal/'.length));
  const permitted = !!principal && (principal.kind === 'owner' || (scope === 'session' && principal.mode === 'full' && (principal.groupId ? store.session(sessionTarget ?? '')?.groupId === principal.groupId : principal.sessionId === sessionTarget)));
  if (remote && !remoteSourceAllowed(req.socket.remoteAddress, remoteSources)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
  if (!allowed || !principal || !permitted || !validToken(url.searchParams.get('token'), auth.csrf(principal))) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
  const viewer: Viewer = { principal, device };
  // Terminal viewing and input both require the full share tier.
  const canInput = principal.kind === 'owner' || principal.mode === 'full';
  let announced = false;
  const attribute = () => {
    if (announced || principal.kind !== 'share') return;
    announced = true;
    store.activity(sessionTarget!, 'share', `${principal.name}（分享）在终端输入`); scheduleBroadcast();
  };
  if (shellMatch) {
    const id = shellMatch[1]!;
    const shell = shells.get(id);
    if (!shell || closing) { socket.write('HTTP/1.1 404 Not Found\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => {
      viewers.set(ws, viewer);
      ws.on('error', () => ws.close());
      (ws as WebSocket & { shellId: string }).shellId = id;
      ws.send(JSON.stringify({ type: 'data', data: shells.buffer(id) }));
      ws.send(JSON.stringify({ type: 'ready', terminalId: shells.generation(id), running: shell.running, exitCode: shell.exitCode }));
      ws.on('message', raw => {
        try {
          const message = JSON.parse(raw.toString());
          if (message.type === 'input' && typeof message.data === 'string' && message.data.length <= 32768) shells.input(id, message.data);
          else if (message.type === 'resize') shells.resize(id, message.cols, message.rows);
        } catch (error) { ws.send(JSON.stringify({ type: 'error', error: error instanceof Error ? error.message : '终端输入失败' })); }
      });
    });
    return;
  }
  const id = sessionTarget!;
  if (!store.session(id)) { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => {
    viewers.set(ws, viewer);
    ws.on('error', () => ws.close());
    (ws as WebSocket & { sessionId: string }).sessionId = id;
    ws.on('close', () => applySharedSize(id));
    ws.send(JSON.stringify({ type: 'data', data: terminals.buffer(id) }));
    // The browser uses this per-PTY UUID to prevent an image upload from
    // landing in a replacement process after a stop/restart race.
    ws.send(JSON.stringify({ type: 'ready', terminalId: terminals.generation(id), readOnly: !canInput }));
    ws.on('message', raw => {
      try {
        if (principal.kind === 'share' && principal.groupId && store.session(id)?.groupId !== principal.groupId) { ws.close(4403); return; }
        const message = JSON.parse(raw.toString());
        if (message.type === 'input' && typeof message.data === 'string' && message.data.length <= 32768) {
          if (!canInput) return;
          if (stopping.has(id)) throw new Error('会话正在停止，暂时无法输入');
          attribute();
          terminals.input(id, message.data);
        }
        else if (message.type === 'resize' && canInput && Number.isInteger(message.cols) && Number.isInteger(message.rows)) {
          (ws as WebSocket & { size?: { cols: number; rows: number } }).size = { cols: message.cols, rows: message.rows };
          applySharedSize(id);
        }
      } catch (error) { ws.send(JSON.stringify({ type: 'error', error: error instanceof Error ? error.message : '终端输入失败' })); }
    });
  });
}
server.on('upgrade', upgrade);
remoteServer.on('upgrade', upgrade);
const viewerCheck = setInterval(revalidateViewers, 30_000);
viewerCheck.unref();

let nativePolling = false;
let nativeAgain = false;
let nativeScheduled: NodeJS.Timeout | null = null;
function scheduleNativePoll() {
  if (demo || closing) return;
  if (nativePolling) { nativeAgain = true; return; }
  if (!nativeScheduled) nativeScheduled = setTimeout(() => { nativeScheduled = null; void pollNative(); }, 100);
}
async function pollNative() {
  if (demo || closing || nativePolling) return;
  nativePolling = true;
  try {
    const pending = publisher.sessions().filter(s => s.running && !stopping.has(s.id) && s.nativeSessionId && (dshWeb(s) || codexRuns.has(s.id)))
      .map(item => ({ item, launchId: launchIds.get(item.id) }));
    const apply = ({ item, launchId }: typeof pending[number], next: { status: SessionStatus; detail?: string; attentionKey?: string }) => {
      if (closing) return;
      const current = store.session(item.id);
      if (!current?.running || stopping.has(item.id) || current.nativeSessionId !== item.nativeSessionId || launchIds.get(item.id) !== launchId) return;
      if (current.status !== next.status || current.statusDetail !== next.detail || (next.attentionKey && current.lastAttentionKey !== next.attentionKey))
        status(item.id, { status: next.status, statusSource: 'native', statusDetail: next.detail || '来自原生会话状态', lastActivity: new Date().toISOString(), ...(next.attentionKey ? { lastAttentionKey: next.attentionKey } : {}) });
    };
    const dshItems = pending.filter(({ item }) => item.backend === 'dsh');
    const codexItems = pending.filter(({ item }) => item.backend === 'codex');
    // The DSH snapshot is shared by the round; a slow backend does not block
    // other backends. Both native history and Codex recovery stay bounded.
    await Promise.all([
      (async () => {
        const statuses = await dsh.getStatuses(dshItems.map(({ item }) => item.nativeSessionId!));
        for (const entry of dshItems) apply(entry, statuses.get(entry.item.nativeSessionId!)!);
      })(),
      ...Array.from({ length: Math.min(4, codexItems.length) }, async () => {
        while (codexItems.length && !closing) {
          const entry = codexItems.shift()!;
          try { apply(entry, await codexBridge.getStatus(entry.item.nativeSessionId!)); }
          catch { /* The periodic recovery retries unavailable observers. */ }
        }
      }),
    ]);
  } finally {
    nativePolling = false;
    if (nativeAgain) { nativeAgain = false; scheduleNativePoll(); }
  }
}
dsh.onStatusChange(scheduleNativePoll);
const nativePoll = setInterval(() => { void pollNative(); }, 3000);
nativePoll.unref();

// Read saved prompts in bounded batches, independently from status and unread
// notifications. Idle contacts also refresh, so externally continued sessions
// acquire their latest input without launching or resuming a native process.
const previewChecked = new Map<string, { identity: string; at: number }>();
let previewPolling = false;
async function pollPreviews() {
  if (demo || closing || previewPolling) return;
  previewPolling = true;
  try {
    const contacts = publisher.sessions();
    const liveIds = new Set(contacts.map(item => item.id));
    for (const id of previewChecked.keys()) if (!liveIds.has(id)) previewChecked.delete(id);
    const pending = contacts.filter(item => {
      if (item.archived || item.forkPending || !item.nativeSessionId) return false;
      const checked = previewChecked.get(item.id);
      return !checked || checked.identity !== `${item.backend}:${item.nativeSessionId}` || Date.now() - checked.at >= (item.running ? 5000 : 60_000);
    }).sort((a, b) => (previewChecked.get(a.id)?.at ?? 0) - (previewChecked.get(b.id)?.at ?? 0)).slice(0, 8);
    await Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
      while (pending.length && !closing) {
        const item = pending.shift()!;
        previewChecked.set(item.id, { identity: `${item.backend}:${item.nativeSessionId}`, at: Date.now() });
        try { updatePreview(item, await conversations.read(item)); }
        catch { /* Native history can disappear or become temporarily unreadable. */ }
      }
    }));
  } finally { previewPolling = false; }
}
const previewPoll = setInterval(() => { void pollPreviews(); }, 5000);
previewPoll.unref();
void pollPreviews();

function canUseWebProxy(principal: Principal | null, token: string) {
  return canAccessWebProxy(principal, webProxy.get(token));
}
app.get(['/api/sessions/:id/web-previews', '/api/groups/:id/web-previews'], (req, res) => {
  if (req.path.startsWith('/api/groups/')) { if (!store.group(String(req.params.id))) fail('项目不存在', 404); }
  else session(String(req.params.id));
  res.json(webProxyAllowlist.map(origin => ({ url: origin, label: new URL(origin).host })));
});
app.post(['/api/sessions/:id/web-previews', '/api/groups/:id/web-previews'], (req, res) => {
  if (req.path.startsWith('/api/groups/')) { if (!store.group(String(req.params.id))) fail('项目不存在', 404); }
  else session(String(req.params.id));
  const parsed = parseServicePreviewUrl(typeof req.body?.url === 'string' ? req.body.url : '');
  if (!parsed.ok) fail(parsed.error);
  const url = new URL(parsed.url);
  if (!proxyTargetAllowed(url)) fail('网页服务未在主机允许列表中', 403);
  const principal = principalOf(res);
  const target = webProxy.register(url, { shareId: principal.kind === 'share' ? principal.shareId : undefined, initialQuery: url.search, hash: url.hash });
  res.status(201).json({ path: `/web-proxy/${target.token}/`, hash: target.hash });
});

app.post('/api/web-proxy', (req, res) => {
  if (principalOf(res).kind !== 'owner') fail('仅所有者可以打开主机网页服务', 403);
  const raw = typeof req.body?.url === 'string' ? req.body.url : '';
  const parsed = parseServicePreviewUrl(raw);
  if (!parsed.ok) fail(parsed.error);
  const url = new URL(parsed.url);
  if (!proxyTargetAllowed(url)) fail('这个地址没有在主机允许列表（SESSIONDECK_WEB_PROXY_TARGETS）中，不能经主机转发', 403);
  const target = webProxy.register(url, { label: `${url.host}${url.pathname}`, initialQuery: url.search, hash: url.hash });
  res.status(201).json({ path: `/web-proxy/${target.token}/`, hash: target.hash, expiresAt: target.expiresAt });
});

app.get('/api/sessions/:id/native-proxy', (req, res) => {
  if (principalOf(res).kind !== 'owner') fail('仅所有者可以打开原生界面', 403);
  const item = session(String(req.params.id));
  if (item.backend !== 'dsh' || !item.nativeUrl) fail('这个会话没有可转发的原生界面', 404);
  const url = parseProxyTarget(item.nativeUrl);
  const target = webProxy.register(url, {
    label: item.title,
    initialQuery: url.search,
    initialCookie: 'dsh-auth-',
    hash: url.hash,
    rewriteOrigin: true,
  });
  res.json({ path: `/web-proxy/${target.token}/`, hash: target.hash, expiresAt: target.expiresAt });
});

// The relay/Caddy strips the public device prefix before this listener sees the
// request, so the browser-facing path is /web-proxy/<token>/; proxy Location and
// cookie paths add remoteBase back so they still work behind the relay.
app.use('/web-proxy', (req, res) => {
  const match = /^\/web-proxy\/([A-Za-z0-9_-]+)(\/.*)?$/.exec(req.originalUrl);
  if (!match) { res.status(404).type('text/plain').send('网页服务不存在或已过期'); return; }
  if (!canUseWebProxy(principalOf(res), match[1]!)) { res.status(403).end(); return; }
  const suffix = match[2]?.replace(/^\//, '') ?? '';
  const parsed = new URL(req.originalUrl, 'http://127.0.0.1');
  const base = isRemote(req) ? remoteBase(remoteSettings()) : '';
  if (!webProxy.handle(req, res, {
    token: match[1]!, suffix, search: parsed.search, publicBase: base, stripCookies: [DEVICE_COOKIE],
  })) res.status(404).type('text/plain').send('网页服务不存在或已过期');
});

app.use('/api', (_req, res) => res.status(404).json({ error: '接口不存在' }));
if (process.argv.includes('--dev')) {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({ root, server: { middlewareMode: true, hmr: { server }, allowedHosts: wildcardHost ? true : undefined }, appType: 'spa' });
  app.use(vite.middlewares);
} else {
  const dist = resolve(process.env.SESSIONDECK_CLIENT_DIR || join(root, 'dist/client'));
  if (!existsSync(join(dist, 'index.html'))) console.warn('尚未构建前端，请先 npm run build，或使用 npm run dev。');
  app.get('/manifest.webmanifest', (req, res, next) => {
    const base = isRemote(req) ? remoteBase(remoteSettings()) : '';
    if (!base) return next();
    res.type('application/manifest+json').send(remoteManifest(readFileSync(join(dist, 'manifest.webmanifest'), 'utf8'), base));
  });
  // Built assets have content hashes in their names and never change: cache them
  // for a year so reopening a machine (especially through the relay) sends no
  // revalidation requests. index.html, sw.js and the manifest stay revalidated.
  app.use('/assets', express.static(join(dist, 'assets'), { index: false, immutable: true, maxAge: '365d', fallthrough: false }));
  app.use(express.static(dist, { index: false, setHeaders: res => res.setHeader('Cache-Control', 'no-cache') }));
  app.get('/{*path}', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.type('html').send(remoteHtml(readFileSync(join(dist, 'index.html'), 'utf8'), isRemote(req) ? remoteBase(remoteSettings()) : ''));
  });
}
app.use((error: Error & { status?: number; code?: string }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(error.status || 400).json({ error: error.message || '操作失败', code: error.code });
});

server.once('error', error => {
  console.error((error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `端口 ${port} 已被占用，请设置 SESSIONDECK_PORT 为其他端口。` : error.message);
  shutdown(1);
});
const idleSleep = idleSleepMinutes();
let idleSleepTimer: NodeJS.Timeout | null = null;
if (idleSleep > 0) {
  idleSleepTimer = setInterval(() => {
    if (demo || closing) return;
    for (const item of store.sessions()) {
      if (!shouldSleep(item, Date.now(), idleSleep)) continue;
      if (starting.has(item.id) || stopping.has(item.id) || terminals.isStopping(item.id)) continue;
      void stopSession(item.id).then(() => store.activity(item.id, 'sleep', `闲置 ${idleSleep} 分钟后停止进程`))
        .catch(error => console.error(`闲置休眠失败：${error instanceof Error ? error.message : String(error)}`));
    }
  }, 60_000);
  idleSleepTimer.unref();
  console.log(`闲置休眠已开启：${idleSleep} 分钟（${IDLE_SLEEP_ENV}）`);
}

server.listen(port, host, () => {
  console.log(`Dili${demo ? ' [演示模式，不调用真实模型]' : ''} → http://${host.includes(':') ? `[${host}]` : host}:${port}\n本地数据：${dataDir}`);
  // Tasks whose member already finished or failed before this start are collected now.
  if (!demo) for (const item of store.sessions()) groupReplies.statusChanged(item);
  relayNotices.start();
  void refreshCoordinatorInfo();
  if (!demo) {
    const savedFeishu = feishuSettings();
    if (savedFeishu?.enabled) void feishu.configure(savedFeishu);
    const savedWeixin = sealedSetting<WeixinAccount>('im-weixin');
    if (savedWeixin) weixin.resume(savedWeixin);
  }
  void applyRemote().then(() => {
    if (remoteServer.listening) console.log(`远程访问监听 → http://${envRemoteBind}:${remoteSettings().localPort}（需要登录）`);
  }).catch(error => console.error(`远程访问未启动：${error instanceof Error ? error.message : String(error)}`));
});
function shutdown(exitCode = 0) {
  if (closing) return; closing = true;
  clearInterval(nativePoll);
  clearInterval(previewPoll);
  clearInterval(viewerCheck);
  if (idleSleepTimer) clearInterval(idleSleepTimer);
  chatApi.close();
  voiceConnections.close();
  const voiceClosed = voiceEngine.close();
  for (const ws of voiceWss.clients) ws.terminate();
  if (nativeScheduled) clearTimeout(nativeScheduled);
  if (scheduled) clearTimeout(scheduled);
  for (const timer of identityTimers) clearTimeout(timer);
  terminals.removeAllListeners(); shells.removeAllListeners(); nativeStatus.close();
  for (const client of sse.keys()) client.end();
  for (const ws of wss.clients) ws.terminate();
  const httpClosed = Promise.all([
    new Promise<void>(accept => server.close(() => accept())),
    remoteServer.listening ? new Promise<void>(accept => remoteServer.close(() => accept())) : Promise.resolve(),
  ]);
  server.closeAllConnections(); remoteServer.closeAllConnections();
  // Keep the storage lease until native children and their callbacks are gone.
  // Exiting directly in server.close used to orphan a slow native process and
  // let a replacement instance race it against the same native history.
  void (async () => {
    groupReplies.close(); topicMirror.close(); coordinator.close(); feishu.close(); weixin.stop();
    const results = await Promise.allSettled([voiceClosed, httpClosed, tunnel.close(), frpTunnel.close(), relayNotices.close(), terminals.close(), shells.close(), dshChat.close(), dsh.close(), codexBridge.close(), claudeBridge.close(), piBridge.closeAll()]);
    for (const result of results) if (result.status === 'rejected') { console.error('关闭原生资源失败：', result.reason instanceof Error ? result.reason.message : String(result.reason)); exitCode = 1; }
    try { publisher.close(); store.close(); }
    finally { await instanceLock.release(); }
    process.exit(exitCode);
  })().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });
}
process.on('SIGTERM', () => shutdown()); process.on('SIGINT', () => shutdown());
