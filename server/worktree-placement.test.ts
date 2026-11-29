import test from 'node:test';
import assert from 'node:assert/strict';
import { worktreeBranch, worktreeContaining, worktreeLabel } from './worktree-placement.ts';

test('a named worktree gets dili/<project>/<name>, deduplicated; unnamed ones keep a member slug and id', () => {
  assert.equal(worktreeBranch('嘀哩 工作台', 'fix login race', 'Claude', 'abcdef1234', []), 'dili/嘀哩-工作台/fix-login-race');
  assert.equal(worktreeBranch('P', 'x', 'm', 'abcdef1234', ['dili/P/x']), 'dili/P/x-2');
  assert.equal(worktreeBranch('P', 'x', 'm', 'abcdef1234', ['dili/P/x', 'dili/P/x-2']), 'dili/P/x-3');
  assert.equal(worktreeBranch('P', '  ', '实现者', 'abcdef1234', []), 'dili/P/实现者-abcdef');
  assert.equal(worktreeBranch('P', 'a/b..c', 'm', 'id', []), 'dili/P/a-b-c');
});

test('a directory inside a sibling worktree joins it; anything else does not', () => {
  const wt = { path: '/data/worktrees/1', branch: 'dili/P/x', repository: '/repo', base: 'h' };
  const siblings = [{ worktree: wt }, {}];
  assert.equal(worktreeContaining('/data/worktrees/1', siblings), wt);
  assert.equal(worktreeContaining('/data/worktrees/1/packages/app', siblings), wt);
  assert.equal(worktreeContaining('/data/worktrees/10', siblings), undefined, 'a prefix match on the name is not containment');
  assert.equal(worktreeContaining('/repo', siblings), undefined);
  assert.equal(worktreeContaining('/x', [{}]), undefined);
});

test('the tree label drops the dili/<project>/ prefix only', () => {
  assert.equal(worktreeLabel('dili/P/fix-login'), 'fix-login');
  assert.equal(worktreeLabel('dili/P/a/b'), 'a/b');
  assert.equal(worktreeLabel('feature/x'), 'feature/x');
});
