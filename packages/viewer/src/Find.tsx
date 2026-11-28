import { useEffect, useMemo, useRef, useState } from 'react';
import type { Graph } from '@arkiviz/core';
import { subline } from './model.ts';
import s from './Find.module.css';

/** Subsequence match, scored by how early and how tight the hit is. */
function score(q: string, text: string): number {
  let at = -1;
  let gaps = 0;
  for (const ch of q) {
    const next = text.indexOf(ch, at + 1);
    if (next < 0) return -1;
    if (at >= 0) gaps += next - at - 1;
    at = next;
  }
  return 1000 - gaps * 4 - text.indexOf(q[0]!);
}

export function Find({ graph, open, placeholder, onClose, onGo }: { graph: Graph; open: boolean; placeholder?: string; onClose: () => void; onGo: (id: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => {
    const d = dialog.current!;
    if (open && !d.open) {
      setQ('');
      setActive(0);
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open]);

  const results = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const all = [...graph.elements.values()];
    if (!needle) return all.slice(0, 12);
    return all
      .map((e) => ({ e, sc: Math.max(score(needle, e.name.toLowerCase()), score(needle, e.id.toLowerCase()) - 50) }))
      .filter((r) => r.sc >= 0)
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 12)
      .map((r) => r.e);
  }, [graph, q]);

  const go = (id: string) => {
    onGo(id);
    onClose();
  };

  return (
    <dialog ref={dialog} className={s.find} onClose={onClose} onClick={(e) => e.target === dialog.current && onClose()} aria-label={placeholder ?? 'Find a plate'}>
      <input
        className={s.input}
        autoFocus
        value={q}
        placeholder={placeholder ?? 'Find a system, container or component'}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, results.length - 1));
          else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
          else if (e.key === 'Enter' && results[active]) go(results[active]!.id);
          else return;
          e.preventDefault();
        }}
        role="combobox"
        aria-expanded="true"
        aria-controls="find-results"
        aria-activedescendant={results[active] ? `find-${active}` : undefined}
      />
      {results.length === 0 ? (
        <p className={s.empty}>No plate matches “{q}”. Try part of a name or an id like payments:api.</p>
      ) : (
        <ul id="find-results" role="listbox" className={s.list}>
          {results.map((e, i) => (
            <li
              key={e.id}
              id={`find-${i}`}
              role="option"
              aria-selected={i === active}
              className={s.row}
              data-active={i === active || undefined}
              onMouseMove={() => setActive(i)}
              onClick={() => go(e.id)}
            >
              <span className={s.name}>{e.name}</span>
              <span className={s.sub}>{subline(e)}</span>
              <code className={s.id}>{e.id}</code>
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}
