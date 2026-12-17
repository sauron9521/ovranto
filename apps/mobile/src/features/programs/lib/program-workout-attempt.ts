/** Only opaque retry keys are stored, never workout data or credentials. */
export interface ProgramWorkoutAttemptStorage {
  read(address: string): Promise<string | null>;
  write(address: string, key: string): Promise<void>;
  remove(address: string): Promise<void>;
}

type Intent = {
  backend: string;
  ownerId: string;
  assignmentId: string;
  programWorkoutId: string;
};
const keyPattern = /^mobile-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fingerprint(intent: Intent) {
  const backend = new URL(intent.backend);
  if (
    !['http:', 'https:'].includes(backend.protocol) ||
    backend.username ||
    backend.password ||
    backend.search ||
    backend.hash ||
    ![intent.ownerId, intent.assignmentId, intent.programWorkoutId].every((id) =>
      uuidPattern.test(id),
    )
  )
    throw new Error('Некоректне призначення тренування.');
  return JSON.stringify([
    backend.href.replace(/\/+$/, ''),
    intent.ownerId,
    intent.assignmentId,
    intent.programWorkoutId,
  ]);
}

export function createProgramWorkoutAttempts(
  storage: ProgramWorkoutAttemptStorage,
  digest: (fingerprint: string) => Promise<string>,
  createKey: () => string,
) {
  // One writer per intent across every mounted instance of this feature.
  const inFlight = new Set<string>();

  async function getProgramWorkoutAttempt(address: string) {
    const existing = await storage.read(address);
    if (existing !== null) {
      if (!keyPattern.test(existing)) throw new Error('invalid attempt key');
      return existing;
    }
    const key = createKey();
    if (!keyPattern.test(key)) throw new Error('invalid new attempt key');
    // Never send before durable reservation succeeds.
    await storage.write(address, key);
    return key;
  }

  return {
    async run<T>(intent: Intent, isCurrent: () => boolean, send: (key: string) => Promise<T>) {
      const ensureCurrent = () => {
        if (!isCurrent()) throw new Error('Сесію змінено або немає мережі.');
      };
      ensureCurrent();
      const id = fingerprint(intent);
      if (inFlight.has(id)) throw new Error('Створення тренування вже триває.');
      inFlight.add(id);
      try {
        let address: string;
        let key: string;
        try {
          const hash = await digest(id);
          if (!/^[0-9a-f]{64}$/i.test(hash)) throw new Error('invalid digest');
          address = 'ovranto.program-workout-attempt.v1.' + hash.toLowerCase();
          ensureCurrent();
          key = await getProgramWorkoutAttempt(address);
        } catch {
          ensureCurrent();
          // Do not disclose native storage errors or rotate a corrupted key.
          throw new Error('Не вдалося відновити ключ створення. Тренування не надіслано.');
        }
        ensureCurrent();
        // The caller verifies status, ownership and request identity. Rejected
        // or ambiguous responses leave the original key intact.
        const result = await send(key);
        ensureCurrent();
        // Once the server has acknowledged creation, cleanup is best effort.
        // If removal fails, another explicit press may recover the same result
        // rather than risk creating a duplicate of an uncertain request.
        await storage.remove(address).catch(() => undefined);
        ensureCurrent();
        return result;
      } finally {
        inFlight.delete(id);
      }
    },
  };
}
