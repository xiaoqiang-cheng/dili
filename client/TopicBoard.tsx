import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Archive, ArchiveRestore, ChevronDown, ChevronRight, Ellipsis, FileDiff, FolderGit2, FolderKanban, FolderMinus, GitFork, GitMerge, LoaderCircle, MessageSquare, Pencil, Pin, PinOff, Plus, Search, Trash2 } from 'lucide-react';
import type { WorktreeStatus } from '../shared/types';
import type { AppState, Backend, CoordinatorInfo, CoordinatorSource, Group, GroupMessage, Session } from '../shared/types';
import { projectCoordinator } from '../shared/coordinator-model';
import { glyphTone, groupGlyph, sessionGlyph } from './session-state';
import CoordinatorAvatar from './CoordinatorAvatar';
import { api } from './api';
import { BACKEND, BackendAvatar, STATUS } from './App';
import { relativeTime } from './format';
import DirectoryField from './DirectoryField';
import ModalShell from './Modal';
import { t } from '../shared/i18n';
import { canJoinTopic, directoryLabel, forkTitle, sessionsByWorktree, sortTopics, topicPreview } from './topics';
import './topics.css';

const FOLDED_KEY = 'dili.topics.folded';
const readFolded = () => { try { const value = JSON.parse(localStorage.getItem(FOLDED_KEY) ?? '[]'); return new Set<string>(Array.isArray(value) ? value.filter(item => typeof item === 'string') : []); } catch { return new Set<string>(); } };

/** One dot per session, the same vocabulary everywhere: working, waiting on you,
 * failed, finished with a report, otherwise quiet. */
/** The shared glyph vocabulary (see session-state.ts). */
const sessionState = (session: Session) => sessionGlyph(session);

/** The project board's sidebar: a tree of project → worktree → session, with
 * loose sessions at the bottom waiting to be assigned. Every row that is a
 * session opens that session; the project row opens the project's timeline. */
export interface SessionActions {
  createSession: (topic: Group) => void; renameSession: (session: Session) => void; forkSession: (session: Session) => void; canFork: (session: Session) => boolean;
  unassign: (session: Session) => void; archiveSession: (session: Session) => void; forkReason: (session: Session) => string;
  /** Orca-style worktrees: a named unit of work under the project that several sessions can share. */
  createWorktree: (topic: Group) => void; joinWorktree: (topic: Group, inside: Session) => void; openWorktree: (inside: Session) => void;
  mergeWorktree: (inside: Session) => void; removeWorktree: (inside: Session, count: number) => void;
}

/** The second line of a session row: what it is doing, or what you last asked. */
function sessionLine(session: Session): ReactNode {
  if (session.status !== 'idle' && session.status !== 'stopped') return <><span className={`status-badge ${STATUS[session.status].className}`}>{STATUS[session.status].label}</span>{session.statusDetail ? ` ${session.statusDetail}` : ''}</>;
  return session.lastUserInput || session.statusDetail || (session.nativeSessionId ? t('topic.sessionReady') : t('topic.sessionNew'));
}
const worktreeName = (branch: string) => { const parts = branch.split('/'); return parts.length >= 3 && parts[0] === 'dili' ? parts.slice(2).join('/') : branch; };
const PINS_KEY = 'dili.worktree-pins';
const readPins = (): Set<string> => { try { const value = JSON.parse(localStorage.getItem(PINS_KEY) ?? '[]'); return new Set(Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []); } catch { return new Set(); } };

/** The git summary of one worktree, read lazily and refreshed when its sessions change. */
function WorktreeSummary({ inside, stateKey }: { inside: Session; stateKey: string }) {
  const [status, setStatus] = useState<WorktreeStatus | null>(null);
  useEffect(() => {
    let live = true;
    api<WorktreeStatus>(`/sessions/${inside.id}/worktree`).then(value => { if (live) setStatus(value); }).catch(() => { if (live) setStatus(null); });
    return () => { live = false; };
  }, [inside.id, stateKey]);
  if (!status) return null;
  const parts = [status.merged && !status.ahead ? t('topic.worktreeMerged') : t('topic.worktreeAhead', { count: status.ahead }), ...(status.uncommitted ? [t('topic.worktreeUncommitted', { count: status.uncommitted })] : []), ...(status.behind ? [t('topic.worktreeBehind', { count: status.behind })] : [])];
  return <small className="topic-worktree-summary" title={parts.join(' · ')}>{parts.join(' · ')}</small>;
}

