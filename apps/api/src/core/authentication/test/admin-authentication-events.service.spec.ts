import { channel } from 'node:diagnostics_channel';
import { describe, expect, it, vi } from 'vitest';

import { AdminAuthenticationEvents } from '../services/admin-authentication-events.service.js';

describe('AdminAuthenticationEvents', () => {
  it('publishes the same ordered sign-in/out payloads to legacy channels and the private stream', () => {
    const publisher = new AdminAuthenticationEvents();
    const received = vi.fn();
    const diagnostic = vi.fn();
    const completed = vi.fn();
    const subscription = publisher.events$.subscribe({ next: received, complete: completed });
    const signIn = channel('nestjs:authentication:sign-in');
    const signOut = channel('nestjs:authentication:sign-out');
    signIn.subscribe(diagnostic);
    signOut.subscribe(diagnostic);
    const issued = {
      type: 'sign-in',
      userId: 'admin',
      sessionId: 'session',
      method: 'password',
      mfa: 'pending',
      metadata: { purpose: 'admin' },
    } as const;
    const ended = { type: 'sign-out', userId: 'admin', sessionId: 'session' } as const;
    try {
      publisher.publish(issued);
      publisher.publish(ended);
      expect(received.mock.calls).toEqual([[issued], [ended]]);
      expect(diagnostic.mock.calls).toEqual([
        [issued, signIn.name],
        [ended, signOut.name],
      ]);
      publisher.onApplicationShutdown();
      expect(completed).toHaveBeenCalledOnce();
    } finally {
      subscription.unsubscribe();
      signIn.unsubscribe(diagnostic);
      signOut.unsubscribe(diagnostic);
    }
  });
});
