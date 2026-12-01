import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Runs the real public/sw.js inside a fake service worker scope (in-memory Cache API and a scripted
 * fetch) so the caching strategies are tested without a browser.
 */

type Handler = (event: any) => void;

class FakeCache {
  store = new Map<string, Response>();
  private key = (k: any) => (typeof k === 'string' ? k : k.url);
  async match(k: any) {
    const r = this.store.get(this.key(k));
    return r ? r.clone() : undefined;
  }
  async put(k: any, r: Response) {
    this.store.delete(this.key(k)); // re-inserting moves it to the newest position
    this.store.set(this.key(k), r);
  }
  async addAll(urls: string[]) {
    for (const u of urls) this.store.set(u, new Response('precached ' + u));
  }
  async keys() {
    return [...this.store.keys()].map(url => ({ url }));
  }
  async delete(k: any) {
    return this.store.delete(this.key(k));
  }
}

class FakeCaches {
  caches = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.caches.has(name)) this.caches.set(name, new FakeCache());
    return this.caches.get(name)!;
  }
  async keys() {
    return [...this.caches.keys()];
  }
  async delete(name: string) {
    return this.caches.delete(name);
  }
}

const ORIGIN = 'https://flexpath.test';

function setup(fetchImpl: (req: any) => Promise<Response>) {
  const handlers: Record<string, Handler> = {};
  const caches = new FakeCaches();
  const self: any = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Handler) => (handlers[type] = fn),
    skipWaiting: vi.fn(async () => {}),
    clients: { claim: vi.fn(async () => {}) },
  };
  const fetchMock = vi.fn(fetchImpl);
  const code = readFileSync(resolve(__dirname, '../public/sw.js'), 'utf-8');
  new Function('self', 'caches', 'fetch', 'URL', 'Response', 'setTimeout', 'clearTimeout', code)(
    self,
    caches,
    fetchMock,
    URL,
    Response,
    setTimeout,
    clearTimeout
  );

  const lifecycle = async (type: 'install' | 'activate') => {
    const waits: Promise<unknown>[] = [];
    handlers[type]({ waitUntil: (p: Promise<unknown>) => waits.push(p) });
    await Promise.all(waits);
  };

  /** Dispatch a fetch event. Returns the response, or null when the worker did not intercept it. */
  const request = async (url: string, init: { method?: string; mode?: string } = {}) => {
    let responded: Promise<Response> | null = null;
    const waits: Promise<unknown>[] = [];
    handlers.fetch({
      request: { url, method: init.method ?? 'GET', mode: init.mode ?? 'cors' },
      respondWith: (p: Promise<Response>) => (responded = p),
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    });
    const res = responded ? await responded : null;
    await Promise.all(waits);
    return res;
  };

  return { self, caches, fetchMock, lifecycle, request };
}

const ok = (body: string, type = 'basic') => {
  const r = new Response(body);
  Object.defineProperty(r, 'type', { value: type });
  return r;
};

let online = true;
const network = (routes: Record<string, string | (() => Response)>) => async (req: any) => {
  if (!online) throw new TypeError('Failed to fetch');
  const hit = routes[req.url];
  if (hit === undefined) return new Response('not found', { status: 404 });
  return typeof hit === 'string' ? ok(hit) : hit();
};

beforeEach(() => {
  online = true;
});

describe('install and activate', () => {
  it('precaches the shell and activates immediately', async () => {
    const sw = setup(network({}));
    await sw.lifecycle('install');
    const cache = await sw.caches.open('flexpath-static-v1');
    expect([...cache.store.keys()].sort()).toEqual(['/', '/logo.png', '/manifest.json']);
    expect(sw.self.skipWaiting).toHaveBeenCalled();
  });

  it('removes caches from older versions but leaves unrelated ones alone', async () => {
    const sw = setup(network({}));
    await sw.caches.open('flexpath-static-v0');
    await sw.caches.open('flexpath-data-v0');
    await sw.caches.open('someone-elses-cache');
    await sw.lifecycle('install');
    await sw.lifecycle('activate');
    expect(await sw.caches.keys()).toEqual(expect.arrayContaining(['flexpath-static-v1', 'someone-elses-cache']));
    expect(await sw.caches.keys()).not.toContain('flexpath-static-v0');
    expect(await sw.caches.keys()).not.toContain('flexpath-data-v0');
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });
});

describe('requests the worker must ignore', () => {
  it.each([
    ['POST to the app origin', ORIGIN + '/api', { method: 'POST' }],
    ['the service worker file itself', ORIGIN + '/sw.js', {}],
    ['the Firebase auth helper', ORIGIN + '/__/auth/handler', {}],
    ['Firestore', 'https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel', {}],
    ['Google identity', 'https://identitytoolkit.googleapis.com/v1/accounts:lookup', {}],
    ['Firebase Storage style bucket paths', 'https://storage.googleapis.com/some-bucket/file.png', {}],
  ])('%s', async (_name, url, init) => {
    const sw = setup(network({}));
    expect(await sw.request(url, init)).toBeNull();
    expect(sw.fetchMock).not.toHaveBeenCalled();
  });
});

