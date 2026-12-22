import clsx from 'clsx';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileQuestion,
  Info,
  Maximize,
  MoreHorizontal,
  ScanFace,
  SquareDashedMousePointer,
  Star,
  Tags,
  Trash2,
  UserPlus,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { PersonSearchBox } from '../components/PersonPicker';
import { useToast } from '../components/toast';
import { Avatar, Badge, Button, ConfirmDialog, Dialog, Menu, MenuItem, Select, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { useApp, useCurrentTree } from '../lib/context';
import { findFaces, useFaceActions } from '../lib/faces';
import { fileName, folderOf, formatSize, KIND_LABEL, previewUrl, rawUrl, thumbUrl, viewerHref } from '../lib/files';
import { useGraph, useInvalidateTree, useLibraryFile, type LibraryParams } from '../lib/queries';
import type { Crop, FaceInFile, FaceSuggestion, FileLink, LibraryFileDetail } from '../lib/types';
import { ImageViewer, type ImageViewerHandle, type OverlayBox } from '../viewer/ImageViewer';

const PdfViewer = lazy(() => import('../viewer/PdfViewer').then((m) => ({ default: m.PdfViewer })));

const CONTEXT_KEYS = ['dir', 'filter', 'kind', 'q', 'all'] as const;

export function FileViewerPage() {
  const [params] = useSearchParams();
  const path = params.get('path') ?? '';
  const navigate = useNavigate();
  const location = useLocation();
  const { canEdit } = useApp();
  const toast = useToast();
  const invalidate = useInvalidateTree();

  const context = useMemo(() => {
    const c: Record<string, string> = {};
    for (const k of CONTEXT_KEYS) {
      const v = params.get(k);
      if (v) c[k] = v;
    }
    return c;
  }, [params]);
  const listParams: LibraryParams & { path: string } = {
    path,
    dir: context.dir,
    filter: context.filter as LibraryParams['filter'],
    kind: context.kind,
    q: context.q,
    recursive: context.all === '1',
  };
  const query = useLibraryFile(listParams);
  const file = query.data?.file;
  const nav = query.data?.nav;
  const isCurrent = file?.path === path;

  const [panelOpen, setPanelOpen] = useState(() => window.matchMedia('(min-width: 1024px)').matches);
  const [showBoxes, setShowBoxes] = useState(true);
  const [drawing, setDrawing] = useState(false);
  /** When set, the next box drawn is saved as this person's face tag. */
  const [tagTarget, setTagTarget] = useState<FileLink | null>(null);
  /** A box waiting for "who is this?". */
  const [pending, setPending] = useState<{ crop: Crop; face?: FaceInFile } | null>(null);
  const [suggestions, setSuggestions] = useState<FaceInFile[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [unlinking, setUnlinking] = useState<FileLink | null>(null);
  const viewer = useRef<ImageViewerHandle>(null);
  const { reject } = useFaceActions();
  const currentPath = useRef(path);
  currentPath.current = path;

  useEffect(() => {
    setDrawing(false);
    setTagTarget(null);
    setPending(null);
    setSuggestions([]);
  }, [path]);

  const go = useCallback((p: string | null | undefined) => p && navigate(viewerHref(p, context), { replace: true }), [navigate, context]);
  const back = useCallback(() => {
    if (location.key !== 'default') navigate(-1);
    else navigate(`/archive${folderOf(path) ? `?dir=${encodeURIComponent(folderOf(path))}` : ''}`);
  }, [location.key, navigate, path]);

  // Keyboard: ← → to move through the list, Esc to leave tag mode or the viewer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowLeft') go(nav?.prev);
      else if (e.key === 'ArrowRight') go(nav?.next);
      else if (e.key === 'Escape') {
        if (drawing) {
          setDrawing(false);
          setTagTarget(null);
        } else back();
      } else if (e.key === '+' || e.key === '=') viewer.current?.zoomBy(1.4);
      else if (e.key === '-') viewer.current?.zoomBy(1 / 1.4);
      else if (e.key === '0') viewer.current?.fit();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [nav, go, back, drawing]);

  // Warm the browser cache for the next photo so stepping through feels instant.
  useEffect(() => {
    if (nav?.next && /\.(jpe?g|png|webp|gif|tiff?|heic|bmp)$/i.test(nav.next)) {
      const img = new Image();
      img.src = previewUrl(nav.next);
    }
  }, [nav?.next]);

  const run = async (treeId: string, fn: () => Promise<unknown>, success?: string) => {
    try {
      await fn();
      invalidate(treeId);
      if (success) toast.success(success);
      return true;
    } catch (e) {
      toast.error(e);
      return false;
    }
  };

  const saveCrop = (link: FileLink, crop: Crop | null) =>
    run(link.treeId, () => api.patch(`/api/trees/${link.treeId}/people/${link.personId}/media/${link.mediaId}`, { crop }), crop ? `Tagged ${link.personName}.` : `Removed ${link.personName}'s face tag.`);

  const onDraw = (crop: Crop) => {
    if (tagTarget) {
      const t = tagTarget;
      setTagTarget(null);
      setDrawing(false);
      void saveCrop(t, crop);
    } else {
      setPending({ crop });
    }
  };

  const detect = async () => {
    setDetecting(true);
    try {
      const found = await findFaces(path);
      if (currentPath.current !== path) return; // moved on to another photo meanwhile
      const tagged = file?.links.filter((l) => l.crop).map((l) => l.crop!) ?? [];
      const fresh = found.filter((f) => !f.tagged && !tagged.some((t) => overlap(t, f.crop) > 0.6));
      setSuggestions(fresh);
      setShowBoxes(true);
      if (!found.length) toast.success('No faces were found. You can still draw a box by hand.');
      else if (!fresh.length) toast.success('Every face found is already tagged.');
    } catch (e) {
      toast.error(e);
    } finally {
      setDetecting(false);
    }
  };

  const boxes: OverlayBox[] = useMemo(() => {
    if (!file) return [];
    const out: OverlayBox[] = file.links
      .filter((l) => l.crop)
      .map((l) => ({
        id: `${l.treeId}:${l.personId}`,
        crop: l.crop!,
        tone: tagTarget?.personId === l.personId && tagTarget.treeId === l.treeId ? 'active' : 'tag',
        label: l.personName,
        onClick: () => navigate(`/t/${l.treeId}/person/${l.personId}`),
      }));
    if (canEdit) {
      suggestions.forEach((f) => out.push({ id: `s${f.faceId}`, crop: f.crop, tone: 'suggestion', label: f.guesses[0] ? `${f.guesses[0].personName}?` : 'Who is this?', onClick: () => setPending({ crop: f.crop, face: f }) }));
    }
    if (pending) out.push({ id: 'pending', crop: pending.crop, tone: 'active' });
    return out;
  }, [file, suggestions, pending, tagTarget, canEdit, navigate]);

  if (!path) return <Navigate404 />;
  if (query.isError && !file) {
    return (
      <div className="flex h-dvh flex-col items-center justify-center gap-4 bg-neutral-950 p-6 text-center text-white">
        <FileQuestion className="size-10 text-white/50" />
        <div>
          <p className="font-medium">This file could not be found on the share.</p>
          <p className="mt-1 text-sm text-white/60">{path}</p>
        </div>
        <Button onClick={back}>Go back</Button>
      </div>
    );
  }

  const isImage = file?.kind === 'image';

  return (
    <div className="flex h-dvh flex-col bg-neutral-950 text-white lg:flex-row">
      {/* Stage */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <header className="z-10 flex items-center gap-2 bg-gradient-to-b from-black/60 to-transparent px-2 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-4">
          <DarkButton label="Back" onClick={back}>
            <ArrowLeft className="size-5" />
          </DarkButton>
          <div className="min-w-0 flex-1 px-1">
            <h1 className="truncate text-sm font-medium sm:text-base">{file ? file.name : fileName(path)}</h1>
            <p className="truncate text-xs text-white/60">
              {folderOf(path) || 'Archive'}
              {nav?.position != null && nav.total > 1 && (
                <span className="tabular-nums">
                  {' '}
                  · {nav.position + 1} of {nav.total}
                </span>
              )}
            </p>
          </div>
          {isImage && (
            <div className="hidden items-center gap-1 sm:flex">
              <DarkButton label="Zoom out (−)" onClick={() => viewer.current?.zoomBy(1 / 1.4)}>
                <ZoomOut className="size-5" />
              </DarkButton>
              <DarkButton label="Zoom in (+)" onClick={() => viewer.current?.zoomBy(1.4)}>
                <ZoomIn className="size-5" />
              </DarkButton>
              <DarkButton label="Fit to screen (0)" onClick={() => viewer.current?.fit()}>
                <Maximize className="size-5" />
              </DarkButton>
              <div className="mx-1 h-6 w-px bg-white/15" />
            </div>
          )}
          {isImage && (
            <DarkButton label={showBoxes ? 'Hide face tags' : 'Show face tags'} active={showBoxes} onClick={() => setShowBoxes((s) => !s)}>
              <Tags className="size-5" />
            </DarkButton>
          )}
          <a href={rawUrl(path, true)} className="hidden sm:block" download>
            <DarkButton label="Download original" as="span">
              <Download className="size-5" />
            </DarkButton>
          </a>
          <a href={rawUrl(path)} target="_blank" rel="noopener" className="hidden sm:block">
            <DarkButton label="Open original in a new tab" as="span">
              <ExternalLink className="size-5" />
            </DarkButton>
          </a>
          <DarkButton label={panelOpen ? 'Hide details' : 'Show details'} active={panelOpen} onClick={() => setPanelOpen((o) => !o)}>
            <Info className="size-5" />
          </DarkButton>
        </header>

        <div className="absolute inset-0">
          {!file || !isCurrent ? (
            <div className="flex size-full items-center justify-center">
              <div className="size-8 animate-spin rounded-full border-2 border-white/20 border-t-white/80" />
            </div>
          ) : isImage ? (
            <ImageViewer
              ref={viewer}
              src={previewUrl(file.path)}
              width={file.width}
              height={file.height}
              boxes={boxes}
              showBoxes={showBoxes || drawing}
              drawing={drawing}
              onDraw={onDraw}
              alt={file.name}
            />
          ) : file.kind === 'pdf' ? (
            <div className="size-full pt-16">
              <Suspense fallback={<Spinner className="h-full" />}>
                <PdfViewer url={rawUrl(file.path)} name={file.name} />
              </Suspense>
            </div>
          ) : file.kind === 'video' ? (
            <div className="flex size-full items-center justify-center p-4 pt-16">
              <video src={rawUrl(file.path)} controls playsInline preload="metadata" className="max-h-full max-w-full rounded-lg shadow-2xl" />
            </div>
          ) : file.kind === 'audio' ? (
            <div className="flex size-full items-center justify-center p-6">
              <audio src={rawUrl(file.path)} controls className="w-full max-w-lg" />
            </div>
          ) : (
            <div className="flex size-full flex-col items-center justify-center gap-4 p-6 text-center">
              <FileQuestion className="size-12 text-white/40" />
              <p className="text-sm text-white/70">This type of file can't be shown in the browser.</p>
              <a href={rawUrl(file.path, true)} download className="inline-flex h-10 items-center gap-2 rounded-lg bg-white px-4 text-sm font-medium text-neutral-900 hover:bg-white/90">
                <Download className="size-4" /> Download ({formatSize(file.size)})
              </a>
            </div>
          )}
        </div>

        {/* Prev / next */}
        {nav?.prev && (
          <button type="button" aria-label="Previous file (←)" onClick={() => go(nav.prev)} className="absolute left-2 top-1/2 z-10 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white/90 backdrop-blur transition hover:bg-black/70 sm:left-4">
            <ChevronLeft className="size-6" />
          </button>
        )}
        {nav?.next && (
          <button type="button" aria-label="Next file (→)" onClick={() => go(nav.next)} className="absolute right-2 top-1/2 z-10 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white/90 backdrop-blur transition hover:bg-black/70 sm:right-4">
            <ChevronRight className="size-6" />
          </button>
        )}

        {/* Tagging toolbar */}
        {isImage && canEdit && isCurrent && (
          <div className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/70 p-1 shadow-xl backdrop-blur">
            {drawing ? (
              <>
                <span className="px-3 text-xs text-white/85 sm:whitespace-nowrap sm:text-sm">{tagTarget ? `Drag a box around ${tagTarget.personName}'s face` : 'Drag a box around a face'}</span>
                <button type="button" onClick={() => (setDrawing(false), setTagTarget(null))} className="flex h-9 items-center gap-1.5 rounded-full bg-white/15 px-3 text-sm font-medium hover:bg-white/25">
                  <X className="size-4" /> Done
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => setDrawing(true)} className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium hover:bg-white/15">
                  <SquareDashedMousePointer className="size-4" /> Tag a face
                </button>
                <button type="button" onClick={detect} disabled={detecting} className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium hover:bg-white/15 disabled:opacity-60">
                  {detecting ? <div className="size-4 animate-spin rounded-full border-2 border-white/30 border-t-white" /> : <ScanFace className="size-4" />}
                  {detecting ? 'Looking for faces…' : 'Find faces'}
                </button>
                {suggestions.length > 0 && (
                  <button type="button" onClick={() => setSuggestions([])} className="flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm text-white/75 hover:bg-white/15">
                    Clear<span className="hidden sm:inline"> {suggestions.length} {suggestions.length === 1 ? 'suggestion' : 'suggestions'}</span>
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Details panel */}
      {panelOpen && file && (
        <aside className="animate-fade-in max-h-[55dvh] flex-none overflow-y-auto border-t border-line bg-surface text-ink lg:max-h-none lg:w-[380px] lg:border-l lg:border-t-0">
          <DetailsPanel
            file={file}
            canEdit={canEdit}
            onTagFace={(l) => {
              setTagTarget(l);
              setDrawing(true);
              setShowBoxes(true);
            }}
            onRemoveTag={(l) => void saveCrop(l, null)}
            onMakePrimary={(l) => void run(l.treeId, () => api.patch(`/api/trees/${l.treeId}/people/${l.personId}/media/${l.mediaId}`, { primary: true }), `This is now ${l.personName}'s profile photo.`)}
            onUnlink={setUnlinking}
            onLink={(treeId, pid, name) => run(treeId, () => api.post(`/api/trees/${treeId}/people/${pid}/media`, { paths: [file.path] }), `Linked to ${name}.`)}
          />
        </aside>
      )}

      <WhoIsThisDialog
        open={!!pending}
        file={file}
        crop={pending?.crop ?? null}
        guesses={pending?.face?.guesses ?? []}
        onNotThem={(g) => {
          reject.mutate([g]);
          const without = (f: FaceInFile) => ({ ...f, guesses: f.guesses.filter((x) => x !== g) });
          setSuggestions((all) => all.map((f) => (f.faceId === g.faceId ? without(f) : f)));
          setPending((p) => p && { ...p, face: p.face && without(p.face) });
        }}
        onClose={() => setPending(null)}
        onPick={async (treeId, pid, name) => {
          const { crop, face } = pending!;
          const existing = file?.links.find((l) => l.treeId === treeId && l.personId === pid);
          const ok = existing
            ? await saveCrop(existing, crop)
            : await run(treeId, () => api.post(`/api/trees/${treeId}/people/${pid}/media`, { paths: [path], crop }), `Tagged ${name}.`);
          if (ok) {
            setSuggestions((s) => s.filter((f) => f.faceId !== face?.faceId));
            setPending(null);
          }
        }}
      />
      <ConfirmDialog
        open={!!unlinking}
        onClose={() => setUnlinking(null)}
        title="Unlink this file?"
        message={
          <>
            <strong className="text-ink">{unlinking?.personName}</strong> will no longer be linked to this file. The file itself stays on the share untouched.
          </>
        }
        confirmLabel="Unlink"
        danger
        onConfirm={async () => {
          const l = unlinking!;
          if (await run(l.treeId, () => api.del(`/api/trees/${l.treeId}/people/${l.personId}/media/${l.mediaId}`), `Unlinked ${l.personName}.`)) setUnlinking(null);
        }}
      />
    </div>
  );
}

function Navigate404() {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate('/archive', { replace: true });
  }, [navigate]);
  return null;
}

function overlap(a: Crop, b: Crop): number {
  const x = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left));
  const y = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
  return (x * y) / Math.min(a.width * a.height, b.width * b.height);
}

function DarkButton({ label, onClick, children, active, as }: { label: string; onClick?: () => void; children: React.ReactNode; active?: boolean; as?: 'span' }) {
  const cls = clsx('flex size-10 items-center justify-center rounded-full transition-colors hover:bg-white/15', active ? 'text-white' : 'text-white/75');
  if (as === 'span')
    return (
      <span className={cls} title={label} aria-label={label}>
        {children}
      </span>
    );
  return (
    <button type="button" className={cls} title={label} aria-label={label} aria-pressed={active} onClick={onClick}>
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------

function DetailsPanel({
  file,
  canEdit,
  onTagFace,
  onRemoveTag,
  onMakePrimary,
  onUnlink,
  onLink,
}: {
  file: LibraryFileDetail;
  canEdit: boolean;
  onTagFace: (l: FileLink) => void;
  onRemoveTag: (l: FileLink) => void;
  onMakePrimary: (l: FileLink) => void;
  onUnlink: (l: FileLink) => void;
  onLink: (treeId: string, pid: string, name: string) => Promise<boolean>;
}) {
  const { trees } = useApp();
  const multiTree = trees.length > 1;
  const isImage = file.kind === 'image';
  return (
    <div className="flex flex-col gap-6 p-5">
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold">People in this file</h2>
          {file.links.length > 0 && <span className="text-xs text-muted">{file.links.length}</span>}
        </div>
        {file.links.length === 0 ? (
          <div className="rounded-xl border border-dashed border-line-strong bg-warn-soft/50 p-4 text-sm text-warn-ink">
            <div className="font-medium">Not linked to anyone yet</div>
            <p className="mt-1 opacity-80">{canEdit ? 'Link the people this file is about below.' : 'An editor can link the people this file is about.'}</p>
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {file.links.map((l) => (
              <li key={l.treeId + l.personId} className="group flex items-center gap-3 rounded-xl p-1.5 hover:bg-surface-2">
                <Link to={`/t/${l.treeId}/person/${l.personId}`} className="flex min-w-0 flex-1 items-center gap-3">
                  {l.crop && isImage ? (
                    <img src={thumbUrl(file.path, 64, l.crop)} alt="" className="size-10 flex-none rounded-full object-cover" />
                  ) : (
                    <Avatar name={l.personName} size={40} />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium">{l.personName}</div>
                    <div className="truncate text-xs text-muted">
                      {[l.lifespan, multiTree ? l.treeName : null].filter(Boolean).join(' · ')}
                      {isImage && !l.crop && canEdit && <span className="text-faint"> · not tagged</span>}
                    </div>
                  </div>
                </Link>
                {canEdit && (
                  <Menu
                    trigger={(p) => (
                      <button {...p} type="button" aria-label={`Options for ${l.personName}`} className="focus-ring flex size-8 flex-none items-center justify-center rounded-lg text-muted hover:bg-surface hover:text-ink">
                        <MoreHorizontal className="size-4" />
                      </button>
                    )}
                  >
                    {(close) => (
                      <>
                        {isImage && (
                          <MenuItem icon={<SquareDashedMousePointer className="size-4" />} onClick={() => (close(), onTagFace(l))}>
                            {l.crop ? 'Redraw face tag' : 'Tag face in photo'}
                          </MenuItem>
                        )}
                        {isImage && l.crop && (
                          <MenuItem icon={<X className="size-4" />} onClick={() => (close(), onRemoveTag(l))}>
                            Remove face tag
                          </MenuItem>
                        )}
                        {isImage && (
                          <MenuItem icon={<Star className="size-4" />} onClick={() => (close(), onMakePrimary(l))}>
                            Use as profile photo
                          </MenuItem>
                        )}
                        <MenuItem icon={<Trash2 className="size-4" />} danger onClick={() => (close(), onUnlink(l))}>
                          Unlink
                        </MenuItem>
                      </>
                    )}
                  </Menu>
                )}
              </li>
            ))}
          </ul>
        )}
        {canEdit && <LinkPersonBox exclude={file.links} onLink={onLink} />}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold">Details</h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted">Type</dt>
          <dd>{KIND_LABEL[file.kind]}</dd>
          {file.width && file.height && (
            <>
              <dt className="text-muted">Size</dt>
              <dd className="tabular-nums">
                {file.width} × {file.height} px
              </dd>
            </>
          )}
          <dt className="text-muted">File size</dt>
          <dd className="tabular-nums">{formatSize(file.size)}</dd>
          <dt className="text-muted">Modified</dt>
          <dd>{new Date(file.mtime).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}</dd>
          <dt className="text-muted">Folder</dt>
          <dd className="min-w-0">
            <Link to={`/archive${folderOf(file.path) ? `?dir=${encodeURIComponent(folderOf(file.path))}` : ''}`} className="break-words text-accent hover:underline">
              {folderOf(file.path) || 'Archive'}
            </Link>
          </dd>
        </dl>
        <p className="mt-3 break-all rounded-lg bg-surface-2 px-3 py-2 font-mono text-[11px] text-muted" title="Path recorded in the GEDCOM file, relative to the archive folder">
          {file.path}
        </p>
      </section>
    </div>
  );
}

/** The tree to search people in: the one last used, once the tree list has loaded. */
function useTreeChoice(initial: string | undefined) {
  const [treeId, setTreeId] = useState(initial ?? '');
  useEffect(() => {
    if (!treeId && initial) setTreeId(initial);
  }, [treeId, initial]);
  return [treeId, setTreeId] as const;
}

function TreeSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { trees } = useApp();
  if (trees.length < 2) return null;
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Tree" className="mb-2">
      {trees.map((t) => (
        <option key={t.id} value={t.id}>
          {t.name}
        </option>
      ))}
    </Select>
  );
}

function LinkPersonBox({ exclude, onLink }: { exclude: FileLink[]; onLink: (treeId: string, pid: string, name: string) => Promise<boolean> }) {
  const current = useCurrentTree();
  const [treeId, setTreeId] = useTreeChoice(current?.id);
  const graph = useGraph(treeId || undefined);
  const excluded = useMemo(() => new Set(exclude.filter((l) => l.treeId === treeId).map((l) => l.personId)), [exclude, treeId]);
  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center gap-2 text-xs font-medium text-muted">
        <UserPlus className="size-3.5" /> Link a person
      </div>
      <TreeSelect value={treeId} onChange={setTreeId} />
      <PersonSearchBox people={graph.data?.people ?? []} exclude={excluded} placeholder="Search for someone in this file…" onSelect={(p) => void onLink(treeId, p.id, p.name)} />
    </div>
  );
}

function WhoIsThisDialog({
  open,
  file,
  crop,
  guesses,
  onNotThem,
  onClose,
  onPick,
}: {
  open: boolean;
  file: LibraryFileDetail | undefined;
  crop: Crop | null;
  guesses: FaceSuggestion[];
  onNotThem: (g: FaceSuggestion) => void;
  onClose: () => void;
  onPick: (treeId: string, pid: string, name: string) => void;
}) {
  const current = useCurrentTree();
  const [treeId, setTreeId] = useTreeChoice(current?.id);
  const graph = useGraph(treeId || undefined);
  const linkedHere = useMemo(() => new Set(file?.links.filter((l) => l.treeId === treeId && l.crop).map((l) => l.personId)), [file, treeId]);
  const untagged = file?.links.filter((l) => l.treeId === treeId && !l.crop) ?? [];
  return (
    <Dialog open={open} onClose={onClose} title="Who is this?" description="Their face will be used as a crop of this photo. The photo itself is never changed.">
      {file && crop && (
        <div className="mb-4 flex justify-center">
          <img src={thumbUrl(file.path, 256, crop)} alt="Selected face" className="size-28 rounded-2xl object-cover shadow-md" />
        </div>
      )}
      {guesses.map((g) => (
        <div key={g.treeId + g.personId} className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-accent-soft p-3">
          <Avatar name={g.personName} photo={g.personPhoto} size={44} />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-muted">{g.strong ? 'Strong match' : 'Possible match'}</div>
            <div className="truncate font-medium">{g.personName}</div>
          </div>
          <Button size="sm" variant="primary" onClick={() => onPick(g.treeId, g.personId, g.personName)}>
            Yes
          </Button>
          <Button size="sm" onClick={() => onNotThem(g)}>
            No
          </Button>
        </div>
      ))}
      <TreeSelect value={treeId} onChange={setTreeId} />
      {untagged.length > 0 && (
        <div className="mb-3">
          <div className="mb-1.5 text-xs font-medium text-muted">Linked to this photo, not yet tagged</div>
          <div className="flex flex-wrap gap-1.5">
            {untagged.map((l) => (
              <button key={l.personId} type="button" onClick={() => onPick(l.treeId, l.personId, l.personName)} className="focus-ring">
                <Badge tone="accent" className="h-7 px-2.5 text-[13px] hover:brightness-95">
                  {l.personName}
                </Badge>
              </button>
            ))}
          </div>
        </div>
      )}
      <PersonSearchBox inline autoFocus people={graph.data?.people ?? []} exclude={linkedHere} onSelect={(p) => onPick(treeId, p.id, p.name)} />
    </Dialog>
  );
}
