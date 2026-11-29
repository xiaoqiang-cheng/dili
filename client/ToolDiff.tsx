import { useMemo } from 'react';
import DiffView, { DiffStats } from './DiffView';
import { editFromToolInput, looksLikeDiff, splitUnifiedDiff, unifiedDiff } from './synth-diff';
import { useDiffReview } from './useDiffReview';

/** A file change inside a reply, shown as a diff you can annotate (Orca / T3
 * file-change cards). Patches render as they are; Edit / Write style tool
 * calls get a diff synthesised from before / after. Null when there is none. */
export function toolDiffText(title: string, text: string, output?: string): string | null {
  if (output && looksLikeDiff(output)) return output;
  if (text && looksLikeDiff(text)) return text;
  const edit = editFromToolInput(title, text);
  return edit ? unifiedDiff(edit.path, edit.before, edit.after) || null : null;
}

const MAX_DIFF = 200_000;

export default function ToolDiff({ sessionId, diff }: { sessionId: string; diff: string }) {
  const files = useMemo(() => splitUnifiedDiff(diff.length > MAX_DIFF ? diff.slice(0, MAX_DIFF) : diff), [diff]);
  return <div className="tool-diff">
    {files.map((file, index) => <ToolDiffFile key={`${file.path}:${index}`} sessionId={sessionId} path={file.path || `change-${index + 1}`} diff={file.diff} />)}
    {diff.length > MAX_DIFF && <p className="workspace-note">差异过长，只显示前 200 KB。</p>}
  </div>;
}

function ToolDiffFile({ sessionId, path, diff }: { sessionId: string; path: string; diff: string }) {
  const review = useDiffReview(sessionId, 'chat', path, sessionId);
  return <section className="tool-diff-file">
    <header><bdi title={path}>{path}</bdi><DiffStats diff={diff} /></header>
    <DiffView diff={diff} mode="inline" annotate={review.annotate} />
    {review.bar}
  </section>;
}
