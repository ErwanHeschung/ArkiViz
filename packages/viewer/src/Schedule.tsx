import { CornerRightDown, Play, Route, X } from 'lucide-react';
import { ancestry, dependents, flowsThrough, type Diff, type Edge, type FlowModel, type Graph } from '@arkiviz/core';
import { Payload } from './Payload.tsx';
import { childCount, ownerOf, subline, tagsOf } from './model.ts';
import s from './Schedule.module.css';

interface Props {
  graph: Graph;
  id: string;
  flows: FlowModel[];
  onPlay: (flow: string) => void;
  onTrace: () => void;
  onGo: (id: string) => void;
  onDescend: (id: string) => void;
  impactOn: boolean;
  onImpact: () => void;
  onClose: () => void;
  diff: Diff | null;
  /** The branch the changes are counted against. */
  base?: string;
}

const inside = (g: Graph, id: string, root: string) => ancestry(g, id).includes(root);

/** The circuit schedule: everything the panel knows about one plate. */
export function Schedule({ graph, id, flows, onPlay, onTrace, onGo, onDescend, impactOn, onImpact, onClose, diff, base }: Props) {
  const e = graph.elements.get(id);
  if (!e) return null;
  const calls = graph.relations.filter((r) => inside(graph, r.from, id) && !inside(graph, r.to, id));
  const calledBy = graph.relations.filter((r) => inside(graph, r.to, id) && !inside(graph, r.from, id));
  const deps = [...dependents(graph, id)].sort((a, b) => a[1] - b[1]);
  const impact = deps.length;
  const kids = childCount(graph, id);
  const tags = tagsOf(graph, id);
  const name = (ref: string) => graph.elements.get(ref)?.name ?? ref;
  const through = flowsThrough(graph, flows, id);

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

      {diff?.elements.get(id) && <Changed change={diff.elements.get(id)!} base={base ?? 'the default branch'} />}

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
        <button className={s.action} onClick={onTrace}>
          <Route size={15} strokeWidth={1.75} aria-hidden />
          Trace a path to…
        </button>
      </div>

      {through.length > 0 && (
        <section className={s.section}>
          <h3 className={s.sectionTitle}>
            Flows through it <span className={s.n}>{through.length}</span>
          </h3>
          <ul className={s.list}>
            {through.map((f) => (
              <li key={f.id}>
                <button className={s.rel} onClick={() => onPlay(f.id)}>
                  <span className={s.relName}>
                    <Play size={11} strokeWidth={2.5} aria-hidden /> {f.name}
                  </span>
                  {f.desc && <span className={s.relLabel}>{f.desc}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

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
      <Relations title="Calls" items={calls.map((r) => ({ ref: r.to, r }))} name={name} onGo={onGo} />
      <Relations title="Called by" items={calledBy.map((r) => ({ ref: r.from, r }))} name={name} onGo={onGo} />
    </aside>
  );
}

function Changed({ change, base }: { change: NonNullable<ReturnType<Diff['elements']['get']>>; base: string }) {
  return (
    <section className={s.changed} data-change={change.change}>
      <p className={s.changedTitle}>
        {change.change === 'added' ? `Added on this branch (not on ${base})` : change.change === 'removed' ? `Removed on this branch (still on ${base})` : `Changed since ${base}`}
      </p>
      {change.fields.map((f) => (
        <p key={f.field} className={s.changedField}>
          <span className={s.changedName}>{f.field}</span>
          {f.before !== undefined && <del>{f.before}</del>}
          {f.before !== undefined && f.after !== undefined && ' → '}
          {f.after !== undefined ? <ins>{f.after}</ins> : <span className={s.none}> removed</span>}
        </p>
      ))}
    </section>
  );
}

function Relations(p: { title: string; items: { ref: string; r: Edge }[]; name: (id: string) => string; onGo: (id: string) => void }) {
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
                  {it.r.label ?? '—'}
                  {it.r.kind === 'async' && <span className={s.async}>async</span>}
                </span>
              </button>
              {it.r.payload && (
                <div className={s.relPayload}>
                  <Payload payload={it.r.payload} open={false} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
