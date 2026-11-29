import test from 'node:test';
import assert from 'node:assert/strict';
import { briefingVersion, buildGroupTask, taskTagLine } from '../shared/group-prompt.ts';
import { GroupReplies, failureReply, replyFor } from './group-replies.ts';
import { Store } from './store.ts';
import { setTimeout as delay } from 'node:timers/promises';
import type { ConversationTranscript } from '../shared/types.ts';
import { nativeErrorText } from './codex.ts';

test('group replies reconcile late final answers after retries and an earlier progress answer', async t => {
  const store = new Store(':memory:');
  const group = store.addGroup('G', '');
  const session = store.addSession({ backend: 'codex', title: 'A', cwd: '/tmp', groupId: group.id });
  store.addMessage({ groupId: group.id, senderId: null, senderName: '用户', kind: 'task', text: '任务', recipientIds: [session.id] });
  const delivery = store.deliveries()[0];
  store.updateDelivery(delivery.id, 'sent');
  let transcript: ConversationTranscript = { messages: [], truncated: false };
  let reads = 0;
  const replies = new GroupReplies({ store, read: async () => { reads++; return transcript; }, turnOpen: () => false, onReply() {}, delays: [1], reconcileMs: 20 });
  t.after(() => { replies.close(); store.close(); });
  replies.statusChanged(session);
  const until = async (condition: () => boolean) => { for (let i = 0; i < 100; i++) { if (condition()) return; await delay(10); } assert.fail('group reply did not reconcile'); };
  await until(() => reads >= 2);
  transcript = { messages: [{ id: 'u', role: 'user', text: taskTagLine(delivery.tag!) }, { id: 'a', role: 'assistant', text: '检查中' }], truncated: false };
  await until(() => store.groupDetail(group.id).messages.some(item => item.text === '检查中'));
  transcript.messages.push({ id: 'final', role: 'assistant', text: '最终完成' });
  await until(() => store.groupDetail(group.id).messages.some(item => item.text === '最终完成'));
  assert.equal(store.groupDetail(group.id).messages.filter(item => item.senderId === session.id).length, 1);
});

test('a resumed turn cannot publish an obsolete history read', async t => {
  const store = new Store(':memory:');
  const group = store.addGroup('G', '');
  const session = store.addSession({ backend: 'codex', title: 'A', cwd: '/tmp', groupId: group.id });
  store.addMessage({ groupId: group.id, senderId: null, senderName: '用户', kind: 'task', text: '任务', recipientIds: [session.id] });
  const delivery = store.deliveries()[0]; store.updateDelivery(delivery.id, 'sent');
  let started!: () => void;
  const reading = new Promise<void>(resolve => { started = resolve; });
  let release!: (value: ConversationTranscript) => void;
  const result = new Promise<ConversationTranscript>(resolve => { release = resolve; });
  const replies = new GroupReplies({ store, read: () => { started(); return result; }, turnOpen: () => false, onReply() {}, delays: [1] });
  t.after(() => { replies.close(); store.close(); });
  replies.statusChanged(session);
  // Keep the event loop alive while the production timer is deliberately unref'ed.
  await Promise.race([reading, delay(1000).then(() => assert.fail('read not started'))]);
  store.updateSession(session.id, { status: 'running' });
  release({ messages: [{ id: 'u', role: 'user', text: taskTagLine(delivery.tag!) }, { id: 'a', role: 'assistant', text: '旧进度' }], truncated: false });
  await delay(10);
  assert.equal(store.deliveries()[0].replyMessageId, undefined);
});

