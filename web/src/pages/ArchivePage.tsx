import clsx from 'clsx';
import { Check, CheckSquare, ChevronRight, FileText, Film, Folder, FolderTree, Home, LayoutGrid, List, Music, RefreshCw, ScanFace, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { PersonSearchBox } from '../components/PersonPicker';
import { useToast } from '../components/toast';
import { Avatar, Badge, Button, Dialog, EmptyState, IconButton, Segmented, Select, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { useApp, useCurrentTree } from '../lib/context';
import { fileName, formatSize, thumbUrl, viewerHref } from '../lib/files';
import { useGraph, useLibrary, useTreeMutations } from '../lib/queries';
import type { LibraryFile } from '../lib/types';

type Filter = 'all' | 'unlinked' | 'linked';
const PAGE = 120;

export function ArchivePage() {
  const [params, setParams] = useSearchParams();
  const dir = params.get('dir') ?? '';
  const filter = (params.get('filter') as Filter) ?? 'all';
  const kind = params.get('kind') ?? 'all';
  const q = params.get('q') ?? '';
  const recursive = params.get('all') === '1';
  const view = (localStorage.getItem('fa:archiveView') as 'grid' | 'list') ?? 'grid';
  const [layout, setLayout] = useState<'grid' | 'list'>(view);
  const [limit, setLimit] = useState(PAGE);
  const [search, setSearch] = useState(q);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [linking, setLinking] = useState(false);
  const { canEdit } = useApp();
  const qc = useQueryClient();
  const toast = useToast();
  const [rescanning, setRescanning] = useState(false);

  // Effects use braces so they never return a value: React would try to call it as a cleanup function.
  useEffect(() => {
    setSearch(q);
  }, [q]);
  useEffect(() => {
    setLimit(PAGE);
  }, [dir, filter, kind, q, recursive]);
  useEffect(() => {
    localStorage.setItem('fa:archiveView', layout);
  }, [layout]);
  useEffect(() => {
    const t = setTimeout(() => {
      if (search !== q) update({ q: search || null });
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const listing = useLibrary({ dir, filter, kind: kind === 'all' ? undefined : kind, q: q || undefined, recursive, limit });
  const data = listing.data;

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '' || (k === 'filter' && v === 'all') || (k === 'kind' && v === 'all')) next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: k_isTyping(patch) });
  };

  /** Viewer links carry the listing's context so "next" walks the same list. */
  const context = useMemo(() => {
    const c: Record<string, string> = {};
    if (dir) c.dir = dir;
    if (filter !== 'all') c.filter = filter;
    if (kind !== 'all') c.kind = kind;
    if (q) c.q = q;
    if (recursive) c.all = '1';
    return c;
  }, [dir, filter, kind, q, recursive]);

  const crumbs = dir ? dir.split('/') : [];
  const totals = data?.totals;
  const pct = totals && totals.files ? Math.round((totals.linked / totals.files) * 100) : 0;

  const toggle = (path: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 md:px-8 md:py-10">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">Archive</h1>
          <p className="mt-1 text-sm text-muted">Photos, letters and documents on the family file share.</p>
          {canEdit && (
            <Link to="/faces" className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline md:hidden">
              <ScanFace className="size-4" /> Facial recognition
            </Link>
          )}
        </div>
        {totals && totals.files > 0 && (
          <div className="w-full max-w-xs">
            <div className="mb-1.5 flex justify-between text-xs text-muted">
              <span>
                <span className="font-semibold text-ink">{totals.linked}</span> of {totals.files} files linked{dir ? ' in this folder' : ''}
              </span>
              <span className="tabular-nums">{pct}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-surface-2">
              <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}
      </header>

      {/* Toolbar */}
      <div className="sticky top-0 z-20 -mx-4 mb-4 flex flex-col gap-3 border-b border-line bg-canvas/95 px-4 py-3 backdrop-blur md:-mx-8 md:px-8">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search file names, folders and people…"
              className="focus-ring h-10 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-9 text-sm shadow-xs"
              aria-label="Search the archive"
            />
            {search && (
              <button type="button" aria-label="Clear search" onClick={() => setSearch('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-faint hover:text-ink">
                <X className="size-4" />
              </button>
            )}
          </div>
          <Segmented
            value={filter}
            onChange={(v) => update({ filter: v })}
            options={[
              { value: 'all', label: 'All' },
              { value: 'unlinked', label: 'Unlinked', count: totals?.unlinked },
              { value: 'linked', label: 'Linked', count: totals?.linked },
            ]}
          />
          <Select value={kind} onChange={(e) => update({ kind: e.target.value })} className="h-10 w-auto" aria-label="File type">
            <option value="all">All types</option>
            <option value="image">Photos</option>
            <option value="pdf">PDFs</option>
            <option value="video">Videos</option>
            <option value="other">Other</option>
          </Select>
          <div className="flex items-center gap-1">
            <IconButton label="Include subfolders" active={recursive} onClick={() => update({ all: recursive ? null : '1' })}>
              <FolderTree className="size-[18px]" />
            </IconButton>
            <IconButton label="Grid view" active={layout === 'grid'} onClick={() => setLayout('grid')}>
              <LayoutGrid className="size-[18px]" />
            </IconButton>
            <IconButton label="List view" active={layout === 'list'} onClick={() => setLayout('list')}>
              <List className="size-[18px]" />
            </IconButton>
            {canEdit && (
              <IconButton
                label="Select files to link"
                active={selecting}
                onClick={() => {
                  setSelecting((s) => !s);
                  setSelected(new Set());
                }}
              >
                <CheckSquare className="size-[18px]" />
              </IconButton>
            )}
            {canEdit && (
              <IconButton
                label="Rescan the share for new files"
                onClick={async () => {
                  setRescanning(true);
                  try {
                    await api.post('/api/library/rescan');
                    await qc.invalidateQueries({ queryKey: ['library'] });
                    toast.success('The archive was rescanned.');
                  } catch (e) {
                    toast.error(e);
                  } finally {
                    setRescanning(false);
                  }
                }}
              >
                <RefreshCw className={clsx('size-[18px]', rescanning && 'animate-spin')} />
              </IconButton>
            )}
          </div>
        </div>
        {!q && !recursive ? (
          <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label="Folder">
            <button type="button" onClick={() => update({ dir: null })} className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 text-muted hover:bg-surface-2 hover:text-ink">
              <Home className="size-3.5" /> Archive
            </button>
            {crumbs.map((c, i) => (
              <span key={i} className="flex items-center gap-1">
                <ChevronRight className="size-3.5 text-faint" />
                <button type="button" onClick={() => update({ dir: crumbs.slice(0, i + 1).join('/') })} className={clsx('rounded-md px-1.5 py-0.5 hover:bg-surface-2', i === crumbs.length - 1 ? 'font-medium' : 'text-muted')}>
                  {c}
                </button>
              </span>
            ))}
          </nav>
        ) : (
          <p className="text-sm text-muted">
            {q ? <>Results for “{q}”</> : 'All files'}
            {dir && <> in {dir}</>} · {data?.total ?? '…'} {data?.total === 1 ? 'file' : 'files'}
          </p>
        )}
      </div>

      {data && !data.available && (
        <EmptyState icon={<Folder />} title="The archive folder is not available">
          {data.error ?? 'Check that the file share is mounted into the container at the configured path.'}
        </EmptyState>
      )}
      {listing.isLoading && <Spinner className="py-20" />}

      {data && data.available && (
        <>
          {data.folders.length > 0 && (
            <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {data.folders.map((f) => (
                <button
                  key={f.path}
                  type="button"
                  onClick={() => update({ dir: f.path })}
                  className="focus-ring group flex items-center gap-3 rounded-2xl border border-line bg-surface p-4 text-left shadow-xs transition-all hover:-translate-y-px hover:border-line-strong hover:shadow-sm"
                >
                  <div className="flex size-11 flex-none items-center justify-center rounded-xl bg-gold/12 text-gold">
                    <Folder className="size-5 fill-current/20" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{f.name}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      {f.fileCount} {f.fileCount === 1 ? 'file' : 'files'}
                      {f.unlinkedCount > 0 ? <Badge tone="warn">{f.unlinkedCount} unlinked</Badge> : f.fileCount > 0 ? <Badge tone="accent"><Check className="size-3" /> All linked</Badge> : null}
                    </div>
                  </div>
                  <ChevronRight className="size-4 text-faint transition-transform group-hover:translate-x-0.5" />
                </button>
              ))}
            </div>
          )}

          {data.files.length === 0 && data.folders.length === 0 && (
            <EmptyState icon={filter === 'unlinked' ? <Check /> : <Folder />} title={filter === 'unlinked' ? 'Everything here is linked' : q ? 'No matching files' : 'No files here'}>
              {filter === 'unlinked' ? 'Every file in this view is linked to at least one person.' : q ? 'Try a different search.' : undefined}
            </EmptyState>
          )}

          {layout === 'grid' ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
              {data.files.map((f) => (
                <FileTile key={f.path} f={f} href={viewerHref(f.path, context)} selecting={selecting} selected={selected.has(f.path)} onToggle={() => toggle(f.path)} />
              ))}
            </div>
          ) : (
            data.files.length > 0 && (
              <div className="overflow-hidden rounded-2xl border border-line bg-surface">
                {data.files.map((f) => (
                  <FileRow key={f.path} f={f} href={viewerHref(f.path, context)} showFolder={recursive || !!q} selecting={selecting} selected={selected.has(f.path)} onToggle={() => toggle(f.path)} />
                ))}
              </div>
            )
          )}
          {data.total > data.files.length && (
            <div className="mt-6 text-center">
              <Button onClick={() => setLimit((l) => l + PAGE)} loading={listing.isFetching}>
                Show more ({data.total - data.files.length} more)
              </Button>
            </div>
          )}
        </>
      )}

      {selecting && (
        <div className="fixed inset-x-0 bottom-20 z-30 flex justify-center px-4 md:bottom-6">
          <div className="animate-fade-in flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3 shadow-2xl">
            <span className="text-sm">
              <span className="font-semibold">{selected.size}</span> selected
            </span>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(data?.files.map((f) => f.path)))}>
              Select all shown
            </Button>
            <Button size="sm" variant="primary" disabled={!selected.size} onClick={() => setLinking(true)}>
              Link to a person…
            </Button>
            <IconButton label="Stop selecting" onClick={() => (setSelecting(false), setSelected(new Set()))}>
              <X className="size-4" />
            </IconButton>
          </div>
        </div>
      )}
      <LinkToPersonDialog
        open={linking}
        paths={[...selected]}
        onClose={() => setLinking(false)}
        onDone={() => {
          setLinking(false);
          setSelecting(false);
          setSelected(new Set());
        }}
      />
    </div>
  );
}

function k_isTyping(patch: Record<string, string | null>): boolean {
  return Object.keys(patch).length === 1 && 'q' in patch;
}

function FileIcon({ kind, className }: { kind: string; className?: string }) {
  const Icon = kind === 'video' ? Film : kind === 'audio' ? Music : FileText;
  return <Icon className={className} />;
}

function Thumb({ f, size = 256 }: { f: LibraryFile; size?: 128 | 256 }) {
  const [failed, setFailed] = useState(false);
  if ((f.kind === 'image' || f.kind === 'pdf') && !failed) {
    return <img src={thumbUrl(f.path, size)} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className={clsx('size-full object-cover', f.kind === 'pdf' && 'object-top')} />;
  }
  return <FileIcon kind={f.kind} className="size-8 text-faint" />;
}

function LinkedPeople({ f, max = 3 }: { f: LibraryFile; max?: number }) {
  if (!f.links.length) return <Badge tone="warn">Unlinked</Badge>;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="flex -space-x-1.5">
        {f.links.slice(0, max).map((l) => (
          <Avatar key={l.treeId + l.personId} name={l.personName} size={20} className="ring-2 ring-surface" />
        ))}
      </span>
      <span className="truncate text-xs text-muted">{f.links.length === 1 ? f.links[0].personName : `${f.links.length} people`}</span>
    </span>
  );
}

function FileTile({ f, href, selecting, selected, onToggle }: { f: LibraryFile; href: string; selecting: boolean; selected: boolean; onToggle: () => void }) {
  const body = (
    <>
      <div className="relative flex aspect-[4/3] items-center justify-center overflow-hidden bg-surface-2">
        <Thumb f={f} />
        {f.kind === 'pdf' && <span className="absolute bottom-1.5 left-1.5 rounded bg-black/55 px-1.5 py-0.5 text-[10px] font-semibold text-white">PDF</span>}
        {selecting && (
          <span className={clsx('absolute right-2 top-2 flex size-6 items-center justify-center rounded-full border-2 shadow', selected ? 'border-accent bg-accent text-accent-ink' : 'border-white bg-black/25 text-transparent')}>
            <Check className="size-3.5" />
          </span>
        )}
      </div>
      <div className="flex flex-col gap-1.5 p-2.5">
        <div className="truncate text-[13px] font-medium" title={f.path}>
          {fileName(f.path)}
        </div>
        <LinkedPeople f={f} />
      </div>
    </>
  );
  const cls = clsx(
    'focus-ring group block overflow-hidden rounded-xl border bg-surface text-left shadow-xs transition-all hover:-translate-y-px hover:shadow-md',
    selected ? 'border-accent ring-2 ring-accent/30' : 'border-line',
  );
  return selecting ? (
    <button type="button" onClick={onToggle} className={cls}>
      {body}
    </button>
  ) : (
    <Link to={href} className={cls}>
      {body}
    </Link>
  );
}

function FileRow({ f, href, showFolder, selecting, selected, onToggle }: { f: LibraryFile; href: string; showFolder: boolean; selecting: boolean; selected: boolean; onToggle: () => void }) {
  const body = (
    <>
      {selecting && (
        <span className={clsx('flex size-5 flex-none items-center justify-center rounded border-2', selected ? 'border-accent bg-accent text-accent-ink' : 'border-line-strong text-transparent')}>
          <Check className="size-3" />
        </span>
      )}
      <div className="flex size-11 flex-none items-center justify-center overflow-hidden rounded-lg bg-surface-2">
        <Thumb f={f} size={128} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{fileName(f.path)}</div>
        {showFolder && <div className="truncate text-xs text-muted">{f.path.split('/').slice(0, -1).join(' / ') || 'Top level'}</div>}
      </div>
      <div className="hidden w-56 sm:block">
        <LinkedPeople f={f} />
      </div>
      <div className="hidden w-20 text-right text-xs tabular-nums text-muted md:block">{formatSize(f.size)}</div>
    </>
  );
  const cls = clsx('flex w-full items-center gap-3 border-b border-line px-4 py-2.5 text-left last:border-0 hover:bg-surface-2/60', selected && 'bg-accent-soft/50');
  return selecting ? (
    <button type="button" onClick={onToggle} className={cls}>
      {body}
    </button>
  ) : (
    <Link to={href} className={cls}>
      {body}
    </Link>
  );
}

/** Link several files to one person. */
function LinkToPersonDialog({ open, paths, onClose, onDone }: { open: boolean; paths: string[]; onClose: () => void; onDone: () => void }) {
  const { trees } = useApp();
  const current = useCurrentTree();
  const [treeId, setTreeId] = useState(current?.id ?? '');
  useEffect(() => {
    if (open && current) setTreeId(current.id);
  }, [open, current]);
  const graph = useGraph(treeId || undefined);
  const m = useTreeMutations(treeId);
  const toast = useToast();
  return (
    <Dialog open={open} onClose={onClose} title={`Link ${paths.length} ${paths.length === 1 ? 'file' : 'files'} to…`} description="Pick the person who appears in, wrote, or is the subject of these files.">
      {trees.length > 1 && (
        <Select value={treeId} onChange={(e) => setTreeId(e.target.value)} className="mb-3" aria-label="Tree">
          {trees.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
      )}
      <PersonSearchBox
        inline
        autoFocus
        people={graph.data?.people ?? []}
        onSelect={(p) =>
          m.linkFiles.mutate(
            { pid: p.id, paths },
            {
              onSuccess: () => {
                toast.success(`Linked ${paths.length} ${paths.length === 1 ? 'file' : 'files'} to ${p.name}.`);
                onDone();
              },
              onError: toast.error,
            },
          )
        }
      />
    </Dialog>
  );
}
