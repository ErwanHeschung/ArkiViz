import { CornerRightDown, X } from 'lucide-react';
import { ancestry, dependents, type Graph } from '@arkiviz/core';
import { childCount, ownerOf, subline, tagsOf } from './model.ts';
import s from './Schedule.module.css';

interface Props {
  graph: Graph;
  id: string;
  onGo: (id: string) => void;
  onDescend: (id: string) => void;
  impactOn: boolean;
  onImpact: () => void;
  onClose: () => void;
}

const inside = (g: Graph, id: string, root: string) => ancestry(g, id).includes(root);

/** The circuit schedule: everything the panel knows about one plate. */
export function Schedule({ graph, id, onGo, onDescend, impactOn, onImpact, onClose }: Props) {
  const e = graph.elements.get(id);
  if (!e) return null;
  const calls = graph.relations.filter((r) => inside(graph, r.from, id) && !inside(graph, r.to, id));
  const calledBy = graph.relations.filter((r) => inside(graph, r.to, id) && !inside(graph, r.from, id));
  const deps = [...dependents(graph, id)].sort((a, b) => a[1] - b[1]);
  const impact = deps.length;
  const kids = childCount(graph, id);
  const tags = tagsOf(graph, id);
  const name = (ref: string) => graph.elements.get(ref)?.name ?? ref;

  return (
    <aside id="schedule" className={s.schedule} aria-label={`Schedule for ${e.name}`}>
      <header className={s.head}>
        <div>
          <h2 className={s.title}>{e.name}</h2>
          <code className={s.id}>{e.id}</code>
        </div>
        <button className={s.close} onClick={onClose} aria-label="Close schedule">
          <X size={16} strokeWidth={1.75} aria-hidden />
        </button>
      </header>

      {e.stub ? (
        <p className={s.desc}>
          Another repo references <strong>{e.id}</strong>, but its model is not loaded here. Add its directory to see what is inside.
        </p>
      ) : (
        e.desc && <p className={s.desc}>{e.desc}</p>
      )}

      <dl className={s.rows}>
        <dt>Level</dt>
        <dd>{e.level}</dd>
        {(e.kind || e.tech) && (
          <>
            <dt>Kind</dt>
            <dd>{subline(e)}</dd>
          </>
        )}
        <dt>Owner</dt>
        <dd>{ownerOf(graph, id) ?? <span className={s.none}>not set</span>}</dd>
        <dt>Repo</dt>
        <dd>
          <code>{e.scope}</code>
        </dd>
        {tags.length > 0 && (
          <>
            <dt>Tags</dt>
            <dd className={s.tags}>
              {tags.map((t) => (
                <span key={t} className={s.tag}>
                  {t}
                </span>
              ))}
            </dd>
          </>
        )}
      </dl>

      <div className={s.actions}>
        {kids > 0 && (
          <button className={s.action} onClick={() => onDescend(id)}>
            <CornerRightDown size={15} strokeWidth={1.75} aria-hidden />
            Open its {kids} {kids > 1 ? 'parts' : 'part'}
          </button>
        )}
        <button className={s.action} data-impact data-on={impactOn || undefined} onClick={onImpact} disabled={impact === 0}>
          <span className={s.lamp} aria-hidden />
          {impact === 0 ? 'Nothing depends on it' : impactOn ? 'Hide impact' : `Show the ${impact} that depend${impact > 1 ? '' : 's'} on it`}
        </button>
      </div>

      {impact > 0 && (
        <section className={s.section}>
          <h3 className={s.sectionTitle}>
            Depends on it <span className={s.n}>{impact}</span>
          </h3>
          <ul className={s.list}>
            {deps.map(([ref]) => (
              <li key={ref}>
                <button className={s.rel} onClick={() => onGo(ref)}>
                  <span className={s.relName}>{name(ref)}</span>
                  <code className={s.relLabel}>{ref}</code>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Relations title="Calls" items={calls.map((r) => ({ ref: r.to, label: r.label, async: r.kind === 'async' }))} name={name} onGo={onGo} />
      <Relations title="Called by" items={calledBy.map((r) => ({ ref: r.from, label: r.label, async: r.kind === 'async' }))} name={name} onGo={onGo} />
    </aside>
  );
}

function Relations(p: { title: string; items: { ref: string; label?: string; async: boolean }[]; name: (id: string) => string; onGo: (id: string) => void }) {
  return (
    <section className={s.section}>
      <h3 className={s.sectionTitle}>
        {p.title} <span className={s.n}>{p.items.length}</span>
      </h3>
      {p.items.length === 0 ? (
        <p className={s.none}>No relations charted.</p>
      ) : (
        <ul className={s.list}>
          {p.items.map((it, i) => (
            <li key={i}>
              <button className={s.rel} onClick={() => p.onGo(it.ref)}>
                <span className={s.relName}>{p.name(it.ref)}</span>
                <span className={s.relLabel}>
                  {it.label ?? '—'}
                  {it.async && <span className={s.async}>async</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