test('a task carries a short header, the quoted answers and the task; the full rules only when they changed', () => {
  const group = { title: '登录协作', goal: '' };
  const short = buildGroupTask({ group, member: '审查员', task: '  审查接口  ', tag: 'T-abc123', references: [{ senderName: '实现者', text: '接口已完成' }] });
  assert.equal(short, '【项目】任务编号：T-abc123 · 项目「登录协作」\n\n## 引用的回答\n\n### 实现者 的回答\n接口已完成\n\n## 项目消息\n\n审查接口');
  const full = buildGroupTask({ group, member: '审查员', task: 't', tag: 'T-000001', includeRules: true });
  assert.match(full, /## 项目说明\n\n你是项目「登录协作」里的会话「审查员」。项目说明：见项目讨论/);
  const custom = buildGroupTask({ group: { title: 'G', goal: 'X', prompt: '自定义：{{member}} @ {{group}} / {{goal}}' }, member: 'M', task: 't', tag: 'T-000002', includeRules: true });
  assert.match(custom, /自定义：M @ G \/ X/);
  const long = buildGroupTask({ group, member: 'A', task: 't', tag: 'T-000003', references: [{ senderName: 'B', text: 'x'.repeat(9000) }] });
  assert.match(long, /内容过长已截断，完整回答见项目/);
  assert.notEqual(briefingVersion({ title: 'G', goal: 'a' }), briefingVersion({ title: 'G', goal: 'b' }));
  assert.equal(briefingVersion({ title: 'G', goal: 'a' }), briefingVersion({ title: 'G', goal: 'a' }));
});

test('reply is the task\'s final answer, matched by task number, stopping at the next user turn', () => {
  const messages = [
    { id: 'u0', role: 'user' as const, text: '私聊' }, { id: 'a0', role: 'assistant' as const, text: '私聊回复' },
    { id: 'u1', role: 'user' as const, text: `【项目】${taskTagLine('T-aaaaaa')}\n任务` },
    { id: 'a1', role: 'assistant' as const, text: '第一段' }, { id: 'a2', role: 'assistant' as const, text: '最终回答' },
    { id: 'u2', role: 'user' as const, text: '之后的私聊' }, { id: 'a3', role: 'assistant' as const, text: '不属于任务' },
  ];
  assert.deepEqual(replyFor({ messages, truncated: false }, 'T-aaaaaa'), { text: '最终回答', nativeMessageId: 'u1', closed: true }, 'Only the final answer, not interim progress');
  assert.equal(replyFor({ messages, truncated: false }, 'T-bbbbbb'), null);
  assert.equal(replyFor({ messages: messages.slice(0, 3), truncated: false }, 'T-aaaaaa'), null, 'No reply yet means retry later');
});

test('background continuation turns stay in the same task and the latest answer wins; only a human turn closes it', () => {
  const messages = [
    { id: 'u1', role: 'user' as const, text: `【项目】${taskTagLine('T-cccccc')}\n任务` },
    { id: 'a1', role: 'assistant' as const, text: '先跑测试，等待结果。' },
    { id: 'n1', role: 'user' as const, text: '<task-notification>\n<task-id>x</task-id>' },
    { id: 'a2', role: 'assistant' as const, text: '测试通过，全部完成' },
  ];
  assert.deepEqual(replyFor({ messages: messages.slice(0, 2), truncated: false }, 'T-cccccc'), { text: '先跑测试，等待结果。', nativeMessageId: 'u1', closed: false });
  assert.deepEqual(replyFor({ messages, truncated: false }, 'T-cccccc'), { text: '测试通过，全部完成', nativeMessageId: 'u1', closed: false });
  assert.equal(replyFor({ messages: [...messages.slice(0, 2), { id: 'u2', role: 'user' as const, text: '你停一下' }], truncated: false }, 'T-cccccc')!.closed, true);
});

test('only sessions in their own worktree get a workspace rule; project-directory sessions get none', () => {
  const group = { title: 'G', goal: 'x' };
  const shared = buildGroupTask({ group, member: 'A', task: 't', tag: 'T-000001', workspace: { shared: '/repo', cwd: '/repo' }, includeRules: true });
  assert.doesNotMatch(shared, /工作区：/, 'Sessions in the project directory keep their own context; no shared-workspace rule');
  const own = buildGroupTask({ group, member: 'B', task: 't', tag: 'T-000002', workspace: { shared: '/repo', cwd: '/wt/b', branch: 'dili/G/B-abc123' } });
  assert.match(own, /独立的 Git 工作树中工作（目录 \/wt\/b，分支 dili\/G\/B-abc123），从项目目录 \/repo 分出/, 'Worktree sessions are reminded every task');
  const custom = buildGroupTask({ group: { ...group, prompt: '只有自定义说明' }, member: 'B', task: 't', tag: 'T-000004', workspace: { shared: '/repo', cwd: '/wt/b', branch: 'b' }, includeRules: true });
  assert.match(custom, /只有自定义说明\n\n工作区：你在独立的 Git 工作树/, 'A custom prompt without the placeholder still gets the worktree rule');
  assert.doesNotMatch(buildGroupTask({ group, member: 'A', task: 't', tag: 'T-000005', includeRules: true }), /\{\{workspace\}\}|\n\n\n/);
});

test('failure notes carry the native reason, bounded and never empty', () => {
  assert.match(failureReply('Codex 执行错误：unexpected status 526').text, /^回复失败：Codex 执行错误：unexpected status 526\n/);
  assert.match(failureReply('  ').text, /^回复失败：原生会话报告错误/);
  assert.equal(nativeErrorText({ message: 'unexpected status 526\n  error code: 526' }), 'unexpected status 526 error code: 526');
  assert.equal(nativeErrorText('x'.repeat(400)).length, 300);
  assert.equal(nativeErrorText(undefined), '');
});
