import type { CoordinatorInfo } from '../shared/types';
import { BackendAvatar } from './App';

/** 嘀哩 wears the avatar of the agent whose API it runs on; before an API is
 * configured it shows its own mark, so the page never claims a backend it lacks. */
export default function CoordinatorAvatar({ coordinator, small = false }: { coordinator?: CoordinatorInfo | null; small?: boolean }) {
  if (coordinator) return <span className={`coordinator-avatar as-backend${small ? ' small' : ''}`} title={`嘀哩 · ${coordinator.model}`} aria-hidden="true"><BackendAvatar backend={coordinator.backend} small /><i className="coordinator-mark">嘀</i></span>;
  return <span className={`coordinator-avatar${small ? ' small' : ''}`} aria-hidden="true">嘀</span>;
}
