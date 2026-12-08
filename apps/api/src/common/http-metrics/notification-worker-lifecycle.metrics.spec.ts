import { renderWorkerLifecycle } from './notification-worker-lifecycle.metrics.js';
import type {
  WorkerHealthSnapshot,
  WorkerLifecycleSnapshot,
} from './notification-worker-lifecycle.types.js';
import { NotificationWorkerMetricsRegistry } from './notification-worker-metrics.registry.js';

const prefix = 'gym_api_notification_worker_';
const disabled: WorkerHealthSnapshot = {
  enabled: false,
  phase: 'disabled',
  lastStartedAtMs: null,
  lastFinishedAtMs: null,
  lastCompletedAtMs: null,
  lastOutcome: null,
  heartbeatAgeMs: null,
  activeForMs: null,
  lastBatchDurationMs: null,
  completedBatches: 0,
  failedBatches: 0,
};
const sample = (suffix: string, labels: string, value: number) =>
  prefix + suffix + labels + ' ' + value;

describe('Notification worker lifecycle exposition', () => {
  it('omits lifecycle families for a process without a registered worker source', () => {
    expect(renderWorkerLifecycle()).toBe('');
    expect(new NotificationWorkerMetricsRegistry().render()).not.toContain(prefix + 'phase{');
  });

  it('renders only known labels and omits unobserved timestamps, durations and outcomes', () => {
    const reader = vi.fn(() => ({
      outbox: disabled,
      email: { ...disabled, enabled: true, phase: 'awaiting-first-run' as const },
      retention: disabled,
      'private@example.test': disabled,
    }));
    const text = renderWorkerLifecycle(reader);
    expect(reader).toHaveBeenCalledOnce();
    expect(text).toContain(sample('lifecycle_snapshot_success', '', 1));
    expect(text).toContain(sample('phase', '{worker="outbox",phase="disabled"}', 1));
    expect(text).toContain(sample('phase', '{worker="email",phase="awaiting-first-run"}', 1));
    expect(text).toContain(sample('phase', '{worker="email",phase="running"}', 0));
    expect(text.match(/^gym_api_notification_worker_phase\{/gm)).toHaveLength(18);
    expect(text).toContain(sample('batches_total', '{worker="retention",outcome="failed"}', 0));
    expect(text).not.toContain(prefix + 'heartbeat_age_seconds{');
    expect(text).not.toContain(prefix + 'active_duration_seconds{');
    expect(text).not.toContain(prefix + 'last_started_timestamp_seconds{');
    expect(text).not.toContain(prefix + 'last_batch_duration_seconds{');
    expect(text).not.toContain(prefix + 'last_batch_outcome{');
    expect(text).not.toContain('private@example.test');
  });

  it('preserves units, previous completion and active versus finished observations', () => {
    const snapshot: WorkerLifecycleSnapshot = {
      outbox: {
        ...disabled,
        enabled: true,
        phase: 'draining',
        lastStartedAtMs: 123456,
        lastFinishedAtMs: 122000,
        lastCompletedAtMs: 120000,
        lastOutcome: 'failed',
        heartbeatAgeMs: 2750,
        activeForMs: 2750,
        lastBatchDurationMs: 1500,
        completedBatches: 3,
        failedBatches: 1,
      },
      email: disabled,
      retention: { ...disabled, phase: 'stopped' },
    };
    const registry = new NotificationWorkerMetricsRegistry();
    const reader = vi.fn(() => snapshot);
    registry.registerLifecycleReader(reader);
    const text = registry.render();
    expect(reader).toHaveBeenCalledOnce();
    expect(text).toContain(sample('phase', '{worker="outbox",phase="draining"}', 1));
    expect(text).toContain(sample('last_started_timestamp_seconds', '{worker="outbox"}', 123.456));
    expect(text).toContain(sample('last_completed_timestamp_seconds', '{worker="outbox"}', 120));
    expect(text).toContain(sample('heartbeat_age_seconds', '{worker="outbox"}', 2.75));
    expect(text).toContain(sample('active_duration_seconds', '{worker="outbox"}', 2.75));
    expect(text).toContain(sample('last_batch_duration_seconds', '{worker="outbox"}', 1.5));
    expect(text).toContain(sample('last_batch_outcome', '{worker="outbox",outcome="failed"}', 1));
    expect(text).toContain(sample('batches_total', '{worker="outbox",outcome="completed"}', 3));
    expect(text).not.toContain(prefix + 'active_duration_seconds{worker="email"}');
    expect(() => registry.registerLifecycleReader(reader)).toThrow('already registered');
    registry.render();
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it('omits all lifecycle samples on a read or validation failure without leaking raw errors', () => {
    const registry = new NotificationWorkerMetricsRegistry();
    registry.recordOutbox({ processed: 1 });
    const reader = vi
      .fn<() => WorkerLifecycleSnapshot>()
      .mockImplementationOnce(() => {
        throw new Error('secret-token');
      })
      .mockReturnValue({
        outbox: disabled,
        email: { ...disabled, heartbeatAgeMs: Infinity },
        retention: disabled,
      });
    registry.registerLifecycleReader(reader);
    for (let i = 0; i < 2; i++) {
      const text = registry.render();
      expect(text).toContain(sample('lifecycle_snapshot_success', '', 0));
      expect(text).toContain('gym_api_notification_outbox_results_total{outcome="processed"} 1');
      expect(text).not.toContain(prefix + 'phase{');
      expect(text).not.toContain('secret-token');
      expect(text).not.toContain('Infinity');
    }
  });
});
