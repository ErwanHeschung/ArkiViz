import { useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowUp, LoaderCircle } from 'lucide-react';
import { children, compare, project, view as viewOf, WORKSPACE } from '@arkiviz/core';
import { fetchModel, ownerOf, tagsOf, type Model } from './model.ts';
import { Panel, type Mode } from './Panel.tsx';
import { Desk } from './Desk.tsx';
import { Schedule } from './Schedule.tsx';
import { Find } from './Find.tsx';
import { Player } from './Player.tsx';
import { Line } from './Line.tsx';
import { Snip } from './Snip.tsx';
import { snap, type Area, type Format } from './snap.ts';
import { edgeKey } from './layout.ts';
import { levelFor, playFlow, playPath } from './play.ts';
import s from './App.module.css';

type Theme = 'light' | 'dark';

interface Place {
  focus: string | null;
  sel: string | null;
  mode: Mode;
  /** Playing a charted flow (its id) or a found path ("from~to"), at a step, with the forks picked. */
  flow: string | null;
  path: string | null;
  /** An open line, by its key on the current level. */
  line: string | null;
  /** On a branch other than the default: show what it changes (on unless turned off). */
  diff: boolean;
  step: number;
  picks: Record<string, string>;
}

const NOT_PLAYING = { flow: null, path: null, step: 0, picks: {}, line: null };

function readUrl(): Place {
  const q = new URLSearchParams(location.search);
  const mode = q.get('mode');
  const picks = Object.fromEntries(q.getAll('pick').map((p) => [p.slice(0, p.indexOf(':')), p.slice(p.indexOf(':') + 1)]));
  return {
    focus: q.get('view'),
    sel: q.get('sel'),
    mode: mode === 'impact' ? mode : 'explore',
    flow: q.get('flow'),
    path: q.get('path'),
    line: q.get('line'),
    diff: q.get('diff') !== '0',
    step: Math.max(0, Number(q.get('step') ?? 1) - 1) || 0,
    picks,
  };
}

function writeUrl(p: Place, push: boolean) {
  const q = new URLSearchParams();
  if (p.focus) q.set('view', p.focus);
  if (p.sel) q.set('sel', p.sel);
  if (p.mode !== 'explore') q.set('mode', p.mode);
  if (p.flow) q.set('flow', p.flow);
  if (p.path) q.set('path', p.path);
  if (p.line) q.set('line', p.line);
  if (!p.diff) q.set('diff', '0');
  if ((p.flow || p.path) && p.step) q.set('step', String(p.step + 1));
  for (const [k, v] of Object.entries(p.picks)) q.append('pick', `${k}:${v}`);
  const url = `${location.pathname}${q.size ? `?${q}` : ''}`;
  if (url !== `${location.pathname}${location.search}`) history[push ? 'pushState' : 'replaceState'](null, '', url);
}

/** Descend/ascend as one panel swap; everything else is instant. */
function swap(dir: 'in' | 'out', update: () => void) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return update();
  document.documentElement.dataset.nav = dir;
  document.startViewTransition(() => flushSync(update));
}

