/**
 * A unified diff built in the browser from before/after text, for tool calls
 * that carry the edit itself rather than a patch (Claude's Edit / Write, Pi's
 * edit tools). Line-level LCS, bounded so a huge file never freezes the page.
 */
const MAX_LINES = 4000;

function lcsTable(a: string[], b: string[]): Uint16Array[] {
  const table = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  return table;
}

export type Op = { kind: ' ' | '-' | '+'; text: string };

/** Edit script between two texts; falls back to "replace everything" past the size bound. */
export function diffLines(before: string, after: string): Op[] {
  const a = before.split('\n'), b = after.split('\n');
  if (a.length > MAX_LINES || b.length > MAX_LINES || a.length * b.length > 4_000_000) return [...a.map(text => ({ kind: '-' as const, text })), ...b.map(text => ({ kind: '+' as const, text }))];
  const table = lcsTable(a, b);
  const ops: Op[] = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { ops.push({ kind: ' ', text: a[i] }); i++; j++; }
    else if (i < a.length && (j >= b.length || table[i + 1][j] >= table[i][j + 1])) ops.push({ kind: '-', text: a[i++] });
    else ops.push({ kind: '+', text: b[j++] });
  }
  return ops;
}

/** `git diff`-shaped text with one hunk per change cluster and `context` lines around it. */
export function unifiedDiff(path: string, before: string, after: string, context = 3): string {
  if (before === after) return '';
  const ops = diffLines(before, after);
  const hunks: string[] = [];
  let index = 0;
  while (index < ops.length) {
    if (ops[index].kind === ' ') { index++; continue; }
    const start = Math.max(0, index - context);
    let end = index;
    // Extend through further changes separated by at most 2*context equal lines.
    for (let cursor = index; cursor < ops.length; cursor++) {
      if (ops[cursor].kind !== ' ') end = cursor + 1;
      else if (cursor - end >= context * 2) break;
    }
    end = Math.min(ops.length, end + context);
    let oldNo = 1, newNo = 1;
    for (let k = 0; k < start; k++) { if (ops[k].kind !== '+') oldNo++; if (ops[k].kind !== '-') newNo++; }
    const slice = ops.slice(start, end);
    const oldCount = slice.filter(op => op.kind !== '+').length, newCount = slice.filter(op => op.kind !== '-').length;
    hunks.push(`@@ -${oldNo},${oldCount} +${newNo},${newCount} @@\n${slice.map(op => op.kind + op.text).join('\n')}`);
    index = end;
  }
  return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n${hunks.join('\n')}\n`;
}

/** Pulls a before/after pair out of a tool call's JSON input, when it has one. */
export function editFromToolInput(title: string, text: string): { path: string; before: string; after: string } | null {
  let input: Record<string, unknown>;
  try { input = JSON.parse(text) as Record<string, unknown>; } catch { return null; }
  if (!input || typeof input !== 'object') return null;
  const path = typeof input.file_path === 'string' ? input.file_path : typeof input.path === 'string' ? input.path : '';
  if (!path) return null;
  if (/^(Edit|MultiEdit|str_replace_based_edit_tool|str_replace_editor|edit)$/i.test(title) && typeof input.old_string === 'string' && typeof input.new_string === 'string') return { path, before: input.old_string, after: input.new_string };
  if (/^(Edit|edit)$/i.test(title) && typeof input.oldText === 'string' && typeof input.newText === 'string') return { path, before: input.oldText, after: input.newText };
  if (/^(Write|write|create)$/i.test(title) && typeof input.content === 'string') return { path, before: '', after: input.content };
  return null;
}

/** Does this text already look like a unified diff? */
export const looksLikeDiff = (text: string) => /^diff --git a\/\S+ b\/\S+|^--- a\/\S+\n\+\+\+ b\/\S+|^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/m.test(text);

/** One entry per file in a multi-file unified diff; a header-less patch is one unnamed file. */
export function splitUnifiedDiff(text: string): { path: string; diff: string }[] {
  const parts = text.split(/^(?=diff --git )/m).filter(part => part.trim());
  return parts.map(part => {
    const header = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part) ?? /^\+\+\+ b\/(.+)$/m.exec(part);
    return { path: header ? header[header.length - 1].trim() : '', diff: part };
  });
}
