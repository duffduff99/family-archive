import clsx from 'clsx';
import { ExternalLink, Home, Maximize2, Minus, Plus, Settings2, LocateFixed, X, UserPlus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { PersonSearchBox } from '../components/PersonPicker';
import { Avatar, Badge, Button, EmptyState, IconButton, Menu, Segmented, Spinner } from '../components/ui';
import { useToast } from '../components/toast';
import { useApp } from '../lib/context';
import { useGraph, useTreeMutations } from '../lib/queries';
import { lifespanOf } from '../lib/search';
import type { GraphFamily, GraphPerson } from '../lib/types';
import { TreeChart, type TreeChartHandle } from '../tree/TreeChart';
import type { LayoutOptions } from '../tree/layout';
import { AddPersonDialog } from '../components/AddPersonDialog';

const OPTIONS_KEY = 'fa:chartOptions';

function loadOptions(): LayoutOptions {
  try {
    const o = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '');
    if (typeof o.up === 'number') return o;
  } catch {
    // defaults
  }
  return { up: 3, down: 2, siblings: true };
}

export function TreePage() {
  const { treeId } = useParams();
  const [params, setParams] = useSearchParams();
  const graph = useGraph(treeId);
  const chart = useRef<TreeChartHandle>(null);
  const [options, setOptions] = useState<LayoutOptions>(loadOptions);
  const [panelOpen, setPanelOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const { canEdit } = useApp();

  useEffect(() => {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
  }, [options]);

  const { people, families } = useMemo(() => {
    const people = new Map<string, GraphPerson>();
    const families = new Map<string, GraphFamily>();
    for (const p of graph.data?.people ?? []) people.set(p.id, p);
    for (const f of graph.data?.families ?? []) families.set(f.id, f);
    return { people, families };
  }, [graph.data]);

  if (graph.isLoading) return <Spinner className="h-full" />;
  if (graph.error) return <EmptyState title="Could not load the tree">{(graph.error as Error).message}</EmptyState>;
  if (!graph.data) return null;

  const homeId = graph.data.homePersonId ?? graph.data.people[0]?.id;
  const requested = params.get('p');
  const focusId = requested && people.has(requested) ? requested : homeId;

  if (!focusId) {
    return (
      <EmptyState
        title="This tree is empty"
        action={canEdit ? <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>Add the first person</Button> : undefined}
      >
        Add a person to start, or import a GEDCOM file in Settings.
        <AddPersonDialog treeId={treeId!} open={adding} onClose={() => setAdding(false)} />
      </EmptyState>
    );
  }

  const focus = (pid: string) => {
    setParams(pid === homeId ? {} : { p: pid }, { replace: false });
    setPanelOpen(true);
  };
  const focusPerson = people.get(focusId)!;

  return (
    <div className="relative h-full">
      <TreeChart
        ref={chart}
        people={people}
        families={families}
        focusId={focusId}
        selectedId={panelOpen ? focusId : undefined}
        options={options}
        onCardClick={(pid) => (pid === focusId ? setPanelOpen((o) => !o) : focus(pid))}
      />

      {/* Toolbar */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start gap-2 p-3 md:p-4">
        <div className="pointer-events-auto min-w-0 flex-1 sm:max-w-xs">
          <PersonSearchBox people={graph.data.people} onSelect={(p) => focus(p.id)} placeholder="Find someone in this tree…" />
        </div>
        <div className="pointer-events-auto ml-auto flex flex-none items-center gap-0.5 rounded-xl border border-line bg-surface/95 p-1 shadow-sm backdrop-blur">
          <IconButton label="Go to home person" onClick={() => focus(homeId!)}>
            <Home className="size-[18px]" />
          </IconButton>
          <IconButton label="Center on focus" onClick={() => chart.current?.center()}>
            <LocateFixed className="size-[18px]" />
          </IconButton>
          <ChartSettings options={options} onChange={setOptions} />
        </div>
      </div>

      {/* Zoom controls */}
      <div className="absolute bottom-4 right-4 flex flex-col overflow-hidden rounded-xl border border-line bg-surface/95 shadow-sm backdrop-blur">
        <IconButton label="Zoom in" onClick={() => chart.current?.zoomBy(1.25)} className="rounded-none">
          <Plus className="size-[18px]" />
        </IconButton>
        <IconButton label="Zoom out" onClick={() => chart.current?.zoomBy(0.8)} className="rounded-none border-t border-line">
          <Minus className="size-[18px]" />
        </IconButton>
        <IconButton label="Fit everything" onClick={() => chart.current?.fit()} className="rounded-none border-t border-line">
          <Maximize2 className="size-4" />
        </IconButton>
      </div>

      {panelOpen && <PersonPanel treeId={treeId!} person={focusPerson} families={families} people={people} isHome={focusId === homeId} onClose={() => setPanelOpen(false)} onFocus={focus} />}
    </div>
  );
}

function ChartSettings({ options, onChange }: { options: LayoutOptions; onChange: (o: LayoutOptions) => void }) {
  const gens = (n: number) => Array.from({ length: n }, (_, i) => ({ value: String(i) as string, label: String(i) }));
  return (
    <Menu
      trigger={(p) => (
        <IconButton label="Chart settings" {...p}>
          <Settings2 className="size-[18px]" />
        </IconButton>
      )}
    >
      {() => (
        <div className="flex w-72 flex-col gap-4 p-3">
          <div>
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-faint">Generations up</div>
            <Segmented size="sm" value={String(options.up)} onChange={(v) => onChange({ ...options, up: Number(v) })} options={gens(7).slice(0)} />
          </div>
          <div>
            <div className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-faint">Generations down</div>
            <Segmented size="sm" value={String(options.down)} onChange={(v) => onChange({ ...options, down: Number(v) })} options={gens(5)} />
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            Show brothers and sisters
            <input type="checkbox" className="size-4 accent-[var(--c-accent)]" checked={options.siblings} onChange={(e) => onChange({ ...options, siblings: e.target.checked })} />
          </label>
          <p className="text-xs text-muted">Drag to move around. Pinch, or hold Ctrl and scroll, to zoom.</p>
        </div>
      )}
    </Menu>
  );
}

function PersonPanel({
  treeId,
  person,
  people,
  families,
  isHome,
  onClose,
  onFocus,
}: {
  treeId: string;
  person: GraphPerson;
  people: Map<string, GraphPerson>;
  families: Map<string, GraphFamily>;
  isHome: boolean;
  onClose: () => void;
  onFocus: (pid: string) => void;
}) {
  const { canEdit } = useApp();
  const navigate = useNavigate();
  const m = useTreeMutations(treeId);
  const toast = useToast();
  const parents = person.famc.flatMap((f) => families.get(f)?.partners ?? []).map((id) => people.get(id)).filter(Boolean) as GraphPerson[];
  const partners = person.fams.flatMap((f) => families.get(f)?.partners.filter((x) => x !== person.id) ?? []).map((id) => people.get(id)).filter(Boolean) as GraphPerson[];
  const children = person.fams.flatMap((f) => families.get(f)?.children ?? []).map((id) => people.get(id)).filter(Boolean) as GraphPerson[];

  const Row = ({ label, list }: { label: string; list: GraphPerson[] }) =>
    list.length ? (
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-faint">{label}</div>
        <div className="flex flex-col">
          {list.map((p) => (
            <button key={p.id} type="button" onClick={() => onFocus(p.id)} className="flex items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left hover:bg-surface-2">
              <Avatar name={p.name} photo={p.photo} sex={p.sex} size={28} />
              <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span>
              <span className="text-xs tabular-nums text-faint">{lifespanOf(p)}</span>
            </button>
          ))}
        </div>
      </div>
    ) : null;

  return (
    <aside
      className={clsx(
        'animate-fade-in absolute z-20 flex flex-col overflow-hidden border border-line bg-surface shadow-2xl',
        'inset-x-2 bottom-2 max-h-[60%] rounded-2xl md:inset-x-auto md:bottom-auto md:right-4 md:top-20 md:max-h-[calc(100%-7rem)] md:w-80',
      )}
    >
      <div className="relative flex items-center gap-4 border-b border-line p-4">
        <Avatar name={person.name} photo={person.photo} sex={person.sex} size={64} rounded="xl" />
        <div className="min-w-0 flex-1">
          <h2 className="font-serif text-lg leading-tight font-semibold">{person.name}</h2>
          <p className="mt-0.5 text-sm tabular-nums text-muted">{lifespanOf(person)}</p>
          {isHome && <Badge tone="accent" className="mt-1.5">Home person</Badge>}
        </div>
        <IconButton label="Close" onClick={onClose} className="absolute right-2 top-2">
          <X className="size-4" />
        </IconButton>
      </div>
      <div className="flex flex-col gap-4 overflow-y-auto p-4 text-sm">
        {(person.born || person.died) && (
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {person.born && (
              <>
                <dt className="text-muted">Born</dt>
                <dd>
                  {person.born}
                  {person.birthPlace && <div className="text-muted">{person.birthPlace}</div>}
                </dd>
              </>
            )}
            {person.died && (
              <>
                <dt className="text-muted">Died</dt>
                <dd>{person.died}</dd>
              </>
            )}
          </dl>
        )}
        <Row label="Parents" list={parents} />
        <Row label={partners.length > 1 ? 'Partners' : 'Partner'} list={partners} />
        <Row label="Children" list={children} />
      </div>
      <div className="flex gap-2 border-t border-line p-3">
        <Button variant="primary" className="flex-1" icon={<ExternalLink className="size-4" />} onClick={() => navigate(`/t/${treeId}/person/${person.id}`)}>
          Open profile
        </Button>
        {canEdit && !isHome && (
          <Button
            variant="secondary"
            onClick={() =>
              m.setHome.mutate(person.id, {
                onSuccess: () => toast.success(`${person.name} is now the home person.`),
                onError: toast.error,
              })
            }
          >
            Set as home
          </Button>
        )}
      </div>
      <Link to={`/t/${treeId}/person/${person.id}`} className="sr-only">
        Open profile
      </Link>
    </aside>
  );
}
