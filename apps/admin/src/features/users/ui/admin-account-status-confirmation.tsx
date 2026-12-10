'use client';

import { Button } from '@ovranto/ui-web';
import { useTranslations } from 'next-intl';
import { useId, useState, type ComponentProps } from 'react';

import { accountIdPattern } from '@/shared/api/admin-account-id';
import type { DirectoryRow } from '@/shared/api/admin-directory';
import { AdminAccountStepUpForm } from './admin-account-step-up-form';

const reasons = ['SECURITY', 'POLICY', 'USER_REQUEST', 'ERROR_CORRECTION'] as const;
type ReasonCode = (typeof reasons)[number];
type Target = Readonly<Pick<DirectoryRow, 'id' | 'email' | 'status'>>;
type Command = Readonly<{
  targetId: string;
  expectedStatus: Target['status'];
  action: 'SUSPEND' | 'REACTIVATE';
  reasonCode: ReasonCode;
}>;
type StepUp = ComponentProps<typeof AdminAccountStepUpForm>;
type Props = {
  target: Target;
  onConfirm: (
    command: Command,
    proof: Parameters<StepUp['onConfirm']>[0],
  ) => ReturnType<StepUp['onConfirm']>;
  onClose: () => void;
};

function isReasonCode(value: string): value is ReasonCode {
  return reasons.some((reason) => reason === value);
}

/**
 * App-local command intent, not a generated HTTP request or authorization.
 * A future route must supply a verified account and transaction-bound command.
 * Keep this selection stable while a request is pending; re-read server state
 * before opening a new attempt. The backend remains responsible for permission,
 * expected-status, revocation, audit and MFA checks.
 */
export function AdminAccountStatusConfirmation(props: Props) {
  const { target } = props;
  if (!accountIdPattern.test(target.id) || !['ACTIVE', 'SUSPENDED'].includes(target.status)) {
    return null;
  }
  return <Confirmation key={JSON.stringify([target.id, target.email, target.status])} {...props} />;
}

function Confirmation({ target, onConfirm, onClose }: Props) {
  const t = useTranslations('admin.accountStatusConfirmation');
  const common = useTranslations('common');
  const id = useId();
  const [reason, setReason] = useState<ReasonCode | ''>('');
  const [selected, setSelected] = useState<ReasonCode | null>(null);
  const [closed, setClosed] = useState(false);
  const action = target.status === 'ACTIVE' ? 'SUSPEND' : 'REACTIVATE';
  const operation = t(action === 'SUSPEND' ? 'suspend' : 'reactivate');

  function close() {
    setSelected(null);
    setReason('');
    setClosed(true);
    onClose();
  }

  if (closed) return null;
  if (selected) {
    const command: Command = {
      targetId: target.id,
      expectedStatus: target.status,
      action,
      reasonCode: selected,
    };
    return (
      <div className="space-y-4">
        <p className="text-sm">
          {t('reason')}: {t(selected)}
        </p>
        <AdminAccountStepUpForm
          operationLabel={operation}
          targetLabel={target.email + ' (' + target.id + ')'}
          onConfirm={(proof) => onConfirm(command, proof)}
          onClose={close}
        />
      </div>
    );
  }

  return (
    <section aria-labelledby={id + '-title'} className="space-y-4">
      <h2 id={id + '-title'} className="text-lg font-semibold">
        {operation}
      </h2>
      <p className="break-words text-sm">
        {target.email} ({target.id})
      </p>
      <p className="text-sm text-muted-foreground">{t('consequence')}</p>
      <label htmlFor={id + '-reason'} className="block text-sm font-medium">
        {t('reason')}
      </label>
      <select
        id={id + '-reason'}
        value={reason}
        onChange={(event) => setReason(isReasonCode(event.target.value) ? event.target.value : '')}
        className="h-11 w-full rounded-md border border-input bg-background px-3"
      >
        <option value="">{t('selectReason')}</option>
        {reasons.map((code) => (
          <option key={code} value={code}>
            {t(code)}
          </option>
        ))}
      </select>
      <Button
        type="button"
        disabled={!reason}
        onClick={() => {
          if (reason) setSelected(reason);
        }}
      >
        {t('continue')}
      </Button>
      <Button type="button" variant="outline" onClick={close}>
        {common('cancel')}
      </Button>
    </section>
  );
}
