import type { Delivery, GroupMessage } from '../shared/types';

/**
 * The project page is one conversation with 嘀哩. Task messages and the
 * members' answers are not separate chat bubbles: they become one execution
 * card, so the user reads "what I asked → what the bot decided → what the
 * executors answered" instead of a group channel.
 *
 * This module is the pure layout split: which messages stay in the
 * conversation, which fold into a card, and how a card's state is derived.
 */

export type RunState = 'queued' | 'working' | 'replied' | 'failed' | 'uncertain' | 'cancelled';
export type CardState = 'queued' | 'working' | 'replied' | 'failed' | 'uncertain' | 'cancelled';

export interface TaskRun {
  delivery: Omit<Delivery, 'text'>;
  reply?: GroupMessage;
  state: RunState;
}

export interface TaskCard {
  message: GroupMessage;
  runs: TaskRun[];
  state: CardState;
  replied: number;
  total: number;
}

export type TimelineEntry =
  | { kind: 'message'; message: GroupMessage }
  | { kind: 'task'; card: TaskCard }
  | { kind: 'result'; message: GroupMessage };

const replyState = (delivery: Omit<Delivery, 'text'>, reply?: GroupMessage): RunState => {
  if (delivery.status === 'cancelled') return 'cancelled';
  if (delivery.status === 'unknown') return 'uncertain';
  if (reply?.failed) return 'failed';
  if (reply) return 'replied';
  if (delivery.status === 'pending') return 'queued';
  return 'working';
};

/** A task card's overall state: the most urgent thing the user must notice. */
export function cardState(runs: TaskRun[]): CardState {
  const active = runs.filter(run => run.state !== 'cancelled');
  if (!active.length) return runs.length ? 'cancelled' : 'queued';
  if (active.some(run => run.state === 'uncertain')) return 'uncertain';
  if (active.some(run => run.state === 'failed')) return 'failed';
  if (active.every(run => run.state === 'replied')) return 'replied';
  if (active.some(run => run.state === 'queued')) return 'queued';
  return 'working';
}

export function buildProjectTimeline(
  messages: GroupMessage[],
  deliveries: Omit<Delivery, 'text'>[],
): TimelineEntry[] {
  const byMessage = new Map<string, Omit<Delivery, 'text'>[]>();
  for (const delivery of deliveries) {
    const list = byMessage.get(delivery.messageId);
    if (list) list.push(delivery); else byMessage.set(delivery.messageId, [delivery]);
  }
  const byId = new Map(messages.map(message => [message.id, message]));
  // A reply is shown inside its delivery's task card, never twice in the chat.
  const folded = new Set<string>();
  for (const delivery of deliveries) if (delivery.replyMessageId) folded.add(delivery.replyMessageId);

  const entries: TimelineEntry[] = [];
  for (const message of messages) {
    if (message.kind === 'task') {
      const runs = (byMessage.get(message.id) ?? []).map(delivery => {
        const reply = delivery.replyMessageId ? byId.get(delivery.replyMessageId) : undefined;
        return { delivery, ...(reply ? { reply } : {}), state: replyState(delivery, reply) } as TaskRun;
      });
      const counted = runs.filter(run => run.state !== 'cancelled');
      entries.push({
        kind: 'task',
        card: {
          message,
          runs,
          state: cardState(runs),
          replied: counted.filter(run => run.state === 'replied').length,
          total: counted.length,
        },
      });
      continue;
    }
    if (message.kind === 'reply' && folded.has(message.id)) continue;
    if (message.kind === 'result') { entries.push({ kind: 'result', message }); continue; }
    // Orphan replies (for example a join briefing) keep their text in the chat.
    entries.push({ kind: 'message', message });
  }
  return entries;
}
