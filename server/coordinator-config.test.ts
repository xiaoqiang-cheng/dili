import test from 'node:test';
import assert from 'node:assert/strict';
import type { CoordinatorSettings, CoordinatorSource } from '../shared/types.ts';
import { CoordinatorConfig, parseCoordinatorSettings, type ManagedApi } from './coordinator-config.ts';

const keys: Record<CoordinatorSource, ManagedApi | null> = {
  dsh: { baseUrl: 'https://dsh.example/v1', apiKey: 'k-dsh', model: 'deepseek-v4-pro', source: 'dsh' },
  pi: { baseUrl: 'https://pi.example/v1', apiKey: 'k-pi', model: 'gpt-5-mini', source: 'pi' },
};
function config(settings: CoordinatorSettings, bots: Record<string, CoordinatorSettings | undefined> = {}, available: CoordinatorSource[] = ['dsh', 'pi'], envModel?: string) {
  const managedApi = async (only?: CoordinatorSource) => { for (const id of only ? [only] : (['dsh', 'pi'] as const)) if (available.includes(id)) return keys[id]; return null; };
  return new CoordinatorConfig({ settings: () => settings, managedApi, managedSources: async () => available.map(id => ({ id, model: keys[id]!.model })), projectBot: id => bots[id], envModel });
}

test('the default is the saved source and model, else the first provider with a key and its cheap model', async () => {
  assert.deepEqual(await config({}).api(), { baseUrl: 'https://dsh.example/v1', apiKey: 'k-dsh', model: 'deepseek-v4-flash' });
  assert.deepEqual(await config({}, {}, ['pi']).api(), { baseUrl: 'https://pi.example/v1', apiKey: 'k-pi', model: 'gpt-5-mini' }, 'Pi keeps its own model');
  assert.deepEqual(await config({ source: 'pi', model: 'o4-mini' }).api(), { baseUrl: 'https://pi.example/v1', apiKey: 'k-pi', model: 'o4-mini' });
  assert.equal(await config({ source: 'pi' }, {}, ['dsh']).api(), null, 'an explicit source without a key does not fall back');
  assert.equal(await config({}, {}, []).api(), null);
});

test('the environment model wins everywhere', async () => {
  assert.equal((await config({ model: 'x' }, { P: { source: 'pi' } }, ['dsh', 'pi'], 'forced').api())!.model, 'x', 'a saved model still beats the env default for the base');
  assert.equal((await config({}, { P: { source: 'pi' } }, ['dsh', 'pi'], 'forced').api('P'))!.model, 'forced');
});

test('a project override switches source or model and shows up in info only as the default', async () => {
  const bots = { same: { model: 'deepseek-v4-pro' }, other: { source: 'pi' as const }, both: { source: 'pi' as const, model: 'o4' }, missing: { source: 'pi' as const } };
  const full = config({}, bots);
  assert.equal((await full.api('same'))!.model, 'deepseek-v4-pro');
  assert.deepEqual(await full.api('other'), { baseUrl: 'https://pi.example/v1', apiKey: 'k-pi', model: 'gpt-5-mini' });
  assert.equal((await full.api('both'))!.model, 'o4');
  assert.equal((await full.api('unknown'))!.model, 'deepseek-v4-flash');
  assert.equal(await config({}, bots, ['dsh']).api('missing'), null);
  assert.deepEqual(await full.info(), { backend: 'dsh', model: 'deepseek-v4-flash', sources: [{ id: 'dsh', model: 'deepseek-v4-flash' }, { id: 'pi', model: 'gpt-5-mini' }] });
  assert.doesNotMatch(JSON.stringify(await full.info()), /k-dsh|k-pi|apiKey/, 'no key reaches the client');
});

test('settings bodies are validated and normalised', () => {
  const fail = (message: string): never => { throw new Error(message); };
  assert.equal(parseCoordinatorSettings(null, fail), undefined);
  assert.equal(parseCoordinatorSettings({ source: '', model: '  ' }, fail), undefined);
  assert.deepEqual(parseCoordinatorSettings({ source: 'pi', model: ' o4 ' }, fail), { source: 'pi', model: 'o4' });
  assert.deepEqual(parseCoordinatorSettings({ model: 'deepseek-v4-pro' }, fail), { model: 'deepseek-v4-pro' });
  assert.throws(() => parseCoordinatorSettings({ source: 'claude' }, fail), /dsh 或 pi/);
  assert.throws(() => parseCoordinatorSettings({ model: '模型' }, fail), /模型名无效/);
  assert.throws(() => parseCoordinatorSettings({ model: 'a'.repeat(101) }, fail), /模型名无效/);
  assert.throws(() => parseCoordinatorSettings(['dsh'], fail), /无效/);
});
