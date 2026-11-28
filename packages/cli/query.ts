import { ancestry, dependents, flowsThrough, path, walk, type FlowModel, type Graph } from '@arkiviz/core';

type Out = { ok: true; data: unknown; text: string } | { ok: false; error: string; usage?: true };

/** `arkiviz query`: answers as data (--json, for agents) and as text (for people). */
export function query(g: Graph, flows: FlowModel[], [what, a, b]: string[], picks: Record<string, string>): Out {
  const need = (id: string | undefined): string | Out => {
    if (!id) return { ok: false, error: `query ${what} needs an element id`, usage: true };
    if (g.elements.has(id)) return id;
    // A short name works when it names one element: "checkout" for shop:checkout, "ledger" for payments:api.ledger.
    const local = (k: string) => k.slice(k.indexOf(':') + 1);
    const same = [...g.elements.keys()].filter((k) => k.includes(':') && (local(k) === id || local(k).endsWith(`.${id}`)));
    if (same.length === 1) return same[0]!;
    if (same.length > 1) return { ok: false, error: `${id} could be ${same.join(', ')}: say which` };
    const near = [...g.elements.keys()].filter((k) => k.endsWith(id) || k.includes(id)).slice(0, 5);
    return { ok: false, error: `unknown element ${id}${near.length ? `, did you mean ${near.join(', ')}?` : ''}` };
  };
  const name = (id: string) => `${g.elements.get(id)?.name ?? id} (${id})`;

  switch (what) {
    case 'element': {
      const id = need(a);
      if (typeof id !== 'string') return id;
      const e = g.elements.get(id)!;
      const calls = g.relations.filter((r) => ancestry(g, r.from).includes(id));
      const calledBy = g.relations.filter((r) => ancestry(g, r.to).includes(id));
      const through = flowsThrough(g, flows, id).map((f) => ({ id: f.id, name: f.name }));
      const rel = (r: (typeof calls)[0], end: string) => `  ${name(end)}${r.label ? ` · ${r.label}` : ''}${r.kind === 'async' ? ' [async]' : ''}`;
      const text = [
        `${name(id)} · ${[e.level, e.kind, e.tech].filter(Boolean).join(' · ')}`,
        e.desc ?? '(no role written)',
        e.owner ? `owner ${e.owner}` : '',
        `calls ${calls.length}`, ...calls.map((r) => rel(r, r.to)),
        `called by ${calledBy.length}`, ...calledBy.map((r) => rel(r, r.from)),
        `flows ${through.length}`, ...through.map((f) => `  ${f.name} (${f.id})`),
      ].filter(Boolean).join('\n');
      return { ok: true, data: { element: e, calls, calledBy, flows: through }, text };
    }
    case 'dependents': {
      const id = need(a);
      if (typeof id !== 'string') return id;
      const found = [...dependents(g, id)].sort((x, y) => x[1] - y[1]).map(([dep, distance]) => ({ id: dep, distance }));
      const text = found.length ? found.map((d) => `D${d.distance}  ${name(d.id)}`).join('\n') : `nothing depends on ${id}`;
      return { ok: true, data: found, text };
    }
    case 'path': {
      const from = need(a);
      if (typeof from !== 'string') return from;
      const to = need(b);
      if (typeof to !== 'string') return to;
      const chain = path(g, from, to);
      if (!chain) return { ok: true, data: null, text: `no chain of calls from ${from} to ${to}` };
      const text = [name(chain[0]!.from), ...chain.map((r) => `  -> ${name(r.to)}${r.label ? ` · ${r.label}` : ''}`)].join('\n');
      return { ok: true, data: chain, text };
    }
    case 'flow': {
      const f = flows.find((x) => x.id === a);
      if (!f) return { ok: false, error: `unknown flow ${a ?? ''}; flows: ${flows.map((x) => x.id).join(', ') || 'none'}`, usage: !a || undefined };
      const { steps, forks } = walk(f.items, picks);
      const lines = [f.name, ...(f.desc ? [f.desc] : [])];
      steps.forEach((s, i) => {
        for (const k of forks.filter((x) => x.at === i)) lines.push(`  [${k.key}] ${k.options.map((o) => (o === k.chosen ? `*${o}*` : o)).join(' | ')}  (--pick ${k.key}=…)`);
        lines.push(`${String(i + 1).padStart(3)}. ${name(s.from)} -> ${name(s.to)}${s.label ? ` · ${s.label}` : ''}`);
      });
      return { ok: true, data: { ...f, steps, forks }, text: lines.join('\n') };
    }
    default:
      return { ok: false, error: `query what? element | dependents | path | flow`, usage: true };
  }
}
