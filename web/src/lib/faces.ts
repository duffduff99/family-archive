import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useToast } from '../components/toast';
import { api } from './api';
import { useInvalidateTree } from './queries';
import type { FaceInFile, FaceNameHint, FaceStatus, FaceSuggestion } from './types';

const STATUS = ['faces', 'status'] as const;
const SUGGESTIONS = ['faces', 'suggestions'] as const;
interface Suggestions {
  suggestions: FaceSuggestion[];
  hints: FaceNameHint[];
}

/** Progress of facial recognition; checks often while it is running. */
export function useFaceStatus(enabled = true) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: STATUS,
    queryFn: () => api.get<FaceStatus>('/api/faces/status'),
    enabled,
    refetchInterval: (query) => (query.state.data?.running ? 1000 : false),
  });
  // Show new matches as they come in: every few seconds during a run, and once at the end.
  const running = q.data?.running;
  const step = running ? Math.floor(running.done / 50) : -1;
  const last = useRef(step);
  useEffect(() => {
    if (last.current !== step) void qc.invalidateQueries({ queryKey: SUGGESTIONS });
    last.current = step;
  }, [step, qc]);
  return q;
}

export function useFaceSuggestions(enabled = true) {
  return useQuery({ queryKey: SUGGESTIONS, queryFn: () => api.get<Suggestions>('/api/faces/suggestions'), enabled });
}

export function useFaceActions() {
  const qc = useQueryClient();
  const invalidateTree = useInvalidateTree();
  const toast = useToast();

  /** Take answered questions off the screen right away; the server's list follows. */
  const drop = (test: (x: { faceId?: number; path: string; treeId: string; personId: string }) => boolean) =>
    qc.setQueryData<Suggestions>(SUGGESTIONS, (d) => d && { suggestions: d.suggestions.filter((s) => !test(s)), hints: d.hints.filter((h) => !test(h)) });
  const refresh = () => void qc.invalidateQueries({ queryKey: SUGGESTIONS });
  const onError = (e: unknown) => {
    toast.error(e);
    refresh();
  };

  return {
    run: useMutation({ mutationFn: () => api.post<FaceStatus>('/api/faces/run'), onSuccess: (s) => qc.setQueryData(STATUS, s), onError: toast.error }),
    stop: useMutation({ mutationFn: () => api.post<FaceStatus>('/api/faces/stop'), onSuccess: (s) => qc.setQueryData(STATUS, s), onError: toast.error }),
    confirm: useMutation({
      mutationFn: (items: { faceId: number; path: string; treeId: string; personId: string }[]) =>
        api.post('/api/faces/confirm', { items: items.map(({ faceId, treeId, personId }) => ({ faceId, treeId, personId })) }),
      onMutate: (items) => drop((x) => items.some((i) => i.treeId === x.treeId && i.path === x.path && (i.faceId === x.faceId || i.personId === x.personId))),
      onSuccess: () => {
        invalidateTree();
        refresh();
      },
      onError,
    }),
    reject: useMutation({
      mutationFn: (items: { faceId?: number; path: string; treeId: string; personId: string }[]) => api.post('/api/faces/reject', { items }),
      onMutate: (items) => drop((x) => items.some((i) => i.treeId === x.treeId && i.path === x.path && i.personId === x.personId && i.faceId === x.faceId)),
      onSuccess: refresh,
      onError,
    }),
    /** Link someone to a photo without saying which face is theirs. */
    linkOnly: useMutation({
      mutationFn: (h: { path: string; treeId: string; personId: string }) => api.post(`/api/trees/${h.treeId}/people/${h.personId}/media`, { paths: [h.path] }),
      onMutate: (h) => drop((x) => x.faceId === undefined && x.treeId === h.treeId && x.path === h.path && x.personId === h.personId),
      onSuccess: () => {
        invalidateTree();
        refresh();
      },
      onError,
    }),
  };
}

export async function findFaces(path: string): Promise<FaceInFile[]> {
  return (await api.post<{ faces: FaceInFile[] }>('/api/faces/find', { path })).faces;
}
