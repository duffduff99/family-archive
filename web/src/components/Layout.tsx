import clsx from 'clsx';
import { Archive, ChevronsUpDown, Check, FolderSearch, GitFork, LogOut, ScanFace, Search, Settings, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useApp, useCurrentTree, useGoToTree } from '../lib/context';
import { keys, useAllGraphs } from '../lib/queries';
import { lifespanOf, searchPeople } from '../lib/search';
import type { GraphPerson } from '../lib/types';
import { ErrorBoundary } from './ErrorBoundary';
import { Avatar, Badge, Menu, MenuItem } from './ui';

export function Layout() {
  const [searchOpen, setSearchOpen] = useState(false);
  const location = useLocation();
  const fullBleed = location.pathname.startsWith('/archive/file');
  const navType = useNavigationType();
  const main = useRef<HTMLElement>(null);

  // A new page starts at the top (going back keeps wherever the browser left it).
  useEffect(() => {
    if (navType !== 'POP') main.current?.scrollTo({ top: 0 });
  }, [location.pathname, navType]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement)?.closest('input, textarea, select, [contenteditable]');
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="flex h-dvh overflow-hidden">
      {!fullBleed && <Sidebar onSearch={() => setSearchOpen(true)} />}
      <div className="flex min-w-0 flex-1 flex-col">
        {!fullBleed && <MobileTopBar onSearch={() => setSearchOpen(true)} />}
        <main ref={main} className="min-h-0 flex-1 overflow-y-auto">
          <ErrorBoundary resetKey={location.pathname + location.search}>
            <Outlet />
          </ErrorBoundary>
        </main>
        {!fullBleed && <BottomNav onSearch={() => setSearchOpen(true)} />}
      </div>
      <SearchDialog open={searchOpen} onClose={() => setSearchOpen(false)} />
    </div>
  );
}

function Logo({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <img src="/favicon.svg" alt="" className="size-8 rounded-lg" />
      {!compact && <span className="font-serif text-lg font-semibold tracking-tight">Family Archive</span>}
    </div>
  );
}

function useNavItems() {
  const tree = useCurrentTree();
  const { canEdit } = useApp();
  return [
    { to: tree ? `/t/${tree.id}` : '/', label: 'Family tree', icon: GitFork, end: true, match: (p: string) => /^\/t\/[^/]+$/.test(p) },
    { to: tree ? `/t/${tree.id}/people` : '/', label: 'People', icon: Users, match: (p: string) => /^\/t\/[^/]+\/(people|person)/.test(p) },
    { to: '/archive', label: 'Archive', icon: Archive, match: (p: string) => p.startsWith('/archive') },
    // On phones the bar at the bottom has no room for this one; the Archive page links to it instead.
    ...(canEdit ? [{ to: '/faces', label: 'Faces', icon: ScanFace, desktopOnly: true, match: (p: string) => p.startsWith('/faces') }] : []),
    { to: '/settings', label: 'Settings', icon: Settings, match: (p: string) => p.startsWith('/settings') },
  ];
}

function Sidebar({ onSearch }: { onSearch: () => void }) {
  const items = useNavItems();
  const location = useLocation();
  return (
    <aside className="hidden w-64 flex-none flex-col border-r border-line bg-surface md:flex">
      <div className="px-5 pb-4 pt-5">
        <Logo />
      </div>
      <div className="px-3">
        <TreeSwitcher />
        <button
          type="button"
          onClick={onSearch}
          className="focus-ring mt-3 flex h-9 w-full items-center gap-2 rounded-lg border border-line bg-canvas px-3 text-sm text-faint transition-colors hover:border-line-strong"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Search people…</span>
          <kbd className="rounded border border-line bg-surface px-1.5 text-[10px] font-medium">⌘K</kbd>
        </button>
      </div>
      <nav className="mt-4 flex flex-col gap-0.5 px-3">
        {items.map((it) => {
          const active = it.match(location.pathname);
          return (
            <NavLink
              key={it.label}
              to={it.to}
              className={clsx(
                'focus-ring flex h-9 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
                active ? 'bg-accent-soft text-accent' : 'text-muted hover:bg-surface-2 hover:text-ink',
              )}
            >
              <it.icon className="size-[18px]" />
              {it.label}
            </NavLink>
          );
        })}
      </nav>
      <div className="mt-auto border-t border-line p-3">
        <UserMenu />
      </div>
    </aside>
  );
}

function TreeSwitcher({ compact }: { compact?: boolean }) {
  const { trees } = useApp();
  const tree = useCurrentTree();
  const go = useGoToTree();
  if (!tree) return null;
  return (
    <Menu
      align="start"
      trigger={(p) => (
        <button
          type="button"
          {...p}
          className={clsx(
            'focus-ring flex w-full items-center gap-2 rounded-lg text-left transition-colors hover:bg-surface-2',
            compact ? 'h-9 px-2' : 'border border-line px-3 py-2',
          )}
        >
          <div className="min-w-0 flex-1">
            {!compact && <div className="text-[11px] font-medium uppercase tracking-wide text-faint">Tree</div>}
            <div className="truncate text-sm font-semibold">{tree.name}</div>
          </div>
          {trees.length > 1 && <ChevronsUpDown className="size-4 flex-none text-faint" />}
        </button>
      )}
    >
      {(close) =>
        trees.map((t) => (
          <MenuItem
            key={t.id}
            icon={t.id === tree.id ? <Check /> : <span className="inline-block size-4" />}
            onClick={() => {
              close();
              go(t.id);
            }}
          >
            <span className="flex-1">{t.name}</span>
            <span className="text-xs text-faint">{t.people}</span>
          </MenuItem>
        ))
      }
    </Menu>
  );
}

