/**
 * Offline: the app opens with no signal, on the copy it last saw online.
 *
 * The network is asked first, so a push reaches the phone on its next launch
 * instead of leaving an old build pinned; the cache is only the fallback, and it
 * is rewritten on every successful fetch. Once the page is open the ledger comes
 * from this phone anyway, so nothing else needs a connection.
 */

const CACHE = 'sumday-shell-v1';
const TIMEOUT = 2500;

/** The reader's engine, precached so the script tag is there offline too. */
const ENGINE = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

/**
 * The page and everything it loads, but not the engine's own WebAssembly and
 * English model: those are about 15 MB, are fetched by Tesseract from its own
 * worker, and are not ours to keep.
 */
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './parser.js',
  './ledger.js',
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
  ENGINE,
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // One at a time, so a single missing file does not fail the whole install.
    await Promise.all(SHELL.map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (response.ok || response.type === 'opaque') await cache.put(url, response);
      } catch (error) {
        // The next online launch fills it in.
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name)));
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

async function serve(request) {
  const cache = await caches.open(CACHE);
  // A page is always opened from the one copy, whatever address it was asked for,
  // so "…/" and "…/index.html" are the same page here.
  const isPage = request.mode === 'navigate';
  const key = isPage ? './index.html' : request;
  const cached = await cache.match(key, { ignoreSearch: true });

  try {
    const response = await within(fetch(request), TIMEOUT);
    if (response && (response.ok || response.type === 'opaque')) {
      await remember(cache, key, response.clone());
    }
    return response;
  } catch (error) {
    if (cached) return cached;
    if (isPage) {
      const shell = await cache.match('./index.html') || await cache.match('./');
      if (shell) return shell;
    }
    throw error;
  }
}

async function remember(cache, key, response) {
  try {
    await cache.put(key, response);
  } catch (error) {
    // Out of room: a missing copy only means a worse launch with no signal.
  }
}

function within(promise, milliseconds) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no answer in time')), milliseconds);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}
