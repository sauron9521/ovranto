import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SetFieldGroup } from '@ovranto/ui-web';

const fields = {
  setType: 'working' as 'working' | 'warmup',
  reps: '8',
  weight: '62,5',
  notes: 'Pause',
};
const props = {
  legend: 'Підхід 2',
  labels: { type: 'Тип', notes: 'Примітки' },
  options: [
    { value: 'working' as const, label: 'Робочий' },
    { value: 'warmup' as const, label: 'Розминка' },
  ],
  targets: [
    { key: 'reps' as const, label: 'Повторення', inputMode: 'numeric' as const },
    { key: 'weight' as const, label: 'Вага', inputMode: 'decimal' as const },
  ],
  fields,
  disabled: false,
  error: null,
};

describe('shared controlled set fields', () => {
  afterEach(cleanup);

  it('renders caller-supplied labels, order and raw values and emits individual edits', () => {
    const onTypeChange = vi.fn();
    const onTargetChange = vi.fn();
    const onNotesChange = vi.fn();
    render(
      <SetFieldGroup
        {...props}
        onTypeChange={onTypeChange}
        onTargetChange={onTargetChange}
        onNotesChange={onNotesChange}
      />,
    );
    const group = within(screen.getByRole('group', { name: 'Підхід 2' }));
    const reps = group.getByLabelText('Повторення') as HTMLInputElement;
    const weight = group.getByLabelText('Вага') as HTMLInputElement;
    expect(reps.value).toBe('8');
    expect(reps.inputMode).toBe('numeric');
    expect(weight.value).toBe('62,5');
    expect(weight.inputMode).toBe('decimal');
    fireEvent.change(group.getByLabelText('Тип'), { target: { value: 'warmup' } });
    fireEvent.change(weight, { target: { value: '65,25' } });
    fireEvent.change(group.getByLabelText('Примітки'), { target: { value: 'Slow' } });
    expect(onTypeChange).toHaveBeenCalledExactlyOnceWith('warmup');
    expect(onTargetChange).toHaveBeenCalledExactlyOnceWith('weight', '65,25');
    expect(onNotesChange).toHaveBeenCalledExactlyOnceWith('Slow');
    expect(fields.weight).toBe('62,5');
  });

  it('uses native disabled grouping and renders only caller-provided validation feedback', () => {
    const callbacks = { onTypeChange: vi.fn(), onTargetChange: vi.fn(), onNotesChange: vi.fn() };
    const { rerender } = render(
      <SetFieldGroup {...props} {...callbacks} disabled error="Некоректні цілі" />,
    );
    expect((screen.getByRole('group') as HTMLFieldSetElement).disabled).toBe(true);
    expect(screen.getByRole('alert').textContent).toBe('Некоректні цілі');
    rerender(<SetFieldGroup {...props} {...callbacks} />);
    expect((screen.getByRole('group') as HTMLFieldSetElement).disabled).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
