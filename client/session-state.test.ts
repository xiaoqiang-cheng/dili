import test from 'node:test';
import assert from 'node:assert/strict';
import { glyphTone, groupGlyph, restartable, sessionGlyph } from './session-state.ts';

const s = (status: string, extra: Record<string, unknown> = {}) => ({ status, running: status === 'running', ...extra }) as never;

test('each status maps to one glyph; a finished report turns idle into done or failed', () => {
  assert.equal(sessionGlyph(s('running')), 'working');
  assert.equal(sessionGlyph(s('waiting_input')), 'idle', 'waiting for input is the normal idle state');
  assert.equal(sessionGlyph(s('waiting_approval')), 'needs-you');
  assert.equal(sessionGlyph(s('error')), 'failed');
  assert.equal(sessionGlyph(s('unknown')), 'unknown');
  assert.equal(sessionGlyph(s('idle')), 'idle');
  assert.equal(sessionGlyph(s('stopped')), 'idle');
  assert.equal(sessionGlyph(s('stopped', { report: { outcome: 'succeeded' } })), 'done');
  assert.equal(sessionGlyph(s('idle', { report: { outcome: 'failed' } })), 'failed');
  assert.equal(sessionGlyph(s('running', { report: { outcome: 'succeeded' } })), 'working', 'a new run outranks an old report');
});

test('idle and done share one tone; error and a failed report share the other; needs-you is its own', () => {
  assert.equal(glyphTone('idle'), 'ok');
  assert.equal(glyphTone('done'), 'ok');
  assert.equal(glyphTone('failed'), 'bad');
  assert.equal(glyphTone('needs-you'), 'wait');
  assert.equal(glyphTone(sessionGlyph(s('waiting_input'))), 'ok');
  assert.equal(glyphTone(sessionGlyph(s('waiting_approval'))), 'wait');
  assert.equal(glyphTone('working'), 'working');
  assert.equal(glyphTone('unknown'), 'unknown');
  // A status error and an idle session with a failed report map to the same glyph,
  // so they also share the same tone.
  assert.equal(glyphTone(sessionGlyph(s('error'))), glyphTone(sessionGlyph(s('idle', { report: { outcome: 'failed' } }))));
});

test('needs-you outranks everything in a group; empty is idle', () => {
  assert.equal(groupGlyph([s('running'), s('waiting_approval')]), 'needs-you');
  assert.equal(groupGlyph([s('running'), s('waiting_input')]), 'working', 'waiting_input is idle and does not outrank working');
  assert.equal(groupGlyph([s('running'), s('error')]), 'failed');
  assert.equal(groupGlyph([s('idle'), s('running')]), 'working');
  assert.equal(groupGlyph([]), 'idle');
});

test('only a stopped or failed session with a native identity is restartable', () => {
  const base = { running: false, archived: false, forkPending: false, nativeSessionId: 'n' };
  assert.equal(restartable({ ...base, status: 'error' } as never), true);
  assert.equal(restartable({ ...base, status: 'stopped' } as never), true);
  assert.equal(restartable({ ...base, status: 'idle' } as never), false);
  assert.equal(restartable({ ...base, status: 'error', nativeSessionId: null } as never), false);
  assert.equal(restartable({ ...base, status: 'error', running: true } as never), false);
  assert.equal(restartable({ ...base, status: 'error', archived: true } as never), false);
  assert.equal(restartable({ ...base, status: 'stopped', forkPending: true } as never), false);
});
