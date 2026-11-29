import { useEffect, useMemo, useState } from 'react';
import { Code2, Columns2, Eye, FileDiff, LoaderCircle, MessageSquarePlus, RefreshCw, Rows3, X } from 'lucide-react';
import { t } from '../shared/i18n';
import { composeReviewMessage, newNote, readNotes, reviewTargets, writeNotes, type DiffNote } from './diff-notes';
import { useReviewHost } from './ReviewContext';
import type { LineRef } from './DiffView';
import { api } from './api';
import Markdown from './Markdown';
import DiffView, { DiffStats, type DiffMode } from './DiffView';
import { readLocalPreference, writeLocalPreference } from './ui';
import { workspaceBase, EntryIcon, htmlPath, markdownPath, mediaKind, workspaceRawUrl, type DiffResult, type FileResult, type HtmlMode, type Preview } from './workspace-files';

export function WorkspacePreviewContent({ preview, sessionId, root, groupId, selectedPath, loading, clearPreview, setPreview }: {
  preview: Preview | null; sessionId: string; root?: string; groupId?: string; selectedPath: string; loading: boolean;
  clearPreview: () => void; setPreview: (update: (current: Preview | null) => Preview | null) => void;
}) {
  const [diffMode, setDiffMode] = useState<DiffMode>(() => readLocalPreference('sessiondeck.diff-mode') === 'inline' ? 'inline' : 'split');
  const file = preview?.kind === 'file' ? preview.result : null;
  const html = preview?.kind === 'html' ? preview : null;
  const media = preview?.kind === 'media' ? preview : null;
  const diff = preview?.kind === 'diff' ? preview.result : null;
  const previewReady = !!preview;
  const chooseDiffMode = (mode: DiffMode) => { setDiffMode(mode); writeLocalPreference('sessiondeck.diff-mode', mode); };
  const setHtmlMode = (mode: HtmlMode) => setPreview(current => current?.kind === 'html' ? { ...current, mode } : current);
  const refreshHtml = () => setPreview(current => current?.kind === 'html' ? { ...current, generation: current.generation + 1 } : current);
  const rawUrl = (path: string) => workspaceRawUrl(sessionId, path, root, groupId);
  const review = useDiffReview(sessionId, root, diff?.path ?? '');
  return <>
      {file && <section className="workspace-preview"><header><EntryIcon entry={{ name: file.path, path: file.path, kind: 'file' }} /><strong title={file.path}><bdi>{file.path}</bdi></strong><button className="icon-button" aria-label="关闭文件预览" onClick={clearPreview}><X size={14} /></button></header>{file.binary ? <p className="workspace-note">二进制文件不支持预览。</p> : markdownPath(file.path) ? <Markdown text={file.content} /> : <pre>{file.content}</pre>}{file.truncated && <p className="workspace-note">文件过大，预览已截断。</p>}</section>}
      {html && <section className="workspace-preview workspace-html-preview"><header><EntryIcon entry={{ name: html.result.path, path: html.result.path, kind: 'file' }} /><strong title={html.result.path}><bdi>{html.result.path}</bdi></strong><div className="diff-mode-switch" role="group" aria-label="网页显示方式"><button className="icon-button" aria-label="预览网页" title="预览" aria-pressed={html.mode === 'preview'} onClick={() => setHtmlMode('preview')}><Eye size={14} /></button><button className="icon-button" aria-label="查看源码" title="源码" aria-pressed={html.mode === 'source'} onClick={() => setHtmlMode('source')}><Code2 size={14} /></button></div>{html.mode === 'preview' && <button className="icon-button" aria-label="刷新网页预览" title="刷新预览" onClick={refreshHtml}><RefreshCw size={14} /></button>}<button className="icon-button" aria-label="关闭文件预览" onClick={clearPreview}><X size={14} /></button></header>{html.mode === 'preview' ? <iframe key={html.generation} className="workspace-html-frame" title={`预览 ${html.result.path}`} src={rawUrl(html.result.path)} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" /> : <pre>{html.result.content}</pre>}{html.result.truncated && html.mode === 'source' && <p className="workspace-note">文件过大，预览已截断。</p>}</section>}
      {media && <section className="workspace-preview workspace-media-preview"><header><EntryIcon entry={{ name: media.path, path: media.path, kind: 'file' }} /><strong title={media.path}><bdi>{media.path}</bdi></strong><button className="icon-button" aria-label="关闭文件预览" onClick={clearPreview}><X size={14} /></button></header><div className="workspace-media-stage">{media.media === 'image' ? <img src={rawUrl(media.path)} alt={media.path} /> : media.media === 'video' ? <video src={rawUrl(media.path)} controls playsInline preload="metadata" /> : <audio src={rawUrl(media.path)} controls preload="metadata" />}</div></section>}
      {diff && <section className="workspace-preview workspace-diff"><header><FileDiff size={14} className="workspace-entry-icon" /><strong title={diff.path}><bdi>{diff.path}</bdi></strong>{diff.available && diff.diff && <DiffStats diff={diff.diff} />}<div className="diff-mode-switch" role="group" aria-label="差异显示方式"><button className="icon-button" aria-label="并排显示" title="并排显示" aria-pressed={diffMode === 'split'} onClick={() => chooseDiffMode('split')}><Columns2 size={14} /></button><button className="icon-button" aria-label="内联显示" title="内联显示" aria-pressed={diffMode === 'inline'} onClick={() => chooseDiffMode('inline')}><Rows3 size={14} /></button></div><button className="icon-button" aria-label="关闭 diff 预览" onClick={clearPreview}><X size={14} /></button></header>{!diff.available ? <p className="workspace-note">Git diff 不可用。</p> : !diff.diff ? <p className="workspace-note">此文件没有可显示的文本差异。</p> : <DiffView diff={diff.diff} mode={diffMode} annotate={review.annotate} />}{diff.truncated && <p className="workspace-note">差异过大，预览已截断。</p>}{review.bar}</section>}
      {!previewReady && loading && <div className="workspace-preview workspace-preview-empty"><LoaderCircle size={18} className="spin" /><p>正在打开 {selectedPath}</p></div>}
  </>;
}

/** Line notes for the diffs of one workspace, kept in this tab until sent.
 * Sending goes through the project task channel when the target belongs to a
 * project (so the review is on record and reaches any backend); otherwise the
 * message is copied for pasting, which is the only path every session has. */
function useDiffReview(sessionId: string, root: string | undefined, path: string) {
  const host = useReviewHost();
  const scope = `${sessionId}:${root ?? ''}`;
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
  const annotate = useMemo(() => !path ? undefined : {
    notes: notes.filter(note => note.path === path),
    save: (ref: LineRef, text: string, id?: string) => update(id ? notes.map(note => note.id === id ? { ...note, text: text.trim().slice(0, 2000) } : note) : [...notes, newNote({ path, side: ref.side, line: ref.line, code: ref.code, text })]),
    remove: (id: string) => update(notes.filter(note => note.id !== id)),
  }, [notes, path]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!notes.length || !host) return { annotate, bar: null };
  const self = host.sessions.find(item => item.id === sessionId);
  const targets = reviewTargets(host.sessions, root ?? self?.cwd ?? '', self?.groupId);
  const chosen = targets.find(item => item.id === target) ?? targets[0];
  const send = async () => {
    if (!chosen) return;
    const text = composeReviewMessage(notes, t('review.intro'));
    setSending(true);
    try {
      if (chosen.groupId) {
        await api(`/groups/${encodeURIComponent(chosen.groupId)}/messages`, { text, kind: 'task', recipientIds: [chosen.id], deliverNow: true });
        host.notify(t('review.sent', { count: notes.length, name: chosen.title }));
      } else {
        await navigator.clipboard.writeText(text);
        host.notify(t('review.copied', { count: notes.length, name: chosen.title }));
      }
      update([]);
      host.openSession(chosen);
    } catch (cause) { host.notify(cause instanceof Error ? cause.message : String(cause)); }
    finally { setSending(false); }
  };
  const others = notes.filter(note => note.path !== path).length;
  const bar = <div className="review-bar" role="region" aria-label={t('review.count', { count: notes.length })}>
    <MessageSquarePlus size={14} aria-hidden="true" /><strong>{t('review.count', { count: notes.length })}</strong>
    {others > 0 && <small>{t('review.otherFiles', { count: others })}</small>}
    <span className="spacer" />
    {targets.length ? <>
      <label>{t('review.sendTo')}<select aria-label={t('review.sendTo')} value={chosen?.id ?? ''} onChange={event => setTarget(event.target.value)}>{targets.map(item => <option key={item.id} value={item.id}>{item.title}{item.groupId ? '' : t('review.viaClipboard')}</option>)}</select></label>
      <button className="button small-button" disabled={sending} onClick={() => void send()}>{t('review.send')}</button>
    </> : <small>{t('review.noTarget')}</small>}
    <button className="text-button" onClick={() => update([])}>{t('review.clear')}</button>
  </div>;
  return { annotate, bar };
}

export default function WorkspaceFilePreview({ sessionId, root, groupId, path, kind, close, compact }: { compact?: boolean; sessionId: string; root?: string; groupId?: string; path: string; kind: 'file' | 'diff'; close: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    setLoading(true); setError(''); setPreview(null);
    const base = workspaceBase(sessionId, root, groupId);
    const media = kind === 'file' ? mediaKind(path) : null;
    if (media) { setPreview({ kind: 'media', path, media }); setLoading(false); return; }
    const load = async () => {
      try {
        if (kind === 'diff') {
          const result = await api<DiffResult>(`${base}/git/diff?path=${encodeURIComponent(path)}`);
          if (live) setPreview({ kind: 'diff', result: { ...result, path: result.path || path } });
        } else {
          const result = await api<FileResult>(`${base}/file?path=${encodeURIComponent(path)}`);
          if (live) setPreview(htmlPath(path) && !result.binary ? { kind: 'html', result, mode: 'preview', generation: 0 } : { kind: 'file', result });
        }
      } catch (cause) { if (live) setError(cause instanceof Error ? cause.message : '无法读取文件'); }
      finally { if (live) setLoading(false); }
    };
    void load();
    return () => { live = false; };
  }, [sessionId, root, path, kind, attempt]);
  return <div className="workspace-file-tab">
    {!compact && <div className="preview-file-actions"><span title={path}><bdi>{path}</bdi></span><button className="icon-button" aria-label="重新读取文件" title="重新读取文件" onClick={() => setAttempt(value => value + 1)}><RefreshCw size={14} /></button></div>}
    {error && <div className="workspace-error" role="alert">{error}<button className="text-button" onClick={() => setAttempt(value => value + 1)}>重试</button></div>}
    <WorkspacePreviewContent preview={preview} sessionId={sessionId} root={root} groupId={groupId} selectedPath={path} loading={loading} clearPreview={close} setPreview={setPreview} />
  </div>;
}
