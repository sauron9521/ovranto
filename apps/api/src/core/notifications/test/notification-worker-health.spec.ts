import { NotificationWorkerAdmissionService } from '../services/notification-worker-admission.service.js';
import { ConfigService } from '@nestjs/config';
import { NotificationWorkerMetricsRegistry } from '#common/http-metrics/notification-worker-metrics.registry';
import type { AppEnv } from '#common/config/env.schema';

import type { NotificationDeliveryRepository } from '../repositories/notification-delivery.repository.js';
import type { NotificationRetentionRepository } from '../repositories/notification-retention.repository.js';
import type { OutboxDispatchRepository } from '../repositories/outbox-dispatch.repository.js';
import type { NotificationEmailSender } from '../delivery/notification-email.sender.js';
import { NotificationWorkerHealthService } from '../services/notification-worker-health.service.js';
import { OutboxDispatchService } from '../services/outbox-dispatch.service.js';
import { NotificationEmailDispatchService } from '../services/notification-email-dispatch.service.js';
import { NotificationRetentionService } from '../services/notification-retention.service.js';

function fixture(options: Partial<AppEnv> = {}) {
  const config = new ConfigService<AppEnv, true>(options);
  const outboxRepository = { claim: vi.fn().mockResolvedValue(null) };
  const emailRepository = { claimEmail: vi.fn().mockResolvedValue(null) };
  const retentionRepository = {
    run: vi.fn().mockResolvedValue({ mode: 'preview', acquired: true, inbox: 0, email: 0 }),
  };
  const sender = { send: vi.fn() };
  const admission = new NotificationWorkerAdmissionService(config);
  const outbox = new OutboxDispatchService(
    outboxRepository as unknown as OutboxDispatchRepository,
    config,
    admission,
  );
  const email = new NotificationEmailDispatchService(
    emailRepository as unknown as NotificationDeliveryRepository,
    sender as unknown as NotificationEmailSender,
    config,
    admission,
  );
  const retention = new NotificationRetentionService(
    retentionRepository as unknown as NotificationRetentionRepository,
    config,
    admission,
  );
  const metrics = new NotificationWorkerMetricsRegistry();
  const health = new NotificationWorkerHealthService(outbox, email, retention, metrics, admission);
  health.onModuleInit();
  return {
    config,
    outbox,
    email,
    retention,
    health,
    admission,
    metrics,
    outboxRepository,
    emailRepository,
    retentionRepository,
    sender,
  };
}

