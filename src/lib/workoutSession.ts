/**
 * Persistence of the in-progress workout.
 *
 * The workout screen stays mounted for a while after a workout ends (saving, achievement checks,
 * celebration, exit animation) and its timer keeps ticking. Without a guard, that late tick writes the
 * session back and the "finished" workout comes back to life on the next visit. Ending a session
 * therefore also remembers its id, and later writes for that id are ignored.
 */

export const SESSION_KEY = 'activeWorkoutState';
export const ENDED_KEY = 'endedWorkoutSession';

/** A running session left untouched longer than this is restored paused instead of counting the gap. */
export const STALE_AFTER_MS = 4 * 60 * 60 * 1000;

export interface SessionStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SavedSession {
  sessionTime: number;
  /** ISO start time, also used as the session's identity. */
  startTime: string;
  paused: boolean;
  logs: any[];
  initialTemplate?: any;
  timestamp: number;
}

export function readSession(store: SessionStore): SavedSession | null {
  try {
    const raw = store.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && typeof parsed.startTime === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/** Saves the session unless it has already been ended. Returns whether it was written. */
export function saveSession(store: SessionStore, session: SavedSession): boolean {
  if (store.getItem(ENDED_KEY) === session.startTime) return false;
  store.setItem(SESSION_KEY, JSON.stringify(session));
  return true;
}

/** Ends a session (finished or cancelled) so it can never be written again. */
export function endSession(store: SessionStore, startTime: string) {
  store.setItem(ENDED_KEY, startTime);
  store.removeItem(SESSION_KEY);
}

/** Ends whatever session is currently stored (used when switching to another workout). */
export function discardSession(store: SessionStore) {
  const current = readSession(store);
  if (current) endSession(store, current.startTime);
  else store.removeItem(SESSION_KEY);
}

export interface RestoredTimer {
  sessionTime: number;
  paused: boolean;
}

/** Elapsed time to show when a stored session is reopened. */
export function restoreTimer(saved: SavedSession | null, now: number): RestoredTimer {
  if (!saved) return { sessionTime: 0, paused: false };
  const base = Number(saved.sessionTime) || 0;
  if (saved.paused || !saved.timestamp) return { sessionTime: base, paused: !!saved.paused };

  const gap = Math.max(0, now - saved.timestamp);
  if (gap > STALE_AFTER_MS) return { sessionTime: base, paused: true };
  return { sessionTime: base + Math.floor(gap / 1000), paused: false };
}
