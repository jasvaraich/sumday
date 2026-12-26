/**
 * Offline: the app opens with no signal, on the copy it last saw online.
 *
 * The shell is cached once, as a single snapshot, and served from that snapshot.
 * That matters more than freshness: fetching each file on its own let a page
 * come from the network while its script came from the cache, and new markup
 * with an old script is a dead screen. One snapshot cannot be mixed.
 *
 * A new build reaches the phone when this file changes. Bump CACHE and the
 * ?v= on every page's styles.css and scripts together on every deploy: the
 * preview host keeps its own copy of a file it has already served, and only a
 * new address is guaranteed to come from this build. The install then keeps the
 * new snapshot whole, the activate drops the old one, and app.js reloads the
 * page once through its controllerchange listener.
 */

const CACHE = 'sumday-shell-v57';

/** Cache the optional reader after first use, never on the launch path. */
const ENGINE = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

/**
 * The page and everything it loads, but not the engine's own WebAssembly and
 * English model: those are about 15 MB, are fetched by Tesseract from its own
 * worker, and are not ours to keep.
 */
const SHELL = [
  './',
  './index.html',
  './styles.css?v=57',
  './app.js?v=57',
  './page.js',
  './ledger-index.js',
  './data.html',
  './data.js?v=57',
  './field.js',
  './parser.js',
  './ledger.js',
  './names.js',
  './ai.js',
  './account.js',
  './storage.js',
  './backup.js',
  './vault.js',
  './manifest.webmanifest',
  './icons/apple-touch-icon.png',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './tests.html',
  './tests/fixtures.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Never activate a mixed or partial snapshot over a working build.
    await cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' })));
    // An engine already used on this device should survive an offline upgrade.
    const reader = await caches.match(ENGINE);
    if (reader) await remember(cache, ENGINE, reader);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('sumday-shell-') && name !== CACHE).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Everything else — the vault's own calls to GitHub above all — is left alone.
  if (url.origin !== self.location.origin && request.url !== ENGINE) return;

  event.respondWith(serve(request));
});

/**
 * From the snapshot, which is one build. The network is asked only for
 * something the snapshot does not hold, and whatever it returns joins it.
 */
async function serve(request) {
  const cache = await caches.open(CACHE);

  // A page is opened from the copy kept under its own name, so "…/" and
  // "…/index.html" are the app and "…/tests.html" keeps its own copy, online
  // or not, instead of being handed the app.
  const isPage = request.mode === 'navigate';
  const key = isPage ? pageKey(request.url) : request;
  const cached = await cache.match(key, { ignoreSearch: true });
  if (cached) return cached;

  const response = await fetch(request);
  if (response && (response.ok || response.type === 'opaque')) {
    await remember(cache, key, response.clone());
  }
  return response;
}

/**
 * The cache key for a page the browser is opening: its own file name, or the
 * app for the address that has none. "…/" and "…/index.html" are the app; a
 * sibling page such as tests.html keeps its own copy.
 */
function pageKey(href) {
  const path = new URL(href).pathname;
  const name = path.slice(path.lastIndexOf('/') + 1);
  return name.includes('.') ? `./${name}` : './index.html';
}

async function remember(cache, key, response) {
  try {
    await cache.put(key, response);
  } catch (error) {
    // Out of room: a missing copy only means a worse launch with no signal.
  }
}