/** A row's "…" menu: the same actions as the session card, in the tree. */
function RowMenu({ label, icon, items }: { label: string; icon?: ReactNode; items: { label: string; icon: ReactNode; onSelect: () => void; disabled?: boolean; title?: string }[] }) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!anchor.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); anchor.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return <span className={`topic-row-menu${open ? ' open' : ''}`} ref={anchor}>
    <button className="icon-button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>{icon ?? <Ellipsis size={14} />}</button>
    {open && <div className="dropdown-menu" role="menu">{items.map(item => <button key={item.label} role="menuitem" disabled={item.disabled} title={item.title} onClick={() => { setOpen(false); item.onSelect(); }}>{item.icon}{item.label}</button>)}</div>}
  </span>;
}

export function TopicList({ topics, sessions, coordinator, activeId, activeSessionId, query, open, openSession, publish, pin, archive, edit, assign, actions }: {
  topics: Group[]; sessions: Session[]; coordinator?: CoordinatorInfo | null; activeId: string | null; activeSessionId?: string | null; query: string;
  open: (id: string) => void; openSession: (session: Session) => void; publish: () => void; pin: (topic: Group) => void; archive: (topic: Group) => void; edit: (topic: Group) => void; assign: (session: Session, topicId: string) => void;
  actions: SessionActions;
}) {
  const [folded, setFolded] = useState(readFolded);
  const [pins, setPins] = useState(readPins);
  const togglePin = (key: string) => setPins(current => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); try { localStorage.setItem(PINS_KEY, JSON.stringify([...next])); } catch { /* a convenience */ } return next; });
  // Only the row being assigned renders its project menu: a long loose list stays light.
  const [assigning, setAssigning] = useState<string | null>(null);
  const toggle = (key: string) => setFolded(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    try { localStorage.setItem(FOLDED_KEY, JSON.stringify([...next])); } catch { /* folding is a convenience */ }
    return next;
  });
  const needle = query.trim().toLowerCase();
  const matches = (text: string) => text.toLowerCase().includes(needle);
  // Archived projects live in the 垃圾桶 view with archived sessions, not here.
  const shown = useMemo(() => sortTopics(topics.filter(topic => !topic.archived
    && (matches(`${topic.title} ${topic.workspace ?? ''} ${topic.goal}`) || sessions.some(session => session.groupId === topic.id && !session.archived && matches(`${session.title} ${session.cwd}`))))), [topics, sessions, needle]);
  const scratch = useMemo(() => sessions.filter(session => !session.groupId && !session.archived && matches(`${session.title} ${session.cwd}`)).sort((a, b) => b.lastActivity.localeCompare(a.lastActivity)), [sessions, needle]);
  const projects = useMemo(() => topics.filter(topic => !topic.archived && topic.workspace), [topics]);

  const rowMenu = (session: Session, inProject: boolean) => <RowMenu label={t('topic.rowMenu', { name: session.title })} items={[
    { label: t('topic.rename'), icon: <Pencil size={14} />, onSelect: () => actions.renameSession(session) },
    { label: t('topic.fork'), icon: <GitFork size={14} />, onSelect: () => actions.forkSession(session), disabled: !actions.canFork(session), title: actions.canFork(session) ? undefined : actions.forkReason(session) },
    ...(inProject ? [{ label: t('topic.unassign'), icon: <FolderMinus size={14} />, onSelect: () => actions.unassign(session) }] : []),
    { label: t('topic.trash'), icon: <Trash2 size={14} />, onSelect: () => actions.archiveSession(session) },
  ]} />;
  const sessionRow = (session: Session) => {
    const state = sessionState(session);
    const unread = session.unread > 0;
    const active = session.id === activeSessionId;
    return <li key={session.id} className={`topic-session-row${unread ? ' unread' : ''}${active ? ' active' : ''}`}>
      <button aria-current={active ? 'true' : undefined} onClick={() => openSession(session)} title={session.report ? `${t(session.report.outcome === 'succeeded' ? 'topic.reportDone' : 'topic.reportFailed')}：${session.report.summary.slice(0, 120)}` : t('topic.openSession', { name: session.title })}>
        <span className="topic-session-avatar"><BackendAvatar backend={session.backend} small />{unread && <b className="topic-channel-unread" aria-label={t('topic.newReplies', { count: session.unread })}>{session.unread > 99 ? '99+' : session.unread}</b>}</span>
        <span className="topic-channel-member-name">{session.title}</span>
        <time className="topic-session-time" dateTime={session.lastActivity}>{relativeTime(session.lastActivity)}</time>
        <span className="topic-session-line">{sessionLine(session)}</span>
        <i className={`topic-session-state glyph-${state} glyph-tone-${glyphTone(state)}`} aria-label={t(`glyph.${state}`)} />
      </button>{rowMenu(session, true)}
    </li>;
  };

  return <div className="topic-board">
    <div className="topic-board-head">
      <h2><FolderKanban size={16} />{t('topic.board')}</h2>
      <button className="icon-button" aria-label={t('topic.publish')} title={t('topic.publish')} onClick={publish}><Plus size={16} /></button>
    </div>
    {shown.length || scratch.length ? <nav className="topic-channels" aria-label={t('topic.list')}>
      {shown.map(topic => {
        const members = sessions.filter(session => session.groupId === topic.id && !session.archived);
        // A selected session is the current page, so the project row only reads
        // as current when no private conversation is open above it.
        const active = topic.id === activeId && !activeSessionId;
        const holdsActiveSession = !!activeSessionId && members.some(session => session.id === activeSessionId);
        // A search or the active session always shows through a folded project;
        // otherwise a project folds like any other.
        const closed = folded.has(topic.id) && !needle && !holdsActiveSession;
        const bot = projectCoordinator(topic.bot, coordinator ?? null);
        const projectGlyph = groupGlyph(members);
        const working = projectGlyph === 'working';
        const attention = projectGlyph === 'needs-you' ? 'wait' : projectGlyph === 'failed' ? 'bad' : null;
        const trees = [...sessionsByWorktree(members)].sort((a, b) => Number(!!b.branch && pins.has(`${topic.id}:${b.branch}`)) - Number(!!a.branch && pins.has(`${topic.id}:${a.branch}`)));
        return <section key={topic.id} className={`topic-channel topic-project${active ? ' active' : ''}${topic.unread ? ' unread' : ''}${topic.workspace ? '' : ' no-root'}`}>
          <button className="topic-channel-main" aria-current={active ? 'true' : undefined} title={`${topic.workspace ?? t('topic.noRoot')}\n${topicPreview(topic)}\n${bot ? `${t('coordinator.name')} · ${bot.model}` : t('coordinator.notReady')}`} onClick={() => open(topic.id)}>
            <span role="button" tabIndex={-1} className="topic-fold" aria-label={t(closed ? 'topic.expand' : 'topic.collapse', { name: topic.title })} onClick={event => { event.stopPropagation(); toggle(topic.id); }}>{closed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}</span>
            <CoordinatorAvatar coordinator={bot} small />
            <span className="topic-channel-name">{topic.title}</span>
            {!topic.workspace && <small className="topic-row-note">{t('topic.noRoot')}</small>}
            {topic.pinned && <Pin size={11} className="topic-channel-pin" aria-label={t('topic.unpin')} />}
            {working && <i className="topic-channel-working" title={t('topic.working')} aria-label={t('topic.working')} />}
            {attention && <i className={`topic-channel-waiting ${attention}`} aria-hidden="true" />}
            {!!topic.unread && <b className="topic-channel-unread" aria-label={t('topic.newReplies', { count: topic.unread })}>{topic.unread > 99 ? '99+' : topic.unread}</b>}
          </button>
          <span className="topic-channel-actions">
            {topic.workspace ? <span className="topic-project-add"><RowMenu label={t('topic.newSession')} icon={<Plus size={13} />} items={[
              { label: t('topic.newSession'), icon: <MessageSquare size={14} />, onSelect: () => actions.createSession(topic) },
              { label: t('topic.newWorktree'), icon: <FolderGit2 size={14} />, onSelect: () => actions.createWorktree(topic) },
            ]} /></span> : <button className="icon-button" aria-label={t('topic.newSession')} title={t('topic.newSession')} onClick={() => actions.createSession(topic)}><Plus size={13} /></button>}
            <button className="icon-button" aria-label={t('topic.edit')} title={t('topic.editShort')} onClick={() => edit(topic)}><Pencil size={12} /></button>
            <button className="icon-button" aria-label={t(topic.pinned ? 'topic.unpin' : 'topic.pin')} title={t(topic.pinned ? 'topic.unpin' : 'topic.pin')} onClick={() => pin(topic)}>{topic.pinned ? <PinOff size={12} /> : <Pin size={12} />}</button>
            <button className="icon-button" aria-label={t(topic.archived ? 'topic.restore' : 'topic.archive')} title={t(topic.archived ? 'topic.restore' : 'topic.archive')} onClick={() => archive(topic)}>{topic.archived ? <ArchiveRestore size={12} /> : <Archive size={12} />}</button>
          </span>
          {!closed && members.length > 0 && trees.map(tree => {
            if (!tree.branch) return <div key={tree.key}>
              {trees.length > 1 && <div className="topic-worktree topic-worktree-row"><span className="topic-worktree-head" title={topic.workspace}><FolderKanban size={12} /><span className="topic-worktree-name">{t('topic.mainTreeSessions')}</span><small>{t('topic.worktreeSessions', { count: tree.sessions.length })}</small></span></div>}
              <ul className="topic-channel-members" aria-label={t('topic.members', { count: tree.sessions.length })}>{tree.sessions.map(sessionRow)}</ul>
            </div>;
            const inside = tree.sessions[0];
            const name = worktreeName(tree.branch);
            const busy = tree.sessions.some(item => item.running);
            const pinKey = `${topic.id}:${tree.branch}`;
            const pinned = pins.has(pinKey);
            const treeState = groupGlyph(tree.sessions);
            return <div key={tree.key} className="topic-worktree">
              <div className="topic-worktree-row">
                <button className="topic-worktree-head" title={`${tree.branch}\n${inside.worktree?.path ?? ''}`} onClick={() => actions.openWorktree(inside)}><FolderGit2 size={12} /><span className="topic-worktree-name">{name}</span>{pinned && <Pin size={10} className="topic-channel-pin" aria-label={t('topic.unpin')} />}<i className={`topic-session-state glyph-${treeState} glyph-tone-${glyphTone(treeState)}`} aria-label={t(`glyph.${treeState}`)} /><WorktreeSummary inside={inside} stateKey={tree.sessions.map(item => `${item.id}:${item.status}:${item.lastActivity}`).join(',')} /><small>{t('topic.worktreeSessions', { count: tree.sessions.length })}</small></button>
                <button className="icon-button" aria-label={t('topic.worktreeAdd')} title={t('topic.worktreeAdd')} onClick={() => actions.joinWorktree(topic, inside)}><Plus size={13} /></button>
                <RowMenu label={t('topic.worktreeMenu', { name })} items={[
                  { label: t('topic.worktreeDiff'), icon: <FileDiff size={14} />, onSelect: () => actions.openWorktree(inside) },
                  { label: t('topic.worktreeAdd'), icon: <Plus size={14} />, onSelect: () => actions.joinWorktree(topic, inside) },
                  { label: t(pinned ? 'topic.worktreeUnpin' : 'topic.worktreePin'), icon: pinned ? <PinOff size={14} /> : <Pin size={14} />, onSelect: () => togglePin(pinKey) },
                  { label: t('topic.worktreeMerge'), icon: <GitMerge size={14} />, onSelect: () => actions.mergeWorktree(inside) },
                  { label: t('topic.worktreeRemove'), icon: <Trash2 size={14} />, onSelect: () => actions.removeWorktree(inside, tree.sessions.length), disabled: busy, title: busy ? t('topic.worktreeBusy') : undefined },
                ]} />
              </div>
              <ul className="topic-channel-members" aria-label={t('topic.worktree', { name })}>{tree.sessions.map(sessionRow)}</ul>
            </div>;
          })}
          {!closed && <ul className="topic-channel-members topic-new-session"><li className="topic-session-row"><button onClick={() => actions.createSession(topic)}><Plus size={13} /><span className="topic-channel-member-name">{t('topic.newSession')}</span></button></li></ul>}
        </section>;
      })}
      {scratch.length > 0 && <section className="topic-scratch" aria-label={t('topic.scratch')}>
        <button className="topic-category-head" aria-expanded={!folded.has('scratch')} onClick={() => toggle('scratch')}>{folded.has('scratch') ? <ChevronRight size={12} /> : <ChevronDown size={12} />}<span>{t('topic.scratch')} · {scratch.length}</span></button>
        {!folded.has('scratch') && <><p>{t('topic.scratchNote')}</p><ul className="topic-channel-members">{scratch.map(session => <li key={session.id} className="topic-session-row">
          <button onClick={() => openSession(session)} title={session.cwd}>
            <span className="topic-session-avatar"><BackendAvatar backend={session.backend} small />{session.unread > 0 && <b className="topic-channel-unread">{session.unread > 99 ? '99+' : session.unread}</b>}</span>
            <span className="topic-channel-member-name">{session.title}</span>
            <time className="topic-session-time" dateTime={session.lastActivity}>{relativeTime(session.lastActivity)}</time>
            <span className="topic-session-line">{sessionLine(session)}</span>
            <i className={`topic-session-state glyph-${sessionState(session)} glyph-tone-${glyphTone(sessionState(session))}`} aria-label={t(`glyph.${sessionState(session)}`)} />
          </button>
          {projects.length > 0 && (assigning === session.id
            ? <select autoFocus aria-label={t('topic.assign')} value="" onBlur={() => setAssigning(null)} onChange={event => { if (event.target.value) assign(session, event.target.value); setAssigning(null); }}><option value="">{t('topic.assign')}</option>{projects.map(project => <option key={project.id} value={project.id}>{project.title}</option>)}</select>
            : <button className="icon-button topic-assign" aria-label={t('topic.assign')} title={t('topic.assign')} onClick={() => setAssigning(session.id)}><FolderKanban size={13} /></button>)}
          {rowMenu(session, false)}
        </li>)}</ul></>}
      </section>}
    </nav> : <div className="topic-empty">{needle ? <><Search size={24} /><p>{t('topic.noMatch')}</p></> : <><FolderKanban size={28} /><h3>{t('topic.firstTitle')}</h3><p>{t('topic.firstNote')}</p><button className="button primary small-button" onClick={publish}><Plus size={14} />{t('topic.publish')}</button></>}</div>}
  </div>;
}

