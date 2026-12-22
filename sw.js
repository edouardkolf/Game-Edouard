// Service worker : réseau d'abord (pour recevoir les mises à jour), cache en secours (pour jouer hors ligne).
const CACHE = 'nebuleuse-v5.0.1.3';
const ASSETS = [
  './',
  './index.html',
  './game.js',
  './icons.js',
  './boss4hd.js',
  './neon.js',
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
  // no-cache : on redemande toujours au serveur (réponse 304 si rien n'a changé), sinon le cache HTTP du navigateur
  // garde l'ancien game.js jusqu'à 10 minutes après une mise en ligne. Les requêtes partielles (audio) restent telles quelles.
  const network = (req.headers.has('range') ? fetch(req) : fetch(req.url, { cache: 'no-cache' })).then((res) => {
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
