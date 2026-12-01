/**
 * Helpers for working with Firestore's offline write queue.
 *
 * With persistent local cache enabled, a write promise only resolves once the server acknowledged it,
 * which never happens while offline. The UI must not wait for that, so writes are "settled": confirmed
 * if the server answers quickly, otherwise treated as queued and tracked until they sync.
 */

export type SettleResult = 'synced' | 'queued';

export const DEFAULT_SETTLE_TIMEOUT_MS = 6000;

type Listener = (pending: number) => void;

let pending = 0;
const listeners = new Set<Listener>();

const emit = () => listeners.forEach(l => l(pending));

export const getPendingCount = () => pending;

export function subscribePending(listener: Listener): () => void {
  listeners.add(listener);
  listener(pending);
  return () => {
    listeners.delete(listener);
  };
}

/** Registers a write that is waiting for the server; `done` is the promise that settles when it syncs. */
export function trackPending(done: Promise<unknown>) {
  pending += 1;
  emit();
  const finish = () => {
    pending = Math.max(0, pending - 1);
    emit();
  };
  done.then(finish, finish);
}

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * Resolves 'synced' when the server confirms in time, or 'queued' when offline / too slow. Real
 * rejections (for example permission errors) while online still propagate to the caller.
 */
export async function settleWrites(
  write: Promise<unknown>,
  options: { timeoutMs?: number; offline?: () => boolean } = {}
): Promise<SettleResult> {
  const { timeoutMs = DEFAULT_SETTLE_TIMEOUT_MS, offline = isOffline } = options;

  const queue = () => {
    // Keep the write alive: it will be sent when the connection returns.
    const quiet = write.then(
      () => undefined,
      e => console.error('Queued write failed to sync:', e)
    );
    trackPending(quiet);
    return 'queued' as const;
  };

  if (offline()) return queue();

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'queued'>(resolve => {
    timer = setTimeout(() => resolve('queued'), timeoutMs);
  });

  try {
    const outcome = await Promise.race([write.then(() => 'synced' as const), timeout]);
    return outcome === 'queued' ? queue() : outcome;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Rejects if `promise` takes longer than `ms` (used so offline reads never hang the UI). */
export function withTimeout<T>(promise: Promise<T>, ms: number, label = 'operation'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      v => {
        clearTimeout(timer);
        resolve(v);
      },
      e => {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}
