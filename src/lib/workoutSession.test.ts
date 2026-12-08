import { describe, it, expect } from 'vitest';
import {
  ENDED_KEY,
  SESSION_KEY,
  STALE_AFTER_MS,
  SavedSession,
  SessionStore,
  discardSession,
  endSession,
  readSession,
  restoreTimer,
  saveSession,
} from './workoutSession';

const memory = (): SessionStore => {
  const data = new Map<string, string>();
  return {
    getItem: k => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: k => void data.delete(k),
  };
};

const session = (over: Partial<SavedSession> = {}): SavedSession => ({
  sessionTime: 100,
  startTime: '2026-12-08T10:00:00.000Z',
  paused: false,
  logs: [],
  timestamp: 1_000_000,
  ...over,
});

describe('finished workouts stay finished', () => {
  it('ignores a late timer tick after the session ended', () => {
    const store = memory();
    saveSession(store, session());
    endSession(store, session().startTime);

    // The screen is still mounted and the timer fires again: this used to resurrect the workout.
    expect(saveSession(store, session({ sessionTime: 101 }))).toBe(false);
    expect(store.getItem(SESSION_KEY)).toBeNull();
    expect(readSession(store)).toBeNull();
  });

  it('still allows the next workout to be saved', () => {
    const store = memory();
    endSession(store, session().startTime);
    const next = session({ startTime: '2026-12-08T12:00:00.000Z' });
    expect(saveSession(store, next)).toBe(true);
    expect(readSession(store)?.startTime).toBe(next.startTime);
  });

  it('discarding the stored session blocks the old screen from rewriting it', () => {
    const store = memory();
    saveSession(store, session());
    discardSession(store);
    expect(saveSession(store, session())).toBe(false);
    expect(store.getItem(ENDED_KEY)).toBe(session().startTime);
  });

  it('discard is safe with nothing stored', () => {
    const store = memory();
    discardSession(store);
    expect(readSession(store)).toBeNull();
  });
});

describe('readSession', () => {
  it('rejects corrupted or incomplete data', () => {
    const store = memory();
    store.setItem(SESSION_KEY, '{oops');
    expect(readSession(store)).toBeNull();
    store.setItem(SESSION_KEY, JSON.stringify({ sessionTime: 5 }));
    expect(readSession(store)).toBeNull();
  });
});

describe('restoreTimer', () => {
  it('starts from zero without a stored session', () => {
    expect(restoreTimer(null, 0)).toEqual({ sessionTime: 0, paused: false });
  });

  it('adds the time that passed while the app was closed', () => {
    expect(restoreTimer(session(), 1_000_000 + 30_000)).toEqual({ sessionTime: 130, paused: false });
  });

  it('does not count time while paused', () => {
    expect(restoreTimer(session({ paused: true }), 1_000_000 + 999_000)).toEqual({ sessionTime: 100, paused: true });
  });

  it('pauses a forgotten session instead of showing hours of fake training', () => {
    const r = restoreTimer(session(), 1_000_000 + STALE_AFTER_MS + 1);
    expect(r).toEqual({ sessionTime: 100, paused: true });
  });

  it('never goes backwards if the clock moved back', () => {
    expect(restoreTimer(session(), 500_000).sessionTime).toBe(100);
  });
});
