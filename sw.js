/* =====================================================================
   sw.js — Service Worker لمواعيدي
   - يستقبل إشعارات Web Push ويعرضها حتى لو التطبيق والمتصفح مقفولان
   - يفتح التطبيق عند الضغط على الإشعار
   - لا يخزّن أبداً طلبات Supabase ولا config.js (حتى تبقى البيانات محدّثة)
   ===================================================================== */

const SHELL_CACHE = 'mawaeedy-shell-v2';
const SHELL_FILES = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => Promise.all(SHELL_FILES.map((url) => cache.add(url).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// الشبكة أولاً للملفات المحلية فقط، ثم الكاش عند انقطاع الإنترنت
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // Supabase وغيره: لا كاش
  if (url.pathname.endsWith('/config.js')) return;           // إعدادات: لا كاش أبداً

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});

// استقبال إشعار الدفع من الخادم
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'تذكير موعد', body: event.data ? event.data.text() : '' };
  }

  const title = data.title || 'تذكير موعد';
  const options = {
    body: data.body || '',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: data.tag || 'task-reminder',   // tag فريد يمنع تكرار الإشعار نفسه
    renotify: true,
    requireInteraction: true,
    vibrate: [200, 100, 200],
    dir: 'rtl',
    lang: 'ar',
    data: { url: data.url || './' }
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// الضغط على الإشعار: التركيز على نافذة التطبيق إن كانت مفتوحة، أو فتحها
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || './', self.location.href).href;

  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if (client.url.startsWith(self.registration.scope)) {
        await client.focus();
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
