'use client';

import { Button } from '@ovranto/ui-web';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState, type FormEvent } from 'react';

type Proof = Readonly<{ password: string; code: string }>;
type Outcome = 'applied' | 'rejected' | 'limited' | 'unavailable';
type Props = {
  operationLabel: string;
  targetLabel: string;
  onConfirm: (proof: Proof) => Promise<Outcome>;
  onClose: () => void;
};

const inputClass = 'h-11 w-full rounded-md border border-input bg-background px-3';

/**
 * One confirmation for one already selected command. The future route must
 * mount a fresh form for a freshly authorized target and provide a
 * transaction-bound server command, not a reusable MFA token. No API call
 * or protected mutation is enabled by this component itself.
 */
export function AdminAccountStepUpForm({ operationLabel, targetLabel, onConfirm, onClose }: Props) {
  const t = useTranslations('admin.stepUp');
  const admin = useTranslations('admin');
  const auth = useTranslations('auth');
  const common = useTranslations('common');
  const id = useId();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [formatError, setFormatError] = useState(false);
  const [state, setState] = useState<'ready' | 'pending' | 'closed' | Outcome>('ready');
  const attempted = useRef(false);
  const closed = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attempted.current || closed.current) return;
    if (!/\S/.test(password) || !/^[0-9]{6}$/.test(code)) {
      setFormatError(true);
      return;
    }
    attempted.current = true;
    const proof = { password, code };
    setPassword('');
    setCode('');
    setFormatError(false);
    setState('pending');
    try {
      setState(await onConfirm(proof));
    } catch {
      setState('unavailable');
    }
  }

  function close() {
    if (state === 'pending' || closed.current) return;
    closed.current = true;
    setPassword('');
    setCode('');
    setFormatError(false);
    setState('closed');
    onClose();
  }

  if (state === 'closed') return null;
  const pending = state === 'pending';
  const editable = state === 'ready';
  return (
    <section aria-labelledby={id + '-title'} className="space-y-4">
      <h2 id={id + '-title'} className="text-lg font-semibold">
        {t('title')}
      </h2>
      <dl className="space-y-1 text-sm">
        <div>
          <dt className="font-medium">{t('operation')}</dt>
          <dd>{operationLabel}</dd>
        </div>
        <div>
          <dt className="font-medium">{t('target')}</dt>
          <dd>{targetLabel}</dd>
        </div>
      </dl>
      <p id={id + '-description'} className="text-sm text-muted-foreground">
        {t('description')}
      </p>
      <form
        aria-describedby={id + '-description'}
        aria-busy={pending}
        className="space-y-4"
        onSubmit={submit}
        noValidate
      >
        {(editable || pending) && (
          <>
            <label htmlFor={id + '-password'} className="block text-sm font-medium">
              {auth('password')}
            </label>
            <input
              id={id + '-password'}
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={!editable}
              className={inputClass}
            />
            <label htmlFor={id + '-code'} className="block text-sm font-medium">
              {admin('totpCode')}
            </label>
            <input
              id={id + '-code'}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              pattern="[0-9]{6}"
              maxLength={6}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              disabled={!editable}
              className={inputClass}
            />
            {formatError && (
              <p role="alert" className="text-sm text-destructive">
                {t('invalidProof')}
              </p>
            )}
            <Button type="submit" disabled={!editable}>
              {t(pending ? 'pending' : 'confirm')}
            </Button>
          </>
        )}
        {pending && <p role="status">{t('pending')}</p>}
        {!editable && !pending && (
          <p role={state === 'applied' ? 'status' : 'alert'}>
            {t(
              state === 'applied' || state === 'rejected' || state === 'limited'
                ? state
                : 'unavailable',
            )}
          </p>
        )}
        <Button type="button" variant="outline" disabled={pending} onClick={close}>
          {common(editable ? 'cancel' : 'close')}
        </Button>
      </form>
    </section>
  );
}
