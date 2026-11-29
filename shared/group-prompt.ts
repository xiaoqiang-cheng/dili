import type { Group, GroupMessage } from './types.ts';

/** Placeholders: {{group}} {{goal}} {{member}} {{workspace}}. Sent with the
 * first task after a session joins a project, and again after the project's
 * settings change. Sessions in a project keep their own directories. */
export const DEFAULT_PROJECT_PROMPT = `你是项目「{{group}}」里的会话「{{member}}」。项目说明：{{goal}}

{{workspace}}

协作规则：
- 以「【项目】」开头的消息来自项目时间线；你在本会话中的其他上下文仍然有效。
- 你对每条项目消息的最后回答会自动显示在项目里。用户也可能直接在本会话里和你对话，这些对话同样会同步到项目。
- 项目里还有其他会话；需要它们配合时，在回答中写明需要谁做什么，不要假设它们已经完成了没有写明的工作。`;

const TAG = /^T-[0-9a-f]{4,8}$/;
export const isTaskTag = (value: string) => TAG.test(value);
export const taskTagLine = (tag: string) => `任务编号：${tag}`;

/** Where this member works relative to the group workspace. */
export interface MemberWorkspace { shared?: string; cwd: string; branch?: string }

export function workspaceRule(workspace?: MemberWorkspace): string {
  if (!workspace) return '';
  if (workspace.branch) return `工作区：你在独立的 Git 工作树中工作（目录 ${workspace.cwd}，分支 ${workspace.branch}），从项目目录 ${workspace.shared ?? '当前仓库'} 分出。只修改这个工作树；完成后提交你的改动（git commit），由用户决定是否合并回群工作区。`;
  if (workspace.shared && workspace.shared !== workspace.cwd) return `工作区：你的工作目录 ${workspace.cwd} 与群工作区 ${workspace.shared} 不同，其他成员的改动不会出现在你的目录里。`;
  return `工作区：所有成员共用工作目录 ${workspace.cwd}。开始前先查看当前文件和 git 状态，其他成员可能已经修改了文件；不要覆盖或回退他人未提交的改动。`;
}

type GroupSettings = Pick<Group, 'title' | 'goal' | 'prompt'>;

/** The project prompt with placeholders filled. A custom prompt without the
 * workspace placeholder still tells the session where it works. Only an
 * isolated worktree is worth pointing out: project sessions keep their own directories. */
export function groupRules(group: GroupSettings, member: string, workspace?: MemberWorkspace): string {
  const template = group.prompt?.trim() || DEFAULT_PROJECT_PROMPT;
  const rule = workspace?.branch ? workspaceRule(workspace) : '';
  return (template.includes('{{workspace}}') ? template : rule ? `${template}\n\n{{workspace}}` : template)
    .replaceAll('{{group}}', group.title).replaceAll('{{goal}}', group.goal.trim() || '见项目讨论').replaceAll('{{member}}', member)
    .replaceAll('{{workspace}}', rule).replace(/\n{3,}/g, '\n\n');
}

/** Identifies the rules a member last received; a change triggers a full resend. */
export function briefingVersion(group: GroupSettings & Pick<Group, 'workspace'>, workspace?: MemberWorkspace): string {
  const value = JSON.stringify([group.title, group.goal, group.prompt ?? '', group.workspace ?? '', workspace?.cwd ?? '', workspace?.branch ?? '']);
  let hash = 0;
  for (let index = 0; index < value.length; index++) hash = (Math.imul(hash, 31) + value.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(16);
}

const MAX_RECENT = 1200;
const clip = (text: string, max: number) => { const value = text.trim(); return value.length > max ? value.slice(0, max - 1) + '…' : value; };

export interface GroupTaskInput {
  group: GroupSettings & Pick<Group, 'workspace'>;
  member: string;
  workspace?: MemberWorkspace;
  task: string;
  tag: string;
  /** Referenced member answers, oldest first. */
  references?: Pick<GroupMessage, 'senderName' | 'text'>[];
  /** The member never received the current rules (new format, or settings changed). */
  includeRules?: boolean;
  /** With the rules: the project description and latest answers for a late joiner. */
  history?: Pick<GroupMessage, 'senderName' | 'text'>[];
}

const MAX_REFERENCE = 8000;

/** What a member receives when @-assigned: a short task header, the quoted
 * answers and the task. The full rules ride along only when they changed. */
export function buildGroupTask({ group, member, task, tag, references = [], workspace, includeRules = false, history = [] }: GroupTaskInput): string {
  const header = [`【项目】${taskTagLine(tag)} · 项目「${group.title}」`];
  // Sessions in an isolated worktree get reminded every time.
  if (!includeRules && workspace?.branch) header.push(workspaceRule(workspace));
  const quoted = references.map(reference => `### ${reference.senderName} 的回答\n${clip(reference.text, MAX_REFERENCE)}${reference.text.trim().length > MAX_REFERENCE ? '\n（内容过长已截断，完整回答见项目）' : ''}`);
  const background = includeRules && history.length
    ? ['## 项目至今的讨论（仅供了解背景，不是给你的任务）', ...history.map(entry => `### ${entry.senderName}\n${clip(entry.text, MAX_RECENT)}`)]
    : [];
  return [
    header.join('\n'),
    ...(includeRules ? ['## 项目说明', groupRules(group, member, workspace)] : []),
    ...background,
    ...(quoted.length ? ['## 引用的回答', ...quoted] : []),
    '## 项目消息', task.trim(),
  ].join('\n\n');
}

const MAX_PREVIEW = 160;
/** A one-line preview for the group card. */
export function replyPreview(text: string): string { return clip(text.replace(/\s+/g, ' '), MAX_PREVIEW); }
