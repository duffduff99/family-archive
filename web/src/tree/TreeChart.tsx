import clsx from 'clsx';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Avatar } from '../components/ui';
import { lifespanOf } from '../lib/search';
import type { GraphFamily, GraphPerson } from '../lib/types';
import { CARD_H, CARD_W, layoutChart, type LayoutOptions } from './layout';

export interface TreeChartHandle {
  zoomBy: (factor: number) => void;
  fit: () => void;
  center: () => void;
}

interface Props {
  people: Map<string, GraphPerson>;
  families: Map<string, GraphFamily>;
  focusId: string;
  selectedId?: string;
  options: LayoutOptions;
  onCardClick: (pid: string) => void;
}

interface View {
  x: number;
  y: number;
  k: number;
}

const MIN_K = 0.2;
const MAX_K = 2;

export const TreeChart = forwardRef<TreeChartHandle, Props>(function TreeChart({ people, families, focusId, selectedId, options, onCardClick }, ref) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [animate, setAnimate] = useState(false);
  const layout = useMemo(() => layoutChart(people, families, focusId, options), [people, families, focusId, options]);

  const centerOnFocus = useCallback(
    (smooth: boolean, initial = false) => {
      const el = containerRef.current;
      if (!el) return;
      const { width, height } = el.getBoundingClientRect();
      const b = layout.bounds;
      const treeH = b.maxY - b.minY;
      setAnimate(smooth);
      setView((v) => {
        let k = v.k;
        if (initial) {
          // Start zoomed so the generations shown fit the screen when that keeps cards readable.
          const pad = 56;
          k = Math.min(1, Math.max(width < 640 ? 0.5 : 0.6, (height - pad * 2) / Math.max(treeH, 1)));
        } else if (width < 640) k = Math.min(k, 0.8);
        // Focus card centred horizontally. Vertically, centre the whole chart if it fits,
        // otherwise keep the focus card a little above the middle.
        // On phones the person sheet covers the lower half, so keep the focus in the top third.
        const narrow = width < 640;
        const fits = !narrow && treeH * k <= height - 64;
        const y = fits ? (height - treeH * k) / 2 - b.minY * k : height * (narrow ? 0.3 : 0.46) - (CARD_H / 2) * k;
        return { k, x: width / 2 - (CARD_W / 2) * k, y };
      });
    },
    [layout],
  );

  const fit = useCallback(() => {
    const el = containerRef.current;
    if (!el || !layout.cards.length) return;
    const { width, height } = el.getBoundingClientRect();
    const b = layout.bounds;
    const pad = 48;
    const k = Math.max(MIN_K, Math.min(1.1, (width - pad * 2) / (b.maxX - b.minX), (height - pad * 2) / (b.maxY - b.minY)));
    setAnimate(true);
    setView({ k, x: (width - (b.maxX - b.minX) * k) / 2 - b.minX * k, y: (height - (b.maxY - b.minY) * k) / 2 - b.minY * k });
  }, [layout]);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number, smooth = false) => {
    const el = containerRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = cx ?? r.width / 2;
    const py = cy ?? r.height / 2;
    setAnimate(smooth);
    setView((v) => {
      const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor));
      const f = k / v.k;
      return { k, x: px - (px - v.x) * f, y: py - (py - v.y) * f };
    });
  }, []);

  useImperativeHandle(ref, () => ({ zoomBy: (f) => zoomAt(f, undefined, undefined, true), fit, center: () => centerOnFocus(true) }), [zoomAt, fit, centerOnFocus]);

  // Re-center whenever the focus person changes (the first time without animation).
  const first = useRef(true);
  const lastFocus = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (!layout.cards.length) return;
    // Only move when the focus changes (or on first show), not when the tree data refreshes.
    if (!first.current && lastFocus.current === focusId) return;
    centerOnFocus(!first.current, first.current);
    first.current = false;
    lastFocus.current = focusId;
  }, [focusId, centerOnFocus, layout.cards.length]);

  // --- Panning and pinch-zooming with pointer events -----------------------------
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ dist: number; moved: boolean; startX: number; startY: number } | null>(null);

  const pinchDistance = () => {
    const pts = [...pointers.current.values()];
    return pts.length >= 2 ? Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) : 0;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 1) gesture.current = { dist: 0, moved: false, startX: e.clientX, startY: e.clientY };
    else if (gesture.current) gesture.current.dist = pinchDistance();
    setAnimate(false);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || !gesture.current) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.current.set(e.pointerId, cur);
    if (!gesture.current.moved) {
      // Only start dragging after a few pixels, so a tap on a card still counts as a click.
      if (Math.hypot(cur.x - gesture.current.startX, cur.y - gesture.current.startY) < 5 && pointers.current.size < 2) return;
      gesture.current.moved = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    if (pointers.current.size >= 2) {
      const d = pinchDistance();
      if (gesture.current.dist > 0 && d > 0) {
        const r = containerRef.current!.getBoundingClientRect();
        const pts = [...pointers.current.values()];
        zoomAt(d / gesture.current.dist, (pts[0].x + pts[1].x) / 2 - r.left, (pts[0].y + pts[1].y) / 2 - r.top);
      }
      gesture.current.dist = d;
      return;
    }
    setView((v) => ({ ...v, x: v.x + cur.x - prev.x, y: v.y + cur.y - prev.y }));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (gesture.current) gesture.current.dist = pinchDistance();
    // Keep "moved" until the click event that follows this pointerup has been handled.
    if (pointers.current.size === 0) setTimeout(() => (gesture.current = null), 0);
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) {
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      } else {
        setAnimate(false);
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  const handleCardClick = (pid: string) => {
    if (gesture.current?.moved) return; // it was a drag, not a tap
    onCardClick(pid);
  };

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('[data-card]')) return;
        const r = containerRef.current!.getBoundingClientRect();
        zoomAt(1.5, e.clientX - r.left, e.clientY - r.top, true);
      }}
      style={{
        backgroundImage: 'radial-gradient(circle, var(--c-line) 1px, transparent 1px)',
        backgroundSize: `${24 * view.k}px ${24 * view.k}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`,
          transition: animate ? 'transform 450ms cubic-bezier(.2,.7,.2,1)' : undefined,
        }}
      >
        <svg className="absolute overflow-visible" style={{ left: 0, top: 0 }} width={1} height={1} aria-hidden>
          <g key={focusId + JSON.stringify(options)} className="animate-fade-in" fill="none" stroke="var(--c-line-strong)" strokeWidth={1.75} strokeLinejoin="round">
            {layout.paths.map((d, i) => (
              <path key={i} d={d} />
            ))}
          </g>
        </svg>
        {layout.cards.map((c) => {
          const p = people.get(c.pid)!;
          return (
            <PersonCard
              key={c.key}
              person={p}
              x={c.x}
              y={c.y}
              focus={c.role === 'focus'}
              selected={c.pid === selectedId}
              moreUp={c.moreUp}
              moreDown={c.moreDown}
              onClick={() => handleCardClick(c.pid)}
            />
          );
        })}
      </div>
    </div>
  );
});

