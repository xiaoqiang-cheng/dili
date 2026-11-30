import GroupMemberRequests from './GroupMemberRequests';
import GroupCostPanel from './GroupCostPanel';
import type { ChatAttachment } from '../shared/attachments';
import ImageAttachments from './ImageAttachments';
import VoiceInput, { appendVoiceText } from './VoiceInput';
import GroupImages from './GroupImages';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ChevronUp, Columns3, FolderGit2, FolderKanban, FolderOpen, FolderPlus, GitMerge, LoaderCircle, Maximize2, MessageSquare, Minimize2, Pin, Plus, Send, Settings2, Share2, Trash2, UserMinus, UserPlus, UsersRound, X } from 'lucide-react';
import type { AgentChatSnapshot } from '../shared/chat';
import type { CoordinatorInfo, Delivery, Group, GroupDetail, GroupMessage, Session, TopicProposal, WorktreeStatus } from '../shared/types';
import { api } from './api';
import { BackendAvatar, StatusBadge } from './App';
import { relativeTime } from './format';
import ConversationPane from './ConversationPane';
import Markdown from './Markdown';
import TerminalPane from './TerminalPane';
import { useCompactLayout } from './useCompactLayout';
import './group-chat.css';
import { useInputHistory } from './input-history';
import CoordinatorAvatar from './CoordinatorAvatar';
import { t, type MessageKey } from '../shared/i18n';
import { buildProjectTimeline, type CardState, type RunState, type TaskCard } from './project-timeline';

const AgentChatPane = lazy(() => import('./AgentChatPane'));

/** The composer keeps only what a bot conversation needs: text and images. */
type GroupDraft = { attachments: ChatAttachment[]; text: string };
function readGroupDraft(groupId: string): GroupDraft {
  try {
    const draft = JSON.parse(sessionStorage.getItem(`sessiondeck.group-draft.${groupId}`) ?? 'null');
    if (draft && typeof draft.text === 'string') return {
      attachments: Array.isArray(draft.attachments) ? draft.attachments.filter((item: ChatAttachment) => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.type === 'string' && typeof item.size === 'number').slice(0, 8) : [],
      text: draft.text.slice(0, 30000),
    };
  } catch { /* Unavailable or stale browser storage must not block the workspace. */ }
  return { attachments: [], text: '' };
}

export interface GroupPost { attachments?: string[]; text: string; kind: GroupMessage['kind']; recipientIds: string[]; sourceMessageId?: string | null; references?: string[]; deliverNow?: boolean }

/** A task still being worked on: no reply yet, or a reply that is still open. */
function openTask(detail: GroupDetail) {
  const pendingReplies = new Set(detail.messages.filter(message => message.kind === 'reply' && message.pending).map(message => message.id));
  return (delivery: Omit<Delivery, 'text'>) => !delivery.replyMessageId || pendingReplies.has(delivery.replyMessageId);
}

