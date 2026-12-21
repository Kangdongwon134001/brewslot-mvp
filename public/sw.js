const CACHE = 'brewslot-shell-v3';
const SHELL = ['./', './index.html', './styles.css', './workspace.css', './app.js', './domain.js', './holiday-data.js', './demo.js', './zip-guard.js', './pwa.js',
  './manifest.webmanifest', './assets/mark.svg', './assets/icon-192.png', './assets/icon-512.png', './assets/icon-maskable-512.png',
  './assets/PretendardVariable.woff2', './vendor/exceljs.min.js'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('brewslot-shell-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url), scope = new URL(self.registration.scope);
  if (event.request.method !== 'GET' || url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname) || url.pathname.includes('/api/')) return;
  if (!SHELL.some(p => new URL(p, scope).pathname === url.pathname)) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(event.request, copy)); }
    return response;
  }).catch(() => caches.match(event.request).then(hit => hit || caches.match(new URL('./index.html', scope).href))));
});