function PersonCard({
  person,
  x,
  y,
  focus,
  selected,
  moreUp,
  moreDown,
  onClick,
}: {
  person: GraphPerson;
  x: number;
  y: number;
  focus: boolean;
  selected: boolean;
  moreUp: boolean;
  moreDown: boolean;
  onClick: () => void;
}) {
  const life = lifespanOf(person);
  return (
    <button
      type="button"
      data-card
      onClick={onClick}
      className={clsx(
        'focus-ring group absolute flex items-center gap-3 rounded-2xl border bg-surface px-3 text-left transition-[transform,box-shadow,border-color] duration-[450ms] ease-[cubic-bezier(.2,.7,.2,1)]',
        focus ? 'border-accent shadow-lg ring-2 ring-accent/25' : 'border-line shadow-sm hover:border-line-strong hover:shadow-md',
        selected && !focus && 'border-accent',
      )}
      style={{ width: CARD_W, height: CARD_H, transform: `translate(${x}px, ${y}px)` }}
      aria-label={`${person.name}${life ? `, ${life}` : ''}`}
    >
      <span
        aria-hidden
        className="absolute inset-y-3 left-0 w-[3px] rounded-r-full"
        style={{ background: person.sex === 'M' ? 'var(--c-male)' : person.sex === 'F' ? 'var(--c-female)' : 'var(--c-line-strong)' }}
      />
      <Avatar name={person.name} photo={person.photo} sex={person.sex} size={46} rounded="xl" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 font-serif text-[14px] leading-tight font-semibold text-ink">{person.name}</span>
        {life && <span className="mt-0.5 block truncate text-xs tabular-nums text-muted">{life}</span>}
      </span>
      {moreUp && (
        <span className="absolute -top-2.5 left-1/2 flex h-5 w-7 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-surface text-faint shadow-xs">
          <ChevronUp className="size-3.5" />
        </span>
      )}
      {moreDown && (
        <span className="absolute -bottom-2.5 left-1/2 flex h-5 w-7 -translate-x-1/2 items-center justify-center rounded-full border border-line bg-surface text-faint shadow-xs">
          <ChevronDown className="size-3.5" />
        </span>
      )}
    </button>
  );
}
