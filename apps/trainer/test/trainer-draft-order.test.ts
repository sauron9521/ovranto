import { describe, expect, it } from 'vitest';
import {
  isChangedPermutation,
  moveSelection,
  moveToIndex,
} from '../src/features/training-programs/lib/draft-order';

describe('advanced builder order', () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  it('moves an item directly to its final position', () => {
    expect(moveToIndex(ids, 'b', 4)).toEqual(['a', 'c', 'd', 'e', 'b']);
    expect(moveToIndex(ids, 'e', 0)).toEqual(['e', 'a', 'b', 'c', 'd']);
    expect(ids).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('moves selected blocks in one step without changing their relative order', () => {
    expect(moveSelection(ids, new Set(['b', 'c', 'e']), -1)).toEqual(['b', 'c', 'a', 'e', 'd']);
    expect(moveSelection(ids, new Set(['a', 'c', 'd']), 1)).toEqual(['b', 'a', 'e', 'c', 'd']);
  });
  it.each(
    [
      ['a', 'b', 'c', 'd', 'e'],
      ['a', 'b', 'c', 'd', 'd'],
      ['a', 'b', 'c', 'd', 'x'],
      ['a', 'b'],
      [],
    ].map((next) => ({ next })),
  )('rejects unchanged or invalid full order %j', ({ next }) => {
    expect(isChangedPermutation(ids, next)).toBe(false);
  });
  it('refuses invalid targets and no-op selection', () => {
    for (const target of [-1, 5, 1.5, 0]) expect(moveToIndex(ids, 'a', target)).toBeNull();
    expect(moveToIndex(ids, 'unknown', 2)).toBeNull();
    expect(moveSelection(ids, new Set(['a']), -1)).toBeNull();
    expect(moveSelection(ids, new Set(ids), 1)).toBeNull();
    expect(moveSelection(ids, new Set(['unknown']), 1)).toBeNull();
  });
  it('honors the 100-item API limit', () => {
    const long = Array.from({ length: 101 }, (_, i) => String(i));
    expect(moveToIndex(long, '0', 100)).toBeNull();
    expect(moveSelection(long, new Set(['0']), 1)).toBeNull();
  });
});