/** A member's in-progress reply to a task, polled while it streams. */
function useLiveReplies(members: Session[], detail: GroupDetail) {
  const [live, setLive] = useState<Record<string, string>>({});
  const open = openTask(detail);
  const streaming = useMemo(() => members.filter(member => member.running && member.status === 'running' && member.interactionMode === 'chat'
    && detail.deliveries.some(delivery => delivery.sessionId === member.id && delivery.status === 'sent' && open(delivery))).slice(0, 6), [members, detail.deliveries, open]);
  const key = streaming.map(member => member.id).join(',');
  useEffect(() => {
    if (!streaming.length) { setLive({}); return; }
    let alive = true;
    const poll = async () => {
      const next: Record<string, string> = {};
      await Promise.all(streaming.map(async member => {
        try {
          const snapshot = await api<AgentChatSnapshot>(`/sessions/${member.id}/chat`);
          const turn = snapshot.activeTurnId;
          const item = snapshot.items.filter(entry => entry.type === 'assistant' && (!turn || entry.turnId === turn)).at(-1);
          if (turn) next[member.id] = item?.text ?? '';
        } catch { /* The member may be reconnecting; keep the typing row. */ next[member.id] = ''; }
      }));
      if (alive) setLive(next);
    };
    void poll();
    // A hidden tab does not need live typing previews; resume on return.
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void poll(); }, 1200);
    const onVisible = () => { if (document.visibilityState !== 'hidden') void poll(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
    // The member list key captures every input that changes the polling set.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { live, streaming };
}

const tail = (path: string) => path.replace(/\/$/, '').split('/').filter(Boolean).slice(-2).join('/') || path;

const CARD_KEY: Record<CardState, MessageKey> = {
  queued: 'bot.state.queued', working: 'bot.state.working', replied: 'bot.state.replied', failed: 'bot.state.failed', uncertain: 'bot.state.uncertain', cancelled: 'bot.state.cancelled',
};
const RUN_KEY: Record<RunState, MessageKey> = {
  queued: 'bot.run.queued', working: 'bot.run.working', replied: 'bot.run.replied', failed: 'bot.run.failed', uncertain: 'bot.run.uncertain', cancelled: 'bot.run.cancelled',
};

/** Where a member works, and for an isolated worktree its branch, status, merge and cleanup. */
function MemberPlacement({ member, workspace, busy, onChanged, onError }: { member: Session; workspace?: string; busy: boolean; onChanged: (text: string) => void; onError: (text: string) => void }) {
  const [status, setStatus] = useState<WorktreeStatus | null>(null);
  const [working, setWorking] = useState(false);
  const worktree = member.worktree;
  const load = useCallback(async () => { if (worktree) setStatus(await api<WorktreeStatus>(`/sessions/${member.id}/worktree`).catch(() => null)); }, [member.id, worktree]);
  useEffect(() => { void load(); }, [load, member.status]);
  if (!worktree) return <small className={`member-placement${workspace && member.cwd !== workspace ? ' mismatch' : ''}`} title={member.cwd}>{!workspace || member.cwd === workspace ? '项目目录' : `目录不同：${tail(member.cwd)}`}</small>;
  const act = async (path: string, done: string, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    setWorking(true);
    try { await api(`/sessions/${member.id}/worktree/${path}`, {}); onChanged(done); await load(); }
    catch (cause) { onError(cause instanceof Error ? cause.message : '操作失败'); }
    finally { setWorking(false); }
  };
  return <div className="member-worktree">
    <small title={worktree.path}><FolderGit2 size={12} />{worktree.branch}</small>
    {status && <small>{status.merged && !status.ahead ? '已合并' : `领先 ${status.ahead} 个提交`}{status.uncommitted ? ` · ${status.uncommitted} 处未提交` : ''}{status.behind ? ` · 落后 ${status.behind}` : ''}</small>}
    <span>
      <button className="text-button" disabled={busy || working || !status?.ahead || !!status?.uncommitted} title={status?.uncommitted ? '成员还有未提交改动' : !status?.ahead ? '没有新的提交' : '合并到项目目录'} onClick={() => void act('merge', `已将 ${member.title} 的分支合并到项目目录`, `将 ${worktree.branch} 合并到项目当前分支？发生冲突时会自动撤销，不改动项目目录。`)}><GitMerge size={13} />合并</button>
      <button className="text-button" disabled={busy || working || member.running} title={member.running ? '先停止这个成员' : '移入垃圾桶并删除工作树目录，保留分支'} onClick={() => void act('remove', `已清理 ${member.title} 的工作树`, `清理后成员会移入垃圾桶，工作树目录删除，分支 ${worktree.branch} 保留。${status && !status.merged ? '分支还没有合并，提交仍保存在分支里。' : ''}继续？`)}><Trash2 size={13} />清理</button>
    </span>
  </div>;
}

/** A legacy proposal row: older rows may still need an answer. New sessions are created directly. */
function TopicProposalCard({ proposal, decide, busy }: { proposal: TopicProposal; decide: (approve: boolean) => Promise<void>; busy: boolean }) {
  const [working, setWorking] = useState(false);
  const act = async (approve: boolean) => { setWorking(true); try { await decide(approve); } finally { setWorking(false); } };
  const target = proposal.fork ? t('coordinator.forkTarget', { name: proposal.fork.title }) : t('coordinator.createTarget', { name: proposal.create!.title, backend: proposal.create!.backend });
  return <div className={`topic-proposal ${proposal.status}`}>
    <div><strong>{target}</strong><small>{proposal.id}{proposal.create ? ` · ${proposal.create.cwd}` : ''}</small></div>
    {proposal.status === 'pending' ? <span className="topic-proposal-actions">
      <button type="button" className="button primary small-button" disabled={busy || working} onClick={() => void act(true)}>{working ? <LoaderCircle size={13} className="spin" /> : <Check size={13} />}{t('coordinator.approve')}</button>
      <button type="button" className="button secondary small-button" disabled={busy || working} onClick={() => void act(false)}><X size={13} />{t('coordinator.reject')}</button>
    </span> : <span className="topic-proposal-state">{t(`coordinator.status.${proposal.status}`)}{proposal.result ? ` · ${proposal.result}` : ''}</span>}
  </div>;
}

/** One member's private session inside the split view, using its current executor. */
function MemberPane({ member, chatCapable, open }: { member: Session; chatCapable: boolean; open: () => void }) {
  const noop = useCallback(() => {}, []);
  const body = chatCapable && (member.interactionMode === 'chat' || !member.running)
    ? <Suspense fallback={<div className="loading-state"><LoaderCircle size={18} className="spin" /></div>}><AgentChatPane session={member} onTerminal={open} onSelection={noop} /></Suspense>
    : member.running ? <TerminalPane sessionId={member.id} running={member.running} status={member.status} onSelection={noop} />
      : <ConversationPane session={member} allowInput={false} onTerminal={open} onSelection={noop} />;
  return <section className="group-split-pane" aria-label={`${member.title} 的会话`}>
    <header><BackendAvatar backend={member.backend} small /><strong title={member.title}>{member.title}</strong><StatusBadge session={member} /><button className="icon-button" aria-label={`打开 ${member.title} 的私聊`} title="在私聊中打开" onClick={open}><ArrowRight size={14} /></button></header>
    <div className="group-split-body">{body}</div>
  </section>;
}

interface TaskViewProps {
  card: TaskCard;
  membersById: Map<string, Session>;
  busy: string | null;
  expanded: Set<string>;
  toggleExpanded: (id: string) => void;
  open: (id: string, interactive?: boolean) => void;
  deliver: (id: string, sessionId: string) => void;
  cancel: (id: string) => void;
  resolveDelivery: (delivery: Omit<Delivery, 'text'>, resolution: 'confirmed' | 'not_received' | 'cancelled') => void;
  archiveMember: (member: Session) => void;
}

/** One dispatch: who it went to, what they answered, and what the user can do
 * about it. This replaces the old member bubbles and delivery list. */
function TaskView({ card, membersById, busy, expanded, toggleExpanded, open, deliver, cancel, resolveDelivery, archiveMember }: TaskViewProps) {
  const textOpen = expanded.has(`task:${card.message.id}`);
  const longTask = card.message.text.length > 220 || card.message.text.split('\n').length > 4;
  const names = card.message.recipientIds.map(id => membersById.get(id)?.title ?? (id ? '已移出的会话' : '')).filter(Boolean);
  return <section id={`group-message-${card.message.id}`} tabIndex={-1} className={`group-message kind-task bot-task ${card.state}`} aria-label={t('bot.taskLabel')}>
    <header className="bot-task-head">
      <span className="bot-task-title">{t('bot.taskTitle', { names: names.join('、') || '会话' })}</span>
      <span className={`bot-task-state ${card.state}`}>{t(CARD_KEY[card.state])}</span>
      {card.total > 1 && <span className="bot-task-count">{t('bot.repliedCount', { done: card.replied, total: card.total })}</span>}
    </header>
    <div className={`bot-task-text${longTask && !textOpen ? ' folded' : ''}`}>{card.message.text}</div>
    {longTask && <button type="button" className="text-button" aria-expanded={textOpen} onClick={() => toggleExpanded(`task:${card.message.id}`)}>{textOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}{textOpen ? t('bot.taskFold') : t('bot.taskUnfold')}</button>}
    <div className="bot-task-runs">
      {card.runs.map(run => {
        const member = membersById.get(run.delivery.sessionId);
        const reply = run.reply;
        const replyOpen = reply ? expanded.has(`reply:${reply.id}`) : false;
        const longReply = !!reply && (reply.text.length > 700 || reply.text.split('\n').length > 10);
        return <div className={`bot-run ${run.state}`} key={run.delivery.id}>
          <div className="bot-run-head">
            <button type="button" className="member-avatar-link" aria-label={t('bot.openSession')} onClick={() => open(run.delivery.sessionId, true)}>
              {member ? <BackendAvatar backend={member.backend} small /> : <MessageSquare size={14} />}
            </button>
            <strong title={member?.title}>{member?.title ?? '已移出的会话'}</strong>
            {member?.createdBy === 'bot' && <span className="bot-created">{t('bot.createdByBot')}</span>}
            <span className={`bot-run-state ${run.state}`}>{t(RUN_KEY[run.state])}</span>
            <span className="bot-run-actions delivery-state">
              {run.delivery.status === 'pending' && <>
                <button type="button" className="text-button" disabled={!!busy} onClick={() => deliver(run.delivery.id, run.delivery.sessionId)}>{busy === `deliver:${run.delivery.id}` ? <LoaderCircle size={13} className="spin" /> : <ArrowRight size={13} />}{t('bot.sendToSession')}</button>
                <button type="button" className="text-button" disabled={!!busy} onClick={() => cancel(run.delivery.id)}>{t('bot.cancelSend')}</button>
              </>}
              {run.delivery.status === 'unknown' && <>
                <button type="button" className="text-button" onClick={() => open(run.delivery.sessionId, true)}>{t('bot.checkSession')}</button>
                <button type="button" className="text-button" disabled={!!busy} onClick={() => resolveDelivery(run.delivery, 'confirmed')}>{t('bot.checkReceived')}</button>
                <button type="button" className="text-button" disabled={!!busy} onClick={() => resolveDelivery(run.delivery, 'not_received')}>{t('bot.checkMissing')}</button>
              </>}
              {member && member.createdBy === 'bot' && !member.running && !member.archived && <button type="button" className="text-button" disabled={!!busy} title={t('bot.undoHint')} onClick={() => archiveMember(member)}>{t('bot.undo')}</button>}
              <button type="button" className="text-button" title={t('bot.openSession')} onClick={() => open(run.delivery.sessionId, true)}>进入<ArrowRight size={12} /></button>
            </span>
          </div>
          {reply && reply.failed && <p className="bot-run-error" role="status">{reply.text}</p>}
          {reply && !reply.failed && <div className={`bot-run-reply${longReply && !replyOpen ? ' folded' : ''}`}><Markdown text={reply.text} /></div>}
          {longReply && <button type="button" className="text-button" aria-expanded={replyOpen} onClick={() => reply && toggleExpanded(`reply:${reply.id}`)}>{replyOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}{replyOpen ? t('bot.taskFold') : t('bot.replyUnfold')}</button>}
        </div>;
      })}
    </div>
    {!card.runs.length && <p className="bot-task-note">{t('bot.noRuns')}</p>}
  </section>;
}

export default function GroupChat({ coordinator, active = true, onShare, group, detail, members, busy, chatCapable, post, deliver, cancel, open, loadOlder, loadingOlder, resolveDelivery, addMember, editGroup, editWorkspacePermissions, removeMember, archiveMember, markRead, back, openWorkspace, notify }: {
  /** 嘀哩's current agent, for its avatar; null until an API is configured. */
  coordinator?: CoordinatorInfo | null;
  active?: boolean;
  onShare?: () => void;
  group: Group; detail: GroupDetail; members: Session[]; busy: string | null;
  chatCapable: (member: Session) => boolean;
  post: (body: GroupPost) => Promise<boolean>;
  deliver: (id: string, sessionId: string) => void; cancel: (id: string) => void; open: (id: string, interactive?: boolean) => void;
  loadOlder: () => Promise<void>; loadingOlder: boolean;
  resolveDelivery: (delivery: Omit<Delivery, 'text'>, resolution: 'confirmed' | 'not_received' | 'cancelled') => void;
  addMember: () => void; editGroup: () => void; editWorkspacePermissions?: () => void; removeMember: (member: Session) => void; archiveMember: (member: Session) => void; markRead: () => void; back: () => void; openWorkspace: (member: Session) => void; notify: (text: string) => void;
}) {
  const [draft] = useState(() => readGroupDraft(detail.group.id));
  const [text, setText] = useState(draft.text);
  const [images, setImages] = useState<ChatAttachment[]>(draft.attachments);
  const [uploading, setUploading] = useState(false), [voiceActive, setVoiceActive] = useState(false);
  const [split, setSplit] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [phoneMember, setPhoneMember] = useState<string | null>(null);
  const [membersOpen, setMembersOpen] = useState(false);
  // A persistent executor column and a pinned opening post.
  const [membersAside, setMembersAside] = useState(() => { try { return localStorage.getItem('dili.topics.members') !== 'off'; } catch { return true; } });
  const [postOpen, setPostOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const compact = useCompactLayout();
  const [visibleStart, setVisibleStart] = useState(() => Math.max(0, detail.messages.length - 200));
  const firstVisible = detail.page ? 0 : Math.min(visibleStart, Math.max(0, detail.messages.length - 1));
  const totalMessages = detail.page?.total ?? detail.messages.length;
  const earlierCount = detail.page ? Math.max(0, totalMessages - detail.messages.length) : firstVisible;
  const activeMembers = useMemo(() => members.filter(member => !member.archived), [members]);
  const visibleMessages = useMemo(() => detail.messages.slice(firstVisible), [detail.messages, firstVisible]);
  const timeline = useMemo(() => buildProjectTimeline(visibleMessages, detail.deliveries), [visibleMessages, detail.deliveries]);
  const historyRef = useRef<HTMLDivElement>(null);
  const previousHistoryScroll = useRef<{ top: number; height: number } | null>(null);
  const followBottom = useRef(true);
  const currentDraftRef = useRef('');
  currentDraftRef.current = JSON.stringify({ attachments: images, text });
  const membersById = useMemo(() => new Map(members.map(member => [member.id, member])), [members]);
  const { live, streaming } = useLiveReplies(activeMembers, detail);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const toggleExpanded = useCallback((id: string) => setExpanded(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; }), []);
  const decideProposal = useCallback(async (id: string, approve: boolean) => {
    try {
      await api(`/groups/${group.id}/proposals/${encodeURIComponent(id)}`, { approve });
      notify(t(approve ? 'coordinator.approvedToast' : 'coordinator.rejectedToast'));
    } catch (cause) {
      setLocalError(cause instanceof Error ? cause.message : t('coordinator.decideFailed'));
    }
  }, [group.id, notify]);

  // Viewing the project reads its member replies, but only while this window is
  // actually in front; replies that arrive in the background wait for focus.
  const staleReminders = activeMembers.filter(member => member.unread > 0 && member.status !== 'waiting_approval' && member.status !== 'error').map(member => `${member.id}:${member.unread}:${member.updatedAt}`).join(',');
  useEffect(() => {
    if (!active || !((group.unread ?? 0) > 0 || staleReminders)) return;
    const read = () => { if (document.visibilityState === 'visible' && document.hasFocus()) markRead(); };
    read();
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    return () => { window.removeEventListener('focus', read); document.removeEventListener('visibilitychange', read); };
  }, [active, group.unread, group.updatedAt, staleReminders, markRead]);

  const showEarlier = useCallback(() => {
    const history = historyRef.current;
    if (history) previousHistoryScroll.current = { top: history.scrollTop, height: history.scrollHeight };
    if (detail.page) void loadOlder();
    else setVisibleStart(current => Math.max(0, current - 200));
  }, [detail.page, loadOlder]);
  useLayoutEffect(() => {
    const history = historyRef.current;
    if (!history) return;
    if (previousHistoryScroll.current) {
      const previous = previousHistoryScroll.current;
      history.scrollTop = previous.top + history.scrollHeight - previous.height;
      previousHistoryScroll.current = null;
    } else if (followBottom.current) history.scrollTop = history.scrollHeight;
  }, [firstVisible, detail.messages[0]?.id, detail.messages.length, live, split]);

  const [localError, setLocalError] = useState('');
  const [posting, setPosting] = useState(false);
  const postingRef = useRef(false);

  useEffect(() => {
    try {
      const key = `sessiondeck.group-draft.${detail.group.id}`;
      if (images.length || text) sessionStorage.setItem(key, currentDraftRef.current);
      else sessionStorage.removeItem(key);
    } catch { /* Draft persistence is optional when browser storage is disabled. */ }
  }, [detail.group.id, text, images]);

  // ↑/↓ recall what you posted here before, like a shell.
  const sentMessages = useMemo(() => detail.messages.filter(message => message.senderId === null && message.kind === 'note' && message.text.trim()), [detail.messages]);
  const historyKeyDown = useInputHistory(group.id, useMemo(() => sentMessages.map(message => message.text.trim()), [sentMessages]), text, value => setText(value));

  const submit = async (event: FormEvent) => {
    event.preventDefault(); setLocalError('');
    const messageText = text.trim();
    if (!messageText && !images.length) { setLocalError(t('bot.emptyMessage')); return; }
    if (postingRef.current || busy || uploading || voiceActive) return;
    postingRef.current = true; setPosting(true);
    try {
      if (await post({ attachments: images.map(item => item.id), text: messageText, kind: 'note', recipientIds: [] })) {
        followBottom.current = true;
        setText(''); setImages([]);
        try { sessionStorage.removeItem(`sessiondeck.group-draft.${detail.group.id}`); } catch { /* optional */ }
      }
    } finally { postingRef.current = false; setPosting(false); }
  };

  const splitMembers = activeMembers;
  const sharedMember = activeMembers.find(member => !member.worktree && (!group.workspace || member.cwd === group.workspace));
  const shownPhone = splitMembers.find(member => member.id === phoneMember) ?? splitMembers[0];
  // Same as private chats: Esc or Ctrl/⌘+Shift+Enter leaves fullscreen.
  return <section className={`group-board group-chat topic-channel-view${fullscreen ? ' group-fullscreen' : ''}`} onKeyDown={event => {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (event.key === 'Escape' && fullscreen) { event.preventDefault(); setFullscreen(false); }
    else if (event.key === 'Enter' && event.shiftKey && (event.ctrlKey || event.metaKey)) { event.preventDefault(); setFullscreen(value => !value); }
  }}>
    <header className="group-chat-header">
      <button className="icon-button group-chat-back" aria-label="返回会话列表" onClick={back}><ArrowLeft size={18} /></button>
      <div className="group-chat-title"><strong title={group.title}><FolderKanban size={16} className="topic-title-mark" aria-hidden="true" />{group.title}</strong>{<p className="group-goal-line" title={group.workspace || group.goal || undefined}>{group.workspace && <button type="button" className="topic-root" title={`${group.workspace}\n${t('topic.copyRoot')}`} onClick={() => { void navigator.clipboard?.writeText(group.workspace!).then(() => notify(t('topic.copyRoot') + '：' + group.workspace)).catch(() => {}); }}><FolderOpen size={11} />{group.workspace.split('/').filter(Boolean).at(-1) || group.workspace}</button>}{group.workspace && ' · '}{activeMembers.length ? t('topic.channelNote', { count: activeMembers.length }) : t('topic.noParticipants')}</p>}</div>
      <div className="group-chat-actions">
        {onShare && <button className="icon-button" aria-label="分享项目" title="分享项目" onClick={onShare}><Share2 size={16} /></button>}
        <button className={`icon-button${fullscreen ? ' active' : ''}`} aria-pressed={fullscreen} aria-label={fullscreen ? '退出项目全屏' : '全屏项目'} title={fullscreen ? '退出全屏（Esc）' : '全屏（Ctrl/⌘ + Shift + Enter）'} onClick={() => setFullscreen(value => !value)}>{fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button>
        <button className="icon-button" aria-label="打开项目目录" title={group.workspace ? `项目目录：${group.workspace}` : '还没有项目目录'} disabled={!sharedMember} onClick={() => sharedMember && openWorkspace(sharedMember)}><FolderOpen size={16} /></button>
        <button className={`icon-button${split ? ' active' : ''}`} aria-pressed={split} aria-label={split ? '退出分栏' : '一键分栏'} title={split ? '退出分栏' : '每个会话一栏，同时查看'} disabled={!activeMembers.length} onClick={() => setSplit(value => !value)}><Columns3 size={16} /></button>
        <button className="icon-button" aria-label={t('bot.newSession')} title={t('bot.newSession')} onClick={addMember}><UserPlus size={16} /></button>
        {group.goal.trim() && <button className={`icon-button${postOpen ? ' active' : ''}`} aria-pressed={postOpen} aria-label={t(postOpen ? 'topic.hidePost' : 'topic.showPost')} title={t('topic.pinned')} onClick={() => setPostOpen(value => !value)}><Pin size={16} /></button>}
        {!compact && <button className={`icon-button${membersAside ? ' active' : ''}`} aria-pressed={membersAside} aria-label={t('topic.membersToggle')} title={t('topic.membersToggle')} onClick={() => setMembersAside(value => { try { localStorage.setItem('dili.topics.members', value ? 'off' : 'on'); } catch { /* optional */ } return !value; })}><Columns3 size={16} className="topic-aside-icon" /></button>}
        <button className={`icon-button${membersOpen ? ' active' : ''}`} aria-expanded={membersOpen} aria-label="项目会话" title="项目会话、目录权限" onClick={() => setMembersOpen(value => !value)}><UsersRound size={16} /></button>
        <button className="icon-button" aria-label="编辑项目" title="名称与目录" onClick={editGroup}><Settings2 size={16} /></button>
      </div>
      {membersOpen && <div className="group-members-panel" role="dialog" aria-label="项目会话">
        {editWorkspacePermissions && <button className="text-button" onClick={() => { setMembersOpen(false); editWorkspacePermissions(); }}><FolderPlus size={14} />目录权限</button>}
        {group.workspace && <div className="group-workspace-line" title={group.workspace}><FolderOpen size={13} />项目目录：{tail(group.workspace)}</div>}
        {activeMembers.map(member => <div className="group-members-row" key={member.id}><button className="member-avatar-link" aria-label={`打开 ${member.title} 的私聊`} onClick={() => { setMembersOpen(false); open(member.id, true); }}><BackendAvatar backend={member.backend} small /></button><div className="group-members-info"><div><strong>{member.title}</strong>{member.createdBy === 'bot' && <span className="bot-created">{t('bot.createdByBot')}</span>}<StatusBadge session={member} /></div><MemberPlacement member={member} workspace={group.workspace} busy={!!busy} onChanged={notify} onError={setLocalError} /></div><button className="icon-button" aria-label={`打开 ${member.title} 的工作区`} title="在资源管理器中查看文件与改动" onClick={() => openWorkspace(member)}><FolderOpen size={14} /></button><button className="text-button" onClick={() => { setMembersOpen(false); open(member.id, true); }}>私聊</button><button className="icon-button" aria-label={`将 ${member.title} 移出项目`} title="移出项目（保留会话）" onClick={() => removeMember(member)}><UserMinus size={14} /></button></div>)}
        <button className="text-button" onClick={() => { setMembersOpen(false); addMember(); }}><Plus size={14} />{t('bot.newSession')}</button>
      </div>}
    </header>
    <GroupCostPanel cost={detail.cost} />
    {postOpen && group.goal.trim() && <div className="topic-pinned-post" role="region" aria-label={t('topic.pinned')}><div className="topic-pinned-label"><Pin size={12} />{t('topic.pinned')}</div><Markdown text={group.goal} /></div>}
    <div className="topic-channel-columns">
    <div className="board-content">
      {split ? compact
        ? <div className="group-split phone"><div className="group-split-tabs" role="tablist">{splitMembers.map(member => <button key={member.id} role="tab" aria-selected={member.id === shownPhone?.id} onClick={() => setPhoneMember(member.id)}><BackendAvatar backend={member.backend} small />{member.title}</button>)}</div>{shownPhone && <MemberPane key={shownPhone.id} member={shownPhone} chatCapable={chatCapable(shownPhone)} open={() => open(shownPhone.id, true)} />}</div>
        : <div className="group-split" style={{ ['--group-columns' as string]: String(Math.min(4, splitMembers.length)) }}>{splitMembers.map(member => <MemberPane key={member.id} member={member} chatCapable={chatCapable(member)} open={() => open(member.id, true)} />)}</div>
        : <div ref={historyRef} className="message-list group-timeline" onScroll={event => { const element = event.currentTarget; followBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80; }}>
          {totalMessages > 200 && <div className="history-range"><span>显示第 {earlierCount + 1}–{totalMessages} 条，共 {totalMessages} 条</span>{earlierCount > 0 && <button className="text-button" disabled={loadingOlder} onClick={showEarlier}>{loadingOlder ? '正在读取…' : `显示更早 ${Math.min(200, earlierCount)} 条`}</button>}</div>}
          {timeline.length ? timeline.map(entry => {
            if (entry.kind === 'task') return <TaskView key={entry.card.message.id} card={entry.card} membersById={membersById} busy={busy} expanded={expanded} toggleExpanded={toggleExpanded} open={open} deliver={deliver} cancel={cancel} resolveDelivery={resolveDelivery} archiveMember={archiveMember} />;
            const message = entry.message;
            const agent = message.agent === 'coordinator';
            if (agent && message.pending) return <div className="group-live coordinator-thinking" key={message.id} aria-live="polite"><span className="message-avatar"><CoordinatorAvatar coordinator={coordinator} /></span><div className="message-body"><div className="message-heading"><strong>{t('coordinator.name')}</strong><span className="message-kind">{t('coordinator.thinking')}</span></div><div className="bubble group-typing"><i /><i /><i /></div></div></div>;
            const sender = message.senderId ? membersById.get(message.senderId) : undefined;
            const long = (agent || entry.kind === 'result') && message.text.length > 900;
            const open_ = expanded.has(`message:${message.id}`);
            return <article id={`group-message-${message.id}`} tabIndex={-1} key={message.id} className={`group-message kind-${message.kind}${agent ? ' coordinator' : ''}${message.senderId || agent ? '' : ' mine'}${message.failed ? ' failed' : ''}${message.pending ? ' pending' : ''}`}>
              {agent ? <span className="message-avatar"><CoordinatorAvatar coordinator={coordinator} /></span> : sender ? <button className="message-avatar member-avatar-link" aria-label={`打开 ${sender.title} 的私聊`} onClick={() => open(sender.id, true)}><BackendAvatar backend={sender.backend} small /></button> : <span className="message-avatar">我</span>}
              <div className="message-body">
                <div className="message-heading"><strong>{message.senderName || '我'}</strong><span className="message-kind">{agent ? (message.proposal ? t('coordinator.proposal') : t('bot.role')) : entry.kind === 'result' ? t('bot.result') : message.failed ? '回复失败' : message.pending ? '仍在工作…' : ''}</span>{message.channel && <span className="message-channel">{t(message.channel === 'weixin' ? 'im.fromWeixin' : 'im.fromFeishu')}</span>}<time>{relativeTime(message.createdAt)}</time></div>
                <div className={`bubble${long && !open_ ? ' folded' : ''}`}>
                  <GroupImages groupId={group.id} items={message.attachments} />
                  {agent || entry.kind === 'result' ? <Markdown text={message.text} /> : <p>{message.text}</p>}
                  {message.proposal && <TopicProposalCard proposal={message.proposal} decide={approve => decideProposal(message.proposal!.id, approve)} busy={!!busy} />}
                </div>
                {long && <button type="button" className="text-button" aria-expanded={open_} onClick={() => toggleExpanded(`message:${message.id}`)}>{open_ ? <ChevronUp size={13} /> : <ChevronDown size={13} />}{open_ ? '收起' : '展开全文'}</button>}
              </div>
            </article>;
          }) : <div className="board-empty"><p>{t('bot.empty')}</p></div>}
          {activeMembers.filter(member => member.interactionMode === 'chat').map(member => {
            const delivery = detail.deliveries.filter(item => item.sessionId === member.id && (item.status === 'sent' || item.status === 'staged') && item.tag).at(-1);
            return delivery?.tag ? <GroupMemberRequests key={`${member.id}:${delivery.tag}`} member={member} tag={delivery.tag} /> : null;
          })}
          {streaming.map(member => <div className="group-live" key={member.id} aria-live="polite"><button className="message-avatar member-avatar-link" aria-label={`打开 ${member.title} 的私聊`} onClick={() => open(member.id, true)}><BackendAvatar backend={member.backend} small /></button><div className="message-body"><div className="message-heading"><strong>{member.title}</strong><span className="message-kind">{t('bot.working')}</span></div>{live[member.id] ? <div className="bubble group-live-text"><Markdown text={live[member.id]} /></div> : <div className="bubble group-typing"><i /><i /><i /></div>}</div></div>)}
        </div>}
      <form className="message-composer group-composer bot-composer" onSubmit={submit}>
        <ImageAttachments sessionId={group.id} scope="groups" actions={<><VoiceInput sessionId={group.id} scope="groups" disabled={posting || uploading} onActive={setVoiceActive} insert={speech => setText(current => appendVoiceText(current, speech))} /><span title={t('bot.hint')}>{t('bot.hint')}{text && <small className="draft-note">草稿保留 · Enter 发送 · Shift + Enter 换行</small>}</span><button className="button primary small-button" disabled={!!busy || posting || uploading || voiceActive || (!text.trim() && !images.length)}>{busy === 'message' ? <LoaderCircle size={14} className="spin" /> : <Send size={14} />}{t('bot.send')}</button></>} items={images} onChange={update => {
          const saved = JSON.parse(currentDraftRef.current) as GroupDraft;
          saved.attachments = update(saved.attachments);
          currentDraftRef.current = JSON.stringify(saved);
          try { sessionStorage.setItem(`sessiondeck.group-draft.${group.id}`, currentDraftRef.current); } catch { /* Optional storage. */ }
          setImages(saved.attachments);
        }} onBusy={setUploading} disabled={posting}>
        <textarea ref={composerRef} disabled={posting} aria-label={t('bot.composerLabel')} onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          if (historyKeyDown(event)) return;
          // Enter sends, Shift+Enter inserts a newline, like private chats.
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); }
        }} placeholder={t('bot.placeholder')} value={text} onChange={event => setText(event.target.value)} rows={3} maxLength={30000} />
        </ImageAttachments>
        {localError && <p role="alert" className="form-error">{localError}</p>}
      </form>
    </div>
    {!compact && membersAside && <aside className="topic-members" aria-label={t('topic.members', { count: activeMembers.length })}>
      <h3>{t('topic.members', { count: activeMembers.length })}</h3>
      <div className="topic-coordinator-row" title={coordinator ? `${t('coordinator.name')} · ${coordinator.model}` : t('coordinator.notReady')}><span className="topic-member-avatar"><CoordinatorAvatar coordinator={coordinator} small /></span><span className="topic-member-text"><strong>{t('coordinator.name')}</strong><small>{coordinator ? `${t('coordinator.role')} · ${coordinator.model}` : t('coordinator.notReady')}</small></span></div>
      <ul>{activeMembers.map(member => <li key={member.id}>
        <button className="topic-member" onClick={() => open(member.id, true)} title={`打开 ${member.title} 的会话`}><span className="topic-member-avatar"><BackendAvatar backend={member.backend} small /><i className={`presence ${member.status === 'running' ? 'working' : member.running ? 'online' : 'offline'}`} /></span><span className="topic-member-text"><strong>{member.title}</strong>{member.createdBy === 'bot' && <span className="bot-created">{t('bot.createdByBot')}</span>}<StatusBadge session={member} />{member.report && <small className={`topic-member-report ${member.report.outcome}`} title={member.report.summary}>{t(member.report.outcome === 'succeeded' ? 'topic.reportDone' : 'topic.reportFailed')} · {member.report.summary.replace(/\s+/g, ' ').slice(0, 60)}</small>}</span></button>
      </li>)}</ul>
      <button className="text-button" onClick={addMember}><Plus size={13} />{t('bot.newSession')}</button>
    </aside>}
    </div>
  </section>;
}
