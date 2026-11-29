import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, CircleAlert, LoaderCircle, Wrench } from 'lucide-react';
import { t } from '../shared/i18n';
import { nextToolDisplay, type Segment, type ToolDisplay } from './chat-fold';

/** One run of tool steps. Folded steps are one click away; nothing is lost. */
export function StepGroup<T extends { id: string }>({ segment, render, as: Tag = 'div' }: { segment: Extract<Segment<T>, { kind: 'steps' }>; render: (item: T) => ReactNode; as?: 'div' | 'li' }) {
  const [revealed, setRevealed] = useState(false);
  const items = revealed ? segment.all : segment.shown;
  const folded = segment.all.length - items.length;
  const state = segment.running ? t('chat.stepsRunning', { count: segment.running }) : segment.failed ? t('chat.stepsFailed', { count: segment.failed }) : '';
  return <Tag className={`chat-steps${items.length ? '' : ' chat-steps-folded'}${segment.failed ? ' has-failed' : ''}`} data-chat-steps={segment.key}>
    <button type="button" className="chat-steps-head" aria-expanded={!!items.length} onClick={() => setRevealed(value => !value)}>
      {items.length ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      {segment.running ? <LoaderCircle size={13} className="spin" /> : segment.failed ? <CircleAlert size={13} /> : <Wrench size={13} />}
      <span>{t('chat.steps', { count: segment.all.length })}</span>
      {state && <small>{state}</small>}
      {folded > 0 && <small className="chat-steps-hidden">{t('chat.stepsHidden', { count: folded })}</small>}
    </button>
    {items.length > 0 && <div className="chat-steps-body">{items.map(render)}</div>}
  </Tag>;
}

/** Toolbar control cycling the tool display mode; the label says what is shown now. */
export function ToolDisplayButton({ value, onChange }: { value: ToolDisplay; onChange: (next: ToolDisplay) => void }) {
  const label = t(value === 'all' ? 'chat.tools.all' : value === 'hideDone' ? 'chat.tools.hideDone' : 'chat.tools.final');
  return <button type="button" className="icon-button" aria-label={label} title={`${label} · ${t('chat.tools.cycle')}`} onClick={() => onChange(nextToolDisplay(value))}><Wrench size={14} /><span>{label}</span></button>;
}
