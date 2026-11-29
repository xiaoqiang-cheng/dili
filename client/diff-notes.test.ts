import test from 'node:test';
import assert from 'node:assert/strict';
import type { Session } from '../shared/types.ts';
import { anchorNotes, composeReviewMessage, openNotes, resolveNotes, resolvedNotes, reviewTargets, type DiffNote } from './diff-notes.ts';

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

test('notes follow their line text when the diff shifts, and say so when it is gone', () => {
  const lines = [{ side: 'new' as const, line: 1, code: 'import x' }, { side: 'new' as const, line: 2, code: 'added' }, { side: 'new' as const, line: 3, code: 'const a = 1' }, { side: 'old' as const, line: 3, code: 'const a = 1' }];
  const [same, shifted, lost, blank] = anchorNotes([note('f', 1, 't', 'new', 'import x'), note('f', 2, 't', 'new', 'const a = 1'), note('f', 2, 't', 'new', 'vanished'), note('f', 9, 't', 'new', '   ')], lines);
  assert.equal(same.moved, undefined); assert.equal(same.line, 1);
  assert.deepEqual([shifted.line, shifted.moved], [3, 1]);
  assert.deepEqual([lost.line, lost.moved], [2, null]);
  assert.equal(blank.moved, null, 'a blank line is never re-anchored by text');
  assert.equal(anchorNotes([note('f', 1, 't', 'old', 'const a = 1')], lines)[0].line, 3, 'sides are matched independently');
  assert.equal(anchorNotes([note('f', 100, 't', 'new', 'import x')], lines)[0].moved, null, 'outside the window it stays put');
});

test('sending resolves notes instead of deleting them; only open notes count', () => {
  const notes = [note('a', 1, 'x'), { ...note('a', 2, 'y'), resolvedAt: '2026-01-01' }];
  assert.deepEqual(openNotes(notes).map(item => item.line), [1]);
  assert.deepEqual(resolvedNotes(notes).map(item => item.line), [2]);
  const resolved = resolveNotes(notes, 'now');
  assert.deepEqual(resolved.map(item => item.resolvedAt), ['now', '2026-01-01']);
});
