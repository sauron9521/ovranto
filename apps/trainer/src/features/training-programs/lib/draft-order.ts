/** A full permutation is sent in one existing reorder PATCH. */
export function isChangedPermutation(current: readonly string[], next: readonly string[]): boolean {
  return (
    current.length > 1 &&
    current.length <= 100 &&
    current.length === next.length &&
    new Set(current).size === current.length &&
    new Set(next).size === next.length &&
    next.every((id) => current.includes(id)) &&
    next.some((id, index) => id !== current[index])
  );
}

export function moveToIndex(ids: readonly string[], id: string, target: number): string[] | null {
  const index = ids.indexOf(id);
  if (
    index < 0 ||
    !Number.isInteger(target) ||
    target < 0 ||
    target >= ids.length ||
    index === target
  )
    return null;
  const next = [...ids];
  next.splice(index, 1);
  next.splice(target, 0, id);
  return isChangedPermutation(ids, next) ? next : null;
}

/** Move a selected block one position, preserving the relative order of all items. */
export function moveSelection(
  ids: readonly string[],
  selected: ReadonlySet<string>,
  direction: -1 | 1,
): string[] | null {
  if (selected.size === 0 || [...selected].some((id) => !ids.includes(id))) return null;
  const next = [...ids];
  if (direction === -1) {
    for (let i = 1; i < next.length; i++) {
      if (selected.has(next[i]!) && !selected.has(next[i - 1]!))
        [next[i - 1], next[i]] = [next[i]!, next[i - 1]!];
    }
  } else {
    for (let i = next.length - 2; i >= 0; i--) {
      if (selected.has(next[i]!) && !selected.has(next[i + 1]!))
        [next[i], next[i + 1]] = [next[i + 1]!, next[i]!];
    }
  }
  return isChangedPermutation(ids, next) ? next : null;
}
