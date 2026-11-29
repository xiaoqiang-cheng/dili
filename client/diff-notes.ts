import type { Session } from '../shared/types';

/** A review note pinned to one line of a file's diff. `side` says which
 * numbering `line` uses: the old file (a removed line) or the new one. */
export interface DiffNote { id: string; path: string; side: 'old' | 'new'; line: number; code: string; text: string; createdAt: string;
  /** Set when the note went out in a review message; resolved notes stay, folded, until cleared. */
  resolvedAt?: string }
export const openNotes = (notes: DiffNote[]) => notes.filter(note => !note.resolvedAt);
export const resolvedNotes = (notes: DiffNote[]) => notes.filter(note => !!note.resolvedAt);
export const resolveNotes = (notes: DiffNote[], at = new Date().toISOString()) => notes.map(note => note.resolvedAt ? note : { ...note, resolvedAt: at });

/** Notes follow their line: when the diff changed and the remembered line text
 * no longer sits at `line`, the nearest line with the same text (within a
 * window) becomes the new anchor. A note whose text is gone stays where it was,
 * flagged `moved: null` so the UI can say so. */
export function anchorNotes<T extends { side: 'old' | 'new'; line: number; code: string }>(notes: T[], lines: { side: 'old' | 'new'; line: number; code: string }[], window = 40): (T & { moved?: number | null })[] {
  const byKey = new Map(lines.map(entry => [`${entry.side}:${entry.line}`, entry.code]));
  const bySide = { old: lines.filter(entry => entry.side === 'old'), new: lines.filter(entry => entry.side === 'new') };
  return notes.map(note => {
    if (byKey.get(`${note.side}:${note.line}`) === note.code) return note;
    if (!note.code.trim()) return { ...note, moved: null };
    const candidates = bySide[note.side].filter(entry => entry.code === note.code && Math.abs(entry.line - note.line) <= window).sort((a, b) => Math.abs(a.line - note.line) - Math.abs(b.line - note.line));
    return candidates.length ? { ...note, line: candidates[0].line, moved: candidates[0].line - note.line } : { ...note, moved: null };
  });
}

const KEY = (scope: string) => `dili.diff-notes.${scope}`;
const MAX_NOTES = 50, MAX_TEXT = 2000;

/** Notes live in this browser, per workspace, until they are sent or deleted. */
export function readNotes(scope: string): DiffNote[] {
  try {
    const value = JSON.parse(sessionStorage.getItem(KEY(scope)) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is DiffNote => !!item && typeof item.id === 'string' && typeof item.path === 'string' && (item.side === 'old' || item.side === 'new') && Number.isInteger(item.line) && typeof item.text === 'string').slice(0, MAX_NOTES) : [];
  } catch { return []; }
}
export function writeNotes(scope: string, notes: DiffNote[]): boolean {
  try {
    if (notes.length) sessionStorage.setItem(KEY(scope), JSON.stringify(notes.slice(0, MAX_NOTES))); else sessionStorage.removeItem(KEY(scope));
    window.dispatchEvent(new CustomEvent('dili:diff-notes', { detail: { scope } }));
    return true;
  } catch { return false; }
}

export function newNote(input: Omit<DiffNote, 'id' | 'createdAt' | 'text'> & { text: string }): DiffNote {
  return { ...input, text: input.text.trim().slice(0, MAX_TEXT), id: Math.random().toString(36).slice(2, 10), createdAt: new Date().toISOString() };
}

/** One message carrying every note, grouped by file and ordered by line, so
 * the agent gets a single coherent review pass instead of one nudge per line. */
export function composeReviewMessage(notes: DiffNote[], intro = ''): string {
  const byFile = new Map<string, DiffNote[]>();
  for (const note of notes) byFile.set(note.path, [...(byFile.get(note.path) ?? []), note]);
  const sections = [...byFile].map(([path, items]) => {
    const lines = [...items].sort((a, b) => a.line - b.line || a.side.localeCompare(b.side)).map(note =>
      `- \`${path}:${note.line}\`${note.side === 'old' ? '（改动前的行）' : ''}\n  > ${note.code.trim() || '（空行）'}\n  ${note.text.replace(/\n/g, '\n  ')}`);
    return `### ${path}\n${lines.join('\n')}`;
  });
  return [
    intro.trim() || '请按下面的批注修改。每条批注对应当前 diff 里的一行（文件:行号），引用的是那一行的内容；改完后说明每条分别怎么处理的。',
    ...sections,
  ].join('\n\n');
}

/** Sessions that can receive the batch: live ones in the same directory first,
 * then the rest of the project, then everything else that is running. */
export function reviewTargets(sessions: Session[], cwd: string, groupId?: string | null): Session[] {
  const normalize = (path: string) => path.replace(/[\\/]+$/, '');
  const live = sessions.filter(item => !item.archived);
  const rank = (item: Session) => normalize(item.cwd) === normalize(cwd) ? 0 : groupId && item.groupId === groupId ? 1 : item.running ? 2 : 3;
  return live.filter(item => rank(item) < 3).sort((a, b) => rank(a) - rank(b) || b.lastActivity.localeCompare(a.lastActivity));
}
