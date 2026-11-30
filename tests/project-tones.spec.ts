import { mutationHeaders, test } from './fixtures';
import { expect, type APIRequestContext } from '@playwright/test';
import type { AppState, Group, Session } from '../shared/types';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A project with one session per tone, built through the real API, then frozen
 *  through /api/state so idle/done/error/failed-report/waiting can coexist. */
async function seedTones(request: APIRequestContext, title: string) {
  const headers = await mutationHeaders(request);
  const workspace = mkdtempSync(join(tmpdir(), 'dili-tones-'));
  const topic = await (await request.post('/api/groups', { data: { kind: 'topic', title, workspace }, headers })).json() as Group;
  const sessions: Session[] = [];
  for (const suffix of ['空闲', '完成', '失败', '异常', '待输入', '等你', '工作']) {
    const response = await request.post('/api/sessions', { data: { backend: 'codex', title: `${title} ${suffix}`, cwd: workspace, groupId: topic.id, placement: 'directory' }, headers });
    expect(response.ok(), `create ${suffix}`).toBeTruthy();
    sessions.push(await response.json() as Session);
  }
  const full = await (await request.get('/api/state')).json() as AppState;
  const byTitle = (suffix: string) => full.sessions.find(item => item.title === `${title} ${suffix}`)!;
  Object.assign(byTitle('空闲'), { status: 'idle', statusSource: 'process', running: false, report: undefined, unread: 0 });
  Object.assign(byTitle('完成'), { status: 'stopped', statusSource: 'process', running: false, unread: 0, report: { outcome: 'succeeded', summary: '登录页已完成', filesModified: [], followUps: [], at: new Date().toISOString() } });
  Object.assign(byTitle('失败'), { status: 'error', statusSource: 'process', running: false, unread: 0, statusDetail: '启动失败' });
  Object.assign(byTitle('异常'), { status: 'idle', statusSource: 'process', running: false, unread: 0, report: { outcome: 'failed', summary: '测试失败', filesModified: [], followUps: [], at: new Date().toISOString() } });
  Object.assign(byTitle('待输入'), { status: 'waiting_input', statusSource: 'native', running: false, unread: 0 });
  Object.assign(byTitle('等你'), { status: 'waiting_approval', statusSource: 'native', running: true, unread: 0 });
  Object.assign(byTitle('工作'), { status: 'running', statusSource: 'native', running: true, unread: 0 });
  return { topic, headers, sessions, state: full, byTitle };
}

test('status tones: idle and done are one green, error and failed report are one red, YELLOW is needs-you', async ({ page, request }) => {
  const { topic, state } = await seedTones(request, `音调-${Date.now()}`);
  await page.route('**/api/state', route => route.fulfill({ json: state }));
  await page.route('**/api/events', route => route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\n\n' }));
  await page.goto('/#/topics');
  const row = (suffix: string) => page.locator('.topic-session-row', { hasText: `${topic.title} ${suffix}` });
  const dot = (suffix: string) => row(suffix).locator('.topic-session-state');
  const color = (suffix: string) => dot(suffix).evaluate(element => getComputedStyle(element).backgroundColor);
  const channels = async (suffix: string) => (await color(suffix)).match(/\d+/g)!.map(Number);

  const idle = await color('空闲');
  const done = await color('完成');
  expect(done, 'an idle session and a finished one share the green dot').toBe(idle);
  const [ir, ig, ib] = await channels('空闲');
  expect(ig, 'the shared idle/done tone is green').toBeGreaterThan(ir);
  expect(ig).toBeGreaterThan(ib);

  const failed = await color('失败');
  const failedReport = await color('异常');
  expect(failedReport, 'a startup error and a failed report share the red dot').toBe(failed);
  const [fr, fg, fb] = await channels('失败');
  expect(fr, 'the shared failed/error tone is red').toBeGreaterThan(fg);
  expect(fr).toBeGreaterThan(fb);

  const waitingInput = await color('待输入');
  expect(waitingInput, 'a session only waiting for input is idle, so it is green').toBe(idle);

  const wait = await color('等你');
  expect(wait, 'needs-you (approval) is its own yellow tone').not.toBe(idle);
  expect(wait).not.toBe(failed);

  await expect(dot('工作')).toHaveCSS('animation-name', 'glyph-spin');

  await page.locator('.topic-channel', { hasText: topic.title }).locator('.topic-channel-main').click();
  const view = page.locator('.topic-channel-view');
  await expect(view).toBeVisible();

  // The composer is bot-only; a note from me is my bubble.
  const composer = view.getByRole('textbox', { name: '项目消息' });
  await composer.fill('先做登录页，这条应该靠右显示');
  await composer.press('Enter');
  // The events route is frozen for this test; reload so the posted note and the
  // demo bot answer come back through the normal history request.
  await page.reload();
  const mine = view.locator('.group-message.mine', { hasText: '先做登录页，这条应该靠右显示' });
  await expect(mine).toBeVisible();
  const answer = view.locator('.group-message.coordinator').last();
  await expect(answer).toBeVisible();

  // Right-aligned own message, left-aligned bot answer, with no horizontal overflow.
  await mine.scrollIntoViewIfNeeded();
  const mineBox = (await mine.boundingBox())!;
  const timelineBox = (await view.locator('.group-timeline').boundingBox())!;
  expect(mineBox.x + mineBox.width, 'my bubble ends at the right side of the timeline').toBeGreaterThan(timelineBox.x + timelineBox.width * 0.6);
  const answerBox = (await answer.boundingBox())!;
  expect(answerBox.x, 'the bot answer starts on the left').toBeLessThan(mineBox.x);
  const overflow = await mine.evaluate(element => element.scrollWidth - element.clientWidth);
  expect(overflow, 'the right bubble does not overflow horizontally').toBeLessThanOrEqual(1);
  await view.screenshot({ path: 'artifacts/project-bot-user-right.png' });

  // The status guide is the written comparison table for the four tones.
  await page.keyboard.press('?');
  const guide = page.locator('.status-guide');
  await expect(guide).toBeVisible();
  await expect(guide).toContainText('已完成');
  await expect(guide).toContainText('失败 / 异常');
  await guide.screenshot({ path: 'artifacts/status-tones.png' });
  await page.keyboard.press('Escape');

  // Cards use the same labels and the same dot colors as the tree.
  await page.goto('/#/contacts');
  const card = (suffix: string) => page.locator('.session-card', { hasText: `${topic.title} ${suffix}` });
  await expect(card('完成').locator('.status-badge')).toContainText('已完成');
  await expect(card('空闲').locator('.status-badge')).toContainText('空闲');
  const badgeColor = (suffix: string) => card(suffix).locator('.status-badge > i').evaluate(element => getComputedStyle(element).backgroundColor);
  expect(await badgeColor('完成')).toBe(await badgeColor('空闲'));
  expect(await badgeColor('异常')).toBe(await badgeColor('失败'));
});
