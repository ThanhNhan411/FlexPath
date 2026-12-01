import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getPendingCount, settleWrites, subscribePending, trackPending, withTimeout } from './offlineSync';

const online = { offline: () => false };
const offline = { offline: () => true };

// Let queued microtasks (promise callbacks) run.
const flush = () => new Promise(r => setTimeout(r, 0));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('settleWrites', () => {
  it("returns 'synced' when the server answers in time", async () => {
    expect(await settleWrites(Promise.resolve('ok'), online)).toBe('synced');
    expect(getPendingCount()).toBe(0);
  });

  it("returns 'queued' immediately when offline, without waiting for the write", async () => {
    const never = new Promise<void>(() => {});
    expect(await settleWrites(never, offline)).toBe('queued');
    expect(getPendingCount()).toBe(1);
  });

  it('clears the pending count once a queued write finally syncs', async () => {
    let resolveWrite!: () => void;
    const write = new Promise<void>(r => (resolveWrite = r));
    const before = getPendingCount();
    await settleWrites(write, offline);
    expect(getPendingCount()).toBe(before + 1);
    resolveWrite();
    await flush();
    expect(getPendingCount()).toBe(before);
  });

  it("returns 'queued' when the server is too slow", async () => {
    const slow = new Promise<void>(() => {});
    const result = settleWrites(slow, { ...online, timeoutMs: 1000 });
    await vi.advanceTimersByTimeAsync(1100);
    expect(await result).toBe('queued');
  });

  it('propagates real errors while online (for example permission denied)', async () => {
    await expect(settleWrites(Promise.reject(new Error('permission-denied')), online)).rejects.toThrow('permission-denied');
  });

  it('swallows (but logs) failures of a write that was already queued', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = getPendingCount();
    let rejectWrite!: (e: Error) => void;
    const write = new Promise<void>((_, rej) => (rejectWrite = rej));
    await settleWrites(write, offline);
    rejectWrite(new Error('rules rejected'));
    await flush();
    expect(spy).toHaveBeenCalled();
    expect(getPendingCount()).toBe(before);
    spy.mockRestore();
  });
});

describe('pending tracking', () => {
  it('notifies subscribers and stops after unsubscribe', async () => {
    const seen: number[] = [];
    const unsubscribe = subscribePending(n => seen.push(n));
    const start = seen[0];

    let done!: () => void;
    trackPending(new Promise<void>(r => (done = r)));
    done();
    await flush();
    expect(seen).toEqual([start, start + 1, start]);

    unsubscribe();
    trackPending(Promise.resolve());
    await flush();
    expect(seen).toHaveLength(3);
  });
});

describe('withTimeout', () => {
  it('passes the value through when fast enough', async () => {
    await expect(withTimeout(Promise.resolve(42), 1000)).resolves.toBe(42);
  });

  it('rejects with the label when too slow', async () => {
    const p = withTimeout(new Promise(() => {}), 500, 'profile read');
    const assertion = expect(p).rejects.toThrow('profile read timed out after 500ms');
    await vi.advanceTimersByTimeAsync(600);
    await assertion;
  });

  it('keeps the original rejection', async () => {
    await expect(withTimeout(Promise.reject(new Error('boom')), 1000)).rejects.toThrow('boom');
  });
});
