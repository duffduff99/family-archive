import clsx from 'clsx';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  Download,
  FileUp,
  FolderSync,
  History,
  KeyRound,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Trash2,
  TreePine,
  UserPlus,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, NavLink, Route, Routes, useNavigate, useSearchParams } from 'react-router';
import { FilePickerDialog } from '../components/FilePicker';
import { useToast } from '../components/toast';
import { Badge, Button, buttonClasses, ConfirmDialog, Dialog, EmptyState, Field, Input, Menu, MenuItem, SectionCard, Select, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { useApp } from '../lib/context';
import { formatSize } from '../lib/files';
import { keys, useHistory, useImportTree, useInvalidateTree, useLibrary, useMissingFiles, useUsers } from '../lib/queries';
import type { ImportResult, Role, TreeInfo, UserInfo } from '../lib/types';

export function SettingsPage() {
  const { isAdmin } = useApp();
  const tabs = [
    { to: '/settings', label: 'Account', end: true },
    { to: '/settings/trees', label: 'Trees & backups' },
    { to: '/settings/archive', label: 'Archive' },
    ...(isAdmin ? [{ to: '/settings/users', label: 'Users' }] : []),
  ];
  return (
    <div className="mx-auto max-w-4xl px-4 py-6 md:px-8 md:py-10">
      <h1 className="font-serif text-3xl font-semibold tracking-tight">Settings</h1>
      <nav className="-mx-4 mt-5 mb-8 flex gap-1 overflow-x-auto border-b border-line px-4 md:mx-0 md:px-0">
        {tabs.map((t) => (
          <NavLink
            key={t.to}
            to={t.to}
            end={t.end}
            className={({ isActive }) =>
              clsx('-mb-px whitespace-nowrap border-b-2 px-3 pb-3 pt-1 text-sm font-medium transition-colors', isActive ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink')
            }
          >
            {t.label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<AccountSettings />} />
        <Route path="trees" element={<TreeSettings />} />
        <Route path="archive" element={<ArchiveSettings />} />
        <Route path="users" element={isAdmin ? <UserSettings /> : <Navigate to="/settings" replace />} />
        <Route path="*" element={<Navigate to="/settings" replace />} />
      </Routes>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Account

function AccountSettings() {
  const { me } = useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const health = useQuery({ queryKey: ['health'], queryFn: () => api.get<{ version: string }>('/api/health') });
  const mismatch = confirm.length > 0 && next !== confirm;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mismatch) return;
    setBusy(true);
    try {
      await api.post('/api/auth/password', { current, next });
      toast.success('Your password was changed. Other devices have been signed out.');
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <SectionCard title="Your account">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="font-medium">{me.displayName || me.username}</div>
            <div className="text-sm text-muted">
              Signed in as <span className="font-mono">{me.username}</span> · <RoleBadge role={me.role} />
            </div>
          </div>
          <Button
            icon={<LogOut className="size-4" />}
            onClick={async () => {
              await api.post('/api/auth/logout');
              qc.clear();
              qc.setQueryData(keys.me, null);
              navigate('/login');
            }}
          >
            Sign out
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="Change password">
        <form onSubmit={submit} className="grid max-w-md gap-4">
          <Field label="Current password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />}</Field>
          <Field label="New password" hint="At least 10 characters. A short phrase is easier to remember than a jumble.">
            {(id) => <Input id={id} type="password" autoComplete="new-password" minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required />}
          </Field>
          <Field label="Confirm new password" error={mismatch ? 'The passwords do not match.' : undefined}>
            {(id) => <Input id={id} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />}
          </Field>
          <div>
            <Button type="submit" variant="primary" loading={busy} disabled={!current || next.length < 10 || mismatch}>
              Change password
            </Button>
          </div>
        </form>
      </SectionCard>

      <SectionCard title="About">
        <p className="text-sm text-muted">
          Family Archive {health.data?.version ? <span className="font-mono">v{health.data.version}</span> : null}. Each tree is stored as a standard GEDCOM 7 file; linked photos and documents stay
          exactly where they are on the share.
        </p>
      </SectionCard>
    </div>
  );
}

function RoleBadge({ role }: { role: Role }) {
  return <Badge tone={role === 'admin' ? 'accent' : 'neutral'}>{role === 'admin' ? 'Admin' : role === 'editor' ? 'Editor' : 'Viewer'}</Badge>;
}

// ---------------------------------------------------------------------------
// Trees

function TreeSettings() {
  const { trees, isAdmin, canEdit } = useApp();
  const [params, setParams] = useSearchParams();
  const [importing, setImporting] = useState(params.get('import') === '1');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (params.get('import') === '1') {
      setImporting(true);
      params.delete('import');
      setParams(params, { replace: true });
    }
  }, [params, setParams]);

  return (
    <div className="flex flex-col gap-6">
      {isAdmin && (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon={<FileUp className="size-4" />} onClick={() => setImporting(true)}>
            Import a GEDCOM file
          </Button>
          <Button icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
            Start an empty tree
          </Button>
        </div>
      )}

      {trees.length === 0 ? (
        <EmptyState icon={<TreePine />} title="No trees yet">
          {isAdmin ? 'Import a GEDCOM file exported from Ancestry or another program, or start from scratch.' : 'An admin needs to import or create a tree.'}
        </EmptyState>
      ) : (
        trees.map((t) => <TreeCard key={t.id} tree={t} />)
      )}

      {canEdit && trees.length > 0 && <BackupCard />}

      <ImportDialog open={importing} onClose={() => setImporting(false)} />
      <NewTreeDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

function TreeCard({ tree }: { tree: TreeInfo }) {
  const { isAdmin, canEdit } = useApp();
  const [renaming, setRenaming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const missing = useMissingFiles(canEdit ? tree.id : undefined);
  const invalidate = useInvalidateTree();
  const toast = useToast();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  return (
    <SectionCard
      title={
        <span className="flex items-center gap-2">
          <TreePine className="size-4 text-accent" /> {tree.name}
        </span>
      }
      actions={
        isAdmin && (
          <Menu
            trigger={(p) => (
              <button {...p} type="button" aria-label={`Options for ${tree.name}`} className="focus-ring flex size-8 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink">
                <MoreHorizontal className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <>
                <MenuItem icon={<Pencil className="size-4" />} onClick={() => (close(), setRenaming(true))}>
                  Rename
                </MenuItem>
                <MenuItem icon={<History className="size-4" />} onClick={() => (close(), setShowHistory(true))}>
                  Version history
                </MenuItem>
                <MenuItem icon={<Trash2 className="size-4" />} danger onClick={() => (close(), setDeleting(true))}>
                  Delete tree
                </MenuItem>
              </>
            )}
          </Menu>
        )
      }
    >
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted">
        <span>
          <strong className="font-semibold text-ink">{tree.people.toLocaleString()}</strong> people
        </span>
        <span>
          <strong className="font-semibold text-ink">{tree.families.toLocaleString()}</strong> families
        </span>
        <span>
          <strong className="font-semibold text-ink">{tree.mediaLinks.toLocaleString()}</strong> file links
        </span>
        <span>Last changed {new Date(tree.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
      </div>

      {canEdit && (
        <div className="mt-4 flex flex-wrap gap-2">
          <a href={`/api/trees/${tree.id}/export?format=gedcom7`} download className={buttonClasses('secondary', 'sm')}>
            <Download className="size-4" /> GEDCOM 7
          </a>
          <a href={`/api/trees/${tree.id}/export?format=gedcom551`} download className={buttonClasses('secondary', 'sm')}>
            <Download className="size-4" /> GEDCOM 5.5.1 (for other programs)
          </a>
          {isAdmin && (
            <Button size="sm" icon={<History className="size-4" />} onClick={() => setShowHistory(true)}>
              History
            </Button>
          )}
        </div>
      )}

      {canEdit && missing.data && missing.data.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warn-ink/20 bg-warn-soft px-4 py-3 text-sm text-warn-ink">
          <span className="flex items-center gap-2">
            <AlertTriangle className="size-4 flex-none" />
            {missing.data.length} linked {missing.data.length === 1 ? 'file is' : 'files are'} not on the share (moved or renamed?)
          </span>
          <Button size="sm" onClick={() => setShowMissing(true)}>
            Review
          </Button>
        </div>
      )}

      <Dialog open={renaming} onClose={() => setRenaming(false)} title="Rename tree" size="sm">
        <RenameForm
          initial={tree.name}
          busy={busy}
          onSubmit={async (name) => {
            setBusy(true);
            try {
              await api.patch(`/api/trees/${tree.id}`, { name });
              invalidate(tree.id);
              setRenaming(false);
            } catch (e) {
              toast.error(e);
            } finally {
              setBusy(false);
            }
          }}
        />
      </Dialog>
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete “${tree.name}”?`}
        danger
        confirmLabel="Delete tree"
        loading={busy}
        message={
          <>
            The tree is removed from the app. Its GEDCOM file and history are moved to the <span className="font-mono">trash</span> folder in the data volume, so an administrator can still recover
            them. Files on the share are not touched.
          </>
        }
        onConfirm={async () => {
          setBusy(true);
          try {
            await api.del(`/api/trees/${tree.id}`);
            localStorage.removeItem('fa:lastTree');
            invalidate();
            setDeleting(false);
            toast.success(`Deleted “${tree.name}”.`);
            navigate('/settings/trees');
          } catch (e) {
            toast.error(e);
          } finally {
            setBusy(false);
          }
        }}
      />
      {isAdmin && <HistoryDialog open={showHistory} onClose={() => setShowHistory(false)} tree={tree} />}
      <MissingFilesDialog open={showMissing} onClose={() => setShowMissing(false)} tree={tree} />
    </SectionCard>
  );
}

function RenameForm({ initial, busy, onSubmit }: { initial: string; busy: boolean; onSubmit: (name: string) => void }) {
  const [name, setName] = useState(initial);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSubmit(name.trim());
      }}
      className="flex flex-col gap-4"
    >
      <Field label="Name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus required />}</Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy}>
          Save
        </Button>
      </div>
    </form>
  );
}

function HistoryDialog({ open, onClose, tree }: { open: boolean; onClose: () => void; tree: TreeInfo }) {
  const history = useHistory(open ? tree.id : undefined);
  const [restoring, setRestoring] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const invalidate = useInvalidateTree();
  const qc = useQueryClient();
  const toast = useToast();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={`Version history · ${tree.name}`}
      description="A copy of the tree is kept before changes are saved (at most one every 30 minutes). Restoring a copy keeps the current version in history too."
    >
      {history.isLoading && <Spinner className="py-10" />}
      {history.data?.length === 0 && <p className="py-6 text-center text-sm text-muted">No earlier versions yet. They appear once the tree has been edited.</p>}
      <ul className="divide-y divide-line">
        {history.data?.map((h) => (
          <li key={h.file} className="flex flex-wrap items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium">{new Date(h.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</div>
              <div className="text-xs text-muted">
                {h.kind === 'original-import' ? 'The file exactly as it was first imported' : 'Saved copy'} · {formatSize(h.size)}
              </div>
            </div>
            <a href={`/api/trees/${tree.id}/history/${encodeURIComponent(h.file)}`} download className="focus-ring rounded-lg px-2.5 py-1.5 text-sm font-medium text-accent hover:bg-accent-soft">
              Download
            </a>
            {h.kind === 'snapshot' && (
              <Button size="sm" variant="ghost" icon={<RotateCcw className="size-4" />} onClick={() => setRestoring(h.file)}>
                Restore
              </Button>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!restoring}
        onClose={() => setRestoring(null)}
        title="Restore this version?"
        confirmLabel="Restore"
        loading={busy}
        message="The tree goes back to this saved copy. Any changes made since then are undone, but the current version is saved to history first, so this can itself be undone."
        onConfirm={async () => {
          setBusy(true);
          try {
            await api.post(`/api/trees/${tree.id}/history/${encodeURIComponent(restoring!)}/restore`);
            invalidate(tree.id);
            void qc.invalidateQueries({ queryKey: keys.history(tree.id) });
            setRestoring(null);
            toast.success('The earlier version was restored.');
          } catch (e) {
            toast.error(e);
          } finally {
            setBusy(false);
          }
        }}
      />
    </Dialog>
  );
}

function MissingFilesDialog({ open, onClose, tree }: { open: boolean; onClose: () => void; tree: TreeInfo }) {
  const missing = useMissingFiles(open ? tree.id : undefined);
  const [relinking, setRelinking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const invalidate = useInvalidateTree();
  const toast = useToast();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="Linked files that are missing"
      description="These paths are recorded in the tree, but nothing exists there on the share. If a file was moved or renamed, point the link at its new location."
    >
      {missing.isLoading && <Spinner className="py-10" />}
      {missing.data?.length === 0 && <p className="py-6 text-center text-sm text-muted">Every linked file was found.</p>}
      <ul className="divide-y divide-line">
        {missing.data?.map((m) => (
          <li key={m.mediaId} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <div className="break-all font-mono text-xs">{m.path}</div>
              <div className="mt-0.5 text-xs text-muted">{m.people.map((p) => p.name).join(', ') || 'Not linked to anyone'}</div>
            </div>
            <Button size="sm" icon={<FolderSync className="size-4" />} onClick={() => setRelinking(m.mediaId)}>
              Find new location
            </Button>
          </li>
        ))}
      </ul>
      <FilePickerDialog
        open={!!relinking}
        onClose={() => setRelinking(null)}
        title="Choose the file's new location"
        description="Pick one file. Every person linked to the old path will be linked to this file instead."
        busy={busy}
        onPick={async (paths) => {
          if (!paths[0]) return;
          setBusy(true);
          try {
            await api.post(`/api/trees/${tree.id}/media/${relinking}/relink`, { path: paths[0] });
            invalidate(tree.id);
            setRelinking(null);
            toast.success('The link now points to the new location.');
          } catch (e) {
            toast.error(e);
          } finally {
            setBusy(false);
          }
        }}
      />
    </Dialog>
  );
}

function BackupCard() {
  return (
    <SectionCard
      title={
        <span className="flex items-center gap-2">
          <Archive className="size-4 text-accent" /> Save a copy to the share
        </span>
      }
    >
      <p className="text-sm text-muted">
        Downloads a zip with every tree as GEDCOM 7 and GEDCOM 5.5.1, plus a simple website that opens in any browser and links to the photos and documents. Unzip it into the top of the archive folder
        (it creates a <span className="font-mono">_family-tree</span> folder) so the family history can be used without this app, now or decades from now.
      </p>
      <a href="/api/export/archive.zip" download className={clsx(buttonClasses('primary'), 'mt-4')}>
        <Download className="size-4" /> Download archive copy (.zip)
      </a>
    </SectionCard>
  );
}

function ImportDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [result, setResult] = useState<ImportResult | null>(null);
  const importTree = useImportTree();
  const toast = useToast();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setFile(null);
      setName('');
      setResult(null);
    }
  }, [open]);

  if (result) {
    return (
      <Dialog
        open={open}
        onClose={onClose}
        title="Import complete"
        size="lg"
        footer={
          <Button
            variant="primary"
            onClick={() => {
              localStorage.setItem('fa:lastTree', result.tree.id);
              onClose();
              navigate(`/t/${result.tree.id}`);
            }}
          >
            Open the tree
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="People" value={result.stats.people} />
          <Stat label="Families" value={result.stats.families} />
          <Stat label="Files on the share" value={result.stats.localFiles} />
          <Stat label="Web or other links" value={result.stats.externalFiles} />
        </div>
        {result.stats.externalFiles > 0 && (
          <p className="mt-4 text-sm text-muted">
            Media that pointed at websites (such as Ancestry) or at paths on another computer were kept as references, but can't be shown here. Link the real files from the archive instead.
          </p>
        )}
        {result.warnings.length > 0 && (
          <details className="mt-4 rounded-xl border border-line bg-surface-2/50 p-3 text-sm">
            <summary className="cursor-pointer font-medium">
              {result.warnings.length} {result.warnings.length === 1 ? 'note' : 'notes'} from the conversion
            </summary>
            <ul className="mt-2 max-h-64 list-disc overflow-y-auto pl-5 text-xs text-muted">
              {result.warnings.slice(0, 500).map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </details>
        )}
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Import a GEDCOM file"
      description="Ancestry, FamilySearch, Gramps and most other programs can export GEDCOM (.ged). The original file is kept unchanged alongside the converted tree."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={importTree.isPending}
            disabled={!file || !name.trim()}
            onClick={() =>
              file &&
              importTree.mutate(
                { file, name: name.trim() },
                {
                  onSuccess: (r) => {
                    setResult(r);
                    toast.success(`Imported ${r.stats.people} people.`);
                  },
                  onError: toast.error,
                },
              )
            }
          >
            Import
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <button
          type="button"
          onClick={() => input.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (f) pick(f);
          }}
          className="focus-ring flex flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-line-strong bg-surface-2/40 px-6 py-8 text-center transition-colors hover:border-accent hover:bg-accent-soft/40"
        >
          <FileUp className="size-7 text-accent" />
          {file ? (
            <>
              <span className="font-medium">{file.name}</span>
              <span className="text-xs text-muted">{formatSize(file.size)} · click to choose another</span>
            </>
          ) : (
            <>
              <span className="font-medium">Choose a .ged file</span>
              <span className="text-xs text-muted">or drop it here</span>
            </>
          )}
        </button>
        <input ref={input} type="file" accept=".ged,.gedcom,text/plain" className="hidden" onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])} />
        <Field label="Tree name" hint="For example “Our family” or “Mom's side”. You can rename it later.">
          {(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />}
        </Field>
      </div>
    </Dialog>
  );

  function pick(f: File) {
    setFile(f);
    if (!name) setName(f.name.replace(/\.(ged|gedcom)$/i, '').replace(/[_-]+/g, ' ').trim());
  }
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-surface-2 p-3">
      <div className="text-2xl font-semibold tabular-nums">{value.toLocaleString()}</div>
      <div className="text-xs text-muted">{label}</div>
    </div>
  );
}

function NewTreeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const invalidate = useInvalidateTree();
  const toast = useToast();
  const navigate = useNavigate();
  return (
    <Dialog open={open} onClose={onClose} title="Start an empty tree" size="sm">
      <RenameForm
        initial=""
        busy={busy}
        onSubmit={async (name) => {
          setBusy(true);
          try {
            const r = await api.post<{ tree: TreeInfo }>('/api/trees', { name });
            invalidate();
            onClose();
            localStorage.setItem('fa:lastTree', r.tree.id);
            navigate(`/t/${r.tree.id}`);
          } catch (e) {
            toast.error(e);
          } finally {
            setBusy(false);
          }
        }}
      />
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Archive

function FaceDataCard() {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  return (
    <SectionCard title="Facial recognition data">
      <p className="text-sm text-muted">
        To recognize people, this server keeps a numeric “face print” of every face it finds. It is stored only here, is never sent anywhere, and is not part of tree downloads. Deleting it does not
        remove any face tags; you can run facial recognition again to rebuild it.
      </p>
      <Button className="mt-4" onClick={() => setAsking(true)}>
        Delete face data
      </Button>
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Delete all face data?"
        message="Face prints and your “No, not them” answers are deleted. Face tags and photo links stay."
        confirmLabel="Delete face data"
        danger
        loading={busy}
        onConfirm={async () => {
          setBusy(true);
          try {
            await api.del('/api/faces');
            await qc.invalidateQueries({ queryKey: ['faces'] });
            toast.success('Face data deleted.');
            setAsking(false);
          } catch (e) {
            toast.error(e);
          } finally {
            setBusy(false);
          }
        }}
      />
    </SectionCard>
  );
}

function ArchiveSettings() {
  const { canEdit, isAdmin } = useApp();
  const listing = useLibrary({ recursive: true, limit: 1 });
  const qc = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const d = listing.data;
  return (
    <div className="flex flex-col gap-6">
      <SectionCard title="Archive folder">
        {listing.isLoading ? (
          <Spinner className="py-6" />
        ) : d && !d.available ? (
          <div className="rounded-xl bg-danger-soft p-4 text-sm text-danger">
            <div className="font-medium">The archive folder can't be read.</div>
            <p className="mt-1">{d.error ?? 'Check that the share is mounted into the container (by default at /library).'}</p>
          </div>
        ) : (
          d && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <Stat label="Files" value={d.totals.files} />
                <Stat label="Linked to someone" value={d.totals.linked} />
                <Stat label="Not linked yet" value={d.totals.unlinked} />
              </div>
              <p className="mt-4 text-sm text-muted">
                The share is read-only to this app: it never moves, renames or changes your files. New files are picked up automatically every few minutes
                {d.scannedAt && <> (last checked {new Date(d.scannedAt).toLocaleTimeString(undefined, { timeStyle: 'short' })})</>}.
              </p>
            </>
          )
        )}
        {canEdit && (
          <Button
            className="mt-4"
            icon={<RefreshCw className={clsx('size-4', busy && 'animate-spin')} />}
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api.post('/api/library/rescan');
                await qc.invalidateQueries({ queryKey: ['library'] });
                toast.success('The archive was rescanned.');
              } catch (e) {
                toast.error(e);
              } finally {
                setBusy(false);
              }
            }}
          >
            Check for new files now
          </Button>
        )}
      </SectionCard>
      <SectionCard title="How links are stored">
        <p className="text-sm text-muted">
          A link is saved in the tree's GEDCOM file as a path relative to the top of the archive folder, for example{' '}
          <span className="font-mono text-ink">Dad%27s%20Side/Hartley/Portraits/photo.jpg</span> (spaces and apostrophes are written in the standard URL form). Face tags are saved as a crop rectangle
          (GEDCOM <span className="font-mono">CROP</span>) on the person's link, so the original photo is never edited.
        </p>
      </SectionCard>
      {isAdmin && <FaceDataCard />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Users

function UserSettings() {
  const users = useUsers();
  const { me } = useApp();
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<UserInfo | null>(null);
  const [deleting, setDeleting] = useState<UserInfo | null>(null);
  const qc = useQueryClient();
  const toast = useToast();

  const patch = async (u: UserInfo, body: Partial<{ role: Role; disabled: boolean; password: string; displayName: string }>, msg?: string) => {
    try {
      await api.patch(`/api/users/${u.id}`, body);
      await qc.invalidateQueries({ queryKey: keys.users });
      if (msg) toast.success(msg);
      return true;
    } catch (e) {
      toast.error(e);
      return false;
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-muted">
          <strong className="text-ink">Viewers</strong> can browse everything. <strong className="text-ink">Editors</strong> can also change trees and link files. <strong className="text-ink">Admins</strong> can
          also import and delete trees, restore history and manage users.
        </p>
        <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>
          Add user
        </Button>
      </div>
      <SectionCard
        title={
          <span className="flex items-center gap-2">
            <Users className="size-4 text-accent" /> People with access
          </span>
        }
      >
        {users.isLoading && <Spinner className="py-6" />}
        <ul className="-mx-2 divide-y divide-line">
          {users.data?.map((u) => (
            <li key={u.id} className={clsx('flex flex-wrap items-center gap-3 px-2 py-3', u.disabled && 'opacity-60')}>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-medium">
                  {u.displayName || u.username}
                  {u.id === me.id && <Badge>You</Badge>}
                  {u.disabled && <Badge tone="danger">Disabled</Badge>}
                </div>
                <div className="text-xs text-muted">
                  <span className="font-mono">{u.username}</span> · {u.lastLoginAt ? `last signed in ${new Date(u.lastLoginAt).toLocaleDateString()}` : 'never signed in'}
                </div>
              </div>
              <Select value={u.role} disabled={u.id === me.id} onChange={(e) => void patch(u, { role: e.target.value as Role }, `${u.username} is now ${e.target.value === 'admin' ? 'an' : 'a'} ${e.target.value}.`)} className="h-9 w-32" aria-label={`Role for ${u.username}`}>
                <option value="viewer">Viewer</option>
                <option value="editor">Editor</option>
                <option value="admin">Admin</option>
              </Select>
              <Menu
                trigger={(p) => (
                  <button {...p} type="button" aria-label={`Options for ${u.username}`} className="focus-ring flex size-9 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink">
                    <MoreHorizontal className="size-4" />
                  </button>
                )}
              >
                {(close) => (
                  <>
                    <MenuItem icon={<KeyRound className="size-4" />} onClick={() => (close(), setResetting(u))}>
                      Set a new password
                    </MenuItem>
                    {u.id !== me.id && (
                      <MenuItem icon={<LogOut className="size-4" />} onClick={() => (close(), void patch(u, { disabled: !u.disabled }, u.disabled ? `${u.username} can sign in again.` : `${u.username} was disabled and signed out.`))}>
                        {u.disabled ? 'Enable account' : 'Disable account'}
                      </MenuItem>
                    )}
                    {u.id !== me.id && (
                      <MenuItem icon={<Trash2 className="size-4" />} danger onClick={() => (close(), setDeleting(u))}>
                        Delete
                      </MenuItem>
                    )}
                  </>
                )}
              </Menu>
            </li>
          ))}
        </ul>
      </SectionCard>

      <AddUserDialog open={adding} onClose={() => setAdding(false)} />
      <Dialog open={!!resetting} onClose={() => setResetting(null)} title={`New password for ${resetting?.username}`} size="sm" description="They will be signed out everywhere and need to use the new password.">
        <PasswordForm
          onSubmit={async (password) => {
            if (resetting && (await patch(resetting, { password }, 'Password updated.'))) setResetting(null);
          }}
        />
      </Dialog>
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.username}?`}
        danger
        confirmLabel="Delete user"
        message="Their account is removed. Nothing they edited in the trees is changed."
        onConfirm={async () => {
          try {
            await api.del(`/api/users/${deleting!.id}`);
            await qc.invalidateQueries({ queryKey: keys.users });
            setDeleting(null);
          } catch (e) {
            toast.error(e);
          }
        }}
      />
    </div>
  );
}

function PasswordForm({ onSubmit }: { onSubmit: (password: string) => Promise<void> }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onSubmit(pw);
        setBusy(false);
      }}
      className="flex flex-col gap-4"
    >
      <Field label="New password" hint="At least 10 characters.">
        {(id) => <Input id={id} type="text" autoComplete="off" spellCheck={false} value={pw} onChange={(e) => setPw(e.target.value)} minLength={10} required autoFocus />}
      </Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" loading={busy} disabled={pw.length < 10}>
          Set password
        </Button>
      </div>
    </form>
  );
}

function AddUserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => {
    if (open) {
      setUsername('');
      setDisplayName('');
      setPassword('');
      setRole('viewer');
    }
  }, [open]);
  return (
    <Dialog open={open} onClose={onClose} title="Add a user" description="Share the username and password with them privately. They can change the password after signing in.">
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            await api.post('/api/users', { username: username.trim(), displayName: displayName.trim() || undefined, password, role });
            await qc.invalidateQueries({ queryKey: keys.users });
            toast.success(`Added ${username.trim()}.`);
            onClose();
          } catch (err) {
            toast.error(err);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username">{(id) => <Input id={id} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} required autoFocus />}</Field>
          <Field label="Display name">{(id) => <Input id={id} value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Optional" />}</Field>
        </div>
        <Field label="Password" hint="At least 10 characters.">
          {(id) => <Input id={id} type="text" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" spellCheck={false} minLength={10} required />}
        </Field>
        <Field label="Role">
          {(id) => (
            <Select id={id} value={role} onChange={(e) => setRole(e.target.value as Role)}>
              <option value="viewer">Viewer: can look at everything</option>
              <option value="editor">Editor: can also edit trees and link files</option>
              <option value="admin">Admin: full control, including users</option>
            </Select>
          )}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!username.trim() || password.length < 10}>
            Add user
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
