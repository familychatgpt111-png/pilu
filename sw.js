// Tiene in cache solo i file dell'app; le mail non vengono mai salvate.
const CACHE = 'posta-v80';
// A ogni versione: cambia anche ?v= in index.html (style.css, app.js) e in app.js (rules.js), così il browser non mescola file vecchi e nuovi.
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'rules.js', 'config.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'icon.svg', 'piccio.svg', 'privacy.html'];
// la versione nuova prende subito il posto della vecchia, senza aspettare che l'app venga chiusa del tutto
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); });
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || url.pathname.endsWith('/ms.html')) return; // ms.html porta il codice di accesso: mai in cache
  // no-cache: controlla sempre se c'è una versione nuova, così non resta un app.js vecchio
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((r) => { const copia = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

// Tocco su una notifica: porta in primo piano Pilù e apre la mail.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = e.notification.data?.id;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((lista) => {
    const c = lista[0];
    if (!c) return self.clients.openWindow('./');
    c.postMessage({ apri: id });
    return c.focus();
  }));
});
