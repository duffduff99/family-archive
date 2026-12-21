import clsx from 'clsx';
import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { lifespanOf, searchPeople } from '../lib/search';
import type { GraphPerson } from '../lib/types';
import { Avatar } from './ui';

/** A search box with a dropdown of matching people. */
export function PersonSearchBox({
  people,
  onSelect,
  placeholder = 'Search by name…',
  exclude,
  autoFocus,
  inline,
}: {
  people: GraphPerson[];
  onSelect: (p: GraphPerson) => void;
  placeholder?: string;
  exclude?: Set<string>;
  autoFocus?: boolean;
  /** Show results as a list below the input (inside dialogs) instead of a floating dropdown. */
  inline?: boolean;
}) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  const results = useMemo(() => searchPeople(exclude ? people.filter((p) => !exclude.has(p.id)) : people, q, inline ? 40 : 8), [people, q, exclude, inline]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, []);

  const choose = (p: GraphPerson) => {
    onSelect(p);
    setQ('');
    setOpen(false);
  };

  const list = (
    <div className={clsx(inline ? 'mt-2 flex flex-col' : 'absolute inset-x-0 top-full z-30 mt-1 overflow-hidden rounded-xl border border-line bg-surface p-1 shadow-xl')}>
      {results.map((p, i) => (
        <button
          key={p.id}
          type="button"
          onMouseEnter={() => setActive(i)}
          onClick={() => choose(p)}
          className={clsx('flex items-center gap-3 rounded-lg px-2.5 py-2 text-left', i === active ? 'bg-surface-2' : '')}
        >
          <Avatar name={p.name} photo={p.photo} sex={p.sex} size={32} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{p.name}</div>
            <div className="truncate text-xs text-muted">{[lifespanOf(p), p.birthPlace].filter(Boolean).join(' · ')}</div>
          </div>
        </button>
      ))}
      {q && results.length === 0 && <div className="px-3 py-3 text-sm text-muted">No one matches “{q}”.</div>}
    </div>
  );

  return (
    <div ref={wrap} className="relative">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <input
          value={q}
          autoFocus={autoFocus}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, results.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter' && results[active]) {
              e.preventDefault();
              choose(results[active]);
            } else if (e.key === 'Escape' && !inline) {
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          className="focus-ring h-10 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-3 text-sm shadow-sm placeholder:text-faint focus:border-accent"
        />
      </div>
      {(inline || (open && q)) && list}
    </div>
  );
}
