// Service worker : réseau d'abord (pour recevoir les mises à jour), cache en secours (pour jouer hors ligne).
const CACHE = 'nebuleuse-v1.3.4';
const ASSETS = [
  './',
  './index.html',
  './game.js',
  './icons.js',
  './fonts/press-start-2p.woff2',
  './fonts/jersey-10.woff2',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './audio/music.mp3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  const network = fetch(req).then((res) => {
    if (res.status === 200) { // pas de réponse partielle (206) en cache
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, 3000));
  event.respondWith(
    Promise.race([network, timeout])
      .then((res) => res || caches.match(req, { ignoreSearch: true }))
      .then((res) => res || network)
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
