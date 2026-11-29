/**
 * Folding of tool activity in a conversation, the way T3 Code's activity log
 * does it: consecutive tool / command / file-change steps between two messages
 * form one group, and a display mode decides how much of a group is shown.
 *
 *   all      every step, grouped under a "N 个步骤" header
 *   hideDone finished steps collapse into a count; running and failed stay
 *   final    only the conversation; each group is one "已折叠 N 个步骤" chip
 */
export type ToolDisplay = 'all' | 'hideDone' | 'final';
export const TOOL_DISPLAYS: ToolDisplay[] = ['all', 'hideDone', 'final'];
export const TOOL_DISPLAY_KEY = 'dili.chat.tools';

export type StepKind = 'step-running' | 'step-done' | 'step-failed' | 'message';

export type Segment<T> =
  | { kind: 'item'; item: T }
  | { kind: 'steps'; key: string; all: T[]; shown: T[]; running: number; failed: number; hiddenDone: number };

export function readToolDisplay(read: (key: string) => string | null): ToolDisplay {
  const value = read(TOOL_DISPLAY_KEY);
  return TOOL_DISPLAYS.includes(value as ToolDisplay) ? value as ToolDisplay : 'all';
}
export const nextToolDisplay = (current: ToolDisplay): ToolDisplay => TOOL_DISPLAYS[(TOOL_DISPLAYS.indexOf(current) + 1) % TOOL_DISPLAYS.length];

export function foldSteps<T extends { id: string }>(items: T[], classify: (item: T) => StepKind, display: ToolDisplay): Segment<T>[] {
  const result: Segment<T>[] = [];
  let group: T[] = [];
  const flush = () => {
    if (!group.length) return;
    const running = group.filter(item => classify(item) === 'step-running').length;
    const failed = group.filter(item => classify(item) === 'step-failed').length;
    const shown = display === 'all' ? group : display === 'hideDone' ? group.filter(item => classify(item) !== 'step-done') : [];
    result.push({ kind: 'steps', key: group[0].id, all: group, shown, running, failed, hiddenDone: display === 'all' ? 0 : group.length - running - failed });
    group = [];
  };
  for (const item of items) {
    if (classify(item) === 'message') { flush(); result.push({ kind: 'item', item }); }
    else group.push(item);
  }
  flush();
  return result;
}