/** Archived projects in the 垃圾桶, beside archived sessions; nothing is deleted. */
export function ArchivedProjects({ topics, sessions, coordinator, open, restore }: { topics: Group[]; sessions: Session[]; coordinator?: CoordinatorInfo | null; open: (id: string) => void; restore: (topic: Group) => void }) {
  if (!topics.length) return null;
  return <section className="topic-archived" aria-label={t('topic.archivedList')}>
    <h3>{t('topic.archivedList')} · {topics.length}</h3>
    <ul>{sortTopics(topics).map(topic => <li key={topic.id} className="topic-archived-project">
      <button onClick={() => open(topic.id)} title={topicPreview(topic)}><CoordinatorAvatar coordinator={projectCoordinator(topic.bot, coordinator ?? null)} small /><span><strong>{topic.title}</strong><small>{topic.workspace ? directoryLabel(topic.workspace) : t('topic.noRoot')} · {t('topic.sessions', { count: sessions.filter(session => session.groupId === topic.id).length })}</small></span></button>
      <button className="icon-button" aria-label={t('topic.restore')} title={t('topic.restore')} onClick={() => restore(topic)}><ArchiveRestore size={14} /></button>
    </li>)}</ul>
  </section>;
}

type Placement = 'group' | 'worktree' | 'directory';
type NewParticipant = { key: string; backend: Backend; title: string; cwd: string; placement: Placement };
export type TopicDialogMode = { type: 'create' } | { type: 'add'; topic: Group } | { type: 'edit'; topic: Group };

