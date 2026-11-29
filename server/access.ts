import type { Principal } from './auth.ts';

/**
 * Every API route is classified here; the request guard denies anything that
 * is not listed (tests enumerate the registered routes to keep this complete).
 *
 * - public: reachable before login (login, share redemption, auth status)
 * - owner:  the host owner only (workspace-wide data, Shell, directory browsing,
 *           creating agents, sharing and remote settings)
 * - read:   a share of this session may read it
 * - write:  a writable share of this session may act on it
 * - local:  loopback only, never through the remote listener (native hooks)
 */
export type Access = 'public' | 'owner' | 'read' | 'write' | 'local';
export type Route = { method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; path: string; access: Access };

export const ROUTES: Route[] = [
  { method: 'GET', path: '/api/groups/:id/web-previews', access: 'write' },
  { method: 'POST', path: '/api/groups/:id/web-previews', access: 'write' },
  { method: 'GET', path: '/api/sessions/:id/web-previews', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/web-previews', access: 'write' },
  { method: 'GET', path: '/api/groups/:id/workspace/tree', access: 'write' },
  { method: 'GET', path: '/api/groups/:id/workspace/file', access: 'write' },
  { method: 'GET', path: '/api/groups/:id/workspace/raw/*path', access: 'write' },
  { method: 'GET', path: '/api/groups/:id/workspace/git/status', access: 'write' },
  { method: 'GET', path: '/api/groups/:id/workspace/git/diff', access: 'write' },
  { method: 'POST', path: '/api/groups/:id/workspace/open-editor', access: 'owner' },
  { method: 'POST', path: '/api/sessions/:id/workspace/open-editor', access: 'owner' },
  { method: 'POST', path: '/api/workspaces/:root/workspace/open-editor', access: 'owner' },
  { method: 'GET', path: '/api/workspaces/:root/workspace/tree', access: 'owner' },
  { method: 'GET', path: '/api/workspaces/:root/workspace/file', access: 'owner' },
  { method: 'GET', path: '/api/workspaces/:root/workspace/raw/*path', access: 'owner' },
  { method: 'GET', path: '/api/workspaces/:root/workspace/git/status', access: 'owner' },
  { method: 'GET', path: '/api/workspaces/:root/workspace/git/diff', access: 'owner' },
  { method: 'GET', path: '/api/auth/status', access: 'public' },
  { method: 'POST', path: '/api/auth/login', access: 'public' },
  { method: 'POST', path: '/api/auth/logout', access: 'public' },
  { method: 'POST', path: '/api/auth/redeem', access: 'public' },
  { method: 'POST', path: '/api/auth/password', access: 'local' },
  { method: 'GET', path: '/api/auth/devices', access: 'owner' },
  { method: 'DELETE', path: '/api/auth/devices/:id', access: 'owner' },
  { method: 'GET', path: '/api/remote', access: 'owner' },
  { method: 'POST', path: '/api/remote', access: 'local' },
  { method: 'POST', path: '/api/remote/pair', access: 'local' },
  { method: 'GET', path: '/api/remote/invite-request', access: 'local' },
  { method: 'POST', path: '/api/remote/invite-request', access: 'local' },
  { method: 'DELETE', path: '/api/remote/invite-request', access: 'local' },
  { method: 'DELETE', path: '/api/remote/pair', access: 'local' },
  { method: 'GET', path: '/api/sessions/:id/shares', access: 'owner' },
  { method: 'POST', path: '/api/sessions/:id/shares', access: 'owner' },
  { method: 'GET', path: '/api/groups/:id/shares', access: 'owner' },
  { method: 'POST', path: '/api/groups/:id/shares', access: 'owner' },
  { method: 'DELETE', path: '/api/shares/:id', access: 'owner' },

  { method: 'GET', path: '/api/config', access: 'read' },
  { method: 'POST', path: '/api/web-proxy', access: 'owner' },
  { method: 'GET', path: '/api/sessions/:id/native-proxy', access: 'owner' },
  { method: 'GET', path: '/api/scratchpad', access: 'owner' },
  { method: 'PATCH', path: '/api/scratchpad', access: 'owner' },
  { method: 'GET', path: '/api/state', access: 'read' },
  { method: 'GET', path: '/api/debug', access: 'owner' },
  { method: 'GET', path: '/api/events', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/conversation', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/usage', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/export', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/input', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/workspace/tree', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/workspace/file', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/workspace/raw/*path', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/workspace/git/status', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/workspace/git/diff', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/attachments/:attachmentId', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/chat', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/chat/events', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/chat/history', access: 'read' },
  { method: 'GET', path: '/api/sessions/:id/chat/settings', access: 'read' },
  { method: 'POST', path: '/api/sessions/:id/chat/settings', access: 'owner' },
  { method: 'GET', path: '/api/sessions/:id/chat/submissions/:requestId', access: 'read' },

  { method: 'POST', path: '/api/sessions/:id/start', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/stop', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/read', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/directories', access: 'owner' },
  { method: 'POST', path: '/api/sessions/:id/terminal/image', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/attachments', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/input', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/chat/messages', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/chat/requests/:requestId', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/chat/interrupt', access: 'write' },
  { method: 'POST', path: '/api/sessions/:id/chat/connect', access: 'write' },

  { method: 'POST', path: '/api/native-event/:id', access: 'local' },

  { method: 'GET', path: '/api/voice', access: 'owner' },
  { method: 'POST', path: '/api/voice', access: 'local' },
  { method: 'POST', path: '/api/voice/install', access: 'local' },
  { method: 'POST', path: '/api/voice/warmup', access: 'local' },
  { method: 'GET', path: '/api/sessions/:id/voice', access: 'write' },

  { method: 'GET', path: '/api/setup/agents', access: 'owner' },
  { method: 'POST', path: '/api/setup/agents/:id/config', access: 'local' },
  { method: 'POST', path: '/api/setup/agents/:id/terminal', access: 'local' },
  { method: 'GET', path: '/api/setup/startup', access: 'owner' },
  { method: 'POST', path: '/api/setup/startup', access: 'local' },
  { method: 'GET', path: '/api/shells', access: 'owner' },
  { method: 'POST', path: '/api/shells', access: 'owner' },
  { method: 'DELETE', path: '/api/shells/:id', access: 'owner' },
  { method: 'POST', path: '/api/directories/list', access: 'owner' },
  { method: 'POST', path: '/api/backends/refresh', access: 'owner' },
  { method: 'GET', path: '/api/discover', access: 'owner' },
  { method: 'POST', path: '/api/import', access: 'owner' },
  { method: 'POST', path: '/api/sessions', access: 'owner' },
  { method: 'PATCH', path: '/api/sessions/:id', access: 'owner' },
  { method: 'DELETE', path: '/api/sessions/:id', access: 'owner' },
  { method: 'POST', path: '/api/sessions/:id/fork', access: 'owner' },
  { method: 'POST', path: '/api/sessions/:id/handoff', access: 'owner' },
  { method: 'GET', path: '/api/sessions/:id/worktree', access: 'owner' },
  { method: 'POST', path: '/api/sessions/:id/worktree/merge', access: 'owner' },
  { method: 'POST', path: '/api/sessions/:id/worktree/remove', access: 'owner' },
  { method: 'POST', path: '/api/groups', access: 'owner' },
  { method: 'POST', path: '/api/groups/:id/proposals/:proposal', access: 'owner' },
  { method: 'GET', path: '/api/im', access: 'owner' },
  { method: 'GET', path: '/api/coordinator', access: 'owner' },
  { method: 'PATCH', path: '/api/coordinator', access: 'owner' },
  { method: 'POST', path: '/api/im/feishu', access: 'local' },
  { method: 'DELETE', path: '/api/im/feishu', access: 'local' },
  { method: 'POST', path: '/api/im/:kind/pair', access: 'local' },
  { method: 'DELETE', path: '/api/im/:kind/owners', access: 'local' },
  { method: 'POST', path: '/api/im/weixin/login', access: 'local' },
  { method: 'POST', path: '/api/im/weixin/verify', access: 'local' },
  { method: 'DELETE', path: '/api/im/weixin/login', access: 'local' },
  { method: 'DELETE', path: '/api/im/weixin', access: 'local' },
  { method: 'PATCH', path: '/api/groups/:id', access: 'owner' },
  { method: 'POST', path: '/api/groups/:id/read', access: 'owner' },
  { method: 'POST', path: '/api/groups/:id/directories', access: 'owner' },
  { method: 'GET', path: '/api/groups/:id/branches', access: 'owner' },
  { method: 'GET', path: '/api/groups/:id', access: 'read' },
  { method: 'POST', path: '/api/groups/:id/attachments', access: 'write' },
  { method: 'GET', path: '/api/groups/:id/attachments/:attachmentId', access: 'read' },
  { method: 'GET', path: '/api/groups/:id/voice', access: 'write' },
  { method: 'GET', path: '/api/groups/:id/messages/:messageId', access: 'read' },
  { method: 'POST', path: '/api/groups/:id/messages', access: 'write' },
  { method: 'POST', path: '/api/deliveries/:id/send', access: 'owner' },
  { method: 'POST', path: '/api/deliveries/:id/resolve', access: 'owner' },
  { method: 'POST', path: '/api/deliveries/:id/cancel', access: 'owner' },
];

const compiled = ROUTES.map(route => ({
  ...route,
  // `:id` is one segment; `*path` keeps nested workspace previews addressable so
  // relative HTML/CSS/JS URLs resolve under the same raw prefix.
  pattern: new RegExp(`^${route.path.split('/').map(part => {
    if (part.startsWith('*')) return `(?<${part.slice(1)}>.+)`;
    if (part.startsWith(':')) return `(?<${part.slice(1)}>[^/]+)`;
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('/')}$`),
}));

export function matchRoute(method: string, path: string) {
  const verb = method === 'HEAD' ? 'GET' : method;
  for (const route of compiled) {
    if (route.method !== verb) continue;
    const match = route.pattern.exec(path);
    if (match) return { route, params: match.groups ?? {} };
  }
  return null;
}

export type Decision = { allowed: true } | { allowed: false; status: 401 | 403 | 404; error: string };

/**
 * Decides one API request. A share targets one session or one group. Group
 * guests cannot use session APIs; global snapshots are filtered by the caller.
 */
export function authorize(principal: Principal | null, remote: boolean, method: string, path: string): Decision {
  const matched = matchRoute(method, path);
  if (!matched) return { allowed: false, status: 404, error: '接口不存在' };
  const { route, params } = matched;
  if (route.access === 'public') return { allowed: true };
  if (route.access === 'local') return remote ? { allowed: false, status: 403, error: '此操作只能在运行 SessionDeck 的电脑上进行' } : { allowed: true };
  if (!principal) return { allowed: false, status: 401, error: '请先登录' };
  if (principal.kind === 'owner') return { allowed: true };
  if (route.access === 'owner') return { allowed: false, status: 403, error: '分享链接无权执行此操作' };
  if (route.access === 'write' && principal.mode === 'read') return { allowed: false, status: 403, error: '这是只读分享' };
  if (principal.mode === 'read' && params.id === principal.sessionId && !principal.groupId && path.includes('/workspace/')) return { allowed: false, status: 403, error: '这是只读分享' };
  if (principal.mode !== 'full' && (/\/terminal\/image$/.test(path) || /\/input$/.test(path) && method === 'POST')) return { allowed: false, status: 403, error: '仅全部权限可以使用原生终端' };
  if (principal.groupId) {
    const groupRoute = path.startsWith('/api/groups/');
    const globalRead = ['/api/config', '/api/state', '/api/events'].includes(path);
    if (!globalRead && (!groupRoute || params.id !== principal.groupId)) return { allowed: false, status: 404, error: '项目不存在' };
    return { allowed: true };
  }
  if (path.startsWith('/api/groups/')) return { allowed: false, status: 404, error: '项目不存在' };
  // Session-bound routes must target the shared session; the rest are filtered.
  if (params.id !== undefined && params.id !== principal.sessionId) return { allowed: false, status: 404, error: '会话不存在' };
  return { allowed: true };
}
