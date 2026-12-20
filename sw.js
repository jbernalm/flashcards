// Funcionamiento sin conexión.
// En cada cambio de la app, sube el número de VERSION (v1, v2, v3…).
const VERSION = 'v4';
const CACHE = 'flashcards-' + VERSION;
const ARCHIVOS = [
  './',
  'index.html',
  'styles.css',
  'db.js',
  'srs.js',
  'datos.js',
  'app.js',
  'manifest.webmanifest',
  'icon-192.png',
  'icon-512.png',
  'icon-maskable-512.png',
  'apple-touch-icon.png',
  'manrope.woff2'
];

self.addEventListener('install', (ev) => {
  ev.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ARCHIVOS.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (ev) => {
  ev.waitUntil(
    caches.keys()
      .then((nombres) => Promise.all(nombres
        .filter((n) => n.startsWith('flashcards-') && n !== CACHE)
        .map((n) => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (ev) => {
  const peticion = ev.request;
  if (peticion.method !== 'GET' || new URL(peticion.url).origin !== self.location.origin) return;
  ev.respondWith(
    caches.match(peticion, { ignoreSearch: true }).then((r) => r || fetch(peticion))
  );
});
