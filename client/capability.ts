import type { BackendInfo, Session } from '../shared/types';
import { t } from '../shared/i18n';

/**
 * Why a feature is unavailable, said out loud (Orca: capabilities are probed,
 * and a missing one greys the control with a reason instead of hiding it).
 */
export type Feature = 'fork' | 'graphicalChat' | 'images' | 'autoMode' | 'mcp' | 'interrupt';
export interface Availability { ok: boolean; reason?: string }

export function availability(feature: Feature, backend: BackendInfo | undefined, session?: Pick<Session, 'backend' | 'nativeSessionId' | 'forkPending'>, demo = false): Availability {
  if (!backend) return { ok: false, reason: t('capability.noBackend') };
  if (!backend.installed) return { ok: false, reason: t('capability.notInstalled', { name: backend.label }) };
  switch (feature) {
    case 'fork':
      if (!backend.capabilities.fork) return { ok: false, reason: t('capability.noFork', { name: backend.label }) };
      if (session && (!session.nativeSessionId || session.forkPending)) return { ok: false, reason: t('capability.forkNeedsNative') };
      return { ok: true };
    case 'graphicalChat':
      if (demo) return { ok: false, reason: t('capability.demo') };
      return backend.capabilities.graphicalChat ? { ok: true } : { ok: false, reason: t('capability.noGraphicalChat', { name: backend.label }) };
    case 'images':
      return backend.id === 'dsh' ? { ok: false, reason: t('capability.noImages', { name: backend.label }) } : { ok: true };
    case 'autoMode':
      return backend.capabilities.autoMode ? { ok: true } : { ok: false, reason: t('capability.noAutoMode', { name: backend.label }) };
    case 'mcp':
      return backend.capabilities.mcp ? { ok: true } : { ok: false, reason: t('capability.noMcp', { name: backend.label }) };
    case 'interrupt':
      return backend.capabilities.graphicalChat ? { ok: true } : { ok: false, reason: t('capability.noInterrupt', { name: backend.label }) };
  }
}
