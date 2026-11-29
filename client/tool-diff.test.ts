import test from 'node:test';
import assert from 'node:assert/strict';
import { toolDiffText } from './ToolDiff.tsx';

test('tool cards show a diff for patches and Edit / Write calls, and nothing for other tools', () => {
  const patch = 'diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\n';
  assert.equal(toolDiffText('文件修改', 'x.ts', patch), patch, 'a Codex file change carries the patch in output');
  assert.equal(toolDiffText('apply_patch', patch, ''), patch, 'a patch in the input counts too');
  assert.match(toolDiffText('Edit', JSON.stringify({ file_path: '/p/a.ts', old_string: 'a', new_string: 'b' }), '') ?? '', /^diff --git a\/\/p\/a\.ts/);
  assert.equal(toolDiffText('Edit', JSON.stringify({ file_path: '/p/a.ts', old_string: 'same', new_string: 'same' }), ''), null, 'an edit that changes nothing has no diff');
  assert.equal(toolDiffText('Bash', JSON.stringify({ command: 'git diff' }), '2 files changed'), null);
  assert.equal(toolDiffText('Read', '', 'diff --git is mentioned in prose but not at line start'), null);
});
