'use client';

import { useRef, useState, type DragEvent } from 'react';
import { moveToIndex } from '../lib/draft-order';

const MIME = 'application/x-ovranto-draft-order';

/** Only a handle in this mounted list can initiate a reorder. Never accept external or cross-list drops. */
export function useDraftReorder(
  ids: readonly string[],
  blocked: boolean,
  onReorder: (ids: string[]) => void,
) {
  const drag = useRef<{ id: string; order: string[] } | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  function end() {
    drag.current = null;
    setTarget(null);
  }
  function start(event: DragEvent, id: string) {
    if (blocked || ids.length < 2 || ids.length > 100 || !ids.includes(id)) {
      event.preventDefault();
      return;
    }
    drag.current = { id, order: [...ids] };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(MIME, id);
  }
  function over(event: DragEvent, id: string) {
    if (
      blocked ||
      !drag.current ||
      drag.current.id === id ||
      !ids.includes(drag.current.id) ||
      !ids.includes(id)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'move';
    setTarget(id);
  }
  function drop(event: DragEvent, id: string) {
    if (!drag.current) return;
    event.preventDefault();
    event.stopPropagation();
    const source = drag.current;
    const valid =
      event.dataTransfer.getData(MIME) === source.id &&
      source.order.length === ids.length &&
      source.order.every((value, index) => value === ids[index]);
    end();
    if (blocked || !valid) return;
    const next = moveToIndex(ids, source.id, ids.indexOf(id));
    if (next) onReorder(next);
  }
  return { target, start, over, drop, end };
}
