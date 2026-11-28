import { useCallback, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowUp } from 'lucide-react';
import { toPng, toSvg } from 'html-to-image';
import { children, view as viewOf } from '@arkiviz/core';
import { fetchModel, ownerOf, tagsOf, type Model } from './model.ts';
import { Panel, type Mode } from './Panel.tsx';
import { Desk } from './Desk.tsx';
import { Schedule } from './Schedule.tsx';
import { Find } from './Find.tsx';
import s from './App.module.css';

type Theme = 'light' | 'dark';

interface Place {
  focus: string | null;
  sel: string | null;
  mode: Mode;
}

function readUrl(): Place {
  const q = new URLSearchParams(location.search);
  const mode = q.get('mode');
  return { focus: q.get('view'), sel: q.get('sel'), mode: mode === 'impact' ? mode : 'explore' };
}

function writeUrl(p: Place, push: boolean) {
  const q = new URLSearchParams();
  if (p.focus) q.set('view', p.focus);
  if (p.sel) q.set('sel', p.sel);
  if (p.mode !== 'explore') q.set('mode', p.mode);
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
  const [finding, setFinding] = useState(false);
  const [filter, setFilter] = useState({ tags: new Set<string>(), owners: new Set<string>() });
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

  const graph = model?.graph;
  // A stale or hand-typed URL falls back to the landscape.
  const focus = graph && place.focus && graph.elements.has(place.focus) ? place.focus : null;
  const sel = graph && place.sel && graph.elements.has(place.sel) ? place.sel : null;
  const view = useMemo(() => (graph ? viewOf(graph, focus) : null), [graph, focus]);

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
      swap('in', () => go({ focus: id, sel: null }, true));
    },
    [graph, go],
  );
  const ascendTo = (id: string | null) => swap('out', () => go({ focus: id, sel: focus }, true));
  /** Jump to any element: show the level it lives on, with it selected. */
  const reveal = (id: string) => {
    const parent = graph?.elements.get(id)?.parent ?? null;
    swap('in', () => go({ focus: parent, sel: id }, true));
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setFinding(true);
        return;
      }
      if (finding || (e.target as HTMLElement).closest('input, dialog, [popover]')) return;
      if (e.key === 'Escape') {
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
    if (!graph) return { tags: [], owners: [] };
    const ids = [...graph.elements.keys()];
    return {
      tags: [...new Set(ids.flatMap((id) => tagsOf(graph, id)))].sort(),
      owners: [...new Set(ids.map((id) => ownerOf(graph, id)).filter((o): o is string => !!o))].sort(),
    };
  }, [graph]);

  const matches = useCallback(
    (id: string) => {
      if (!graph) return true;
      if (filter.tags.size && !tagsOf(graph, id).some((t) => filter.tags.has(t))) return false;
      const owner = ownerOf(graph, id);
      return !filter.owners.size || (!!owner && filter.owners.has(owner));
    },
    [graph, filter],
  );

  const exportView = async (as: 'svg' | 'png') => {
    const el = document.querySelector<HTMLElement>('.react-flow');
    if (!el) return;
    const url = await (as === 'svg' ? toSvg : toPng)(el, { backgroundColor: getComputedStyle(el).getPropertyValue('--panel'), pixelRatio: 2 });
    const a = document.createElement('a');
    a.href = url;
    a.download = `arkiviz-${(focus ?? 'landscape').replace(/[:.]/g, '-')}.${as}`;
    a.click();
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
      <Panel graph={graph} view={view} selected={sel} mode={sel ? place.mode : 'explore'} matches={matches} onSelect={(id) => go({ sel: id })} onDescend={descend} />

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
          <button className={s.emptyAction} onClick={() => setFilter({ tags: new Set(), owners: new Set() })}>
            Clear filters
          </button>
        </div>
      )}

      {sel && (
        <Schedule
          graph={graph}
          id={sel}
          onGo={reveal}
          onDescend={descend}
          impactOn={place.mode === 'impact'}
          onImpact={() => go({ mode: place.mode === 'impact' ? 'explore' : 'impact' })}
          onClose={() => go({ sel: null, mode: 'explore' })}
        />
      )}

      <Desk
        file={model.file}
        impactOf={place.mode === 'impact' && sel ? graph.elements.get(sel)!.name : null}
        tags={lists.tags}
        owners={lists.owners}
        filter={filter}
        theme={theme}
        onExitImpact={() => go({ mode: 'explore' })}
        onFind={() => setFinding(true)}
        onFilter={(kind, v) =>
          setFilter((f) => {
            const next = new Set(f[kind]);
            next.has(v) ? next.delete(v) : next.add(v);
            return { ...f, [kind]: next };
          })
        }
        onClearFilters={() => setFilter({ tags: new Set(), owners: new Set() })}
        onExport={exportView}
        onTheme={() =>
          setTheme((t) => {
            const next = t === 'dark' ? 'light' : 'dark';
            localStorage.setItem('arkiviz-theme', next);
            return next;
          })
        }
      />

      <Find graph={graph} open={finding} onClose={() => setFinding(false)} onGo={reveal} />
    </main>
  );
}
