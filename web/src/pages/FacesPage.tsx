import { CheckCheck, FolderSearch, ScanFace, Square } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { FaceMatch } from '../components/FaceMatch';
import { Avatar, Badge, Button, ConfirmDialog, EmptyState, SectionCard, Spinner } from '../components/ui';
import { useApp } from '../lib/context';
import { useFaceActions, useFaceStatus, useFaceSuggestions } from '../lib/faces';
import { fileName, folderOf, thumbUrl, viewerHref } from '../lib/files';
import type { FaceNameHint, FaceSuggestion } from '../lib/types';

const HINTS_STEP = 6;
const GROUPS_STEP = 10;
const FACES_STEP = 12;

export function FacesPage() {
  const { canEdit } = useApp();
  if (!canEdit) return <EmptyState title="Facial recognition is for editors">Ask an administrator if you would like to help tag people in photos.</EmptyState>;
  return <Faces />;
}

function Faces() {
  const { trees } = useApp();
  const status = useFaceStatus();
  const results = useFaceSuggestions();
  const { run, stop } = useFaceActions();
  const [groupsShown, setGroupsShown] = useState(GROUPS_STEP);
  const [hintsShown, setHintsShown] = useState(HINTS_STEP);

  const groups = useMemo(() => {
    const m = new Map<string, FaceSuggestion[]>();
    for (const s of results.data?.suggestions ?? []) {
      const k = `${s.treeId}:${s.personId}`;
      m.set(k, [...(m.get(k) ?? []), s]);
    }
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[1][0].personName.localeCompare(b[1][0].personName));
  }, [results.data]);
  const hints = results.data?.hints ?? [];

  if (status.isLoading) return <Spinner className="h-full" />;
  if (!status.data) return <EmptyState title="Could not load facial recognition">{(status.error as Error)?.message}</EmptyState>;
  const s = status.data;
  const neverRun = s.photos > 0 && s.waiting === s.photos && !s.faces;
  const pct = s.running ? (s.running.total ? Math.round((s.running.done / s.running.total) * 100) : 100) : 0;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-10">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-xl">
          <h1 className="font-serif text-3xl font-semibold tracking-tight">Faces</h1>
          <p className="mt-1 text-sm text-muted">Find people you have already identified in your other photos. Nothing is saved until you say yes.</p>
        </div>
        {!s.running && (
          <Button variant="primary" icon={<ScanFace className="size-4" />} loading={run.isPending} disabled={!s.available} onClick={() => run.mutate()}>
            Run facial recognition
          </Button>
        )}
      </header>

      <SectionCard title={s.running ? 'Looking at your photos…' : 'Photos'}>
        {s.running ? (
          <div className="flex items-center gap-4">
            <div className="min-w-0 flex-1">
              <div className="mb-1.5 flex justify-between text-sm">
                <span className="tabular-nums">
                  {s.running.done.toLocaleString()} of {s.running.total.toLocaleString()} photos
                </span>
                <span className="tabular-nums text-muted">{pct}%</span>
              </div>
              <div role="progressbar" aria-label="Photos looked at" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted">This keeps going if you leave this page. Matches appear below as they are found.</p>
            </div>
            <Button size="sm" icon={<Square className="size-3.5" />} loading={stop.isPending} onClick={() => stop.mutate()}>
              Stop
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted">
            {!s.available
              ? 'The face models are missing from this installation, so facial recognition is not available.'
              : s.photos === 0
                ? 'There are no photos in the archive yet.'
                : neverRun
                  ? `${s.photos.toLocaleString()} photos are ready to be looked at. The first run takes a while; after that, only new photos are looked at.`
                  : `${s.faces.toLocaleString()} faces found in ${(s.photos - s.waiting).toLocaleString()} photos.${s.waiting ? ` ${s.waiting.toLocaleString()} new or changed photos have not been looked at yet.` : ''}${s.unreadable ? ` ${s.unreadable.toLocaleString()} could not be read (see the server log).` : ''}`}
          </p>
        )}
        {s.error && <p className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">The last run stopped early: {s.error}</p>}
      </SectionCard>

      {hints.length > 0 && (
        <section className="mt-10">
          <h2 className="font-serif text-xl font-semibold">
            Which face is theirs? <span className="font-sans text-sm font-normal text-faint">{hints.length}</span>
          </h2>
          <p className="mb-4 mt-1 text-sm text-muted">These photos name someone, in the file name or through a link. Pick their face and the app can look for them elsewhere.</p>
          <div className="grid gap-4 md:grid-cols-2">
            {hints.slice(0, hintsShown).map((h) => (
              <HintCard key={`${h.path}:${h.treeId}:${h.personId}`} hint={h} showTree={trees.length > 1} />
            ))}
          </div>
          {hints.length > hintsShown && (
            <Button className="mt-4" onClick={() => setHintsShown((n) => n + HINTS_STEP * 2)}>
              Show more
            </Button>
          )}
        </section>
      )}

      {groups.length > 0 && (
        <section className="mt-10">
          <h2 className="font-serif text-xl font-semibold">
            Matches to check <span className="font-sans text-sm font-normal text-faint">{results.data?.suggestions.length}</span>
          </h2>
          <p className="mb-4 mt-1 text-sm text-muted">Close relatives can look alike, and children change a lot, so look before you say yes. “Yes” links the photo and tags the face.</p>
          <div className="flex flex-col gap-6">
            {groups.slice(0, groupsShown).map(([k, list]) => (
              <PersonMatches key={k} list={list} showTree={trees.length > 1} />
            ))}
          </div>
          {groups.length > groupsShown && (
            <Button className="mt-4" onClick={() => setGroupsShown((n) => n + GROUPS_STEP)}>
              Show more people
            </Button>
          )}
        </section>
      )}

      {!s.running && !neverRun && s.photos > 0 && results.data && !hints.length && !groups.length && (
        <EmptyState icon={<ScanFace className="size-8" />} title="Nothing to check">
          Open a photo of someone you know, choose “Find faces”, and say who it is. The app then looks for them in every other photo.
        </EmptyState>
      )}
    </div>
  );
}

