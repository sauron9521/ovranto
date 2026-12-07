'use client';

import { Input } from './input';

type Option<T extends string> = { value: T; label: string };
type TargetField<K extends string> = {
  key: K;
  label: string;
  inputMode: 'numeric' | 'decimal';
};

type SetFieldGroupProps<K extends string, T extends string> = {
  legend: string;
  disabled: boolean;
  labels: { type: string; notes: string };
  options: readonly Option<T>[];
  targets: readonly TargetField<K>[];
  fields: Record<K, string> & { setType: T; notes: string };
  onTypeChange: (value: T) => void;
  onTargetChange: (key: K, value: string) => void;
  onNotesChange: (value: string) => void;
  error: string | null;
};

/** Controlled presentation only. Callers own values, labels and validation. */
export function SetFieldGroup<K extends string, T extends string>({
  legend,
  disabled,
  labels,
  options,
  targets,
  fields,
  onTypeChange,
  onTargetChange,
  onNotesChange,
  error,
}: SetFieldGroupProps<K, T>) {
  return (
    <fieldset disabled={disabled} className="min-w-0 space-y-3">
      <legend className="font-medium">{legend}</legend>
      <label className="block text-sm">
        {labels.type}
        <select
          className="mt-1 block min-h-11 w-full rounded-lg border border-input bg-background px-2"
          value={fields.setType}
          onChange={(event) => {
            const selected = options.find((option) => option.value === event.target.value);
            if (selected) onTypeChange(selected.value);
          }}
        >
          {options.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3">
        {targets.map(({ key, label, inputMode }) => (
          <label key={key} className="min-w-0 text-sm">
            {label}
            <Input
              className="mt-1 min-w-0"
              inputMode={inputMode}
              value={fields[key]}
              onChange={(event) => onTargetChange(key, event.target.value)}
            />
          </label>
        ))}
      </div>
      <label className="block text-sm">
        {labels.notes}
        <textarea
          className="mt-1 block w-full rounded-lg border border-input bg-background p-2"
          rows={2}
          maxLength={5000}
          value={fields.notes}
          onChange={(event) => onNotesChange(event.target.value)}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