describe('navigation', () => {
  it('serves the network page and refreshes the cached shell', async () => {
    const sw = setup(network({ [ORIGIN + '/']: 'fresh shell' }));
    const res = await sw.request(ORIGIN + '/', { mode: 'navigate' });
    expect(await res!.text()).toBe('fresh shell');
    const cache = await sw.caches.open('flexpath-static-v1');
    expect(await (await cache.match('/'))!.text()).toBe('fresh shell');
  });

  it('falls back to the cached shell for any page while offline', async () => {
    const sw = setup(network({ [ORIGIN + '/']: 'shell v1' }));
    await sw.request(ORIGIN + '/', { mode: 'navigate' });
    online = false;
    const res = await sw.request(ORIGIN + '/some/deep/link', { mode: 'navigate' });
    expect(await res!.text()).toBe('shell v1');
  });

  it('fails when offline with nothing cached yet', async () => {
    online = false;
    const sw = setup(network({}));
    await expect(sw.request(ORIGIN + '/', { mode: 'navigate' })).rejects.toThrow();
  });

  it('does not cache an error page as the shell', async () => {
    const sw = setup(network({ [ORIGIN + '/']: () => new Response('boom', { status: 500 }) }));
    await sw.request(ORIGIN + '/', { mode: 'navigate' });
    const cache = await sw.caches.open('flexpath-static-v1');
    expect(await cache.match('/')).toBeUndefined();
  });
});

describe('static assets', () => {
  it('serves hashed build assets cache-first', async () => {
    const url = ORIGIN + '/assets/index-abc123.js';
    const sw = setup(network({ [url]: 'console.log(1)' }));
    await sw.request(url);
    sw.fetchMock.mockClear();
    online = false;
    const res = await sw.request(url);
    expect(await res!.text()).toBe('console.log(1)');
    expect(sw.fetchMock).not.toHaveBeenCalled();
  });

  it('serves other same-origin files stale-while-revalidate', async () => {
    const url = ORIGIN + '/badges/cyber_rookie.png';
    let version = 'v1';
    const sw = setup(network({ [url]: () => ok('image ' + version) }));
    expect(await (await sw.request(url))!.text()).toBe('image v1');

    version = 'v2';
    const stale = await sw.request(url);
    expect(await stale!.text()).toBe('image v1'); // instant, cached copy
    const cache = await sw.caches.open('flexpath-static-v1');
    expect(await (await cache.match(url))!.text()).toBe('image v2'); // refreshed in the background
  });
});

describe('exercise data and images', () => {
  const json = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json';
  const image = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/Pushups/0.jpg';

  it('keeps exercise data and images available offline', async () => {
    const sw = setup(network({ [json]: () => ok('[]', 'cors'), [image]: () => ok('jpg-bytes', 'cors') }));
    await sw.request(json);
    await sw.request(image);
    online = false;
    expect(await (await sw.request(json))!.text()).toBe('[]');
    expect(await (await sw.request(image))!.text()).toBe('jpg-bytes');
    const data = await sw.caches.open('flexpath-data-v1');
    expect(data.store.size).toBe(2);
  });

  it('refuses to cache opaque cross-origin responses', async () => {
    const sw = setup(network({ [image]: () => ok('bytes', 'opaque') }));
    await sw.request(image);
    const data = await sw.caches.open('flexpath-data-v1');
    expect(data.store.size).toBe(0);
  });

  it('does not cache failed responses', async () => {
    const sw = setup(network({ [image]: () => new Response('nope', { status: 404 }) }));
    await sw.request(image);
    const data = await sw.caches.open('flexpath-data-v1');
    expect(data.store.size).toBe(0);
  });

  it('rejects when offline and the image was never cached', async () => {
    online = false;
    const sw = setup(network({}));
    await expect(sw.request(image)).rejects.toThrow();
  });

  it('caches the camera model and WASM runtime cache-first', async () => {
    const wasm = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm/vision_wasm_internal.js';
    const model = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
    const sw = setup(network({ [wasm]: () => ok('wasm', 'cors'), [model]: () => ok('model', 'cors') }));
    await sw.request(wasm);
    await sw.request(model);
    sw.fetchMock.mockClear();
    online = false;
    expect(await (await sw.request(wasm))!.text()).toBe('wasm');
    expect(await (await sw.request(model))!.text()).toBe('model');
    expect(sw.fetchMock).not.toHaveBeenCalled();
  });

  it('only intercepts the MediaPipe packages on jsDelivr', async () => {
    const sw = setup(network({}));
    expect(await sw.request('https://cdn.jsdelivr.net/npm/lodash/lodash.js')).toBeNull();
  });
});
