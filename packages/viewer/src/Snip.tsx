import { useEffect, useState, type PointerEvent } from 'react';
import { scaleFor, type Area, type Format } from './snap.ts';
import s from './Snip.module.css';

/** Like a screenshot tool: drag over the part of the panel to export, then pick the format. Esc cancels. */
export function Snip({ target, onPick, onCancel }: { target: HTMLElement; onPick: (as: Format, a: Area) => void; onCancel: () => void }) {
  const [box] = useState(() => target.getBoundingClientRect());
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [area, setArea] = useState<Area | null>(null);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [onCancel]);

  const at = (e: PointerEvent) => ({ x: Math.min(Math.max(e.clientX - box.left, 0), box.width), y: Math.min(Math.max(e.clientY - box.top, 0), box.height) });
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setStart(at(e));
    setArea(null);
  };
  const move = (e: PointerEvent) => {
    if (!start) return;
    const p = at(e);
    setArea({ x: Math.min(p.x, start.x), y: Math.min(p.y, start.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) });
  };
  const up = () => {
    setStart(null);
    setArea((a) => (a && a.w >= 8 && a.h >= 8 ? { x: Math.round(a.x), y: Math.round(a.y), w: Math.round(a.w), h: Math.round(a.h) } : null));
  };

  const k = area && scaleFor(area);
  return (
    <div
      className={s.snip}
      style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
      data-empty={area ? undefined : ''}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      role="dialog"
      aria-label="Select an area to export"
    >
      {!area && <p className={s.hint}>Drag over the part to export · Esc to cancel</p>}
      {area && <div className={s.area} style={{ left: area.x, top: area.y, width: area.w, height: area.h }} />}
      {area && k && !start && (
        <div
          className={s.bar}
          // Under the area, or inside its bottom when it reaches the panel's edge.
          style={{ left: Math.min(area.x, box.width - 330), top: Math.min(area.y + area.h + 8, box.height - 52) }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <span className={s.size}>
            {Math.round(area.w * k)} × {Math.round(area.h * k)} px
          </span>
          <button className={s.button} onClick={() => onPick('png', area)} autoFocus>
            PNG
          </button>
          <button className={s.button} onClick={() => onPick('svg', area)}>
            SVG
          </button>
          <button className={s.button} onClick={() => onPick('copy', area)}>
            Copy
          </button>
          <button className={s.button} onClick={onCancel} aria-label="Cancel">
            Esc
          </button>
        </div>
      )}
    </div>
  );
}
