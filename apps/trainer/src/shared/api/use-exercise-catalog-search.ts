'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { searchTrainerExercises } from './search-trainer-exercises';

type Request = { owner: string; term: string; page: number; revision: number };

/** Explicit, short-lived reads only. The server remains authoritative for exercise access. */
export function useExerciseCatalogSearch(trainerId: string) {
  const instance = useId();
  const revision = useRef(0);
  const [ended, setEnded] = useState(false);
  const [request, setRequest] = useState<Request | null>(null);
  const [owner, setOwner] = useState(trainerId);
  if (owner !== trainerId) {
    setOwner(trainerId);
    setRequest(null);
  }
  const active = !ended && request?.owner === trainerId ? request : null;
  const query = useQuery({
    queryKey: [
      'trainer-exercise-search',
      trainerId,
      instance,
      active?.term,
      active?.page,
      active?.revision,
    ],
    queryFn: ({ signal }) => {
      if (!active || ended) throw new Error('Inactive exercise search');
      return searchTrainerExercises(active.term, active.page, trainerId, signal);
    },
    enabled: active !== null,
    retry: false,
    gcTime: 0,
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    networkMode: 'always',
  });
  useEffect(() => {
    const end = () => {
      setEnded(true);
      setRequest(null);
    };
    window.addEventListener('trainer-session-ended', end);
    return () => window.removeEventListener('trainer-session-ended', end);
  }, []);
  // Changing the key detaches the previous observer and aborts its consumed signal.
  // A fresh revision makes even a repeated explicit search fetch again.
  function search(term: string, page: number) {
    if (ended || !term.trim() || term.length > 120 || !Number.isSafeInteger(page) || page < 1)
      return;
    setRequest({ owner: trainerId, term, page, revision: ++revision.current });
  }
  const result = !active
    ? null
    : query.isFetching || query.isPending
      ? ({ kind: 'loading' } as const)
      : query.isSuccess
        ? ({ kind: 'ready', ...query.data, page: active.page, term: active.term } as const)
        : ({ kind: 'error' } as const);
  return { result, search, clear: () => setRequest(null) };
}