const initialTheme = (): Theme =>
  (localStorage.getItem('arkiviz-theme') as Theme | null) ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export function App() {
  const [model, setModel] = useState<Model | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [place, setPlace] = useState<Place>(readUrl);
  const [finding, setFinding] = useState<false | 'go' | 'path'>(false);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(t);
  }, [notice]);
  const [filter, setFilter] = useState({ tags: new Set<string>(), owners: new Set<string>(), repos: new Set<string>() });
  const [theme, setTheme] = useState<Theme>(initialTheme);

  useEffect(() => {
    fetchModel().then(setModel, (e: Error) => setError(e.message));
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  useEffect(() => {
    const back = () => setPlace(readUrl());
    addEventListener('popstate', back);
    return () => removeEventListener('popstate', back);
  }, []);

  // Showing changes: draw head and base together (removed parts stay drawable), marked by what changed.
  const cmp = useMemo(() => (model?.base && place.diff ? compare(model.base.graph, model.graph) : null), [model, place.diff]);
  const graph = cmp?.graph ?? model?.graph;
  // A stale or hand-typed URL falls back to the landscape.
  const focus = graph && place.focus && graph.elements.has(place.focus) ? place.focus : null;
  const sel = graph && place.sel && graph.elements.has(place.sel) ? place.sel : null;
  const view = useMemo(() => (graph ? viewOf(graph, focus) : null), [graph, focus]);
  const flows = useMemo(() => model?.file.flows ?? [], [model]);

  const play = useMemo(() => {
    if (!graph) return null;
    if (place.flow) {
      const f = flows.find((x) => x.id === place.flow);
      return f ? playFlow(f, place.picks) : null;
    }
    const [a, b] = place.path?.split('~') ?? [];
    return a && b && graph.elements.has(a) && graph.elements.has(b) ? playPath(graph, a, b) : null;
  }, [graph, flows, place.flow, place.path, place.picks]);
  const at = play ? Math.min(place.step, play.steps.length - 1) : 0;
  const current = play?.steps[at];
  /** Is a step drawn on the level focused on `f`: both ends show as plates there. */
  const drawn = (f: string | null, st: { from: string; to: string }) => {
    const ids = new Set((f === focus && view ? view : viewOf(graph!, f)).nodes.map((n) => n.id));
    return ids.has(project(graph!, f, st.from)) && ids.has(project(graph!, f, st.to));
  };
  const openLine = !play && place.line ? view?.edges.find((e) => edgeKey(e.from, e.to) === place.line) : undefined;
  const stepHere = (() => {
    if (!current || !graph) return { drawn: true as const };
    if (!drawn(focus, current)) return { drawn: false as const };
    const [a, b] = [project(graph, focus, current.from), project(graph, focus, current.to)];
    const e = graph.elements.get(a);
    return a === b && a !== focus && e && children(graph, a).length ? { drawn: true as const, inside: { id: a, name: e.name } } : { drawn: true as const };
  })();

  const go = useCallback((next: Partial<Place>, push = false) => {
    setPlace((p) => {
      const merged = { ...p, ...next };
      writeUrl(merged, push);
      return merged;
    });
  }, []);

  const descend = useCallback(
    (id: string) => {
      if (!graph || children(graph, id).length === 0) return;
      swap('in', () => go({ focus: id, sel: null, line: null }, true));
    },
    [graph, go],
  );
  const ascendTo = (id: string | null) => swap('out', () => go({ focus: id, sel: focus, line: null }, true));

  /** Start playing; if its first step is not drawn on this level, move to where it is. */
  const startPlay = (what: { flow: string } | { path: string }, first: { from: string; to: string }) => {
    const level = drawn(focus, first) ? focus : levelFor(graph!, first.from, first.to);
    const next = { ...NOT_PLAYING, ...what, mode: 'explore' as const };
    if (level === focus) go(next, true);
    else swap('in', () => go({ ...next, focus: level }, true));
  };
  const playFlowById = (id: string) => {
    const f = flows.find((x) => x.id === id);
    if (f) startPlay({ flow: id }, playFlow(f, {}).steps[0]!);
  };
  const tracePath = (to: string) => {
    if (!sel || !graph) return;
    const found = playPath(graph, sel, to);
    const name = (id: string) => graph.elements.get(id)?.name ?? id;
    if (!found) return setNotice(`No chain of calls leads from ${name(sel)} to ${name(to)}`);
    setNotice(null);
    startPlay({ path: `${sel}~${to}` }, found.steps[0]!);
  };
  const stepTo = (n: number) => play && go({ step: Math.max(0, Math.min(n, play.steps.length - 1)) });
  /** Jump to any element: show the level it lives on, with it selected. */
  const reveal = (id: string) => {
    const parent = graph?.elements.get(id)?.parent ?? null;
    swap('in', () => go({ focus: parent, sel: id, line: null }, true));
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setFinding('go');
        return;
      }
      if (finding || (e.target as HTMLElement).closest('input, dialog, [popover]')) return;
      if (play && e.key === 'ArrowRight') stepTo(at + 1);
      else if (play && e.key === 'ArrowLeft') stepTo(at - 1);
      else if (play && e.key === 'Escape') go(NOT_PLAYING);
      else if (place.line && e.key === 'Escape') go({ line: null });
      else if (e.key === 'Escape') {
        if (place.mode === 'impact') go({ mode: 'explore' });
        else if (sel) go({ sel: null });
        else if (focus) ascendTo(graph?.elements.get(focus)?.parent ?? null);
      } else if (e.key === 'Enter') {
        const id = (document.activeElement as HTMLElement | null)?.closest('.react-flow__node')?.getAttribute('data-id');
        if (id) e.shiftKey ? go({ sel: id }) : descend(id);
      } else if (e.key === 'Backspace' && focus) ascendTo(graph?.elements.get(focus)?.parent ?? null);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  });

  const lists = useMemo(() => {
    if (!graph) return { tags: [], owners: [], repos: [] };
    const ids = [...graph.elements.keys()];
    return {
      // Each repo is a scope; the workspace's own actors and externals are not a repo.
      repos: [...new Set([...graph.elements.values()].map((e) => e.scope))].filter((r) => r !== WORKSPACE).sort(),
      tags: [...new Set(ids.flatMap((id) => tagsOf(graph, id)))].sort(),
      owners: [...new Set(ids.map((id) => ownerOf(graph, id)).filter((o): o is string => !!o))].sort(),
    };
  }, [graph]);

  const matches = useCallback(
    (id: string) => {
      if (!graph) return true;
      if (filter.tags.size && !tagsOf(graph, id).some((t) => filter.tags.has(t))) return false;
      if (filter.repos.size && !filter.repos.has(graph.elements.get(id)?.scope ?? '')) return false;
      const owner = ownerOf(graph, id);
      return !filter.owners.size || (!!owner && filter.owners.has(owner));
    },
    [graph, filter],
  );

  const [snipping, setSnipping] = useState<HTMLElement | null>(null);
  const [exporting, setExporting] = useState<Format | null>(null);
  const exportView = (as: Format, area?: Area) => {
    const el = document.querySelector<HTMLElement>('.react-flow');
    setSnipping(null);
    if (!el || exporting) return;
    setExporting(as);
    snap(el, as, `arkiviz-${(focus ?? 'landscape').replace(/[:.]/g, '-')}`, area)
      .catch((e: Error) => alert(`Export failed: ${e.message}`))
      .finally(() => setExporting(null));
  };

  if (error) {
    return (
      <main className={s.notice}>
        <h1 className={s.noticeTitle}>The panel could not load its model</h1>
        <p>{error}.</p>
        <p>
          Run <code>arkiviz dev &lt;dir…&gt;</code>, or serve the folder written by <code>arkiviz build</code> so that <code>model.json</code> sits next to this page.
        </p>
      </main>
    );
  }
  if (!model || !view || !graph) return <main className={s.app} aria-busy="true" />;

  const crumbs = view.breadcrumb;
  const parentOfFocus = focus ? (graph.elements.get(focus)?.parent ?? null) : null;
  const hidden = view.nodes.filter((n) => !matches(n.id)).length;

  return (
    <main className={s.app}>
      <Panel
        graph={graph}
        view={view}
        selected={sel}
        mode={sel && !play ? place.mode : 'explore'}
        play={play ? { steps: play.steps, at } : null}
        line={openLine ? place.line : null}
        diff={cmp?.diff ?? null}
        side={!!(play || sel || openLine)}
        matches={matches}
        onSelect={(id) => go({ sel: id, line: null })}
        onLine={(key) => go({ line: key, sel: null, mode: 'explore' })}
        onDescend={descend}
      />

      <nav className={s.crumbs} aria-label="Level">
        {focus && (
          <button className={s.up} onClick={() => ascendTo(parentOfFocus)} aria-label="Up one level">
            <ArrowUp size={15} strokeWidth={2} aria-hidden />
          </button>
        )}
        <ol className={s.plate}>
          <li>
            {focus ? <button onClick={() => ascendTo(null)}>Landscape</button> : <span aria-current="page">Landscape</span>}
          </li>
          {crumbs.map((id, i) => (
            <li key={id}>
              {i === crumbs.length - 1 ? (
                <span aria-current="page">{graph.elements.get(id)!.name}</span>
              ) : (
                <button onClick={() => ascendTo(id)}>{graph.elements.get(id)!.name}</button>
              )}
            </li>
          ))}
        </ol>
      </nav>

      {view.nodes.length === 0 && (
        <div className={s.empty}>
          <p className={s.emptyTitle}>Nothing is charted inside {focus ? graph.elements.get(focus)!.name : 'this model'}</p>
          <p>{focus ? 'Components are the deepest level ArkiViz draws. Its relations are listed in the parent view.' : 'Add a model.yaml to a repo and run arkiviz dev on it.'}</p>
          {focus && (
            <button className={s.emptyAction} onClick={() => ascendTo(parentOfFocus)}>
              Back up one level
            </button>
          )}
        </div>
      )}
      {hidden === view.nodes.length && view.nodes.length > 0 && (
        <div className={s.empty}>
          <p className={s.emptyTitle}>No plate on this level matches the filters</p>
          <button className={s.emptyAction} onClick={() => setFilter({ tags: new Set(), owners: new Set(), repos: new Set() })}>
            Clear filters
          </button>
        </div>
      )}

      {play ? (
        <Player
          graph={graph}
          play={play}
          at={at}
          here={stepHere}
          onStep={stepTo}
          onPick={(key, option) => go({ picks: { ...place.picks, [key]: option } })}
          onShowStep={() => current && swap('in', () => go({ focus: levelFor(graph, current.from, current.to) }, true))}
          onOpen={descend}
          onGo={reveal}
          onClose={() => go(NOT_PLAYING)}
        />
      ) : openLine ? (
        <Line graph={graph} edge={openLine} onGo={reveal} onClose={() => go({ line: null })} />
      ) : sel && (
        <Schedule
          graph={graph}
          id={sel}
          flows={flows}
          onPlay={playFlowById}
          onTrace={() => setFinding('path')}
          onGo={reveal}
          onDescend={descend}
          impactOn={place.mode === 'impact'}
          onImpact={() => go({ mode: place.mode === 'impact' ? 'explore' : 'impact' })}
          onClose={() => go({ sel: null, mode: 'explore' })}
          diff={cmp?.diff ?? null}
          base={model.base?.name}
        />
      )}

      <Desk
        file={model.file}
        branches={model.branches}
        base={model.base?.name}
        diff={cmp?.diff ?? null}
        graph={graph}
        showChanges={place.diff}
        onShowChanges={(on) => go({ diff: on })}
        onReveal={reveal}
        impactOf={place.mode === 'impact' && sel && !play ? graph.elements.get(sel)!.name : null}
        playing={play?.name ?? null}
        notice={notice}
        flows={flows}
        onPlay={playFlowById}
        onStop={() => go(NOT_PLAYING)}
        tags={lists.tags}
        owners={lists.owners}
        repos={lists.repos}
        filter={filter}
        theme={theme}
        onExitImpact={() => go({ mode: 'explore' })}
        onFind={() => setFinding('go')}
        onFilter={(kind, v) =>
          setFilter((f) => {
            const next = new Set(f[kind]);
            next.has(v) ? next.delete(v) : next.add(v);
            return { ...f, [kind]: next };
          })
        }
        onClearFilters={() => setFilter({ tags: new Set(), owners: new Set(), repos: new Set() })}
        onExport={exportView}
        exporting={!!exporting}
        onSnip={() => setSnipping(document.querySelector<HTMLElement>('.react-flow'))}
        onTheme={() =>
          setTheme((t) => {
            const next = t === 'dark' ? 'light' : 'dark';
            localStorage.setItem('arkiviz-theme', next);
            return next;
          })
        }
      />

      <Find
        graph={graph}
        open={!!finding}
        placeholder={finding === 'path' && sel ? `Trace a path from ${graph.elements.get(sel)!.name} to…` : undefined}
        onClose={() => setFinding(false)}
        onGo={finding === 'path' ? tracePath : reveal}
      />
      {exporting && (
        <p className={s.exporting} role="status">
          <LoaderCircle className={s.spin} size={16} strokeWidth={2} aria-hidden />
          {exporting === 'copy' ? 'Copying to the clipboard…' : `Exporting ${exporting.toUpperCase()}…`}
        </p>
      )}
      {snipping && <Snip target={snipping} onPick={exportView} onCancel={() => setSnipping(null)} />}
    </main>
  );
}
