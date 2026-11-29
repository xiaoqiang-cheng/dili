import test from 'node:test';
import assert from 'node:assert/strict';
import { projectCoordinator } from './coordinator-model.ts';

const info = { backend: 'dsh' as const, model: 'deepseek-v4-flash', sources: [{ id: 'dsh' as const, model: 'deepseek-v4-flash' }, { id: 'pi' as const, model: 'gpt-5-mini' }] };

test('a project without overrides shows the default 嘀哩', () => {
  assert.equal(projectCoordinator(undefined, info), info);
  assert.equal(projectCoordinator({}, info), info);
  assert.equal(projectCoordinator({ model: '  ' }, info), info);
  assert.equal(projectCoordinator(undefined, null), null);
});

test('overrides pick another configured source or just the model, and never invent a key', () => {
  assert.deepEqual(projectCoordinator({ source: 'pi' }, info), { ...info, backend: 'pi', model: 'gpt-5-mini' });
  assert.deepEqual(projectCoordinator({ source: 'pi', model: 'o4' }, info), { ...info, backend: 'pi', model: 'o4' });
  assert.deepEqual(projectCoordinator({ model: 'deepseek-v4-pro' }, info), { ...info, model: 'deepseek-v4-pro' });
  assert.deepEqual(projectCoordinator({ source: 'dsh', model: 'deepseek-v4-pro' }, info), { ...info, model: 'deepseek-v4-pro' });
  assert.equal(projectCoordinator({ source: 'pi' }, { ...info, sources: info.sources.slice(0, 1) }), null, 'a source without a key is not configured');
  assert.equal(projectCoordinator({ source: 'pi' }, null), null);
});
