import test from 'node:test';
import assert from 'node:assert/strict';
import { foldSteps, nextToolDisplay, readToolDisplay, type StepKind } from './chat-fold.ts';

type Item = { id: string; kind: StepKind };
const item = (id: string, kind: StepKind): Item => ({ id, kind });
const items = [item('u1', 'message'), item('t1', 'step-done'), item('t2', 'step-done'), item('t3', 'step-failed'), item('a1', 'message'), item('t4', 'step-running'), item('t5', 'step-done')];
const classify = (value: Item) => value.kind;

test('consecutive steps between messages form one group with counts', () => {
  const segments = foldSteps(items, classify, 'all');
  assert.deepEqual(segments.map(segment => segment.kind), ['item', 'steps', 'item', 'steps']);
  const first = segments[1]; assert.ok(first.kind === 'steps');
  assert.deepEqual([first.key, first.all.length, first.shown.length, first.running, first.failed, first.hiddenDone], ['t1', 3, 3, 0, 1, 0]);
  const last = segments[3]; assert.ok(last.kind === 'steps');
  assert.deepEqual([last.shown.map(value => value.id), last.running], [['t4', 't5'], 1]);
});

test('hideDone keeps running and failed steps and counts the folded ones; final folds everything', () => {
  const hide = foldSteps(items, classify, 'hideDone');
  const first = hide[1]; assert.ok(first.kind === 'steps');
  assert.deepEqual([first.shown.map(value => value.id), first.hiddenDone], [['t3'], 2]);
  const last = hide[3]; assert.ok(last.kind === 'steps');
  assert.deepEqual([last.shown.map(value => value.id), last.hiddenDone], [['t4'], 1]);
  const final = foldSteps(items, classify, 'final');
  const group = final[1]; assert.ok(group.kind === 'steps');
  assert.deepEqual([group.shown.length, group.all.length, group.hiddenDone, group.failed], [0, 3, 2, 1]);
  assert.deepEqual(foldSteps([], classify, 'all'), []);
  assert.deepEqual(foldSteps([item('a', 'message')], classify, 'final').map(segment => segment.kind), ['item']);
});

test('the display preference falls back to all and cycles in order', () => {
  assert.equal(readToolDisplay(() => null), 'all');
  assert.equal(readToolDisplay(() => 'bogus'), 'all');
  assert.equal(readToolDisplay(() => 'final'), 'final');
  assert.deepEqual(['all', 'hideDone', 'final'].map(value => nextToolDisplay(value as never)), ['hideDone', 'final', 'all']);
});
