import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, qs } from './api';
import type {
  EventInput,
  GraphPerson,
  HistoryEntry,
  ImportResult,
  LibraryFileDetail,
  LibraryListing,
  Me,
  MissingFile,
  NewPersonInput,
  PersonDetail,
  TreeGraph,
  TreeInfo,
  UserInfo,
} from './types';

export const keys = {
  me: ['me'] as const,
  trees: ['trees'] as const,
  graph: (treeId: string) => ['graph', treeId] as const,
  person: (treeId: string, pid: string) => ['person', treeId, pid] as const,
  library: (p: object) => ['library', p] as const,
  file: (p: object) => ['file', p] as const,
  users: ['users'] as const,
  history: (treeId: string) => ['history', treeId] as const,
  missing: (treeId: string) => ['missing', treeId] as const,
};

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return (await api.get<{ user: Me }>('/api/auth/me')).user;
      } catch {
        return null;
      }
    },
    staleTime: 60_000,
  });
}

export function useTrees() {
  return useQuery({ queryKey: keys.trees, queryFn: async () => (await api.get<{ trees: TreeInfo[] }>('/api/trees')).trees });
}

export function useGraph(treeId: string | undefined) {
  return useQuery({
    queryKey: keys.graph(treeId ?? ''),
    queryFn: () => api.get<TreeGraph>(`/api/trees/${treeId}/graph`),
    enabled: !!treeId,
    staleTime: 30_000,
  });
}

/** Graphs of every tree (for searching across trees). */
export function useAllGraphs(trees: TreeInfo[] | undefined) {
  return useQueries({
    queries: (trees ?? []).map((t) => ({
      queryKey: keys.graph(t.id),
      queryFn: () => api.get<TreeGraph>(`/api/trees/${t.id}/graph`),
      staleTime: 30_000,
    })),
  });
}

export function usePerson(treeId: string | undefined, pid: string | undefined) {
  return useQuery({
    queryKey: keys.person(treeId ?? '', pid ?? ''),
    queryFn: async () => (await api.get<{ person: PersonDetail }>(`/api/trees/${treeId}/people/${pid}`)).person,
    enabled: !!treeId && !!pid,
  });
}

export interface LibraryParams {
  dir?: string;
  filter?: 'all' | 'linked' | 'unlinked';
  kind?: string;
  q?: string;
  recursive?: boolean;
  offset?: number;
  limit?: number;
}

export function useLibrary(p: LibraryParams) {
  return useQuery({
    queryKey: keys.library(p),
    queryFn: () => api.get<LibraryListing & { available: boolean; error: string | null }>(`/api/library${qs({ ...p })}`),
    placeholderData: keepPreviousData,
  });
}

export function useLibraryFile(p: LibraryParams & { path: string }) {
  return useQuery({
    queryKey: keys.file(p),
    queryFn: () =>
      api.get<{ file: LibraryFileDetail; nav: { prev: string | null; next: string | null; position: number | null; total: number } }>(
        `/api/library/file${qs({ ...p })}`,
      ),
    placeholderData: keepPreviousData,
  });
}

export function useUsers() {
  return useQuery({ queryKey: keys.users, queryFn: async () => (await api.get<{ users: UserInfo[] }>('/api/users')).users });
}

export function useHistory(treeId: string | undefined) {
  return useQuery({
    queryKey: keys.history(treeId ?? ''),
    queryFn: async () => (await api.get<{ history: HistoryEntry[] }>(`/api/trees/${treeId}/history`)).history,
    enabled: !!treeId,
  });
}

export function useMissingFiles(treeId: string | undefined) {
  return useQuery({
    queryKey: keys.missing(treeId ?? ''),
    queryFn: async () => (await api.get<{ missing: MissingFile[] }>(`/api/trees/${treeId}/missing-files`)).missing,
    enabled: !!treeId,
  });
}

