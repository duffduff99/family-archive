import { Minus, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = workerUrl;

/** Renders a PDF page by page (each page only once it scrolls into view). */
export function PdfViewer({ url, name }: { url: string; name: string }) {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(800);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setDoc(null);
    setError(null);
    const task = getDocument({
      url,
      wasmUrl: '/pdfjs/wasm/',
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      enableXfa: false,
    });
    task.promise.then(
      (d) => !cancelled && setDoc(d),
      (e: Error) => !cancelled && setError(e.message || 'This PDF could not be opened.'),
    );
    return () => {
      cancelled = true;
      void task.destroy();
    };
  }, [url]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.min(el.clientWidth - 32, 1000)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="relative size-full">
      <div ref={scroller} className="size-full overflow-auto px-4 py-6">
        {error && <div className="mx-auto mt-20 max-w-md rounded-xl bg-white/10 p-4 text-center text-sm text-white/80">{error}</div>}
        {!doc && !error && (
          <div className="flex h-full items-center justify-center">
            <div className="size-8 animate-spin rounded-full border-2 border-white/20 border-t-white/80" />
          </div>
        )}
        {doc && (
          <div className="flex flex-col items-center gap-4">
            {Array.from({ length: doc.numPages }, (_, i) => (
              <PdfPage key={i} doc={doc} index={i + 1} width={width * zoom} label={`${name}, page ${i + 1} of ${doc.numPages}`} />
            ))}
          </div>
        )}
      </div>
      {doc && (
        <div className="absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/70 p-1 text-white shadow-lg backdrop-blur">
          <button type="button" aria-label="Zoom out" className="flex size-8 items-center justify-center rounded-full hover:bg-white/15" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}>
            <Minus className="size-4" />
          </button>
          <span className="w-12 text-center text-xs tabular-nums">{Math.round(zoom * 100)}%</span>
          <button type="button" aria-label="Zoom in" className="flex size-8 items-center justify-center rounded-full hover:bg-white/15" onClick={() => setZoom((z) => Math.min(4, z * 1.25))}>
            <Plus className="size-4" />
          </button>
          <span className="px-2 text-xs text-white/70">{doc.numPages} {doc.numPages === 1 ? 'page' : 'pages'}</span>
        </div>
      )}
    </div>
  );
}

function PdfPage({ doc, index, width, label }: { doc: PDFDocumentProxy; index: number; width: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(index <= 2);
  const [aspect, setAspect] = useState(1.294); // US Letter until the page says otherwise

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    void doc.getPage(index).then((page) => {
      if (cancelled || !canvas.current) return;
      const base = page.getViewport({ scale: 1 });
      setAspect(base.height / base.width);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: (width / base.width) * dpr });
      const c = canvas.current;
      c.width = Math.floor(viewport.width);
      c.height = Math.floor(viewport.height);
      task = page.render({ canvas: c, viewport });
      task.promise.catch(() => {});
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, index, width, visible]);

  return (
    <div ref={box} className="flex-none bg-white shadow-2xl" style={{ width, height: width * aspect }}>
      <canvas ref={canvas} role="img" aria-label={label} className="size-full" />
    </div>
  );
}