/** Register a project (a directory), add sessions to one, or edit its name and
 * directory. Existing contacts join as forks: their own chat continues untouched;
 * new agents start in the project directory, in a fresh worktree, or elsewhere. */
export function TopicDialog({ mode, state, close, done, notify }: { mode: TopicDialogMode; state: AppState; close: () => void; done: (topic: Group, errors: string[]) => void; notify: (text: string) => void }) {
  const topic = mode.type === 'create' ? undefined : mode.topic;
  const [title, setTitle] = useState(topic?.title ?? '');
  const [root, setRoot] = useState(topic?.workspace ?? state.defaultCwd);
  const [botSource, setBotSource] = useState<CoordinatorSource | ''>(topic?.bot?.source ?? '');
  const [botModel, setBotModel] = useState(topic?.bot?.model ?? '');
  const [body, setBody] = useState(topic?.goal ?? '');
  const [picked, setPicked] = useState<string[]>([]);
  const [fresh, setFresh] = useState<NewParticipant[]>([]);
  const [filter, setFilter] = useState('');
  const [respond, setRespond] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const installed = state.backends.filter(backend => backend.installed);
  const projectRoot = (topic?.workspace ?? root).trim();
  const candidates = useMemo(() => state.sessions.filter(session => !session.archived && session.groupId !== topic?.id)
    .filter(session => `${session.title} ${session.cwd}`.toLowerCase().includes(filter.trim().toLowerCase()))
    .sort((a, b) => b.lastActivity.localeCompare(a.lastActivity)), [state.sessions, topic?.id, filter]);
  const addFresh = () => setFresh(current => [...current, { key: crypto.randomUUID(), backend: installed[0]?.id ?? 'claude', title: '', cwd: projectRoot || state.defaultCwd, placement: projectRoot ? 'group' : 'directory' }]);
  const editing = mode.type === 'edit';
  const participants = picked.length + fresh.length;
  const sources = state.coordinator?.sources ?? [];
  const botPatch = botSource || botModel.trim() ? { ...(botSource ? { source: botSource } : {}), ...(botModel.trim() ? { model: botModel.trim() } : {}) } : null;
  const botDefaultModel = (botSource ? sources.find(item => item.id === botSource) : sources.find(item => item.id === state.coordinator?.backend))?.model;

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    if (mode.type !== 'add' && !projectRoot) { setError(t('topic.rootRequired')); return; }
    if (fresh.some(item => !item.title.trim() || (item.placement === 'directory' && !item.cwd.trim()))) { setError(t('topic.missingNew')); return; }
    setBusy(true);
    try {
      if (editing) {
        const updated = await api<Group>(`/groups/${topic!.id}`, { title: title.trim(), workspace: projectRoot, bot: botPatch }, 'PATCH');
        done(updated, []); return;
      }
      const target = topic ?? await api<Group>('/groups', { kind: 'topic', title: title.trim(), goal: body.trim(), workspace: projectRoot, ...(botPatch ? { bot: botPatch } : {}) });
      const joined: Session[] = [], errors: string[] = [];
      // Each participant joins independently; one that cannot fork does not stop the rest.
      for (const id of picked) {
        const source = state.sessions.find(session => session.id === id)!;
        try { joined.push(await api<Session>(`/sessions/${id}/fork`, { title: forkTitle(source.title, target.title), groupId: target.id, placement: 'directory', briefing: 'none' })); }
        catch (cause) { errors.push(`${source.title}：${cause instanceof Error ? cause.message : t('topic.forkFailed')}`); }
      }
      for (const item of fresh) {
        try { joined.push(await api<Session>('/sessions', { backend: item.backend, title: item.title.trim(), ...(item.placement === 'directory' ? { cwd: item.cwd.trim() } : {}), placement: item.placement, groupId: target.id, briefing: 'none' })); }
        catch (cause) { errors.push(`${item.title.trim()}：${cause instanceof Error ? cause.message : t('topic.createFailed')}`); }
      }
      // The project description is its first message; late joiners are asked to catch up.
      const text = topic ? t('topic.lateJoin') : body.trim() || title.trim();
      if ((!topic && (body.trim() || joined.length)) || (topic && respond && joined.length)) {
        const result = await api<GroupMessage & { deliveryErrors?: { sessionId: string; error: string }[] }>(`/groups/${target.id}/messages`, { text, kind: joined.length ? 'task' : 'note', recipientIds: joined.map(session => session.id), deliverNow: joined.length > 0 });
        for (const failure of result.deliveryErrors ?? []) errors.push(`${joined.find(session => session.id === failure.sessionId)?.title ?? t('topic.someone')}：${failure.error}`);
      }
      if (topic && joined.length) notify(t('topic.joined', { count: joined.length }));
      done(target, errors);
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('topic.failed')); }
    finally { setBusy(false); }
  };

  const heading = t(mode.type === 'create' ? 'topic.publish' : mode.type === 'add' ? 'topic.add' : 'topic.edit');
  const subtitle = t(mode.type === 'create' ? 'topic.publishNote' : mode.type === 'add' ? 'topic.addNote' : 'topic.editNote');
  return <ModalShell title={heading} subtitle={subtitle} close={busy ? () => {} : close} wide={mode.type !== 'edit'}><form className="topic-dialog" onSubmit={submit}>
    {mode.type !== 'add' && <>
      <label className="form-label">{t('topic.title')}<input autoFocus value={title} onChange={event => setTitle(event.target.value)} maxLength={120} required placeholder={t('topic.titlePlaceholder')} /></label>
      <DirectoryField label={t('topic.root')} value={root} onChange={setRoot} disabled={busy} help={t('topic.rootHelp')} />
      {!editing && <label className="form-label">{t('topic.body')}<textarea value={body} onChange={event => setBody(event.target.value)} maxLength={30000} rows={4} placeholder={t('topic.bodyPlaceholder')} /></label>}
      <fieldset className="topic-bot-picker"><legend>{t('topic.bot')}</legend>
        <select aria-label={t('topic.bot')} value={botSource} disabled={busy} onChange={event => setBotSource(event.target.value as CoordinatorSource | '')}>
          <option value="">{state.coordinator ? t('topic.botDefault', { source: t(state.coordinator.backend === 'pi' ? 'coordinator.sourceLabel.pi' : 'coordinator.sourceLabel.dsh'), model: state.coordinator.model }) : t('topic.botDefaultNone')}</option>
          {(['dsh', 'pi'] as const).map(id => <option key={id} value={id} disabled={!sources.some(item => item.id === id) && id !== botSource}>{t(id === 'pi' ? 'coordinator.sourceLabel.pi' : 'coordinator.sourceLabel.dsh')}{sources.some(item => item.id === id) ? '' : ' · ' + t('coordinator.notReadyShort')}</option>)}
        </select>
        <input aria-label={t('topic.botModel')} value={botModel} maxLength={100} disabled={busy} placeholder={botDefaultModel ? t('coordinator.modelPlaceholder', { model: botDefaultModel }) : t('topic.botModel')} onChange={event => setBotModel(event.target.value)} />
        <small>{t('topic.botHelp')}</small>
      </fieldset>
    </>}
    {!editing && <fieldset className="topic-participant-picker">
      <legend>{participants ? t('topic.picked', { count: participants }) : t('topic.picker')}</legend>
      <label className="search-field"><Search size={14} /><input aria-label={t('topic.searchContacts')} placeholder={t('topic.searchContacts')} value={filter} onChange={event => setFilter(event.target.value)} /></label>
      <ul className="topic-candidates">{candidates.slice(0, 60).map(session => {
        const check = canJoinTopic(session, state.backends);
        const on = picked.includes(session.id);
        return <li key={session.id}><label className={check.ok ? '' : 'disabled'} title={check.ok ? t('topic.forkInto', { name: session.title }) : check.reason}>
          <input type="checkbox" disabled={!check.ok || busy} checked={on} onChange={() => setPicked(current => on ? current.filter(id => id !== session.id) : [...current, session.id])} />
          <BackendAvatar backend={session.backend} small /><span className="topic-candidate-name"><strong>{session.title}</strong><small>{check.ok ? session.cwd : check.reason}</small></span>{check.ok && <GitFork size={13} className="topic-fork-mark" />}
        </label></li>;
      })}{!candidates.length && <li className="topic-candidates-empty">{t('topic.noCandidates')}</li>}</ul>
      {fresh.map(item => <div className="topic-new-participant" key={item.key}>
        <select aria-label={t('topic.backend')} value={item.backend} onChange={event => setFresh(current => current.map(entry => entry.key === item.key ? { ...entry, backend: event.target.value as Backend } : entry))}>{installed.map(backend => <option key={backend.id} value={backend.id}>{BACKEND[backend.id].short}</option>)}</select>
        <input aria-label={t('topic.newName')} placeholder={t('topic.newNamePlaceholder')} value={item.title} maxLength={120} onChange={event => setFresh(current => current.map(entry => entry.key === item.key ? { ...entry, title: event.target.value } : entry))} />
        <button type="button" className="icon-button" aria-label={t('topic.removeNew')} onClick={() => setFresh(current => current.filter(entry => entry.key !== item.key))}><Trash2 size={14} /></button>
        {projectRoot && <div className="topic-placement" role="radiogroup" aria-label={t('topic.placement')}>{(['group', 'worktree', 'directory'] as const).map(value => <label key={value}><input type="radio" name={`placement-${item.key}`} checked={item.placement === value} disabled={busy || (value === 'worktree' && state.demo)} onChange={() => setFresh(current => current.map(entry => entry.key === item.key ? { ...entry, placement: value } : entry))} />{t(value === 'group' ? 'topic.placementGroup' : value === 'worktree' ? 'topic.placementWorktree' : 'topic.placementDirectory')}</label>)}</div>}
        {item.placement === 'directory' && <DirectoryField label={t('topic.directory')} value={item.cwd} onChange={cwd => setFresh(current => current.map(entry => entry.key === item.key ? { ...entry, cwd } : entry))} disabled={busy} />}
      </div>)}
      <button type="button" className="text-button" disabled={!installed.length || busy} onClick={addFresh}><Plus size={13} />{t('topic.addNew')}</button>
      {mode.type === 'add' && <label className="checkbox-row"><input type="checkbox" checked={respond} onChange={event => setRespond(event.target.checked)} /><span>{t('topic.respond')}<small>{t('topic.respondNote')}</small></span></label>}
      {mode.type === 'create' && !participants && <p className="form-note">{t('topic.later')}</p>}
    </fieldset>}
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="modal-footer"><button type="button" className="button secondary" disabled={busy} onClick={close}>{t('topic.cancel')}</button><button className="button primary" disabled={busy || (mode.type === 'add' && !participants)}>{busy && <LoaderCircle size={14} className="spin" />}{t(mode.type === 'create' ? 'topic.submitCreate' : mode.type === 'add' ? 'topic.submitAdd' : 'topic.submitEdit')}</button></div>
  </form></ModalShell>;
}