function UserMenu() {
  const { me } = useApp();
  const qc = useQueryClient();
  const navigate = useNavigate();
  return (
    <Menu
      align="start"
      trigger={(p) => (
        <button type="button" {...p} className="focus-ring flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-surface-2">
          <Avatar name={me.displayName} size={32} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{me.displayName}</div>
            <div className="text-xs capitalize text-faint">{me.role}</div>
          </div>
        </button>
      )}
    >
      {(close) => (
        <>
          <MenuItem
            icon={<Settings />}
            onClick={() => {
              close();
              navigate('/settings');
            }}
          >
            Account & settings
          </MenuItem>
          <MenuItem
            icon={<LogOut />}
            onClick={async () => {
              close();
              await api.post('/api/auth/logout');
              qc.clear();
              qc.setQueryData(keys.me, null);
              navigate('/login');
            }}
          >
            Sign out
          </MenuItem>
        </>
      )}
    </Menu>
  );
}

function MobileTopBar({ onSearch }: { onSearch: () => void }) {
  return (
    <header className="flex h-14 flex-none items-center gap-2 border-b border-line bg-surface px-3 md:hidden" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
      <Logo compact />
      <div className="min-w-0 flex-1">
        <TreeSwitcher compact />
      </div>
      <button type="button" aria-label="Search" onClick={onSearch} className="focus-ring flex size-10 items-center justify-center rounded-lg text-muted hover:bg-surface-2">
        <Search className="size-5" />
      </button>
    </header>
  );
}

function BottomNav({ onSearch }: { onSearch: () => void }) {
  const items = useNavItems().filter((it) => !('desktopOnly' in it));
  const location = useLocation();
  return (
    <nav className="safe-bottom flex flex-none border-t border-line bg-surface md:hidden">
      {items.slice(0, 2).map((it) => (
        <BottomItem key={it.label} to={it.to} label={it.label === 'Family tree' ? 'Tree' : it.label} icon={it.icon} active={it.match(location.pathname)} />
      ))}
      <button type="button" onClick={onSearch} className="flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium text-muted">
        <Search className="size-5" />
        Search
      </button>
      {items.slice(2).map((it) => (
        <BottomItem key={it.label} to={it.to} label={it.label} icon={it.icon} active={it.match(location.pathname)} />
      ))}
    </nav>
  );
}

function BottomItem({ to, label, icon: Icon, active }: { to: string; label: string; icon: typeof Users; active: boolean }) {
  return (
    <NavLink to={to} className={clsx('flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium', active ? 'text-accent' : 'text-muted')}>
      <Icon className="size-5" />
      {label}
    </NavLink>
  );
}

// ---------------------------------------------------------------------------
// Quick search across every tree

function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const { trees } = useApp();
  const current = useCurrentTree();
  const graphs = useAllGraphs(open ? trees : []);
  const navigate = useNavigate();

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      setQ('');
      setActive(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
    if (!open && d.open) d.close();
  }, [open]);

  const people = useMemo(() => {
    const all: (GraphPerson & { treeId: string; treeName: string })[] = [];
    for (const g of graphs) if (g.data) for (const p of g.data.people) all.push({ ...p, treeId: g.data.treeId, treeName: g.data.treeName });
    return all;
  }, [graphs]);

  const results = useMemo(() => {
    const r = searchPeople(people, q, 30) as (GraphPerson & { treeId: string; treeName: string })[];
    // Prefer the current tree when names tie.
    return r.sort((a, b) => Number(b.treeId === current?.id) - Number(a.treeId === current?.id));
  }, [people, q, current?.id]);

  const go = (i: number) => {
    const r = results[i];
    if (r) {
      onClose();
      navigate(`/t/${r.treeId}/person/${r.id}`);
    } else if (q.trim()) {
      onClose();
      navigate(`/archive?q=${encodeURIComponent(q.trim())}`);
    }
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className="mx-auto mt-[10vh] w-[calc(100%-1.5rem)] max-w-xl overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl"
    >
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search className="size-5 text-faint" />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive((a) => Math.min(a + 1, results.length));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive((a) => Math.max(a - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              go(active);
            }
          }}
          placeholder="Search by name or year…"
          className="h-14 flex-1 bg-transparent text-base outline-none placeholder:text-faint"
          aria-label="Search people"
        />
      </div>
      <div className="max-h-[60vh] overflow-y-auto p-2">
        {q.trim() === '' && <p className="px-3 py-6 text-center text-sm text-muted">Type a name, like “Mary Brennan” or “Hartley 1850”.</p>}
        {results.map((p, i) => (
          <button
            key={`${p.treeId}:${p.id}`}
            type="button"
            onMouseEnter={() => setActive(i)}
            onClick={() => go(i)}
            className={clsx('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left', i === active ? 'bg-surface-2' : '')}
          >
            <Avatar name={p.name} photo={p.photo} sex={p.sex} size={36} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{p.name}</div>
              <div className="truncate text-xs text-muted">{[lifespanOf(p), p.birthPlace].filter(Boolean).join(' · ')}</div>
            </div>
            {trees.length > 1 && <Badge tone={p.treeId === current?.id ? 'accent' : 'neutral'}>{p.treeName}</Badge>}
          </button>
        ))}
        {q.trim() !== '' && (
          <button
            type="button"
            onMouseEnter={() => setActive(results.length)}
            onClick={() => go(results.length)}
            className={clsx('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm', active === results.length ? 'bg-surface-2' : '')}
          >
            <FolderSearch className="size-5 text-muted" />
            Search the archive for “{q.trim()}”
          </button>
        )}
      </div>
    </dialog>
  );
}
