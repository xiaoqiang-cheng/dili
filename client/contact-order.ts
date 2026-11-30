import type { Backend, Session, SessionStatus } from '../shared/types';

/** Contact list ordering, extracted so the tier and sort rules are testable. */

export type ContactSort = 'input' | 'name' | 'created';
export type ContactFilterStatus = SessionStatus | 'attention' | 'unread' | 'all';
export type ListMode = 'contacts' | 'attention' | 'running' | 'archive';

export type ContactEntry = { kind: 'session'; id: string; session: Session };

export interface ContactQuery {
  sessions: Session[];
  mode: ListMode;
  backend: Backend | 'all';
  status: ContactFilterStatus;
  query: string;
  sort: ContactSort;
}

const BACKEND_LABEL: Record<Backend, string> = { claude: 'Claude Code', codex: 'Codex', dsh: 'DeepSeek Harness', pi: 'Pi' };

/** The agent is blocked on a person: waiting for an approval, or failed. A
 *  session that is only waiting for input has finished its turn and is idle. */
export const attention = (session: Session) => session.status === 'waiting_approval' || session.status === 'error';
/** Red badge: blocked on a person AND not looked at since. Opening clears it. */
export const pending = (session: Session) => attention(session) && session.unread > 0;

const timestamp = (value?: string | null) => value ? Date.parse(value) || 0 : 0;
const nameOf = (entry: ContactEntry) => entry.session.title;
const compareName = (a: ContactEntry, b: ContactEntry) => nameOf(a).localeCompare(nameOf(b), 'zh-CN', { numeric: true, sensitivity: 'base' });

/** Tiers shared by the list and the help text: pinned, then anything that
 * needs a person (unread reminders first), then active tasks, then the rest.
 * "Needs you" never sinks below "working" (Orca's rule). */
export function contactTier(entry: ContactEntry): number {
  const session = entry.session;
  return session.pinned ? 0 : pending(session) && !session.archived ? 1 : attention(session) && !session.archived ? 2 : session.status === 'running' ? 3 : 4;
}

export function compareContacts(a: ContactEntry, b: ContactEntry, sort: ContactSort): number {
  const priority = contactTier(a) - contactTier(b);
  if (priority) return priority;
  if (sort === 'name') return compareName(a, b);
  if (sort === 'input') {
    const input = (entry: ContactEntry) => timestamp(entry.session.lastUserInputAt);
    const inputOrder = input(b) - input(a);
    if (inputOrder) return inputOrder;
  }
  const created = (entry: ContactEntry) => timestamp(entry.session.createdAt);
  return created(b) - created(a) || compareName(a, b);
}

/** Every live session is a contact, whichever project it belongs to. */
function sessionVisible(session: Session, input: ContactQuery): boolean {
  const { mode, backend, status } = input;
  if (mode === 'archive' ? !session.archived : mode === 'attention' ? session.archived || !pending(session) : mode === 'running' ? session.archived || session.status !== 'running' : session.archived) return false;
  return (backend === 'all' || session.backend === backend)
    && (status === 'all' || (status === 'attention' ? attention(session) : status === 'unread' ? session.unread > 0 : session.status === status))
    && `${session.title} ${session.cwd} ${session.lastUserInput || ''} ${BACKEND_LABEL[session.backend]}`.toLowerCase().includes(input.query.trim().toLowerCase());
}

export function buildContacts(input: ContactQuery): ContactEntry[] {
  return input.sessions.filter(session => sessionVisible(session, input)).map(session => ({ kind: 'session' as const, id: session.id, session }))
    .sort((a, b) => compareContacts(a, b, input.sort));
}

/** Progressive rendering keeps a large contact list from mounting every card. */
export const CONTACT_RENDER_STEP = 120;

export function visibleContacts(entries: ContactEntry[], limit: number): ContactEntry[] {
  if (!Number.isFinite(limit) || limit <= 0) return entries.slice(0, CONTACT_RENDER_STEP);
  return entries.slice(0, Math.max(CONTACT_RENDER_STEP, Math.floor(limit)));
}
