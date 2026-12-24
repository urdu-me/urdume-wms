/* URDUME WMS — service worker da PWA.
 * Precacheia a casca e os módulos do app. A API nunca é cacheada.
 */
const VERSION = 'urdume-wms-v3';
const PRECACHE = [
  '/',
  '/index.html',
  '/styles.css',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/js/api.js',
  '/js/ui.js',
  '/js/store.js',
  '/js/barcode.js',
  '/js/labels.js',
  '/js/app.js',
  '/js/pages/dashboard.js',
  '/js/pages/estrutura.js',
  '/js/pages/produtos.js',
  '/js/pages/recebimento.js',
  '/js/pages/paletes.js',
  '/js/pages/movimentacao.js',
  '/js/pages/picking.js',
  '/js/pages/mapa.js',
  '/js/pages/relatorios.js',
  '/js/pages/etiquetas.js',
  '/js/pages/usuarios.js',
  '/js/pages/configuracoes.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    await cache.addAll(PRECACHE.map(url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // API sempre em rede, sem cache.
  if (url.pathname.startsWith('/api/')) return;

  // Navegação: rede primeiro, casca em cache como fallback offline.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        const cache = await caches.open(VERSION);
        if (fresh && fresh.ok) cache.put('/index.html', fresh.clone()).catch(() => {});
        return fresh;
      } catch {
        const cache = await caches.open(VERSION);
        return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
      }
    })());
    return;
  }

  // Assets estáticos: cache primeiro, rede como reforço.
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const fresh = await fetch(req);
      if (fresh && fresh.ok && (url.pathname.startsWith('/icons/') || url.pathname.startsWith('/js/') || url.pathname === '/styles.css')) {
        cache.put(req, fresh.clone()).catch(() => {});
      }
      return fresh;
    } catch {
      return Response.error();
    }
  })());
});