describe('NotificationWorkerHealthService', () => {
  it('shares one permit across all real service instances, coalesces ticks and admits before claiming', async () => {
    const {
      outbox,
      email,
      retention,
      admission,
      health,
      metrics,
      outboxRepository,
      emailRepository,
      retentionRepository,
    } = fixture({
      NOTIFICATION_DISPATCH_ENABLED: true,
      NOTIFICATION_EMAIL_ENABLED: true,
      SMTP_URL: 'smtp://localhost:2525',
      NOTIFICATION_RETENTION_MODE: 'preview',
      NOTIFICATION_WORKER_MAX_ACTIVE_BATCHES: 1,
    });
    let fail!: (error: Error) => void;
    const held = new Promise<never>((_, reject) => {
      fail = reject;
    });
    outboxRepository.claim.mockReturnValueOnce(held);
    const first = outbox.dispatch();
    const second = email.dispatch();
    const third = retention.cleanup();
    expect(email.dispatch()).toBe(second);
    await Promise.resolve();
    expect(admission.snapshot()).toEqual({ limit: 1, active: 1, waiting: 2 });
    const waiting = metrics.render();
    expect(waiting).toContain('gym_api_notification_worker_admission_active 1');
    expect(waiting).toContain('gym_api_notification_worker_admission_waiting 2');
    expect(waiting).toContain(
      'gym_api_notification_worker_admission_pending_age_seconds{worker="email"} ',
    );
    expect(waiting).not.toContain(
      'gym_api_notification_worker_heartbeat_age_seconds{worker="email"}',
    );
    expect(outboxRepository.claim).toHaveBeenCalledOnce();
    expect(emailRepository.claimEmail).not.toHaveBeenCalled();
    expect(retentionRepository.run).not.toHaveBeenCalled();
    expect(health.snapshot().email).toMatchObject({
      phase: 'awaiting-first-run',
      heartbeatAgeMs: null,
      completedBatches: 0,
    });
    expect(health.snapshot().retention.lastStartedAtMs).toBeNull();
    fail(new Error('fixture batch failure'));
    await Promise.all([first, second, third]);
    expect(health.snapshot().outbox.failedBatches).toBe(1);
    expect(emailRepository.claimEmail).toHaveBeenCalledOnce();
    expect(retentionRepository.run).toHaveBeenCalledOnce();
    expect(emailRepository.claimEmail.mock.invocationCallOrder[0]).toBeLessThan(
      retentionRepository.run.mock.invocationCallOrder[0]!,
    );
    expect(admission.snapshot()).toEqual({ limit: 1, active: 0, waiting: 0 });
    const settled = metrics.render();
    expect(settled).toContain(
      'gym_api_notification_worker_admission_requests_total{worker="email",outcome="waited"} 1',
    );
    expect(settled).toContain('gym_api_notification_worker_admission_active 0');
    expect(settled).not.toContain('gym_api_notification_worker_admission_pending_age_seconds{');
  });

  it('publishes a fresh lifecycle snapshot through the same process registry', async () => {
    const { outbox, metrics, outboxRepository } = fixture({ NOTIFICATION_DISPATCH_ENABLED: true });
    expect(metrics.render()).toContain(
      'gym_api_notification_worker_phase{worker="outbox",phase="awaiting-first-run"} 1',
    );
    await outbox.dispatch();
    expect(metrics.render()).toContain(
      'gym_api_notification_worker_batches_total{worker="outbox",outcome="completed"} 1',
    );
    expect(metrics.render()).toContain(
      'gym_api_notification_worker_last_batch_duration_seconds{worker="outbox"} ',
    );
    outboxRepository.claim.mockRejectedValueOnce(new Error('private failure'));
    await outbox.dispatch();
    const failed = metrics.render();
    expect(failed).toContain(
      'gym_api_notification_worker_batches_total{worker="outbox",outcome="failed"} 1',
    );
    expect(failed).toContain(
      'gym_api_notification_worker_last_batch_outcome{worker="outbox",outcome="failed"} 1',
    );
    expect(failed).not.toContain('private failure');
    outbox.onModuleDestroy();
    expect(metrics.render()).toContain(
      'gym_api_notification_worker_phase{worker="outbox",phase="stopped"} 1',
    );
    await outbox.beforeApplicationShutdown();
  });

  it('reports disabled workers without database or SMTP work or fabricated timestamps', async () => {
    const {
      outbox,
      email,
      retention,
      health,
      outboxRepository,
      emailRepository,
      retentionRepository,
      sender,
    } = fixture();
    await Promise.all([outbox.dispatch(), email.dispatch(), retention.cleanup()]);
    const snapshots = health.snapshot();
    expect(Object.keys(snapshots)).toEqual(['outbox', 'email', 'retention']);
    for (const snapshot of Object.values(snapshots)) {
      expect(snapshot).toMatchObject({
        enabled: false,
        phase: 'disabled',
        lastOutcome: null,
        heartbeatAgeMs: null,
        lastCompletedAtMs: null,
      });
    }
    expect(outboxRepository.claim).not.toHaveBeenCalled();
    expect(emailRepository.claimEmail).not.toHaveBeenCalled();
    expect(retentionRepository.run).not.toHaveBeenCalled();
    expect(sender.send).not.toHaveBeenCalled();
  });

  it('requires all existing email gates and never treats readiness as provider availability', () => {
    for (const config of [
      { NOTIFICATION_DISPATCH_ENABLED: true, NOTIFICATION_EMAIL_ENABLED: true },
      {
        NOTIFICATION_DISPATCH_ENABLED: false,
        NOTIFICATION_EMAIL_ENABLED: true,
        SMTP_URL: 'smtp://localhost:2525',
      },
      {
        NOTIFICATION_DISPATCH_ENABLED: true,
        NOTIFICATION_EMAIL_ENABLED: false,
        SMTP_URL: 'smtp://localhost:2525',
      },
    ]) {
      expect(fixture(config).health.snapshot().email).toMatchObject({
        enabled: false,
        phase: 'disabled',
      });
    }
    expect(
      fixture({
        NOTIFICATION_DISPATCH_ENABLED: true,
        NOTIFICATION_EMAIL_ENABLED: true,
        SMTP_URL: 'smtp://localhost:2525',
      }).health.snapshot().email,
    ).toMatchObject({ enabled: true, phase: 'awaiting-first-run', heartbeatAgeMs: null });
  });

  it('records empty polls as completed and caught batch-level errors as failed', async () => {
    const {
      outbox,
      email,
      retention,
      health,
      outboxRepository,
      emailRepository,
      retentionRepository,
    } = fixture({
      NOTIFICATION_DISPATCH_ENABLED: true,
      NOTIFICATION_EMAIL_ENABLED: true,
      SMTP_URL: 'smtp://localhost:2525',
      NOTIFICATION_RETENTION_MODE: 'preview',
    });
    for (const snapshot of Object.values(health.snapshot()))
      expect(snapshot.phase).toBe('awaiting-first-run');
    await Promise.all([outbox.dispatch(), email.dispatch(), retention.cleanup()]);
    const first = health.snapshot();
    for (const snapshot of Object.values(first)) {
      expect(snapshot).toMatchObject({ phase: 'idle', lastOutcome: 'completed' });
      expect(snapshot.lastCompletedAtMs).not.toBeNull();
    }
    outboxRepository.claim.mockRejectedValueOnce(new Error('private outbox'));
    emailRepository.claimEmail.mockRejectedValueOnce(new Error('private email'));
    retentionRepository.run.mockRejectedValueOnce(new Error('private retention'));
    await Promise.all([outbox.dispatch(), email.dispatch(), retention.cleanup()]);
    const second = health.snapshot();
    for (const name of ['outbox', 'email', 'retention'] as const) {
      expect(second[name]).toMatchObject({
        phase: 'idle',
        lastOutcome: 'failed',
        lastCompletedAtMs: first[name].lastCompletedAtMs,
      });
    }
    expect(JSON.stringify(second)).not.toContain('private');
    expect(fixture().health.snapshot().outbox.lastCompletedAtMs).toBeNull();
  });
});
