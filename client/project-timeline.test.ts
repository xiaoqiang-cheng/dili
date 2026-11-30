import test from 'node:test';
import assert from 'node:assert/strict';
import type { Delivery, GroupMessage } from '../shared/types.ts';
import { buildProjectTimeline, cardState, type TaskRun } from './project-timeline.ts';

let n = 0;
const message = (patch: Partial<GroupMessage> & Pick<GroupMessage, 'kind' | 'text'>): GroupMessage => ({
  id: `m${++n}`, groupId: 'g', senderId: null, senderName: '你', recipientIds: [], createdAt: '2026-11-30T00:00:00.000Z', ...patch,
});
const delivery = (patch: Partial<Delivery> & Pick<Delivery, 'messageId' | 'sessionId'>): Omit<Delivery, 'text'> => ({
  id: `d${patch.messageId}:${patch.sessionId}`, status: 'sent', createdAt: '2026-11-30T00:00:00.000Z', sentAt: null, ...patch,
});

test('user notes and bot answers stay in the chat; task replies fold into one card', () => {
  const asked = message({ kind: 'note', text: '做登录页' });
  const bot = message({ kind: 'reply', agent: 'coordinator', senderName: '嘀哩', text: '我理解为…已派给前端。' });
  const task = message({ kind: 'task', agent: 'coordinator', senderName: '嘀哩', recipientIds: ['s1'], text: '实现登录页' });
  const reply = message({ kind: 'reply', senderId: 's1', senderName: '前端', text: '登录页完成' });
  const entries = buildProjectTimeline([asked, bot, task, reply], [delivery({ messageId: task.id, sessionId: 's1', replyMessageId: reply.id })]);

  assert.deepEqual(entries.map(entry => entry.kind), ['message', 'message', 'task']);
  const card = entries[2]!.kind === 'task' ? entries[2]!.card : null;
  assert.equal(card?.runs.length, 1);
  assert.equal(card?.runs[0]?.reply?.text, '登录页完成');
  assert.equal(card?.state, 'replied');
  assert.equal(card?.replied, 1);
  assert.equal(card?.total, 1);
});

test('a reply that no delivery points at is kept as a chat message', () => {
  const briefing = message({ kind: 'reply', senderId: 's1', senderName: '前端', text: '我已加入项目', briefing: true });
  const result = message({ kind: 'result', senderId: 's1', senderName: '前端', text: '结论' });
  assert.deepEqual(buildProjectTimeline([briefing, result], []).map(entry => entry.kind), ['message', 'result']);
});

test('card state reports the most urgent run: uncertain > failed > replied', () => {
  const run = (state: TaskRun['state']): TaskRun => ({ delivery: delivery({ messageId: 'm', sessionId: state }), state });
  assert.equal(cardState([run('replied'), run('working')]), 'working');
  assert.equal(cardState([run('replied'), run('failed')]), 'failed');
  assert.equal(cardState([run('failed'), run('uncertain')]), 'uncertain');
  assert.equal(cardState([run('queued'), run('replied')]), 'queued');
  assert.equal(cardState([run('cancelled')]), 'cancelled');
});

test('cancelled deliveries do not count toward the card total', () => {
  const task = message({ kind: 'task', agent: 'coordinator', text: '做两件' });
  const reply = message({ kind: 'reply', senderId: 's1', senderName: 'A', text: '完成' });
  const entries = buildProjectTimeline([task, reply], [
    delivery({ messageId: task.id, sessionId: 's1', replyMessageId: reply.id }),
    delivery({ messageId: task.id, sessionId: 's2', status: 'cancelled' }),
  ]);
  const card = entries[0]!.kind === 'task' ? entries[0]!.card : null;
  assert.deepEqual([card?.total, card?.replied, card?.state], [1, 1, 'replied']);
});

test('unknown and pending deliveries keep their own state', () => {
  const task = message({ kind: 'task', agent: 'coordinator', text: 'x' });
  const entries = buildProjectTimeline([task], [
    delivery({ messageId: task.id, sessionId: 's1', status: 'unknown' }),
    delivery({ messageId: task.id, sessionId: 's2', status: 'pending' }),
  ]);
  const card = entries[0]!.kind === 'task' ? entries[0]!.card : null;
  assert.deepEqual(card?.runs.map(run => run.state), ['uncertain', 'queued']);
  assert.equal(card?.state, 'uncertain');
});
