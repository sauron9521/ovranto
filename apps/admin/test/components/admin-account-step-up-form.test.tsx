import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getMessages } from '@ovranto/i18n';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AdminAccountStepUpForm } from '@/features/users';

afterEach(cleanup);

type Props = Parameters<typeof AdminAccountStepUpForm>[0];
type Outcome = Awaited<ReturnType<Props['onConfirm']>>;

function setup(onConfirm: Props['onConfirm'], locale: 'en' | 'uk' = 'en') {
  const onClose = vi.fn();
  render(
    <NextIntlClientProvider locale={locale} messages={getMessages(locale)}>
      <AdminAccountStepUpForm
        operationLabel="Suspend account"
        targetLabel="account@example.test"
        onConfirm={onConfirm}
        onClose={onClose}
      />
    </NextIntlClientProvider>,
  );
  return onClose;
}

function fill(password = ' password ', code = '012345') {
  const passwordInput = screen.getByLabelText<HTMLInputElement>('Password');
  const codeInput = screen.getByLabelText<HTMLInputElement>('Verification code');
  fireEvent.change(passwordInput, { target: { value: password } });
  fireEvent.change(codeInput, { target: { value: code } });
  return { passwordInput, codeInput, form: passwordInput.form! };
}

describe('Admin one-command step-up form (not connected to a live mutation)', () => {
  it('shows the exact operation and target and submits credentials once without trimming', async () => {
    const response = Promise.withResolvers<Outcome>();
    const onConfirm = vi.fn(() => response.promise);
    const onClose = setup(onConfirm);
    expect(screen.getByText('Suspend account')).toBeTruthy();
    expect(screen.getByText('account@example.test')).toBeTruthy();
    const { passwordInput, codeInput, form } = fill();
    expect(passwordInput.name).toBe('');
    expect(codeInput.name).toBe('');
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith({ password: ' password ', code: '012345' });
    expect(passwordInput.value).toBe('');
    expect(codeInput.value).toBe('');
    expect(passwordInput.disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Close' }).disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    response.resolve('applied');
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('The server confirmed the operation.'),
    );
    expect(screen.queryByLabelText('Password')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it.each([
    ['   ', '012345'],
    ['valid', '12x456'],
    ['valid', '12345'],
  ])('does not submit invalid proof (%s, %s)', (password, code) => {
    const onConfirm = vi.fn();
    setup(onConfirm);
    const { form } = fill(password, code);
    fireEvent.submit(form);
    expect(screen.getByRole('alert').textContent).toBe('Enter your password and a six-digit code.');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it.each(['rejected', 'limited', 'unavailable'] as const)(
    'makes %s terminal without replay or success',
    async (outcome) => {
      const onConfirm = vi.fn().mockResolvedValue(outcome);
      const onClose = setup(onConfirm);
      fireEvent.submit(fill().form);
      await screen.findByRole('alert');
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByLabelText('Password')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Confirm operation' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(onClose).toHaveBeenCalledOnce();
      expect(onConfirm).toHaveBeenCalledOnce();
    },
  );

  it('reports an ambiguous transport failure without exposing the exception or replaying the command', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('sensitive upstream detail'));
    setup(onConfirm);
    fireEvent.submit(fill().form);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The outcome could not be confirmed.',
    );
    expect(screen.queryByText('sensitive upstream detail')).toBeNull();
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('closes without submitting when cancelled', () => {
    const onConfirm = vi.fn();
    const onClose = setup(onConfirm);
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Password')).toBeNull();
  });

  it('renders Ukrainian copy and controls using the shared catalog', () => {
    const onConfirm = vi.fn();
    setup(onConfirm, 'uk');
    expect(
      screen.getByRole('heading', { name: 'Підтвердьте чутливу операцію з обліковим записом' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Підтвердити операцію' })).toBeTruthy();
    expect(screen.getByText('Цільовий обліковий запис')).toBeTruthy();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
