import {
  renderWorkerAdmission,
  type AdmissionSnapshot,
} from './notification-worker-admission.metrics.js';
import { NotificationWorkerMetricsRegistry } from './notification-worker-metrics.registry.js';

const prefix = 'gym_api_notification_worker_admission_';
const idle = {
  held: false,
  pendingAgeMs: null,
  immediate: 0,
  waited: 0,
  cancelled: 0,
  grantedWaitMs: 0,
  cancelledWaitMs: 0,
};
const snapshot: AdmissionSnapshot = {
  limit: 1,
  workers: {
    outbox: { ...idle, held: true, immediate: 2 },
    email: { ...idle, pendingAgeMs: 1250, waited: 3, grantedWaitMs: 4500 },
    retention: { ...idle, cancelled: 1, cancelledWaitMs: 750 },
  },
};

describe('Worker admission metrics', () => {
  it('omits the entire family without an owning process reader', () => {
    expect(renderWorkerAdmission()).toBe('');
    expect(new NotificationWorkerMetricsRegistry().render()).not.toContain(prefix);
  });

  it('reads once, emits only fixed labels and converts milliseconds to seconds', () => {
    const reader = vi.fn(() => ({
      ...snapshot,
      workers: { ...snapshot.workers, 'private@example.test': idle },
    }));
    const result = renderWorkerAdmission(reader);
    expect(reader).toHaveBeenCalledOnce();
    for (const line of [
      'snapshot_success 1',
      'limit 1',
      'active 1',
      'waiting 1',
      'saturated 1',
      'permit_held{worker="outbox"} 1',
      'permit_held{worker="email"} 0',
      'pending_age_seconds{worker="email"} 1.25',
      'requests_total{worker="email",outcome="waited"} 3',
      'wait_seconds_total{worker="email",outcome="waited"} 4.5',
      'requests_total{worker="retention",outcome="cancelled"} 1',
      'wait_seconds_total{worker="retention",outcome="cancelled"} 0.75',
    ])
      expect(result).toContain(prefix + line + '\n');
    expect(result.match(/^gym_api_notification_worker_admission_requests_total\{/gm)).toHaveLength(
      9,
    );
    expect(result).not.toContain(prefix + 'pending_age_seconds{worker="retention"}');
    expect(result).not.toContain('private@example.test');
  });

  it('discards invalid or failed samples without losing unrelated metric families', () => {
    const registry = new NotificationWorkerMetricsRegistry();
    registry.recordOutbox({ processed: 2 });
    const reader = vi
      .fn<() => AdmissionSnapshot>()
      .mockImplementationOnce(() => {
        throw new Error('secret');
      })
      .mockReturnValueOnce({
        ...snapshot,
        workers: { ...snapshot.workers, email: { ...snapshot.workers.email, held: true } },
      })
      .mockReturnValueOnce({
        ...snapshot,
        workers: { ...snapshot.workers, retention: { ...idle, grantedWaitMs: Infinity } },
      })
      .mockReturnValue(snapshot);
    registry.registerAdmissionReader(reader);
    expect(() => registry.registerAdmissionReader(reader)).toThrow('already registered');
    for (let i = 0; i < 3; i++) {
      const text = registry.render();
      expect(text).toContain(prefix + 'snapshot_success 0\n');
      expect(text).not.toContain(prefix + 'active ');
      expect(text).not.toContain('secret');
      expect(text).toContain('gym_api_notification_outbox_results_total{outcome="processed"} 2');
    }
    expect(registry.render()).toContain(prefix + 'snapshot_success 1\n');
  });
});
