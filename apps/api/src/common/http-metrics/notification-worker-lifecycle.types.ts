export const workerNames = ['outbox', 'email', 'retention'] as const;
export const workerPhases = [
  'disabled',
  'awaiting-first-run',
  'idle',
  'running',
  'draining',
  'stopped',
] as const;
export const workerBatchOutcomes = ['completed', 'failed'] as const;

export type WorkerPhase = (typeof workerPhases)[number];
export type WorkerBatchOutcome = (typeof workerBatchOutcomes)[number];

export type WorkerHealthSnapshot = Readonly<{
  enabled: boolean;
  phase: WorkerPhase;
  lastStartedAtMs: number | null;
  lastFinishedAtMs: number | null;
  lastCompletedAtMs: number | null;
  lastOutcome: WorkerBatchOutcome | null;
  heartbeatAgeMs: number | null;
  activeForMs: number | null;
  lastBatchDurationMs: number | null;
  completedBatches: number;
  failedBatches: number;
}>;

export type WorkerLifecycleSnapshot = Readonly<
  Record<(typeof workerNames)[number], WorkerHealthSnapshot>
>;
export type WorkerLifecycleReader = () => WorkerLifecycleSnapshot;
