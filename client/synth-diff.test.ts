import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, editFromToolInput, looksLikeDiff, splitUnifiedDiff, unifiedDiff } from './synth-diff.ts';
import { parseUnifiedDiff } from './DiffView.tsx';

test('line diff keeps common lines and marks the rest', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nx\nc').map(op => op.kind + op.text), [' a', '-b', '+x', ' c']);
  assert.deepEqual(diffLines('', 'a').map(op => op.kind + op.text), ['-', '+a']);
});

test('the unified diff parses back with the right numbering and counts', () => {
  const before = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join('\n');
  const after = before.replace('line 5', 'line five').replace('line 11', 'line eleven');
  const text = unifiedDiff('src/a.ts', before, after);
  assert.match(text, /^diff --git a\/src\/a\.ts b\/src\/a\.ts\n--- a\/src\/a\.ts\n\+\+\+ b\/src\/a\.ts\n@@ -2,11 \+2,11 @@/);
  const parsed = parseUnifiedDiff(text);
  assert.equal(parsed.hunks.length, 1, 'two changes 6 lines apart share one hunk');
  assert.deepEqual([parsed.added, parsed.removed], [2, 2]);
  const removed = parsed.hunks[0].lines.find(line => line.kind === 'removed');
  assert.deepEqual([removed?.text, removed?.oldNo], ['line 5', 5]);
  assert.equal(unifiedDiff('x', 'same', 'same'), '');
  const far = unifiedDiff('x', 'a\n'.repeat(30) + 'b', 'A\n' + 'a\n'.repeat(29) + 'B');
  assert.equal(parseUnifiedDiff(far).hunks.length, 2, 'distant changes get their own hunks');
});

test('edits are recognised from Claude Edit / Write and Pi-style inputs; anything else is null', () => {
  assert.deepEqual(editFromToolInput('Edit', JSON.stringify({ file_path: '/p/a.ts', old_string: 'x', new_string: 'y' })), { path: '/p/a.ts', before: 'x', after: 'y' });
  assert.deepEqual(editFromToolInput('Write', JSON.stringify({ file_path: '/p/b.md', content: 'hello' })), { path: '/p/b.md', before: '', after: 'hello' });
  assert.deepEqual(editFromToolInput('edit', JSON.stringify({ path: 'c.ts', oldText: '1', newText: '2' })), { path: 'c.ts', before: '1', after: '2' });
  assert.equal(editFromToolInput('Bash', JSON.stringify({ command: 'ls' })), null);
  assert.equal(editFromToolInput('Edit', 'not json'), null);
  assert.equal(looksLikeDiff('diff --git a/x b/x\n'), true);
  assert.equal(looksLikeDiff('@@ -1,2 +1,3 @@\n a'), true);
  assert.equal(looksLikeDiff('2 files changed'), false);
});

test('a multi-file patch splits per file and keeps the hunks of each file', () => {
  const text = unifiedDiff('a.ts', 'x', 'y') + unifiedDiff('dir/b.ts', '1\n2', '1\n3');
  const files = splitUnifiedDiff(text);
  assert.deepEqual(files.map(file => file.path), ['a.ts', 'dir/b.ts']);
  assert.equal(parseUnifiedDiff(files[1].diff).hunks.length, 1);
  assert.deepEqual(splitUnifiedDiff('@@ -1 +1 @@\n-a\n+b').map(file => file.path), ['']);
});
