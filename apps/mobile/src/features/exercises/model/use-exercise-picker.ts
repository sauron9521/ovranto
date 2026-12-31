import { useEffect, useMemo, useState } from 'react';
import { Keyboard } from 'react-native';
import { isPrivateReadDenied } from '@/shared/api/api-error-policy';
import { useExercisesQuery } from './exercises-query';

export type ExercisePickerOptions = {
  selectedId: string;
  fallbackName?: string;
  disabled?: boolean;
  onSelect: (id: string) => void;
};

type RememberedSelection = {
  id: string;
  name: string;
  current: () => boolean;
};

/** Coordinates the modal, debounced query and controlled exercise selection. */
export function useExercisePicker({
  selectedId,
  fallbackName,
  disabled = false,
  onSelect,
}: ExercisePickerOptions) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [remembered, setRemembered] = useState<RememberedSelection | null>(null);

  useEffect(() => {
    const timeout = setTimeout(() => setSearch(input.trim()), 300);
    return () => clearTimeout(timeout);
  }, [input]);

  const query = useExercisesQuery({ search });
  const isSearching = input.trim() !== search;
  const blocked = isPrivateReadDenied(query.error);
  const initialError = query.isError && (blocked || !query.data) ? query.error : null;
  // Drop invalid local labels during render rather than restoring them from
  // a later search; the condition converges when remembered becomes null.
  if (remembered && (blocked || !remembered.current())) setRemembered(null);
  const entries = useMemo(() => {
    if (blocked) return [];
    const seen = new Set<string>();
    return (
      query.data?.pages.flatMap((page) =>
        page.data.filter((exercise) => {
          if (exercise.isArchived || seen.has(exercise.id)) return false;
          seen.add(exercise.id);
          return true;
        }),
      ) ?? []
    );
  }, [blocked, query.data]);

  const selectedName = selectedId
    ? blocked
      ? 'Вправу обрано'
      : (entries.find((exercise) => exercise.id === selectedId)?.name ??
        (remembered?.id === selectedId && remembered.current()
          ? remembered.name
          : (query.data ? fallbackName : undefined) || 'Вправу обрано'))
    : null;
  const visibleEntries = isSearching || initialError ? [] : entries;

  const close = () => {
    Keyboard.dismiss();
    setOpen(false);
    setInput('');
    setSearch('');
  };

  const chooseExercise = (id: string, name: string) => {
    if (
      disabled ||
      blocked ||
      isSearching ||
      !entries.some((entry) => entry.id === id && entry.name === name)
    )
      return;
    const current = query.captureSelection(id, name);
    if (!current()) return;
    setRemembered({ id, name, current });
    close();
    onSelect(id);
  };

  const canLoadMore =
    !blocked && !isSearching && !query.isPending && !initialError && query.hasNextPage;
  return {
    open,
    input,
    setInput,
    selectedName,
    visibleEntries,
    isSearching,
    initialError,
    query,
    canLoadMore,
    openPicker: () => setOpen(true),
    close,
    chooseExercise,
  };
}
