'use client';

import { createBrowserSessionClient } from '@ovranto/api-client';
import { Button } from '@ovranto/ui-web';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';

const api = createBrowserSessionClient({ baseUrl: '/backend' });

export function AdminSignOutButton() {
  const admin = useTranslations('admin');
  const auth = useTranslations('auth');
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  function signOut() {
    setFailed(false);
    startTransition(async () => {
      try {
        const { response } = await api.POST('/v1/auth/admin-sign-out');
        if (response.status === 204 || response.status === 401) {
          // Drop the protected document and its client-side state.
          window.location.replace('/sign-in');
          return;
        }
      } catch {
        // A transport error leaves the operator able to retry.
      }
      setFailed(true);
    });
  }

  return (
    <div>
      <Button type="button" variant="outline" size="touch" disabled={pending} onClick={signOut}>
        {pending ? admin('signingOut') : auth('signOut')}
      </Button>
      {failed && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {admin('signOutFailed')}
        </p>
      )}
    </div>
  );
}
