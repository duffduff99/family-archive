import clsx from 'clsx';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Crop } from '../lib/types';

export interface OverlayBox {
  id: string;
  crop: Crop;
  label?: ReactNode;
  tone: 'tag' | 'suggestion' | 'active';
  onClick?: () => void;
}

export interface ImageViewerHandle {
  zoomBy: (factor: number) => void;
  fit: () => void;
  image: () => HTMLImageElement | null;
}

interface View {
  x: number;
  y: number;
  s: number;
}

/**
 * Pan/zoom image viewer. Everything (boxes, drawing) works in the original image's pixel
 * coordinates, which is what GEDCOM CROP stores, even when the browser shows a smaller preview.
 */
export const ImageViewer = forwardRef<
  ImageViewerHandle,
  {
    src: string;
    /** Size of the original file (EXIF-rotated). Falls back to the loaded image's size. */
    width?: number;
    height?: number;
    boxes: OverlayBox[];
    showBoxes: boolean;
    drawing: boolean;
    onDraw?: (crop: Crop) => void;
    alt: string;
  }
>(function ImageViewer({ src, width, height, boxes, showBoxes, drawing, onDraw, alt }, ref) {
  const wrap = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(width && height ? { w: width, h: height } : null);
  const [view, setView] = useState<View>({ x: 0, y: 0, s: 1 });
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = useState<Crop | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  useEffect(() => {
    setLoaded(false);
    setDraft(null);
    setSize(width && height ? { w: width, h: height } : null);
  }, [src, width, height]);

  const fitScale = useCallback(() => {
    const el = wrap.current;
    if (!el || !size) return 1;
    const pad = 24;
    return Math.min((el.clientWidth - pad * 2) / size.w, (el.clientHeight - pad * 2) / size.h, 4);
  }, [size]);

  const fit = useCallback(() => {
    const el = wrap.current;
    if (!el || !size) return;
    const s = fitScale();
    setView({ s, x: (el.clientWidth - size.w * s) / 2, y: (el.clientHeight - size.h * s) / 2 });
  }, [size, fitScale]);

  const zoomAt = useCallback(
    (factor: number, px: number, py: number) => {
      setView((v) => {
        const min = Math.min(fitScale(), 1) * 0.5;
        const s = Math.min(Math.max(v.s * factor, min), 8);
        const k = s / v.s;
        return { s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
      });
    },
    [fitScale],
  );

  useImperativeHandle(
    ref,
    () => ({
      zoomBy: (f) => {
        const el = wrap.current;
        if (el) zoomAt(f, el.clientWidth / 2, el.clientHeight / 2);
      },
      fit,
      image: () => img.current,
    }),
    [zoomAt, fit],
  );

  useLayoutEffect(() => {
    if (size) fit();
  }, [size, fit]);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018));
      zoomAt(f, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      el.removeEventListener('wheel', onWheel);
    };
  }, [fit, zoomAt]);

  // ---- Pointer gestures: drag to pan (or draw a box in tag mode), pinch to zoom.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<
    | { type: 'pending'; startX: number; startY: number; view: View }
    | { type: 'pan'; startX: number; startY: number; view: View }
    | { type: 'pinch'; dist: number; mid: { x: number; y: number }; view: View }
    | { type: 'draw'; ox: number; oy: number }
    | null
  >(null);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const toImage = (p: { x: number; y: number }) => {
    const v = viewRef.current;
    return { x: (p.x - v.x) / v.s, y: (p.y - v.y) / v.s };
  };
  const clampToImage = (p: { x: number; y: number }) => ({ x: Math.min(Math.max(p.x, 0), size?.w ?? 0), y: Math.min(Math.max(p.y, 0), size?.h ?? 0) });

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      setDraft(null);
      gesture.current = { type: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, view: viewRef.current };
      return;
    }
    if (drawing && size) {
      const ip = clampToImage(toImage(p));
      gesture.current = { type: 'draw', ox: ip.x, oy: ip.y };
      wrap.current?.setPointerCapture(e.pointerId);
      setDraft({ left: ip.x, top: ip.y, width: 0, height: 0 });
    } else {
      gesture.current = { type: 'pending', startX: p.x, startY: p.y, view: viewRef.current };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    const p = local(e);
    pointers.current.set(e.pointerId, p);
    const g = gesture.current;
    if (!g) return;
    if (g.type === 'pinch' && pointers.current.size >= 2) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const s = Math.min(Math.max(g.view.s * (dist / g.dist), Math.min(fitScale(), 1) * 0.5), 8);
      const k = s / g.view.s;
      setView({ s, x: mid.x - (g.mid.x - g.view.x) * k, y: mid.y - (g.mid.y - g.view.y) * k });
    } else if (g.type === 'pending') {
      if (Math.hypot(p.x - g.startX, p.y - g.startY) > 4) {
        gesture.current = { ...g, type: 'pan' };
        wrap.current?.setPointerCapture(e.pointerId);
      }
    } else if (g.type === 'pan') {
      setView({ ...g.view, x: g.view.x + p.x - g.startX, y: g.view.y + p.y - g.startY });
    } else if (g.type === 'draw') {
      const ip = clampToImage(toImage(p));
      setDraft({ left: Math.min(g.ox, ip.x), top: Math.min(g.oy, ip.y), width: Math.abs(ip.x - g.ox), height: Math.abs(ip.y - g.oy) });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    if (g?.type === 'draw') {
      const d = draft;
      setDraft(null);
      const min = Math.max(12, Math.min(size?.w ?? 0, size?.h ?? 0) * 0.015);
      if (d && d.width >= min && d.height >= min) {
        onDraw?.({ left: Math.round(d.left), top: Math.round(d.top), width: Math.round(d.width), height: Math.round(d.height) });
      }
    }
    gesture.current = pointers.current.size ? gesture.current : null;
    if (g?.type === 'pinch' && pointers.current.size < 2) gesture.current = null;
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (drawing) return;
    const p = local(e);
    if (view.s > fitScale() * 1.1) fit();
    else zoomAt(2.5, p.x, p.y);
  };

  const screen = (c: Crop) => ({ left: view.x + c.left * view.s, top: view.y + c.top * view.s, width: c.width * view.s, height: c.height * view.s });

  return (
    <div
      ref={wrap}
      className={clsx('relative size-full touch-none select-none overflow-hidden', drawing ? 'cursor-crosshair' : gesture.current?.type === 'pan' ? 'cursor-grabbing' : 'cursor-grab')}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onDoubleClick={onDoubleClick}
    >
      <img
        ref={img}
        src={src}
        alt={alt}
        draggable={false}
        onLoad={(e) => {
          const el = e.currentTarget;
          if (!width || !height) setSize({ w: el.naturalWidth, h: el.naturalHeight });
          setLoaded(true);
        }}
        className={clsx('absolute left-0 top-0 max-w-none origin-top-left shadow-2xl transition-opacity duration-300', loaded ? 'opacity-100' : 'opacity-0')}
        style={size ? { width: size.w, height: size.h, transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})` } : { visibility: 'hidden' }}
      />
      {!loaded && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="size-8 animate-spin rounded-full border-2 border-white/20 border-t-white/80" />
        </div>
      )}
      {loaded &&
        showBoxes &&
        boxes.map((b) => {
          const r = screen(b.crop);
          return (
            <div key={b.id} className="pointer-events-none absolute" style={r}>
              <div
                className={clsx(
                  'absolute inset-0 rounded-md',
                  b.tone === 'tag' && 'border-2 border-white/90 shadow-[0_0_0_1px_rgba(0,0,0,.45)]',
                  b.tone === 'active' && 'border-2 border-gold shadow-[0_0_0_1px_rgba(0,0,0,.45)]',
                  b.tone === 'suggestion' && 'border-2 border-dashed border-sky-300 bg-sky-300/10 shadow-[0_0_0_1px_rgba(0,0,0,.35)]',
                )}
              />
              {b.label && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={b.onClick}
                  disabled={!b.onClick}
                  className={clsx(
                    'pointer-events-auto absolute left-1/2 top-full mt-1.5 max-w-56 -translate-x-1/2 truncate whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium shadow-lg',
                    b.tone === 'suggestion' ? 'bg-sky-300 text-sky-950 hover:bg-sky-200' : 'bg-black/75 text-white backdrop-blur hover:bg-black/90',
                  )}
                >
                  {b.label}
                </button>
              )}
            </div>
          );
        })}
      {draft && <div className="pointer-events-none absolute rounded-md border-2 border-dashed border-gold bg-gold/10" style={screen(draft)} />}
    </div>
  );
});
