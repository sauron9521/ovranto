'use client';

import type { Locale } from '@ovranto/i18n';
import { Button, Input } from '@ovranto/ui-web';
import { useLocale } from 'next-intl';
import { useId, useState } from 'react';
import { getTrainerCopy } from '@/shared/i18n/copy';
import type { DraftExercise } from '@/shared/lib/program-draft-schedule';
import {
  fieldsForSet,
  setNumberFields,
  setNumberRules,
  setTypes,
  validateSet,
  type SetFields,
} from '@/shared/lib/program-draft-set';
import { moveToIndex } from '../lib/draft-order';
import { useDraftReorder } from './use-draft-reorder';
import type { DraftSetWrite } from '../lib/write-trainer-draft-set';

export type SetEditor = { exerciseId: string; setId: string | null; fields: SetFields };

export function TrainerDraftSets({
  exercise,
  blocked,
  structureBlocked,
  editor,
  onEdit,
  onWrite,
}: {
  exercise: DraftExercise;
  blocked: boolean;
  structureBlocked: boolean;
  editor: SetEditor | null;
  onEdit: (next: SetEditor | null) => void;
  onWrite: (write: DraftSetWrite) => void;
}) {
  const t = getTrainerCopy(useLocale() as Locale);
  const prefix = useId();
  const [error, setError] = useState(false);
  const current = editor?.exerciseId === exercise.id ? editor : null;
  const locked = blocked || editor !== null;
  const ids = exercise.sets.map((set) => set.id);
  const orderLocked = locked || structureBlocked || ids.length > 100;
  const sendOrder = (setIds: string[]) => {
    if (!orderLocked) onWrite({ kind: 'reorder', exerciseId: exercise.id, setIds });
  };
  const drag = useDraftReorder(ids, orderLocked, sendOrder);

  const labels = {
    plannedReps: t.programSetReps,
    plannedWeightKg: t.programSetWeight,
    plannedDurationSeconds: t.programSetDuration,
    plannedDistanceMeters: t.programSetDistance,
    restSeconds: t.programSetRest,
    targetRpe: 'RPE',
    targetRir: 'RIR',
  };
  const types = {
    WARMUP: t.programSetWarmup,
    WORKING: t.programSetWorking,
    DROP_SET: t.programSetDrop,
    AMRAP: 'AMRAP',
  };

  function open(setId: string | null, fields: SetFields) {
    setError(false);
    onEdit({ exerciseId: exercise.id, setId, fields });
  }

  function change<K extends keyof SetFields>(field: K, value: SetFields[K]) {
    if (!current || blocked) return;
    setError(false);
    onEdit({ ...current, fields: { ...current.fields, [field]: value } });
  }

  return (
    <div
      role="group"
      aria-label={t.programExerciseSets + ' — ' + exercise.exerciseNameSnapshot}
      className="space-y-2 rounded-lg border p-3"
    >
      {exercise.sets.length === 0 && (
        <p className="text-sm text-muted-foreground">{t.programSetEmpty}</p>
      )}
      {exercise.sets.map((set, index) => (
        <div
          key={set.id}
          role="group"
          aria-label={t.programSetSingle + ' ' + set.setNumber}
          className={
            'space-y-1 border-b pb-2' +
            (drag.target === set.id ? ' ring-2 ring-primary rounded-lg' : '')
          }
          onDragOver={(event) => drag.over(event, set.id)}
          onDrop={(event) => drag.drop(event, set.id)}
        >
          {ids.length > 1 && ids.length <= 100 && (
            <div className="flex flex-wrap gap-2 items-center">
              <span
                data-testid="set-drag-handle"
                draggable={!orderLocked}
                onDragStart={(event) => {
                  event.stopPropagation();
                  drag.start(event, set.id);
                }}
                onDragEnd={drag.end}
                aria-hidden="true"
                className="cursor-grab rounded border px-2 py-1 select-none"
              >
                ⠿
              </span>
              <select
                aria-label={t.programOrderPosition + ' ' + t.programSetSingle + ' ' + set.setNumber}
                value={index}
                disabled={orderLocked}
                className="rounded border bg-background p-1 text-sm"
                onChange={(event) => {
                  const next = moveToIndex(ids, set.id, Number(event.target.value));
                  if (next) sendOrder(next);
                }}
              >
                {ids.map((id, position) => (
                  <option key={id} value={position}>
                    {t.programOrderPosition} {position + 1}
                  </option>
                ))}
              </select>
            </div>
          )}
          <p className="text-sm font-medium">
            {t.programSetSingle} {set.setNumber} · {types[set.setType]}
          </p>
          <p className="text-xs break-words text-muted-foreground">
            {setNumberFields
              .filter((field) => set[field] !== null)
              .map((field) => labels[field] + ': ' + set[field])
              .join(' · ')}
          </p>
          {set.notes && <p className="text-sm break-words whitespace-pre-wrap">{set.notes}</p>}
          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked}
              onClick={() => open(set.id, fieldsForSet(set))}
            >
              {t.programSetEdit}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked || structureBlocked}
              onClick={() => open(null, fieldsForSet(set))}
            >
              {t.programSetDuplicate}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked || structureBlocked || index === 0 || exercise.sets.length > 100}
              onClick={() =>
                onWrite({ kind: 'move', exerciseId: exercise.id, setId: set.id, direction: -1 })
              }
            >
              {t.programExerciseMoveUp}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={
                locked ||
                structureBlocked ||
                index === exercise.sets.length - 1 ||
                exercise.sets.length > 100
              }
              onClick={() =>
                onWrite({ kind: 'move', exerciseId: exercise.id, setId: set.id, direction: 1 })
              }
            >
              {t.programExerciseMoveDown}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={locked || structureBlocked}
              onClick={() => {
                if (window.confirm(t.programSetConfirmDelete))
                  onWrite({ kind: 'remove', exerciseId: exercise.id, setId: set.id });
              }}
            >
              {t.programSetRemove}
            </Button>
          </div>
        </div>
      ))}
      <Button
        type="button"
        size="touch"
        variant="outline"
        disabled={locked || structureBlocked}
        onClick={() => open(null, fieldsForSet())}
      >
        {t.programSetAdd}
      </Button>
      {current && (
        <form
          method="post"
          noValidate
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked) return;
            const values = validateSet(current.fields);
            if (!values) {
              setError(true);
              return;
            }
            onWrite(
              current.setId
                ? { kind: 'edit', exerciseId: exercise.id, setId: current.setId, values }
                : { kind: 'add', exerciseId: exercise.id, values },
            );
          }}
        >
          <fieldset disabled={blocked} className="space-y-2">
            <label htmlFor={prefix + '-type'} className="block text-sm">
              {t.programSetType}
            </label>
            <select
              id={prefix + '-type'}
              value={current.fields.setType}
              onChange={(event) => {
                const value = setTypes.find((type) => type === event.target.value);
                if (value) change('setType', value);
              }}
              className="w-full rounded-lg border border-input bg-background p-2"
            >
              {setTypes.map((type) => (
                <option key={type} value={type}>
                  {types[type]}
                </option>
              ))}
            </select>
            {setNumberFields.map((field) => (
              <div key={field} className="space-y-1">
                <label htmlFor={prefix + '-' + field} className="block text-sm">
                  {labels[field]} ({setNumberRules[field][0]}–{setNumberRules[field][1]})
                </label>
                <Input
                  id={prefix + '-' + field}
                  inputMode={setNumberRules[field][2] ? 'decimal' : 'numeric'}
                  maxLength={16}
                  value={current.fields[field]}
                  onChange={(event) => change(field, event.target.value)}
                />
              </div>
            ))}
            <label htmlFor={prefix + '-notes'} className="block text-sm">
              {t.programSetNotes}
            </label>
            <textarea
              id={prefix + '-notes'}
              rows={2}
              maxLength={5000}
              className="w-full rounded-lg border border-input bg-background p-2"
              value={current.fields.notes}
              onChange={(event) => change('notes', event.target.value)}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {t.programSetInvalid}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="touch">
                {current.setId ? t.programBuilderApplySet : t.programSetSave}
              </Button>
              <Button
                type="button"
                size="touch"
                variant="outline"
                onClick={() => {
                  setError(false);
                  onEdit(null);
                }}
              >
                {t.programExerciseCancelNotes}
              </Button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}
