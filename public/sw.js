/* FlexPath service worker: makes the app shell, exercise data and images available offline.
 *
 * Firestore traffic and Firebase auth are deliberately NOT handled here: Firestore has its own offline
 * cache, and auth redirects must always hit the network.
 */
const VERSION = 'v1';
const STATIC_CACHE = 'flexpath-static-' + VERSION;
const DATA_CACHE = 'flexpath-data-' + VERSION;
const PRECACHE_URLS = ['/', '/manifest.json', '/logo.png'];
const MAX_STATIC_ENTRIES = 150; // hashed build assets pile up across deploys, so keep only the newest
const MAX_DATA_ENTRIES = 900; // exercise images
const NAVIGATE_TIMEOUT_MS = 4000;

/** Decide how a request is served. Returns null when the service worker must stay out of the way. */
function classify(url, request) {
  if (request.method !== 'GET') return null;

  if (url.origin === self.location.origin) {
    if (url.pathname === '/sw.js' || url.pathname.indexOf('/__/') === 0) return null; // updates and Firebase auth helper
    if (request.mode === 'navigate') return 'navigate';
    if (url.pathname.indexOf('/assets/') === 0) return 'cache-first-static'; // content-hashed, immutable
    return 'swr-static';
  }

  if (url.hostname === 'raw.githubusercontent.com') return 'swr-data'; // exercise JSON and images
  if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.indexOf('/npm/@mediapipe/tasks-vision') === 0) return 'cache-first-data';
  if (url.hostname === 'storage.googleapis.com' && url.pathname.indexOf('/mediapipe-models/') === 0) return 'cache-first-data';
  return null;
}

/** Never cache errors or opaque cross-origin responses (opaque ones are padded to ~7 MB in quota accounting). */
function isCacheable(response) {
  return !!response && response.ok && (response.type === 'basic' || response.type === 'cors' || response.type === 'default' || response.type === undefined);
}

function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    const timer = setTimeout(function () {
      reject(new Error('timeout'));
    }, ms);
    promise.then(
      function (v) {
        clearTimeout(timer);
        resolve(v);
      },
      function (e) {
        clearTimeout(timer);
        reject(e);
      }
    );
  });
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function put(cacheName, max, request, response) {
  const cache = await caches.open(cacheName);
  await cache.put(request, response);
  await trim(cacheName, max);
}

async function cacheFirst(request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (isCacheable(response)) await put(cacheName, max, request, response.clone());
  return response;
}

async function staleWhileRevalidate(event, request, cacheName, max) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then(async function (response) {
      if (isCacheable(response)) await put(cacheName, max, request, response.clone());
      return response;
    })
    .catch(function () {
      return null;
    });
  if (cached) {
    event.waitUntil(refresh); // keep the worker alive while the cache refreshes in the background
    return cached;
  }
  const fresh = await refresh;
  if (fresh) return fresh;
  throw new Error('offline and not cached');
}

/** The app is a single page: always fall back to the cached shell when the network is unavailable. */
async function navigate(request) {
  const cache = await caches.open(STATIC_CACHE);
  try {
    const response = await withTimeout(fetch(request), NAVIGATE_TIMEOUT_MS);
    if (isCacheable(response)) await cache.put('/', response.clone());
    return response;
  } catch (e) {
    const shell = await cache.match('/');
    if (shell) return shell;
    throw e;
  }
}

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then(function (cache) {
        return cache.addAll(PRECACHE_URLS);
      })
      .then(function () {
        return self.skipWaiting();
      })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (names) {
        return Promise.all(
          names
            .filter(function (n) {
              return n.indexOf('flexpath-') === 0 && n !== STATIC_CACHE && n !== DATA_CACHE;
            })
            .map(function (n) {
              return caches.delete(n);
            })
        );
      })
      .then(function () {
        return self.clients.claim();
      })
  );
});

self.addEventListener('fetch', function (event) {
  const request = event.request;
  const strategy = classify(new URL(request.url), request);
  if (!strategy) return;

  switch (strategy) {
    case 'navigate':
      event.respondWith(navigate(request));
      break;
    case 'cache-first-static':
      event.respondWith(cacheFirst(request, STATIC_CACHE, MAX_STATIC_ENTRIES));
      break;
    case 'swr-static':
      event.respondWith(staleWhileRevalidate(event, request, STATIC_CACHE, MAX_STATIC_ENTRIES));
      break;
    case 'swr-data':
      event.respondWith(staleWhileRevalidate(event, request, DATA_CACHE, MAX_DATA_ENTRIES));
      break;
    case 'cache-first-data':
      event.respondWith(cacheFirst(request, DATA_CACHE, MAX_DATA_ENTRIES));
      break;
  }
});
