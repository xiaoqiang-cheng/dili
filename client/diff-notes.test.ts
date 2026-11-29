import test from 'node:test';
import assert from 'node:assert/strict';
import type { Session } from '../shared/types.ts';
import { composeReviewMessage, reviewTargets, type DiffNote } from './diff-notes.ts';

const note = (path: string, line: number, text: string, side: DiffNote['side'] = 'new', code = 'x'): DiffNote => ({ id: `${path}:${line}`, path, side, line, code, text, createdAt: '' });

test('the review message groups notes by file, orders by line and quotes the line', () => {
  const text = composeReviewMessage([note('b.ts', 9, '去掉'), note('a.ts', 20, '多行\n说明'), note('a.ts', 3, '改名', 'old', 'const x = 1')]);
  assert.match(text, /^请按下面的批注修改/);
  assert.match(text, /### b\.ts\n- `b\.ts:9`\n  > x\n  去掉/);
  assert.match(text, /### a\.ts\n- `a\.ts:3`（改动前的行）\n  > const x = 1\n  改名\n- `a\.ts:20`\n  > x\n  多行\n  说明/);
  assert.ok(text.indexOf('### b.ts') < text.indexOf('### a.ts'), 'files keep the order notes were made in');
  assert.match(composeReviewMessage([note('a', 1, 't')], '  自定义开头  '), /^自定义开头\n\n### a/);
});

test('review targets prefer the diff directory, then the project, then running sessions', () => {
  const session = (id: string, over: Partial<Session>) => ({ id, cwd: '/x', archived: false, running: false, groupId: null, lastActivity: `2026-11-0${id.length}`, ...over }) as Session;
  const list = [session('old', { cwd: '/p', running: true }), session('g', { groupId: 'P', cwd: '/other' }), session('d', { cwd: '/p/' }), session('idle', { cwd: '/elsewhere' }), session('gone', { cwd: '/p', archived: true })];
  assert.deepEqual(reviewTargets(list, '/p', 'P').map(item => item.id), ['old', 'd', 'g']);
  assert.deepEqual(reviewTargets(list, '/nowhere').map(item => item.id), ['old']);
});
