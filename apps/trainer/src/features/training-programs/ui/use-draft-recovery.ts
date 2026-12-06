'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { DraftSchedule } from '@/shared/lib/program-draft-schedule';
import {
  encodeRecovery,
  parseRecovery,
  recoveryKey,
  updateRecovery,
  type DraftRecovery,
} from '../lib/draft-recovery';

export function useDraftRecovery(trainerId: string, initial: DraftSchedule, title: string) {
  const scope = useMemo(
    () => ({ trainerId, programId: initial.programId, versionId: initial.id }),
    [trainerId, initial.programId, initial.id],
  );
  const key = recoveryKey(scope);
  const raw = useRef<string | null>(null);
  const ended = useRef(false);
  const [loaded, setLoaded] = useState(false);
  const [candidate, setCandidate] = useState<DraftRecovery | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [problem, setProblem] = useState(false);

  useEffect(() => {
    try {
      raw.current = window.localStorage.getItem(key);
      if (raw.current !== null) {
        const record = parseRecovery(raw.current, scope);
        if (record) setCandidate(record);
        else if (updateRecovery(window.localStorage, key, raw.current, null)) raw.current = null;
        else setProblem(true);
      }
    } catch {
      setProblem(true);
    }
    setLoaded(true);
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return;
      if (event.newValue === raw.current) return;
      setEnabled(false);
      setProblem(true);
    };
    const onEnd = () => {
      ended.current = true;
      setEnabled(false);
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('trainer-session-ended', onEnd);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('trainer-session-ended', onEnd);
    };
  }, [key, scope]);

  function write(next: string | null) {
    try {
      if (ended.current || !updateRecovery(window.localStorage, key, raw.current, next)) {
        setEnabled(false);
        setProblem(true);
        return false;
      }
      raw.current = next;
      setProblem(false);
      return true;
    } catch {
      setEnabled(false);
      setProblem(true);
      return false;
    }
  }
  function persist(
    base: DraftSchedule,
    working: DraftSchedule,
    revision: string | null,
    active = enabled,
  ) {
    if (!active) return;
    const record: DraftRecovery = {
      schema: 1,
      scope,
      savedAt: Date.now(),
      revision,
      title,
      base,
      working,
    };
    const next = encodeRecovery(record);
    if (next === null) {
      setProblem(true);
      return;
    }
    write(next);
  }
  function clear() {
    if (enabled || candidate || raw.current !== null) write(null);
  }
  function toggle(
    base: DraftSchedule,
    working: DraftSchedule,
    revision: string | null,
    staged: boolean,
  ) {
    if (!loaded || candidate || ended.current) return;
    if (enabled) {
      if (write(null)) setEnabled(false);
      return;
    }
    // Verify storage access before claiming that recovery is enabled.
    if (!write(raw.current)) return;
    setEnabled(true);
    if (staged) persist(base, working, revision, true);
  }
  function restore(base: DraftSchedule, working: DraftSchedule, revision: string) {
    if (!candidate || ended.current) return false;
    // Recheck the exact stored copy before replacing it after a rebase.
    const next = encodeRecovery({
      schema: 1,
      scope,
      savedAt: Date.now(),
      revision,
      title,
      base,
      working,
    });
    if (next === null || !write(next)) return false;
    setCandidate(null);
    setEnabled(true);
    return true;
  }
  function discardCandidate() {
    if (!candidate) return;
    if (write(null)) {
      setCandidate(null);
      setEnabled(false);
    }
  }
  return { loaded, candidate, enabled, problem, persist, clear, toggle, restore, discardCandidate };
}
