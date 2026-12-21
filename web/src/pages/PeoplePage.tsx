import { ArrowDownAZ, ImageOff, Search, UserPlus } from 'lucide-react';
import { useDeferredValue, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { AddPersonDialog } from '../components/AddPersonDialog';
import { Avatar, Button, EmptyState, Select, Spinner } from '../components/ui';
import { useApp } from '../lib/context';
import { useGraph } from '../lib/queries';
import { fold, lifespanOf, searchPeople } from '../lib/search';
import type { GraphPerson } from '../lib/types';

type Sort = 'surname' | 'given' | 'born';

export function PeoplePage() {
  const { treeId } = useParams();
  const graph = useGraph(treeId);
  const { canEdit } = useApp();
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q);
  const [sort, setSort] = useState<Sort>('surname');
  const [noPhoto, setNoPhoto] = useState(false);
  const [limit, setLimit] = useState(200);
  const [adding, setAdding] = useState(false);

  const list = useMemo(() => {
    let people = graph.data?.people ?? [];
    if (noPhoto) people = people.filter((p) => !p.photo);
    if (dq.trim()) return searchPeople(people, dq, 500);
    const key = (p: GraphPerson) =>
      sort === 'surname' ? `${fold(p.surname || '~')} ${fold(p.given)}` : sort === 'given' ? `${fold(p.given || '~')} ${fold(p.surname)}` : String(p.birthYear ?? 99999).padStart(6, '0');
    return [...people].sort((a, b) => key(a).localeCompare(key(b)));
  }, [graph.data, dq, sort, noPhoto]);

  if (graph.isLoading) return <Spinner className="h-full" />;
  if (!graph.data) return null;

  const groupKey = (p: GraphPerson) =>
    sort === 'surname' ? (p.surname || '—').charAt(0).toUpperCase() : sort === 'given' ? (p.given || '—').charAt(0).toUpperCase() : p.birthYear ? `${Math.floor(p.birthYear / 10) * 10}s` : 'Unknown';

  const shown = list.slice(0, limit);

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 md:px-8 md:py-10">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-serif text-3xl font-semibold tracking-tight">People</h1>
          <p className="mt-1 text-sm text-muted">
            {graph.data.people.length} people in {graph.data.treeName}
          </p>
        </div>
        {canEdit && (
          <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>
            Add person
          </Button>
        )}
      </header>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setLimit(200);
            }}
            placeholder="Filter by name or year…"
            className="focus-ring h-10 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-3 text-sm shadow-xs"
            aria-label="Filter people"
          />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted">
          <ArrowDownAZ className="size-4" />
          <Select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="h-10 w-auto" aria-label="Sort by">
            <option value="surname">Surname</option>
            <option value="given">First name</option>
            <option value="born">Year of birth</option>
          </Select>
        </label>
        <button
          type="button"
          onClick={() => setNoPhoto((v) => !v)}
          className={`focus-ring flex h-10 items-center gap-2 rounded-xl border px-3 text-sm ${noPhoto ? 'border-accent bg-accent-soft text-accent' : 'border-line-strong bg-surface text-muted'}`}
        >
          <ImageOff className="size-4" />
          No photo yet
        </button>
      </div>

      {list.length === 0 ? (
        <EmptyState title="No one found">Try a different spelling, or search by birth year.</EmptyState>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-xs">
          {shown.map((p, i) => {
            const g = !dq.trim() ? groupKey(p) : null;
            const showHeader = g !== null && (i === 0 || groupKey(shown[i - 1]) !== g);
            return (
              <div key={p.id}>
                {showHeader && <div className="sticky top-0 z-10 border-b border-line bg-surface-2/95 px-5 py-1.5 text-xs font-semibold tracking-wide text-muted backdrop-blur">{g}</div>}
                <Link to={`/t/${treeId}/person/${p.id}`} className="flex items-center gap-4 border-b border-line px-5 py-3 transition-colors last:border-0 hover:bg-surface-2/60">
                  <Avatar name={p.name} photo={p.photo} sex={p.sex} size={40} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium">{sort === 'surname' && p.surname ? <><span className="font-semibold">{p.surname}</span>, {p.given}</> : p.name}</div>
                    <div className="truncate text-sm text-muted">{p.birthPlace}</div>
                  </div>
                  <div className="text-right text-sm tabular-nums text-muted">{lifespanOf(p)}</div>
                </Link>
              </div>
            );
          })}
        </div>
      )}
      {list.length > limit && (
        <div className="mt-4 text-center">
          <Button onClick={() => setLimit((l) => l + 300)}>Show more ({list.length - limit} more)</Button>
        </div>
      )}
      <AddPersonDialog treeId={treeId!} open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}
