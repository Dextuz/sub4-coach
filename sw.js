// Speichert die App-Dateien auf dem Gerät, damit sie ohne Internet startet. Daten von GitHub laufen hier nicht durch.
const CACHE = 'coach-ca7df241';
const FILES = ["./", "app.css", "app.js", "store.js", "config.js", "manifest.webmanifest", "fonts/archivo.woff2", "fonts/inter.woff2", "fonts/jetbrains-mono.woff2", "icons/renner-192.png", "icons/renner-180.png", "icons/renner-app.png"];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('coach-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', (e) => { if (e.data === 'weiter') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true })) || fetch(e.request)));
});
