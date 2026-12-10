import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getMessages } from '@ovranto/i18n';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AdminAccountStatusConfirmation } from '@/features/users';

afterEach(cleanup);

type Props = Parameters<typeof AdminAccountStatusConfirmation>[0];
const target = {
  id: 'f09d7567-626e-45d8-99f1-829ce4204fbd',
  email: 'account@example.test',
  status: 'ACTIVE',
} as const;

function setup(overrides: Partial<Props> = {}, locale: 'en' | 'uk' = 'en') {
  const onConfirm = vi.fn<Props['onConfirm']>().mockResolvedValue('applied');
  const onClose = vi.fn();
  const props = { target, onConfirm, onClose, ...overrides };
  const element = (next: Props) => (
    <NextIntlClientProvider locale={locale} messages={getMessages(locale)}>
      <AdminAccountStatusConfirmation {...next} />
    </NextIntlClientProvider>
  );
  const view = render(element(props));
  return {
    onConfirm,
    onClose,
    update: (next: Partial<Props>) => view.rerender(element({ ...props, ...next })),
  };
}

function chooseReason(value = 'SECURITY') {
  fireEvent.change(screen.getByLabelText('Audit reason'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue to confirmation' }));
}

function submitProof() {
  const password = screen.getByLabelText<HTMLInputElement>('Password');
  fireEvent.change(password, { target: { value: 'password' } });
  fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '012345' } });
  fireEvent.submit(password.form!);
}

describe('Admin account status confirmation (unrouted UI)', () => {
  it('requires an explicit structured reason before collecting credentials', () => {
    const { onConfirm } = setup();
    expect(screen.getByRole('heading', { name: 'Suspend account' })).toBeTruthy();
    expect(screen.getByText(/account@example.test/)).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Continue to confirmation' }).disabled,
    ).toBe(true);
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
    chooseReason();
    expect(screen.getByText('Audit reason: Security')).toBeTruthy();
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it.each([
    ['ACTIVE', 'SUSPEND'],
    ['SUSPENDED', 'REACTIVATE'],
  ] as const)(
    'passes a bound %s status intent and separate one-time proof',
    async (status, action) => {
      const { onConfirm } = setup({ target: { ...target, status } });
      chooseReason('ERROR_CORRECTION');
      submitProof();
      await waitFor(() =>
        expect(screen.getByRole('status').textContent).toContain('server confirmed'),
      );
      expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
        { targetId: target.id, expectedStatus: status, action, reasonCode: 'ERROR_CORRECTION' },
        { password: 'password', code: '012345' },
      );
    },
  );

  it('drops collected credentials and reason when the account changes', () => {
    const { update, onConfirm } = setup();
    chooseReason('USER_REQUEST');
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'old proof' } });
    update({
      target: {
        ...target,
        id: '639325b5-9278-41fd-b135-4a4a0ddcd692',
        email: 'other@example.test',
      },
    });
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Audit reason' }).value).toBe(
      '',
    );
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('invalidates confirmation when a refreshed account has another status', () => {
    const { update, onConfirm } = setup();
    chooseReason();
    update({ target: { ...target, status: 'SUSPENDED' } });
    expect(screen.getByRole('heading', { name: 'Reactivate account' })).toBeTruthy();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('does not show credentials or a command for an invalid target identifier', () => {
    const { onConfirm } = setup({ target: { ...target, id: '../accounts' } });
    expect(screen.queryByRole('button')).toBeNull();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('cancels without initiating a command', () => {
    const { onConfirm, onClose } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers only fixed reason codes and localized Ukrainian copy', () => {
    setup({}, 'uk');
    expect(screen.getByRole('heading', { name: 'Заблокувати обліковий запис' })).toBeTruthy();
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Причина для аудиту' });
    expect(Array.from(select.options, (option) => option.value)).toEqual([
      '',
      'SECURITY',
      'POLICY',
      'USER_REQUEST',
      'ERROR_CORRECTION',
    ]);
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
