import { mutationHeaders, test } from './fixtures';
import { expect } from '@playwright/test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppState, Group, GroupDetail, Session } from '../shared/types';

// Blueprint 2.4: notes on diff lines go back to one session as one message.
test('diff line notes survive a reload and are sent to a project session as one task', async ({ page, request }) => {
  const root = await mkdtemp(join(tmpdir(), 'dili-review-'));
  const git = (args: string[]) => promisify(execFile)('git', args, { cwd: root });
  try {
    await writeFile(join(root, 'README.md'), '# Review\n\nline two\nline three\n');
    await git(['init', '-q']); await git(['add', '.']);
    await git(['-c', 'user.name=Review test', '-c', 'user.email=review@example.invalid', 'commit', '-qm', 'Initial']);
    await writeFile(join(root, 'README.md'), '# Review\n\nline two\nline 3\nline four\n');
    const headers = await mutationHeaders(request);
    const session = await (await request.post('/api/sessions', { data: { backend: 'codex', title: '评审对象', cwd: root }, headers })).json() as Session;
    const project = await (await request.post('/api/groups', { data: { title: '评审项目', goal: '', workspace: root }, headers })).json() as Group;
    const state = await (await request.get('/api/state')).json() as AppState;
    expect(state.sessions.find(item => item.id === session.id)?.groupId).toBe(project.id);

    await page.goto('/');
    await page.getByRole('button', { name: `进入 ${session.title} 的会话`, exact: true }).click();
    await page.getByRole('button', { name: '打开资源管理器', exact: true }).click();
    const panel = page.getByRole('complementary', { name: '统一预览面板' });
    const explorer = page.getByRole('complementary', { name: '资源管理器' });
    await explorer.getByRole('button', { name: /^Git diff/ }).click();
    await explorer.getByRole('button', { name: /README\.md/ }).click();
    const diff = panel.locator('.workspace-diff');
    await expect(diff.getByRole('table', { name: '并排差异' })).toBeVisible();
    await expect(diff.locator('.review-bar')).toHaveCount(0);

    // A note on the added line, saved with the keyboard.
    const addedRow = diff.locator('tr.diff-row', { has: page.locator('td.diff-code.diff-added', { hasText: 'line 3' }) });
    await addedRow.locator('td').first().hover();
    await addedRow.getByRole('button', { name: '在这一行写批注 +4' }).click();
    const editor = diff.getByRole('textbox', { name: '在这一行写批注' });
    await editor.fill('这里应该写成英文单词 three');
    await editor.press('Control+Enter');
    await expect(diff.locator('.diff-note p')).toHaveText('这里应该写成英文单词 three');
    const bar = diff.locator('.review-bar');
    await expect(bar).toContainText('1 条批注');
    await expect(bar.getByRole('combobox', { name: '发给' })).toHaveValue(session.id);

    // Inline mode shows the same note; a second note goes on the new trailing line.
    await diff.getByRole('button', { name: '内联显示', exact: true }).click();
    await expect(diff.locator('.diff-note p')).toHaveText('这里应该写成英文单词 three');
    const lastRow = diff.locator('tr.diff-row.diff-added', { hasText: 'line four' });
    await lastRow.locator('td').first().hover();
    await lastRow.getByRole('button', { name: '在这一行写批注 +5' }).click();
    await diff.getByRole('textbox', { name: '在这一行写批注' }).fill('删掉这一行');
    await diff.getByRole('button', { name: '保存批注', exact: true }).click();
    await expect(diff.locator('.diff-note p')).toHaveCount(2);
    await expect(bar).toContainText('2 条批注');

    // Notes live in the tab: a reload keeps them, and they can still be edited.
    await page.reload();
    await expect(diff.locator('.diff-note p')).toHaveCount(2);
    await diff.locator('.diff-note', { hasText: '删掉这一行' }).getByRole('button', { name: '删除批注' }).click();
    await expect(diff.locator('.diff-note p')).toHaveCount(1);
    await expect(bar).toContainText('1 条批注');

    await page.screenshot({ path: 'artifacts/diff-review.png' });
    // Sending posts one project task to that session and clears the notes.
    const posted = page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith(`/groups/${project.id}/messages`));
    await bar.getByRole('button', { name: '发送批注', exact: true }).click();
    expect((await posted).status()).toBe(201);
    await expect(diff.locator('.review-bar')).toHaveCount(0);
    await expect(diff.locator('.diff-note')).toHaveCount(0);
    const detail = await (await request.get(`/api/groups/${project.id}`)).json() as GroupDetail;
    const task = detail.messages.find(item => item.kind === 'task');
    expect(task).toBeTruthy();
    expect(task!.text).toContain('### README.md');
    expect(task!.text).toContain('`README.md:4`');
    expect(task!.text).toContain('> line 3');
    expect(task!.text).toContain('这里应该写成英文单词 three');
    expect(task!.text).not.toContain('删掉这一行');
    expect(task!.recipientIds).toEqual([session.id]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