/** After any change to a tree: refresh everything that could show it. */
export function useInvalidateTree() {
  const qc = useQueryClient();
  return (treeId?: string) => {
    void qc.invalidateQueries({ queryKey: ['graph', ...(treeId ? [treeId] : [])] });
    void qc.invalidateQueries({ queryKey: ['person', ...(treeId ? [treeId] : [])] });
    void qc.invalidateQueries({ queryKey: ['library'] });
    void qc.invalidateQueries({ queryKey: ['file'] });
    void qc.invalidateQueries({ queryKey: ['faces', 'suggestions'] });
    void qc.invalidateQueries({ queryKey: keys.trees });
    if (treeId) void qc.invalidateQueries({ queryKey: keys.missing(treeId) });
  };
}

// ---------------------------------------------------------------------------
// Mutations

export function useTreeMutations(treeId: string) {
  const invalidate = useInvalidateTree();
  const done = { onSuccess: () => invalidate(treeId) };
  const base = `/api/trees/${treeId}`;
  return {
    createPerson: useMutation({
      mutationFn: (v: { person: NewPersonInput; relation?: { type: 'parent' | 'child' | 'spouse' | 'sibling'; of: string; familyId?: string } }) =>
        api.post<{ id: string }>(`${base}/people`, v),
      ...done,
    }),
    updatePerson: useMutation({
      mutationFn: (v: { pid: string; patch: Partial<{ given: string; surname: string; prefix: string; suffix: string; nickname: string; sex: string; note: string }> }) =>
        api.patch<{ person: PersonDetail }>(`${base}/people/${v.pid}`, v.patch),
      ...done,
    }),
    deletePerson: useMutation({ mutationFn: (pid: string) => api.del(`${base}/people/${pid}`), ...done }),
    addEvent: useMutation({ mutationFn: (v: { rid: string; event: EventInput }) => api.post(`${base}/records/${v.rid}/events`, v.event), ...done }),
    updateEvent: useMutation({
      mutationFn: (v: { rid: string; index: number; expectedTag: string; event: EventInput }) =>
        api.put(`${base}/records/${v.rid}/events/${v.index}`, { ...v.event, expectedTag: v.expectedTag }),
      ...done,
    }),
    deleteEvent: useMutation({
      mutationFn: (v: { rid: string; index: number; tag: string }) => api.del(`${base}/records/${v.rid}/events/${v.index}?tag=${encodeURIComponent(v.tag)}`),
      ...done,
    }),
    connect: useMutation({
      mutationFn: (v: { type: 'parent' | 'child' | 'spouse' | 'sibling'; personId: string; otherId: string; familyId?: string }) => api.post(`${base}/relationships`, v),
      ...done,
    }),
    removeFromFamily: useMutation({ mutationFn: (v: { familyId: string; personId: string }) => api.del(`${base}/families/${v.familyId}/members/${v.personId}`), ...done }),
    linkFiles: useMutation({
      mutationFn: (v: { pid: string; paths: string[]; crop?: { left: number; top: number; width: number; height: number } | null }) =>
        api.post<{ person: PersonDetail }>(`${base}/people/${v.pid}/media`, { paths: v.paths, crop: v.crop }),
      ...done,
    }),
    updateLink: useMutation({
      mutationFn: (v: { pid: string; mediaId: string; crop?: { left: number; top: number; width: number; height: number } | null; primary?: true }) =>
        api.patch(`${base}/people/${v.pid}/media/${v.mediaId}`, { crop: v.crop, primary: v.primary }),
      ...done,
    }),
    unlinkFile: useMutation({ mutationFn: (v: { pid: string; mediaId: string }) => api.del(`${base}/people/${v.pid}/media/${v.mediaId}`), ...done }),
    setHome: useMutation({ mutationFn: (pid: string) => api.patch(`${base}`, { homePersonId: pid }), ...done }),
  };
}

export function useImportTree() {
  const invalidate = useInvalidateTree();
  return useMutation({
    mutationFn: (v: { file: File; name: string }) => {
      const fd = new FormData();
      fd.append('name', v.name);
      fd.append('file', v.file);
      return api.post<ImportResult>('/api/trees/import', fd);
    },
    onSuccess: () => invalidate(),
  });
}

export type { GraphPerson };
