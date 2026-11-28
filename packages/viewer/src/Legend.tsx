import { KIND } from './kinds.tsx';
import s from './Legend.module.css';

export type LineKind = 'call' | 'async' | 'route' | 'impact' | 'step' | 'trail' | 'next' | 'line';

const LINES: Record<LineKind, string> = {
  call: 'Call',
  async: 'Event (async)',
  route: 'Selected route',
  impact: 'Depends on selection',
  step: 'Current step',
  trail: 'Steps done',
  next: 'Steps to come',
  line: 'Open line',
};

/** The key: the kinds and line types on this level, drawn the way the panel draws them. */
export function Legend({ kinds, lines, changes }: { kinds: Set<string>; lines: Set<LineKind>; changes?: boolean }) {
  const shown = Object.entries(KIND).filter(([id]) => kinds.has(id));
  if (!shown.length) return null;
  return (
    <div className={s.legend} role="group" aria-label="Key">
      <ul className={s.group}>
        {shown.map(([id, { label, icon: Icon }]) => (
          <li key={id} className={s.row} data-kind={id}>
            <span className={s.swatch} aria-hidden>
              <Icon size={12} strokeWidth={2.25} />
            </span>
            {label}
          </li>
        ))}
      </ul>
      {changes && (
        <ul className={s.group}>
          {(['added', 'removed', 'changed'] as const).map((c) => (
            <li key={c} className={s.row}>
              <span className={s.change} data-change={c} aria-hidden />
              {c === 'added' ? 'Added' : c === 'removed' ? 'Removed' : 'Changed'}
            </li>
          ))}
        </ul>
      )}
      {lines.size > 0 && (
        <ul className={s.group}>
          {(Object.keys(LINES) as LineKind[])
            .filter((l) => lines.has(l))
            .map((l) => (
              <li key={l} className={s.row}>
                <svg className={s.line} data-line={l} width="30" height="12" viewBox="0 0 30 12" aria-hidden>
                  <path className={s.rail} d="M1,6 H24" />
                  <path className={s.head} d="M29,6 L22,2 V10 Z" />
                </svg>
                {LINES[l]}
              </li>
            ))}
        </ul>
      )}
    </div>
  );
}
