import type { CoordinatorInfo, CoordinatorSettings, CoordinatorSource } from '../shared/types.ts';
import { COORDINATOR_MODEL } from './coordinator.ts';
import type { LlmApi } from './llm.ts';

/**
 * Which managed API 嘀哩 borrows. The owner's default is the saved source, else
 * the first provider with a key; a project may override source and / or model.
 * An explicit choice whose provider has no key resolves to null: the project
 * then shows "not configured" instead of quietly running on another provider.
 */
export interface ManagedApi { baseUrl: string; model: string; apiKey: string; source: CoordinatorSource }
export interface CoordinatorConfigDeps {
  settings(): CoordinatorSettings;
  managedApi(only?: CoordinatorSource): Promise<ManagedApi | null>;
  managedSources(): Promise<{ id: CoordinatorSource; model: string }[]>;
  projectBot(groupId: string): CoordinatorSettings | undefined;
  /** `SESSIONDECK_COORDINATOR_MODEL`: forces one model everywhere. */
  envModel?: string;
}

const MODEL = /^[\x21-\x7e]{1,100}$/;

export class CoordinatorConfig {
  constructor(private readonly deps: CoordinatorConfigDeps) {}
  /** The model used on a source when nobody chose one: cheap and fast on dsh, the provider's own on Pi. */
  defaultModel(source: CoordinatorSource, nativeModel: string): string {
    return this.deps.envModel?.trim() || (source === 'dsh' ? COORDINATOR_MODEL : nativeModel || COORDINATOR_MODEL);
  }
  async base(): Promise<{ api: ManagedApi; model: string } | null> {
    const settings = this.deps.settings();
    const api = await this.deps.managedApi(settings.source).catch(() => null);
    return api ? { api, model: settings.model?.trim() || this.defaultModel(api.source, api.model) } : null;
  }
  /** The API for a project's 嘀哩, or the default when no project is given. */
  async api(groupId?: string): Promise<LlmApi | null> {
    const base = await this.base();
    const bot = groupId ? this.deps.projectBot(groupId) : undefined;
    if (bot?.source && bot.source !== base?.api.source) {
      const api = await this.deps.managedApi(bot.source).catch(() => null);
      return api ? { baseUrl: api.baseUrl, apiKey: api.apiKey, model: bot.model?.trim() || this.defaultModel(api.source, api.model) } : null;
    }
    return base ? { baseUrl: base.api.baseUrl, apiKey: base.api.apiKey, model: bot?.model?.trim() || base.model } : null;
  }
  /** What the client shows: the default and every source it could switch to. Never a key. */
  async info(): Promise<CoordinatorInfo | null> {
    const base = await this.base();
    if (!base) return null;
    const sources = await this.deps.managedSources().catch(() => []);
    return { backend: base.api.source, model: base.model, sources: sources.map(item => ({ id: item.id, model: this.defaultModel(item.id, item.model) })) };
  }
}

/** Validates a settings / override body. `null` clears; unknown sources and
 * odd model names are rejected rather than stored. Returns undefined when empty. */
export function parseCoordinatorSettings(value: unknown, fail: (message: string) => never): CoordinatorSettings | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) fail('嘀哩设置无效');
  const { source, model: rawModel } = value as { source?: unknown; model?: unknown };
  const model = typeof rawModel === 'string' ? rawModel.trim() : rawModel;
  if (source !== undefined && source !== null && source !== '' && source !== 'dsh' && source !== 'pi') fail('嘀哩的 API 来源只能是 dsh 或 pi');
  if (model !== undefined && model !== null && model !== '' && (typeof model !== 'string' || !MODEL.test(model))) fail('模型名无效：最多 100 个可见 ASCII 字符');
  const parsed: CoordinatorSettings = { ...(source === 'dsh' || source === 'pi' ? { source } : {}), ...(typeof model === 'string' && model ? { model } : {}) };
  return Object.keys(parsed).length ? parsed : undefined;
}
