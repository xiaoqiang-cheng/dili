import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONTACT_RENDER_STEP, buildContacts, compareContacts, contactTier, visibleContacts, type ContactEntry } from './contact-order.ts';
import type { Session } from '../shared/types.ts';

const iso = (hoursAgo: number) => new Date(Date.UTC(2026, 9, 31, 12 - hoursAgo)).toISOString();

function session(id: string, overrides: Partial<Session> = {}): Session {
  return {
    id, backend: 'codex', title: id, cwd: `/repo/${id}`, nativeSessionId: null, groupId: null, parentId: null,
    forkPending: false, status: 'idle', statusSource: 'process', statusDetail: '', lastActivity: iso(1),
    createdAt: iso(24), updatedAt: iso(1), archived: false, pinned: false, unread: 0, running: false, origin: 'created',
    ...overrides,
  };
}

const query = (sessions: Session[], overrides: Partial<Parameters<typeof buildContacts>[0]> = {}) => ({
  sessions, mode: 'contacts' as const, backend: 'all' as const, status: 'all' as const, query: '', sort: 'input' as const, ...overrides,
});

test('tiers follow pinned, reminder, needs-you, running, rest', () => {
  const entries: ContactEntry[] = [
    { kind: 'session', id: 'idle', session: session('idle') },
    { kind: 'session', id: 'waiting', session: session('waiting', { status: 'waiting_approval', statusSource: 'native' }) },
    { kind: 'session', id: 'running', session: session('running', { status: 'running', running: true }) },
    { kind: 'session', id: 'red', session: session('red', { status: 'waiting_approval', unread: 2 }) },
    { kind: 'session', id: 'pinned', session: session('pinned', { pinned: true }) },
  ];
  assert.deepEqual(entries.map(contactTier), [4, 2, 3, 1, 0]);
  assert.deepEqual(buildContacts(query(entries.map(entry => (entry as Extract<ContactEntry, { kind: 'session' }>).session))).map(entry => entry.id), ['pinned', 'red', 'waiting', 'running', 'idle']);
  // A session only waiting for input is idle: no reminder tier, no red badge.
  assert.equal(contactTier({ kind: 'session', id: 'w', session: session('w', { status: 'waiting_input', unread: 3 }) }), 4);
  // An approval or failure without a red dot still comes before a working session.
  assert.equal(contactTier({ kind: 'session', id: 'a', session: session('a', { status: 'waiting_approval' }) }), 2);
  assert.equal(contactTier({ kind: 'session', id: 'e', session: session('e', { status: 'error' }) }), 2);
});

test('pinned entries stay first regardless of sort', () => {
  const sessions = [session('b', { pinned: true }), session('a'), session('c')].map(item => ({ ...item, lastUserInputAt: item.id === 'a' ? iso(0) : iso(5) }));
  const sorted = buildContacts(query(sessions, { sort: 'input' }));
  assert.equal(sorted[0].id, 'b');
});

test('archive mode shows only archived sessions', () => {
  const sessions = [session('live'), session('old', { archived: true })];
  assert.deepEqual(buildContacts(query(sessions)).map(entry => entry.id), ['live']);
  assert.deepEqual(buildContacts(query(sessions, { mode: 'archive' })).map(entry => entry.id), ['old']);
});

test('project sessions are ordinary contacts; attention mode shows only reminders', () => {
  const sessions = [session('member', { groupId: 'p', status: 'running', running: true }), session('red', { status: 'error', unread: 1 })];
  assert.deepEqual(buildContacts(query(sessions)).map(entry => entry.id), ['red', 'member']);
  assert.deepEqual(buildContacts(query(sessions, { mode: 'attention' })).map(entry => entry.id), ['red']);
});

test('filters by backend, status and query', () => {
  const sessions = [
    session('claude', { backend: 'claude', title: '登录实现', lastUserInput: '修复 iOS 键盘' }),
    session('codex', { backend: 'codex', title: '审查方案', cwd: '/work/review' }),
  ];
  assert.deepEqual(buildContacts(query(sessions, { backend: 'claude' })).map(entry => entry.id), ['claude']);
  assert.deepEqual(buildContacts(query(sessions, { query: 'iOS' })).map(entry => entry.id), ['claude']);
  assert.deepEqual(buildContacts(query(sessions, { query: 'Review' })).map(entry => entry.id), ['codex']);
  assert.deepEqual(buildContacts(query(sessions, { status: 'unread' })).map(entry => entry.id), []);
});

test('sort modes order by input, creation and natural name', () => {
  const sessions = [
    session('a', { title: '任务 10', createdAt: iso(5), lastUserInputAt: iso(3) }),
    session('b', { title: '任务 2', createdAt: iso(2), lastUserInputAt: iso(1) }),
    session('c', { title: '任务 1', createdAt: iso(1) }),
  ];
  assert.deepEqual(buildContacts(query(sessions, { sort: 'input' })).map(entry => entry.id), ['b', 'a', 'c']);
  assert.deepEqual(buildContacts(query(sessions, { sort: 'created' })).map(entry => entry.id), ['c', 'b', 'a']);
  assert.deepEqual(buildContacts(query(sessions, { sort: 'name' })).map(entry => entry.id), ['c', 'b', 'a']);
});

test('visibleContacts renders a bounded first page', () => {
  const entries = Array.from({ length: CONTACT_RENDER_STEP + 40 }, (_, index): ContactEntry => ({ kind: 'session', id: `s${index}`, session: session(`s${index}`) }));
  assert.equal(visibleContacts(entries, 0).length, CONTACT_RENDER_STEP);
  assert.equal(visibleContacts(entries, CONTACT_RENDER_STEP + 40).length, CONTACT_RENDER_STEP + 40);
  assert.equal(visibleContacts(entries, 10).length, CONTACT_RENDER_STEP);
});

test('compareContacts is a total order and breaks ties deterministically', () => {
  const a: ContactEntry = { kind: 'session', id: 'a', session: session('a', { title: '同名', createdAt: iso(5) }) };
  const b: ContactEntry = { kind: 'session', id: 'b', session: session('b', { title: '同名', createdAt: iso(20) }) };
  assert.equal(compareContacts(a, a, 'name'), 0);
  // Same displayed name sorts as a tie, then falls back to creation time.
  assert.equal(compareContacts(a, b, 'name'), 0);
  assert.ok(compareContacts(b, a, 'created') > 0);
  assert.equal(Math.sign(compareContacts(a, b, 'input')) + Math.sign(compareContacts(b, a, 'input')), 0);
});

