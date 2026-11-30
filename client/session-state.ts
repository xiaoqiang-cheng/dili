import type { Session } from '../shared/types';

/**
 * One vocabulary for a session's state across cards, the project tree, the
 * drawer and worktree rows (Orca's state indicators): working, needs-you,
 * done, failed, idle, unknown. "Needs you" always sorts first.
 *
 * waiting_input is the normal idle state after a turn, not a block: explicit
 * decisions arrive as waiting_approval (or a native question prompt), so this
 * state stays green like any other idle session.
 */
export type Glyph = 'working' | 'needs-you' | 'done' | 'failed' | 'idle' | 'unknown';

/**
 * The UI only paints four semantic tones plus the animated working state:
 * idle and done are both "ok" (the badge text distinguishes them), failed and
 * error are both "bad", needs-you is "wait", unknown is the dashed neutral.
 */
export type GlyphTone = 'working' | 'wait' | 'ok' | 'bad' | 'unknown';

export function glyphTone(glyph: Glyph): GlyphTone {
  switch (glyph) {
    case 'working': return 'working';
    case 'needs-you': return 'wait';
    case 'done': case 'idle': return 'ok';
    case 'failed': return 'bad';
    default: return 'unknown';
  }
}

export function sessionGlyph(session: Pick<Session, 'status' | 'running' | 'report'>): Glyph {
  switch (session.status) {
    case 'running': return 'working';
    case 'waiting_approval': return 'needs-you';
    case 'error': return 'failed';
    case 'waiting_input': return 'idle';
    case 'unknown': return 'unknown';
    default: return session.report?.outcome === 'succeeded' && !session.running ? 'done' : session.report?.outcome === 'failed' && !session.running ? 'failed' : 'idle';
  }
}

/** A stopped or failed session with a native identity can come back as itself. */
export function restartable(session: Pick<Session, 'running' | 'archived' | 'status' | 'nativeSessionId' | 'forkPending'>): boolean {
  return !session.running && !session.archived && !session.forkPending && !!session.nativeSessionId && (session.status === 'error' || session.status === 'stopped');
}

/** Worktree / group level: the most urgent glyph among its sessions. */
export function groupGlyph(sessions: Pick<Session, 'status' | 'running' | 'report'>[]): Glyph {
  const glyphs = sessions.map(sessionGlyph);
  for (const glyph of ['needs-you', 'failed', 'working', 'done', 'unknown'] as const) if (glyphs.includes(glyph)) return glyph;
  return 'idle';
}
