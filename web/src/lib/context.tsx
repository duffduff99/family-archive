import { createContext, type ReactNode, useContext, useEffect, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useTrees } from './queries';
import type { Me, TreeInfo } from './types';

interface AppState {
  me: Me;
  trees: TreeInfo[];
  treesLoading: boolean;
  canEdit: boolean;
  isAdmin: boolean;
}

const Ctx = createContext<AppState | null>(null);

export function AppProvider({ me, children }: { me: Me; children: ReactNode }) {
  const trees = useTrees();
  const value = useMemo(
    () => ({ me, trees: trees.data ?? [], treesLoading: trees.isLoading, canEdit: me.role !== 'viewer', isAdmin: me.role === 'admin' }),
    [me, trees.data, trees.isLoading],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}

const LAST_TREE = 'fa:lastTree';

/** The tree in the URL, remembered for next time. */
export function useCurrentTree(): TreeInfo | undefined {
  const { treeId } = useParams();
  const { trees } = useApp();
  const id = treeId ?? localStorage.getItem(LAST_TREE) ?? undefined;
  const tree = trees.find((t) => t.id === id) ?? trees[0];
  useEffect(() => {
    if (tree) localStorage.setItem(LAST_TREE, tree.id);
  }, [tree]);
  return tree;
}

export function useGoToTree() {
  const navigate = useNavigate();
  return (treeId: string) => {
    localStorage.setItem(LAST_TREE, treeId);
    navigate(`/t/${treeId}`);
  };
}
