import { channel } from 'node:diagnostics_channel';
import { Injectable, type OnApplicationShutdown } from '@nestjs/common';
import { Subject } from 'rxjs';

type AdminAuthenticationEvent = {
  userId: string;
  sessionId: string;
} & (
  | { type: 'sign-in'; method: 'password'; mfa?: 'pending'; metadata?: { purpose: 'admin' } }
  | { type: 'sign-out' }
);

/**
 * Application-owned publication for custom Admin cookie sign-in/out.
 * Retain the existing process-wide diagnostic channel contract, but keep
 * the local observable separate from the library's own AuthenticationEvents.
 * This is diagnostic telemetry, not a durable audit store.
 */
@Injectable()
export class AdminAuthenticationEvents implements OnApplicationShutdown {
  private readonly subject = new Subject<AdminAuthenticationEvent>();
  readonly events$ = this.subject.asObservable();

  publish(event: AdminAuthenticationEvent): void {
    const target = channel('nestjs:authentication:' + event.type);
    if (target.hasSubscribers) target.publish(event);
    this.subject.next(event);
  }

  onApplicationShutdown(): void {
    this.subject.complete();
  }
}
