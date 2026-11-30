import { mutationHeaders, test } from './fixtures';
import { expect, type APIRequestContext } from '@playwright/test';
import type { AppState, Group, Session } from '../shared/types';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

async function seedTopic(request: APIRequestContext, title: string) {
  const headers = await mutationHeaders(request);
  const state = await (await request.get('/api/state')).json() as AppState;
  // A real directory of its own: the project adopts loose sessions under it, and the
  // demo contacts all share defaultCwd, so the project must not point there.
  const workspace = mkdtempSync(join(tmpdir(), 'dili-project-'));
  const topic = await (await request.post('/api/groups', { data: { kind: 'topic', title, goal: '原帖：要讨论的事', workspace }, headers })).json() as Group;
  expect(topic.id, 'the project was created').toBeTruthy();
  const source = state.sessions.find(session => session.nativeSessionId && !session.archived)!;
  expect(source, 'a demo contact to fork').toBeTruthy();
  const response = await request.post(`/api/sessions/${source.id}/fork`, { data: { title: `${title} 参与者`, groupId: topic.id, placement: 'directory', briefing: 'none' }, headers });
  expect(response.ok(), 'fork a demo contact into the topic').toBeTruthy();
  const member = await response.json() as Session;
  await request.post(`/api/groups/${topic.id}/messages`, { data: { text: '原帖：要讨论的事', kind: 'task', recipientIds: [member.id] }, headers });
  // A note naming nobody would wake 嘀哩; address the participant instead.
  await request.post(`/api/groups/${topic.id}/messages`, { data: { text: '第一条想法', kind: 'task', recipientIds: [member.id] }, headers });
  // Two shared results from one participant within five minutes merge.
  for (const text of ['参与者的结论', '紧接着补充一句']) await request.post(`/api/groups/${topic.id}/messages`, { data: { text, kind: 'result', senderId: member.id, recipientIds: [] }, headers });
  // A plain note from me: this is the one that reads as my own chat bubble.
  await request.post(`/api/groups/${topic.id}/messages`, { data: { text: '这条是我的普通消息', kind: 'note', recipientIds: [] }, headers });
  return { topic, member };
}

