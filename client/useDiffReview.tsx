import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { MessageSquarePlus } from 'lucide-react';
import { t } from '../shared/i18n';
import { api } from './api';
import { composeReviewMessage, newNote, openNotes, readNotes, resolveNotes, resolvedNotes, reviewTargets, writeNotes, type DiffNote } from './diff-notes';
import { useReviewHost } from './ReviewContext';
import type { DiffNoteProps, LineRef } from './DiffView';

/** Line notes for one scope (a workspace tab, or a session's chat), kept in
 * this tab. Sending goes through the project task channel when the target is
 * in a project (on record, reaches any backend); otherwise the message is
 * copied for pasting. Sent notes stay, folded as resolved, until cleared. */
export function useDiffReview(sessionId: string, scopeKey: string, path: string, defaultTarget?: string): { annotate: DiffNoteProps | undefined; bar: ReactNode; open: number } {
  const host = useReviewHost();
  const scope = `${sessionId}:${scopeKey}`;
  const [notes, setNotes] = useState<DiffNote[]>(() => readNotes(scope));
  const [target, setTarget] = useState('');
  const [sending, setSending] = useState(false);
  useEffect(() => {
    setNotes(readNotes(scope));
    const changed = (event: Event) => { if ((event as CustomEvent<{ scope: string }>).detail.scope === scope) setNotes(readNotes(scope)); };
    window.addEventListener('dili:diff-notes', changed);
    return () => window.removeEventListener('dili:diff-notes', changed);
  }, [scope]);
  const update = (next: DiffNote[]) => { setNotes(next); writeNotes(scope, next); };
  const annotate = useMemo<DiffNoteProps | undefined>(() => !path ? undefined : {
    notes: notes.filter(note => note.path === path),
    save: (ref: LineRef, text: string, id?: string) => update(id ? notes.map(note => note.id === id ? { ...note, text: text.trim().slice(0, 2000) } : note) : [...notes, newNote({ path, side: ref.side, line: ref.line, code: ref.code, text })]),
    remove: (id: string) => update(notes.filter(note => note.id !== id)),
    clearResolved: () => update(openNotes(notes)),
  }, [notes, path]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = openNotes(notes);
  if (!open.length || !host) return { annotate, bar: null, open: open.length };
  const self = host.sessions.find(item => item.id === sessionId);
  const targets = reviewTargets(host.sessions, self?.cwd ?? '', self?.groupId);
  const chosen = targets.find(item => item.id === (target || defaultTarget)) ?? targets[0];
  const send = async () => {
    if (!chosen) return;
    const text = composeReviewMessage(open, t('review.intro'));
    setSending(true);
    try {
      if (chosen.groupId) {
        await api(`/groups/${encodeURIComponent(chosen.groupId)}/messages`, { text, kind: 'task', recipientIds: [chosen.id], deliverNow: true });
        host.notify(t('review.sent', { count: open.length, name: chosen.title }));
      } else {
        await navigator.clipboard.writeText(text);
        host.notify(t('review.copied', { count: open.length, name: chosen.title }));
      }
      update(resolveNotes(notes));
      if (chosen.id !== sessionId) host.openSession(chosen);
    } catch (cause) { host.notify(cause instanceof Error ? cause.message : String(cause)); }
    finally { setSending(false); }
  };
  const others = open.filter(note => note.path !== path).length;
  const resolved = resolvedNotes(notes).length;
  const bar = <div className="review-bar" role="region" aria-label={t('review.count', { count: open.length })}>
    <MessageSquarePlus size={14} aria-hidden="true" /><strong>{t('review.count', { count: open.length })}</strong>
    {others > 0 && <small>{t('review.otherFiles', { count: others })}</small>}
    {resolved > 0 && <small>{t('review.resolvedCount', { count: resolved })}</small>}
    <span className="spacer" />
    {targets.length ? <>
      <label>{t('review.sendTo')}<select aria-label={t('review.sendTo')} value={chosen?.id ?? ''} onChange={event => setTarget(event.target.value)}>{targets.map(item => <option key={item.id} value={item.id}>{item.title}{item.groupId ? '' : t('review.viaClipboard')}</option>)}</select></label>
      <button className="button small-button" disabled={sending} onClick={() => void send()}>{t('review.send')}</button>
    </> : <small>{t('review.noTarget')}</small>}
    <button className="text-button" onClick={() => update(resolvedNotes(notes))}>{t('review.clear')}</button>
  </div>;
  return { annotate, bar, open: open.length };
}
