// Service worker de Cúmulo estelar: deja la app disponible sin conexión.
// Tus juegos NO pasan por aquí: viven en IndexedDB, dentro de tu navegador.
// Al cambiar archivos de la app, sube el número de VERSION para forzar la actualización.
const VERSION = 'cumulo-estelar-v3';
const CORE = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './logo.svg',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];
// tipografías: se guardan la primera vez que se descargan
const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    // tolerante: si algún archivo no existe, el resto se guarda igual
    await Promise.allSettled(CORE.map((u) => cache.add(u)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isFont = FONT_HOSTS.includes(url.hostname);
  // búsqueda de carátulas (Steam, Wikipedia, proxy) y demás: siempre directo a la red
  if(!sameOrigin && !isFont) return;

  // páginas: primero la red, y si no hay conexión, la copia guardada
  if(req.mode === 'navigate'){
    e.respondWith((async () => {
      try{
        const res = await fetch(req);
        const cache = await caches.open(VERSION);
        cache.put(req, res.clone());
        return res;
      }catch(err){
        return (await caches.match(req)) || (await caches.match('./index.html')) || (await caches.match('./')) || Response.error();
      }
    })());
    return;
  }

  // el resto: se sirve la copia al instante y se actualiza en segundo plano
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const cached = await cache.match(req);
    const refresh = fetch(req).then((res) => {
      if(res && (res.ok || res.type === 'opaque')) cache.put(req, res.clone());
      return res;
    }).catch(() => null);
    return cached || (await refresh) || Response.error();
  })());
});