test('projects form a tree with their sessions, loose sessions can be assigned, and the timeline reads like a channel', async ({ page, request }) => {
  const { topic, member } = await seedTopic(request, `频道-${Date.now()}`);
  await page.goto('/#/topics');
  const channel = page.locator('.topic-channel', { hasText: topic.title });
  await expect(channel).toBeVisible();
  // The project row shows its directory and lists its sessions beneath.
  // The path is not printed in the row; it is in the tooltip.
  await expect(channel.locator('.topic-project-root')).toHaveCount(0);
  expect(await channel.locator('.topic-channel-main').getAttribute('title')).toContain(topic.workspace!);
  await expect(channel.locator('.topic-session-row', { hasText: member.title })).toBeVisible();
  // A loose session sits under 未归项目 until it is assigned to a project.
  const headers = await mutationHeaders(request);
  const loose = await (await request.post('/api/sessions', { data: { backend: 'codex', title: `散会话-${Date.now()}`, cwd: member.cwd }, headers })).json() as Session;
  const scratch = page.locator('.topic-scratch');
  await expect(scratch.locator('.topic-session-row', { hasText: loose.title })).toBeVisible();
  const looseRow = scratch.locator('.topic-session-row', { hasText: loose.title });
  await looseRow.getByRole('button', { name: '归入项目…' }).click();
  await looseRow.locator('select').selectOption(topic.id);
  await expect(channel.locator('.topic-session-row', { hasText: loose.title })).toBeVisible();
  await expect(scratch.locator('.topic-session-row', { hasText: loose.title })).toHaveCount(0);
  await channel.locator('.topic-channel-main').click();
  await expect(page).toHaveURL(new RegExp(`#/topics/${topic.id}$`));
  await expect(channel.locator('.topic-channel-main')).toHaveAttribute('aria-current', 'true');
  // Opening a member makes that member the current row; the project (bot) row
  // must not keep the highlight while a private conversation is on screen.
  const memberRow = channel.locator('.topic-session-row', { hasText: member.title });
  await memberRow.locator('button').first().click();
  await expect(page.getByRole('dialog', { name: `${member.title} 的私聊` })).toBeVisible();
  await expect(memberRow).toHaveClass(/active/);
  await expect(memberRow.locator('button').first()).toHaveAttribute('aria-current', 'true');
  await expect(channel.locator('.topic-channel-main')).not.toHaveAttribute('aria-current', 'true');
  await page.getByRole('button', { name: '关闭会话', exact: true }).click();
  await expect(channel.locator('.topic-channel-main')).toHaveAttribute('aria-current', 'true');
  const view = page.locator('.topic-channel-view');
  // The first message is an ordinary row; the description lives behind the pin button.
  await expect(view.locator('.group-message').first()).toContainText('原帖：要讨论的事');
  // Addressed tasks fold into execution cards; only my plain notes stay bubbles.
  await expect(view.locator('.group-message.bot-task')).toHaveCount(2);
  // Chat-like: my own messages sit on the right, bot replies stay on the left.
  const mine = view.locator('.group-message.mine', { hasText: '这条是我的普通消息' });
  await expect(mine).toBeVisible();
  expect(await mine.evaluate(element => getComputedStyle(element).flexDirection)).toBe('row-reverse');
  await view.getByRole('button', { name: '展开项目说明' }).click();
  await expect(view.locator('.topic-pinned-post')).toContainText('原帖：要讨论的事');
  await expect(view.locator('.topic-members')).toContainText(member.title);
  // The member column folds and stays folded.
  await view.getByRole('button', { name: '显示或隐藏会话栏' }).click();
  await expect(view.locator('.topic-members')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.topic-channel-view .topic-members')).toHaveCount(0);
  await page.locator('.topic-channel-view').getByRole('button', { name: '显示或隐藏会话栏' }).click();
  // Project sessions are also ordinary contacts.
  await page.goto('/#/contacts');
  await expect(page.locator('.session-card', { hasText: member.title })).toBeVisible();
});

test('a topic message that names nobody is answered by 嘀哩; without a model it says how to set one up', async ({ page, request }) => {
  const { topic } = await seedTopic(request, `嘀哩-${Date.now()}`);
  await page.goto(`/#/topics/${topic.id}`);
  const view = page.locator('.topic-channel-view');
  await expect(view.locator('.group-message.mine').first()).toBeVisible();
  await view.getByRole('textbox', { name: '项目消息' }).fill('嘀哩，现在进展如何？');
  await view.getByRole('textbox', { name: '项目消息' }).press('Enter');
  const answer = view.locator('.group-message.coordinator').last();
  await expect(answer).toContainText('嘀哩');
  await expect(answer).toContainText('配置 API');
  await expect(answer.locator('.coordinator-avatar')).toBeVisible();
  // It is not addressed to the participant.
  await expect(view.locator('.group-message.mine', { hasText: '嘀哩，现在进展如何？' }).locator('.message-recipients')).toHaveCount(0);
});

test('IM settings show both channels; Feishu credentials are validated locally', async ({ page }) => {
  await page.goto('/#/backends');
  const card = page.getByRole('region', { name: 'IM 接入：在微信、飞书里找嘀哩' });
  await expect(card).toContainText('微信 ClawBot');
  await expect(card).toContainText('飞书机器人');
  await expect(card).toContainText('嘀哩还没有可用的模型');
  await card.getByLabel('App ID').fill('not-an-id');
  await card.getByLabel('App Secret').fill('secret');
  await card.getByRole('button', { name: '保存并连接' }).click();
  await expect(card.getByRole('alert')).toContainText(/演示模式不连接 IM|App ID 应以 cli_ 开头/);
  await page.screenshot({ path: 'artifacts/im-settings.png', fullPage: true });
});

test('tree rows carry the session actions: move out, rename, fork, trash; the project row adds a session in its directory', async ({ page, request }) => {
  const { topic, member } = await seedTopic(request, `树操作-${Date.now()}`);
  await page.goto('/#/topics');
  const channel = page.locator('.topic-channel', { hasText: topic.title });
  const row = channel.locator('.topic-session-row', { hasText: member.title });
  await row.hover();
  await row.getByRole('button', { name: `${member.title} 的更多操作` }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: '改名' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Fork' })).toBeEnabled();
  await expect(menu.getByRole('menuitem', { name: '移入垃圾桶' })).toBeVisible();
  await menu.getByRole('menuitem', { name: '移出项目' }).click();
  const loose = page.locator('.topic-scratch .topic-session-row', { hasText: member.title });
  await expect(loose).toBeVisible();
  await expect(channel.locator('.topic-session-row', { hasText: member.title })).toHaveCount(0);
  // Loose rows have the menu too, without 移出项目.
  await loose.hover();
  await loose.getByRole('button', { name: `${member.title} 的更多操作` }).click();
  await expect(page.getByRole('menu').getByRole('menuitem', { name: '移出项目' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  // New session from the project: the dialog starts in the project's directory.
  await channel.getByRole('button', { name: '新建会话', exact: true }).last().click();
  const dialog = page.getByRole('dialog');
  // Inside a project: project directory by default, a new worktree one click away, other directory on request.
  await expect(dialog.getByRole('radio', { name: '项目目录' })).toBeChecked();
  await expect(dialog.getByRole('radio', { name: '新工作树（独立分支）' })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: '工作目录' })).toHaveCount(0);
  await dialog.getByRole('radio', { name: '其他目录' }).check();
  await expect(dialog.getByRole('textbox', { name: '工作目录' })).toHaveValue(topic.workspace!);
  await page.keyboard.press('Escape');
  // The project row can be renamed from the tree, and folds even while it is open.
  await channel.hover();
  await channel.getByRole('button', { name: '编辑项目', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '编辑项目' })).toBeVisible();
  await page.keyboard.press('Escape');
  await channel.locator('.topic-channel-main').click();
  await expect(channel).toHaveClass(/active/);
  await channel.getByLabel(`收起 ${topic.title}`).click();
  await expect(channel.locator('.topic-new-session')).toHaveCount(0);
  await channel.getByLabel(`展开 ${topic.title}`).click();
  await expect(channel.locator('.topic-new-session')).toBeVisible();
});
