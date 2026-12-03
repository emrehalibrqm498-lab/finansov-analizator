/**
 * sw.js – Service Worker: прави Fina приложение, което се инсталира на телефона.
 *
 * Стратегия:
 *  - Файловете на интерфейса (HTML, CSS, JS, иконки) се пазят в кеша,
 *    затова приложението се отваря мигновено, дори при слаб интернет.
 *  - Заявките към /api/ винаги отиват към сървъра (данните трябва да са актуални).
 *  - Сменим ли версията (CACHE), старият кеш се изтрива.
 */
const CACHE = 'fina-v6';
const SHELL = ['/', '/css/style.css', '/js/app.js', '/js/api.js', '/js/ui.js', '/js/icons.js', '/js/charts.js',
  '/js/palette.js', '/js/sheet.js', '/js/voice.js', '/js/actions.js', '/js/i18n.js', '/js/prefs.js', '/js/locales/en.js', '/js/locales/de.js', '/js/views/assistant.js', '/js/assistant/speech.js', '/img/logo-128.png', '/img/favicon.png', '/img/icon-192.png', '/manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Мрежата първо (за да се виждат новите версии), кешът – ако няма интернет.
  e.respondWith(
    fetch(e.request)
      .then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request).then(r => r || caches.match('/')))
  );
});
