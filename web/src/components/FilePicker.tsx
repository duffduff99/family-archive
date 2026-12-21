import clsx from 'clsx';
import { Check, ChevronRight, FileText, Folder, Film, Home, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fileName, thumbUrl } from '../lib/files';
import { useLibrary } from '../lib/queries';
import type { LibraryFile } from '../lib/types';
import { Badge, Button, Dialog, Segmented, Spinner } from './ui';

/** Choose one or more files from the archive share. */
export function FilePickerDialog({
  open,
  onClose,
  onPick,
  title = 'Link photos and documents',
  description,
  alreadyLinked,
  busy,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (paths: string[]) => void;
  title?: string;
  description?: string;
  alreadyLinked?: Set<string>;
  busy?: boolean;
}) {
  const [dir, setDir] = useState('');
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<'all' | 'unlinked'>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const listing = useLibrary({ dir: q ? undefined : dir, q: q || undefined, filter, limit: 300 });

  useEffect(() => {
    if (open) setSelected(new Set());
  }, [open]);

  const toggle = (f: LibraryFile) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(f.path)) n.delete(f.path);
      else n.add(f.path);
      return n;
    });

  const crumbs = dir ? dir.split('/') : [];
  const data = listing.data;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="xl"
      title={title}
      description={description}
      footer={
        <>
          <span className="mr-auto self-center text-sm text-muted">{selected.size ? `${selected.size} selected` : 'Select one or more files'}</span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!selected.size} loading={busy} onClick={() => onPick([...selected])}>
            Link {selected.size || ''} {selected.size === 1 ? 'file' : 'files'}
          </Button>
        </>
      }
    >
      <div className="sticky -top-4 z-10 -mx-5 -mt-4 mb-3 flex flex-wrap items-center gap-2 border-b border-line bg-surface px-5 py-3">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search all files by name or folder…"
            className="focus-ring h-9 w-full rounded-lg border border-line-strong bg-surface pl-9 pr-3 text-sm"
          />
        </div>
        <Segmented
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'unlinked', label: 'Not linked yet' },
          ]}
        />
      </div>
      {!q && (
        <nav className="mb-3 flex flex-wrap items-center gap-1 text-sm">
          <button type="button" onClick={() => setDir('')} className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted hover:bg-surface-2 hover:text-ink">
            <Home className="size-3.5" /> Archive
          </button>
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              <ChevronRight className="size-3.5 text-faint" />
              <button type="button" onClick={() => setDir(crumbs.slice(0, i + 1).join('/'))} className="rounded px-1.5 py-0.5 hover:bg-surface-2">
                {c}
              </button>
            </span>
          ))}
        </nav>
      )}
      {listing.isLoading && <Spinner className="py-10" />}
      {data && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {data.folders.map((f) => (
            <button
              key={f.path}
              type="button"
              onClick={() => setDir(f.path)}
              className="flex items-center gap-2.5 rounded-xl border border-line bg-surface-2/60 p-3 text-left hover:border-line-strong"
            >
              <Folder className="size-5 flex-none text-gold" />
              <div className="min-w-0">
                <div className="truncate text-sm font-medium">{f.name}</div>
                <div className="text-xs text-muted">{f.fileCount} files</div>
              </div>
            </button>
          ))}
          {data.files.map((f) => {
            const sel = selected.has(f.path);
            const linkedHere = alreadyLinked?.has(f.path);
            return (
              <button
                key={f.path}
                type="button"
                disabled={linkedHere}
                onClick={() => toggle(f)}
                className={clsx(
                  'group relative flex flex-col overflow-hidden rounded-xl border text-left transition-shadow disabled:opacity-50',
                  sel ? 'border-accent ring-2 ring-accent/30' : 'border-line hover:border-line-strong',
                )}
              >
                <div className="flex aspect-[4/3] items-center justify-center bg-surface-2">
                  {f.kind === 'image' || f.kind === 'pdf' ? (
                    <img src={thumbUrl(f.path, 256)} alt="" loading="lazy" className={clsx('size-full object-cover', f.kind === 'pdf' && 'object-top')} onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')} />
                  ) : f.kind === 'video' ? (
                    <Film className="size-8 text-faint" />
                  ) : (
                    <FileText className="size-8 text-faint" />
                  )}
                </div>
                <div className="p-2">
                  <div className="truncate text-xs font-medium">{fileName(f.path)}</div>
                  <div className="mt-0.5 truncate text-[11px] text-muted">{linkedHere ? 'Already linked' : f.links.length ? f.links.map((l) => l.personName).join(', ') : 'Not linked'}</div>
                </div>
                <span
                  className={clsx(
                    'absolute right-2 top-2 flex size-6 items-center justify-center rounded-full border-2 shadow',
                    sel ? 'border-accent bg-accent text-accent-ink' : 'border-white/90 bg-black/20 text-transparent',
                  )}
                >
                  <Check className="size-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      )}
      {data && data.folders.length === 0 && data.files.length === 0 && (
        <p className="py-10 text-center text-sm text-muted">{filter === 'unlinked' ? 'Every file here is linked to someone.' : 'No files here.'}</p>
      )}
      {data && data.total > data.files.length && (
        <p className="mt-3 text-center text-xs text-muted">
          Showing {data.files.length} of {data.total}. <Badge>Search to narrow down</Badge>
        </p>
      )}
    </Dialog>
  );
}