function PersonMatches({ list, showTree }: { list: FaceSuggestion[]; showTree: boolean }) {
  const { confirm, reject } = useFaceActions();
  const [shown, setShown] = useState(FACES_STEP);
  const [asking, setAsking] = useState(false);
  const who = list[0];
  const strong = list.filter((x) => x.strong);
  return (
    <div className="rounded-2xl border border-line bg-surface p-4">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link to={`/t/${who.treeId}/person/${who.personId}`} className="flex min-w-0 flex-1 basis-60 items-center gap-3">
          <Avatar name={who.personName} photo={who.personPhoto} size={56} rounded="xl" />
          <div className="min-w-0">
            <div className="truncate font-serif text-lg font-semibold">{who.personName}</div>
            <div className="flex items-center gap-2 text-xs text-muted">
              {list.length} {list.length === 1 ? 'photo' : 'photos'} to check {showTree && <Badge>{who.treeName}</Badge>}
            </div>
          </div>
        </Link>
        {strong.length > 1 && (
          <Button size="sm" icon={<CheckCheck className="size-4" />} onClick={() => setAsking(true)}>
            Yes to {strong.length} strong matches
          </Button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
        {list.slice(0, shown).map((x) => (
          <FaceMatch key={x.faceId} match={x} onYes={() => confirm.mutate([x])} onNo={() => reject.mutate([x])} />
        ))}
      </div>
      {list.length > shown && (
        <Button size="sm" variant="ghost" className="mt-3" onClick={() => setShown((n) => n + FACES_STEP * 2)}>
          Show {list.length - shown} more
        </Button>
      )}
      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        title={`Tag ${who.personName} in ${strong.length} photos?`}
        message="Check the strong matches first: a brother, sister or parent can slip in. You can remove a wrong tag later from the photo itself."
        confirmLabel="Tag all"
        loading={confirm.isPending}
        onConfirm={() => confirm.mutate(strong, { onSettled: () => setAsking(false) })}
      />
    </div>
  );
}

function HintCard({ hint: h, showTree }: { hint: FaceNameHint; showTree: boolean }) {
  const { confirm, reject, linkOnly } = useFaceActions();
  return (
    <div className="flex gap-4 rounded-2xl border border-line bg-surface p-4">
      <Link to={viewerHref(h.path)} className="focus-ring size-28 flex-none overflow-hidden rounded-xl bg-surface-2" title={`Open ${h.path}`}>
        <img src={thumbUrl(h.path, 256)} alt="" loading="lazy" className="size-full object-contain" />
      </Link>
      <div className="min-w-0 flex-1">
        <div className="font-medium">
          {h.faces.length > 1 ? 'Which one is ' : h.faces.length ? 'Is this ' : 'Is this photo about '}
          {h.personName}?
        </div>
        <div className="mt-0.5 truncate text-xs text-muted" title={h.path}>
          {fileName(h.path)}
          {folderOf(h.path) && ` · ${folderOf(h.path)}`}
          {showTree && ` · ${h.treeName}`}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {h.faces.slice(0, 16).map((f, i) => (
            <button
              key={f.faceId}
              type="button"
              aria-label={`Face ${i + 1} is ${h.personName}`}
              title={`This is ${h.personName}`}
              onClick={() => confirm.mutate([{ ...h, faceId: f.faceId }])}
              className="focus-ring overflow-hidden rounded-lg border-2 border-line hover:border-accent"
            >
              <img src={thumbUrl(h.path, 128, f.crop)} alt="" loading="lazy" className="size-14 object-cover" />
            </button>
          ))}
        </div>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {h.reason === 'filename' && (
            <button type="button" className="font-medium text-accent hover:underline" onClick={() => linkOnly.mutate(h)}>
              {h.faces.length ? 'Just link the photo' : 'Yes, link it'}
            </button>
          )}
          <button type="button" className="text-muted hover:text-ink hover:underline" onClick={() => reject.mutate([{ path: h.path, treeId: h.treeId, personId: h.personId }])}>
            {h.faces.length ? 'Not in this photo' : 'No'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** For a person's page: other photos they may be in. */
export function PersonFaceMatches({ treeId, personId, givenName, hasPhotos }: { treeId: string; personId: string; givenName: string; hasPhotos: boolean }) {
  const status = useFaceStatus();
  const results = useFaceSuggestions();
  const { confirm, reject } = useFaceActions();
  const [shown, setShown] = useState(6);
  const list = (results.data?.suggestions ?? []).filter((s) => s.treeId === treeId && s.personId === personId);
  const s = status.data;
  if (!s?.available) return null;
  if (!list.length) {
    // Only point at the feature when it could help this person.
    if (!hasPhotos || s.waiting === 0 || s.running) return null;
    return (
      <Link to="/faces" className="flex items-center gap-3 rounded-2xl border border-dashed border-line-strong px-4 py-3 text-sm text-muted hover:text-ink">
        <FolderSearch className="size-5 flex-none" />
        <span>
          Look for {givenName} in other photos with <span className="font-medium text-accent">facial recognition</span>
        </span>
      </Link>
    );
  }
  return (
    <SectionCard
      title={
        <span>
          Is this {givenName} too? <span className="font-normal text-faint">{list.length}</span>
        </span>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {list.slice(0, shown).map((x) => (
          <FaceMatch key={x.faceId} match={x} onYes={() => confirm.mutate([x])} onNo={() => reject.mutate([x])} />
        ))}
      </div>
      {list.length > shown && (
        <Button size="sm" variant="ghost" className="mt-3" onClick={() => setShown((n) => n + 12)}>
          Show {list.length - shown} more
        </Button>
      )}
    </SectionCard>
  );
}
