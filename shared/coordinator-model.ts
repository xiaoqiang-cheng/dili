import type { CoordinatorInfo, CoordinatorSettings } from './types.ts';

/** The 嘀哩 a project actually runs on: its own override when that source has
 * a key, else the default; null means "not configured", never a guess. */
export function projectCoordinator(bot: CoordinatorSettings | undefined, info: CoordinatorInfo | null): CoordinatorInfo | null {
  const source = bot?.source, model = bot?.model?.trim();
  if (!source && !model) return info;
  if (!info) return null;
  if (source && source !== info.backend) {
    // An older server may still send a coordinator without sources.
    const found = (info.sources ?? []).find(item => item.id === source);
    return found ? { ...info, backend: found.id, model: model || found.model } : null;
  }
  return { ...info, model: model || info.model };
}
