import { relative, isAbsolute, sep } from 'node:path';
import type { MemberWorktree } from '../shared/types.ts';
import { branchSlug } from './worktrees.ts';

/**
 * Orca-style worktrees: a worktree is a named unit of work under a project,
 * and several sessions may work inside the same one. These helpers decide the
 * branch name for a new worktree and whether a chosen directory is inside a
 * sibling's worktree (in which case the new session joins it).
 */

/** `dili/<project>/<name>`; a taken name gets -2, -3 … The member-derived
 * fallback keeps a short id so two sessions with the same title never collide. */
export function worktreeBranch(project: string, name: string | undefined, member: string, id: string, taken: Iterable<string>): string {
  const prefix = `dili/${branchSlug(project)}/`;
  if (!name?.trim()) return `${prefix}${branchSlug(member)}-${id.slice(0, 6)}`;
  const base = `${prefix}${branchSlug(name)}`;
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) { const candidate = `${base}-${n}`; if (!used.has(candidate)) return candidate; }
}

/** The sibling worktree a directory belongs to, if any. */
export function worktreeContaining(cwd: string, siblings: { worktree?: MemberWorktree }[]): MemberWorktree | undefined {
  for (const sibling of siblings) {
    const root = sibling.worktree?.path;
    if (!root) continue;
    const rel = relative(root, cwd);
    if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && !rel.startsWith(`..${sep}`))) return sibling.worktree;
  }
  return undefined;
}

/** The label a worktree shows in the tree: its name without the project prefix. */
export function worktreeLabel(branch: string): string {
  const parts = branch.split('/');
  return parts.length >= 3 && parts[0] === 'dili' ? parts.slice(2).join('/') : branch;
}
