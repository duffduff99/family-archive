import clsx from 'clsx';
import {
  BookOpen,
  CalendarDays,
  ExternalLink,
  FileText,
  Film,
  GitFork,
  Globe,
  Home,
  ImagePlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Star,
  Trash2,
  Unlink,
  UserPlus,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { AddPersonDialog, type RelationType } from '../components/AddPersonDialog';
import { FilePickerDialog } from '../components/FilePicker';
import { EditPersonDialog, EventDialog } from '../components/PersonDialogs';
import { useToast } from '../components/toast';
import { Avatar, Badge, Button, ConfirmDialog, EmptyState, IconButton, Menu, MenuItem, SectionCard, Spinner, Textarea } from '../components/ui';
import { useApp } from '../lib/context';
import { fileName, thumbUrl, viewerHref } from '../lib/files';
import { useGraph, usePerson, useTreeMutations } from '../lib/queries';
import type { EventView, MediaLinkView, PersonDetail, PersonRef } from '../lib/types';
import { PersonFaceMatches } from './FacesPage';

export function PersonPage() {
  const { treeId, pid } = useParams() as { treeId: string; pid: string };
  const person = usePerson(treeId, pid);
  const graph = useGraph(treeId);
  const { canEdit } = useApp();
  const navigate = useNavigate();
  const m = useTreeMutations(treeId);
  const toast = useToast();
  const [editName, setEditName] = useState(false);
  const [eventDialog, setEventDialog] = useState<{ recordId: string; family?: boolean; event?: EventView; defaultTag?: string } | null>(null);
  const [relDialog, setRelDialog] = useState<{ type: RelationType } | null>(null);
  const [picking, setPicking] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (person.isLoading) return <Spinner className="h-full" />;
  if (person.error || !person.data) return <EmptyState title="Person not found">{(person.error as Error)?.message}</EmptyState>;
  const p = person.data;
  const isHome = graph.data?.homePersonId === p.id;

  const birth = p.events.find((e) => e.tag === 'BIRT') ?? p.events.find((e) => e.tag === 'CHR' || e.tag === 'BAPM');
  const death = p.events.find((e) => e.tag === 'DEAT') ?? p.events.find((e) => e.tag === 'BURI');

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-10">
      {/* Header */}
      <header className="mb-8 flex flex-col gap-6 sm:flex-row sm:items-end">
        <ProfilePhoto person={p} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {isHome && (
              <Badge tone="accent">
                <Home className="size-3" /> Home person
              </Badge>
            )}
            {p.living && <Badge>Living</Badge>}
          </div>
          <h1 className="mt-2 font-serif text-3xl font-semibold leading-tight tracking-tight md:text-4xl">
            {p.name.prefix && <span className="text-muted">{p.name.prefix} </span>}
            {p.name.full}
          </h1>
          {p.name.nickname && <p className="mt-1 text-muted">“{p.name.nickname}”</p>}
          <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
            {birth && (
              <span>
                <span className="font-medium text-ink">Born</span> {[birth.date, birth.place].filter(Boolean).join(', ')}
              </span>
            )}
            {death && (
              <span>
                <span className="font-medium text-ink">{death.tag === 'BURI' ? 'Buried' : 'Died'}</span> {[death.date, death.place].filter(Boolean).join(', ')}
              </span>
            )}
          </p>
          {p.otherNames.length > 0 && <p className="mt-1 text-sm text-muted">Also known as {p.otherNames.join(', ')}</p>}
        </div>
        <div className="flex items-center gap-2">
          <Button icon={<GitFork className="size-4" />} onClick={() => navigate(`/t/${treeId}?p=${p.id}`)}>
            View in tree
          </Button>
          {canEdit && (
            <Menu
              trigger={(t) => (
                <IconButton label="More actions" {...t} className="border border-line-strong bg-surface">
                  <MoreHorizontal className="size-5" />
                </IconButton>
              )}
            >
              {(close) => (
                <>
                  <MenuItem icon={<Pencil />} onClick={() => (close(), setEditName(true))}>
                    Edit name and sex
                  </MenuItem>
                  {!isHome && (
                    <MenuItem
                      icon={<Home />}
                      onClick={() => {
                        close();
                        m.setHome.mutate(p.id, { onSuccess: () => toast.success('Home person updated.'), onError: toast.error });
                      }}
                    >
                      Make home person
                    </MenuItem>
                  )}
                  <MenuItem icon={<Trash2 />} danger onClick={() => (close(), setConfirmDelete(true))}>
                    Delete person
                  </MenuItem>
                </>
              )}
            </Menu>
          )}
        </div>
      </header>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-w-0 flex-col gap-6">
          <SectionCard
            title="Life events"
            actions={
              canEdit && (
                <Button size="sm" variant="ghost" icon={<Plus className="size-4" />} onClick={() => setEventDialog({ recordId: p.id })}>
                  Add
                </Button>
              )
            }
          >
            <Timeline events={p.events} canEdit={canEdit} onEdit={(e) => setEventDialog({ recordId: p.id, event: e })} onDelete={(e) => m.deleteEvent.mutate({ rid: p.id, index: e.index, tag: e.tag }, { onError: toast.error })} />
          </SectionCard>

          <NoteCard key={p.id} treeId={treeId} person={p} canEdit={canEdit} />

          <MediaCard treeId={treeId} person={p} canEdit={canEdit} onLink={() => setPicking(true)} />

          {canEdit && (
            <PersonFaceMatches key={`faces-${p.id}`} treeId={treeId} personId={p.id} givenName={p.name.given || p.name.full} hasPhotos={p.media.some((x) => x.file.kind === 'local' && x.file.fileKind === 'image')} />
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <FamilyCard
            treeId={treeId}
            person={p}
            canEdit={canEdit}
            onAdd={(type) => setRelDialog({ type })}
            onFamilyEvent={(familyId, event) => setEventDialog({ recordId: familyId, family: true, event, defaultTag: 'MARR' })}
          />
          {p.sources.length > 0 && (
            <SectionCard title="Sources">
              <ul className="flex flex-col gap-2.5 text-sm">
                {p.sources.map((s, i) => (
                  <li key={i} className="flex gap-2.5">
                    <BookOpen className="mt-0.5 size-4 flex-none text-faint" />
                    <div>
                      <div>{s.title}</div>
                      {(s.page || s.via) && <div className="text-xs text-muted">{[s.via, s.page].filter(Boolean).join(' · ')}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            </SectionCard>
          )}
        </div>
      </div>

      <EditPersonDialog treeId={treeId} person={p} open={editName} onClose={() => setEditName(false)} />
      <EventDialog treeId={treeId} recordId={eventDialog?.recordId ?? p.id} family={eventDialog?.family} event={eventDialog?.event} defaultTag={eventDialog?.defaultTag} open={!!eventDialog} onClose={() => setEventDialog(null)} />
      <AddPersonDialog
        treeId={treeId}
        open={!!relDialog}
        onClose={() => setRelDialog(null)}
        relation={
          relDialog
            ? {
                type: relDialog.type,
                of: p.id,
                ofName: p.name.full,
                ofSurname: p.name.surname,
                families: p.spouseFamilies.map((f) => ({ id: f.id, label: f.partner ? `With ${f.partner.name}` : 'With an unknown partner' })),
              }
            : undefined
        }
      />
      <FilePickerDialog
        open={picking}
        onClose={() => setPicking(false)}
        description={`Choose files on the archive share to link to ${p.name.full}.`}
        alreadyLinked={new Set(p.media.filter((x) => x.direct && x.file.kind === 'local').map((x) => (x.file as { path: string }).path))}
        busy={m.linkFiles.isPending}
        onPick={(paths) =>
          m.linkFiles.mutate(
            { pid: p.id, paths },
            {
              onSuccess: () => {
                toast.success(`Linked ${paths.length} ${paths.length === 1 ? 'file' : 'files'}.`);
                setPicking(false);
              },
              onError: toast.error,
            },
          )
        }
      />
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title={`Delete ${p.name.full}?`}
        danger
        confirmLabel="Delete"
        loading={m.deletePerson.isPending}
        message={
          <>
            This removes the person and their links to family members and files. The files on the archive share are not touched. A copy of the tree from before the change is kept in the tree's history.
          </>
        }
        onConfirm={() =>
          m.deletePerson.mutate(p.id, {
            onSuccess: () => {
              toast.success(`${p.name.full} was deleted.`);
              navigate(`/t/${treeId}`);
            },
            onError: toast.error,
          })
        }
      />
    </div>
  );
}

function ProfilePhoto({ person }: { person: PersonDetail }) {
  const inner = <Avatar name={person.name.full} photo={person.photo} sex={person.sex} size={136} rounded="xl" className="shadow-md ring-4 ring-surface" />;
  if (!person.photo) return inner;
  return (
    <Link to={viewerHref(person.photo.path)} className="focus-ring w-fit rounded-xl" title="Open photo">
      {inner}
    </Link>
  );
}

// ---------------------------------------------------------------------------

function Timeline({ events, canEdit, onEdit, onDelete }: { events: EventView[]; canEdit: boolean; onEdit: (e: EventView) => void; onDelete: (e: EventView) => void }) {
  if (!events.length) return <p className="text-sm text-muted">No events recorded yet.</p>;
  return (
    <ol className="relative flex flex-col">
      {events.map((e, i) => (
        <li key={`${e.index}-${e.tag}`} className="group relative flex gap-4 pb-5 last:pb-0">
          {i < events.length - 1 && <span aria-hidden className="absolute left-[7px] top-5 h-full w-px bg-line" />}
          <span aria-hidden className={clsx('relative mt-1.5 size-[15px] flex-none rounded-full border-[3px] border-surface', ['BIRT', 'DEAT'].includes(e.tag) ? 'bg-accent' : 'bg-line-strong')} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <span className="font-medium">
                {e.label}
                {e.type && e.tag !== 'EVEN' && e.tag !== 'FACT' ? ` · ${e.type}` : ''}
              </span>
              {e.date && <span className="text-sm tabular-nums text-muted">{e.date}</span>}
            </div>
            {(e.value || e.place) && <div className="text-sm text-muted">{[e.value, e.place].filter(Boolean).join(' — ')}</div>}
            {e.note && <div className="mt-1 whitespace-pre-line text-sm text-muted">{e.note}</div>}
          </div>
          {canEdit && (
            <div className="flex flex-none gap-0.5 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100">
              <IconButton label={`Edit ${e.label}`} onClick={() => onEdit(e)} className="size-8">
                <Pencil className="size-3.5" />
              </IconButton>
              <IconButton label={`Delete ${e.label}`} onClick={() => onDelete(e)} className="size-8 hover:text-danger">
                <Trash2 className="size-3.5" />
              </IconButton>
            </div>
          )}
        </li>
      ))}
    </ol>
  );
}

function NoteCard({ treeId, person, canEdit }: { treeId: string; person: PersonDetail; canEdit: boolean }) {
  const [text, setText] = useState(person.note);
  const m = useTreeMutations(treeId);
  const toast = useToast();
  useEffect(() => {
    setText(person.note);
  }, [person.note]);
  const dirty = text.trimEnd() !== person.note.trimEnd();
  return (
    <SectionCard
      title="About"
      actions={
        canEdit &&
        dirty && (
          <>
            <Button size="sm" variant="ghost" onClick={() => setText(person.note)}>
              Discard
            </Button>
            <Button size="sm" variant="primary" loading={m.updatePerson.isPending} onClick={() => m.updatePerson.mutate({ pid: person.id, patch: { note: text } }, { onSuccess: () => toast.success('Note saved.'), onError: toast.error })}>
              Save
            </Button>
          </>
        )
      }
    >
      {canEdit ? (
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Stories, memories, where they lived and worked, anything worth remembering…"
          className="min-h-32 border-transparent bg-surface-2/60 shadow-none focus:bg-surface"
          aria-label="About this person"
        />
      ) : person.note ? (
        <p className="whitespace-pre-line text-[15px] leading-relaxed">{person.note}</p>
      ) : (
        <p className="text-sm text-muted">Nothing written yet.</p>
      )}
      {person.otherNotes.length > 0 && (
        <div className="mt-4 flex flex-col gap-3 border-t border-line pt-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-faint">Other notes from the file</div>
          {person.otherNotes.map((n, i) => (
            <p key={i} className="whitespace-pre-line text-sm leading-relaxed text-muted">
              {n}
            </p>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

// ---------------------------------------------------------------------------

function MediaCard({ treeId, person, canEdit, onLink }: { treeId: string; person: PersonDetail; canEdit: boolean; onLink: () => void }) {
  const local = person.media.filter((x) => x.file.kind === 'local');
  const elsewhere = person.media.filter((x) => x.file.kind !== 'local');
  const [showElsewhere, setShowElsewhere] = useState(false);
  return (
    <SectionCard
      title={
        <span>
          Photos & documents <span className="font-normal text-faint">{local.length || ''}</span>
        </span>
      }
      actions={
        canEdit && (
          <Button size="sm" variant="ghost" icon={<ImagePlus className="size-4" />} onClick={onLink}>
            Link files
          </Button>
        )
      }
    >
      {local.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-line-strong px-4 py-8 text-center">
          <p className="text-sm text-muted">No photos or documents linked yet.</p>
          {canEdit && (
            <Button size="sm" icon={<ImagePlus className="size-4" />} onClick={onLink}>
              Choose from the archive
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {local.map((x) => (
            <MediaTile key={x.mediaId} treeId={treeId} person={person} link={x} canEdit={canEdit} />
          ))}
        </div>
      )}
      {elsewhere.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <button type="button" onClick={() => setShowElsewhere((s) => !s)} className="flex items-center gap-2 text-sm text-muted hover:text-ink">
            <Globe className="size-4" />
            {elsewhere.length} {elsewhere.length === 1 ? 'item' : 'items'} stored elsewhere (e.g. on Ancestry)
          </button>
          {showElsewhere && (
            <ul className="mt-2 flex flex-col gap-1.5 text-sm">
              {elsewhere.map((x) => (
                <li key={x.mediaId} className="flex items-center gap-2 text-muted">
                  {x.file.kind === 'external' ? (
                    <a href={x.file.url} target="_blank" rel="noreferrer noopener" className="flex items-center gap-1.5 text-accent hover:underline">
                      {x.title || 'Online file'} <ExternalLink className="size-3" />
                    </a>
                  ) : (
                    <span title={x.file.path}>
                      {x.title || fileName(x.file.path)} <span className="text-faint">(was on another computer)</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </SectionCard>
  );
}

function MediaTile({ treeId, person, link, canEdit }: { treeId: string; person: PersonDetail; link: MediaLinkView; canEdit: boolean }) {
  const m = useTreeMutations(treeId);
  const toast = useToast();
  const f = link.file as { kind: 'local'; path: string; fileKind: string; exists: boolean };
  const thumb = f.fileKind === 'image' || f.fileKind === 'pdf';
  return (
    <div className="group relative overflow-hidden rounded-xl border border-line bg-surface-2">
      <Link to={viewerHref(f.path)} className="block">
        <div className="flex aspect-square items-center justify-center">
          {!f.exists ? (
            <span className="px-2 text-center text-xs text-danger">File missing from the share</span>
          ) : thumb ? (
            <img src={thumbUrl(f.path, 256, link.crop)} alt="" loading="lazy" className={clsx('size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]', f.fileKind === 'pdf' && 'object-top')} />
          ) : f.fileKind === 'video' ? (
            <Film className="size-8 text-faint" />
          ) : (
            <FileText className="size-8 text-faint" />
          )}
        </div>
        <div className="border-t border-line bg-surface px-2.5 py-2">
          <div className="truncate text-xs font-medium">{link.title || fileName(f.path)}</div>
          <div className="truncate text-[11px] text-muted">{link.via ? `Via ${link.via}` : link.crop ? 'Tagged in photo' : f.fileKind === 'pdf' ? 'PDF' : ''}</div>
        </div>
      </Link>
      {link.primary && (
        <span className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-medium text-white backdrop-blur">
          <Star className="size-3 fill-current" /> Profile
        </span>
      )}
      {canEdit && link.direct && (
        <div className="absolute right-1.5 top-1.5">
          <Menu
            trigger={(t) => (
              <button type="button" aria-label="File actions" {...t} className="flex size-7 items-center justify-center rounded-full bg-black/45 text-white opacity-100 backdrop-blur transition-opacity md:opacity-0 md:group-hover:opacity-100 aria-expanded:opacity-100">
                <MoreHorizontal className="size-4" />
              </button>
            )}
          >
            {(close) => (
              <>
                {f.fileKind === 'image' && !link.primary && (
                  <MenuItem icon={<Star />} onClick={() => (close(), m.updateLink.mutate({ pid: person.id, mediaId: link.mediaId, primary: true }, { onSuccess: () => toast.success('Profile photo updated.'), onError: toast.error }))}>
                    Use as profile photo
                  </MenuItem>
                )}
                {link.crop && (
                  <MenuItem icon={<X />} onClick={() => (close(), m.updateLink.mutate({ pid: person.id, mediaId: link.mediaId, crop: null }, { onError: toast.error }))}>
                    Remove face tag (keep link)
                  </MenuItem>
                )}
                <MenuItem icon={<Unlink />} danger onClick={() => (close(), m.unlinkFile.mutate({ pid: person.id, mediaId: link.mediaId }, { onSuccess: () => toast.success('Unlinked. The file itself is untouched.'), onError: toast.error }))}>
                  Unlink from {person.name.given || person.name.full}
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function FamilyCard({
  treeId,
  person,
  canEdit,
  onAdd,
  onFamilyEvent,
}: {
  treeId: string;
  person: PersonDetail;
  canEdit: boolean;
  onAdd: (t: RelationType) => void;
  onFamilyEvent: (familyId: string, event?: EventView) => void;
}) {
  const m = useTreeMutations(treeId);
  const toast = useToast();
  const [pending, setPending] = useState<{ familyId: string; person: PersonRef; label: string } | null>(null);
  const ask = (familyId: string, p: PersonRef, label: string) => setPending({ familyId, person: p, label });
  const parentsCount = useMemo(() => Math.max(0, ...person.parentFamilies.map((f) => f.parents.length)), [person.parentFamilies]);

  return (
    <SectionCard
      title="Family"
      actions={
        canEdit && (
          <Menu
            trigger={(t) => (
              <Button size="sm" variant="ghost" icon={<UserPlus className="size-4" />} {...t}>
                Add
              </Button>
            )}
          >
            {(close) => (
              <>
                <MenuItem onClick={() => (close(), onAdd('parent'))} disabled={parentsCount >= 2 && person.parentFamilies.length > 0}>
                  Parent
                </MenuItem>
                <MenuItem onClick={() => (close(), onAdd('spouse'))}>Partner or spouse</MenuItem>
                <MenuItem onClick={() => (close(), onAdd('child'))}>Child</MenuItem>
                <MenuItem onClick={() => (close(), onAdd('sibling'))}>Brother or sister</MenuItem>
              </>
            )}
          </Menu>
        )
      }
    >
      <div className="flex flex-col gap-5">
        {person.parentFamilies.length === 0 && person.spouseFamilies.length === 0 && <p className="text-sm text-muted">No family members recorded yet.</p>}
        {person.parentFamilies.map((f) => (
          <div key={f.id} className="flex flex-col gap-3">
            <Group label={f.pedigree && f.pedigree !== 'BIRTH' ? `Parents (${f.pedigree.toLowerCase()})` : 'Parents'}>
              {f.parents.map((x) => (
                <PersonRow key={x.id} treeId={treeId} p={x} onRemove={canEdit ? () => ask(f.id, x, 'parent') : undefined} removeLabel="Remove as parent" />
              ))}
              {f.parents.length === 0 && <p className="text-sm text-muted">Unknown</p>}
            </Group>
            {f.siblings.length > 0 && (
              <Group label="Brothers and sisters">
                {f.siblings.map((x) => (
                  <PersonRow key={x.id} treeId={treeId} p={x} onRemove={canEdit ? () => ask(f.id, x, 'sibling') : undefined} removeLabel="Remove from this family" />
                ))}
              </Group>
            )}
          </div>
        ))}
        {person.spouseFamilies.map((f) => (
          <div key={f.id} className="flex flex-col gap-3 border-t border-line pt-4 first:border-0 first:pt-0">
            <Group label={f.partner ? 'Partner' : 'Family'}>
              {f.partner ? <PersonRow treeId={treeId} p={f.partner} onRemove={canEdit ? () => ask(f.id, f.partner!, 'partner') : undefined} removeLabel="Remove as partner" /> : <p className="text-sm text-muted">Partner unknown</p>}
              <div className="flex flex-col gap-1 pl-1">
                {f.events.map((e) => (
                  <button key={e.index} type="button" disabled={!canEdit} onClick={() => onFamilyEvent(f.id, e)} className="flex items-center gap-2 text-left text-sm text-muted enabled:hover:text-ink">
                    <CalendarDays className="size-3.5 flex-none" />
                    <span>
                      <span className="font-medium text-ink">{e.label}</span> {[e.date, e.place].filter(Boolean).join(', ')}
                    </span>
                  </button>
                ))}
                {canEdit && f.events.length === 0 && (
                  <button type="button" onClick={() => onFamilyEvent(f.id)} className="flex w-fit items-center gap-1.5 text-xs font-medium text-accent hover:underline">
                    <Plus className="size-3.5" /> Add marriage date
                  </button>
                )}
              </div>
            </Group>
            {f.children.length > 0 && (
              <Group label="Children">
                {f.children.map((x) => (
                  <PersonRow key={x.id} treeId={treeId} p={x} onRemove={canEdit ? () => ask(f.id, x, 'child') : undefined} removeLabel="Remove as child" />
                ))}
              </Group>
            )}
          </div>
        ))}
      </div>
      <ConfirmDialog
        open={!!pending}
        onClose={() => setPending(null)}
        title="Remove this relationship?"
        confirmLabel="Remove"
        danger
        loading={m.removeFromFamily.isPending}
        message={
          pending && (
            <>
              {pending.person.name} will no longer be recorded as {pending.label === 'sibling' ? 'a brother or sister' : `a ${pending.label}`} of {person.name.full}. Both people stay in the tree.
            </>
          )
        }
        onConfirm={() =>
          pending &&
          m.removeFromFamily.mutate(
            { familyId: pending.familyId, personId: pending.person.id },
            { onSuccess: () => setPending(null), onError: toast.error },
          )
        }
      />
    </SectionCard>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-faint">{label}</div>
      <div className="flex flex-col gap-0.5">{children}</div>
    </div>
  );
}

function PersonRow({ treeId, p, onRemove, removeLabel }: { treeId: string; p: PersonRef; onRemove?: () => void; removeLabel: string }) {
  return (
    <div className="group flex items-center gap-1">
      <Link to={`/t/${treeId}/person/${p.id}`} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 py-1.5 hover:bg-surface-2">
        <Avatar name={p.name} photo={p.photo} sex={p.sex} size={34} />
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{p.name}</div>
          {p.lifespan && <div className="text-xs tabular-nums text-muted">{p.lifespan}</div>}
        </div>
      </Link>
      {onRemove && (
        <IconButton label={removeLabel} onClick={onRemove} className="size-8 opacity-100 hover:text-danger md:opacity-0 md:group-hover:opacity-100 md:focus:opacity-100">
          <Unlink className="size-3.5" />
        </IconButton>
      )}
    </div>
  );
}
