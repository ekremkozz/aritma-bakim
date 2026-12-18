// Uygulama dosyalarını telefonda saklar; internetsiz çalışmayı sağlar.
// Dosyaları güncellediğinde CACHE adındaki sürümü artır (v3, v4…).
const CACHE = 'aritma-v14';
const FILES = ['./', './index.html', './style.css', './app.js', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});

/* ============ Bakım bildirimi (telefonda çalışır, internete veri göndermez) ============ */
function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('aritma-bakim', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('customers')) d.createObjectStore('customers', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('services')) d.createObjectStore('services', { keyPath: 'id' }).createIndex('customerId', 'customerId');
      if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'key' });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function req(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function checkDue(force) {
  const db = await openDB();
  const store = n => db.transaction(n, 'readonly').objectStore(n);
  const notify = await req(store('meta').get('notify'));
  if (!force && !(notify && notify.value)) return;
  const today = iso(new Date());
  const last = await req(store('meta').get('lastNotified'));
  if (!force && last && last.value === today) return;

  const customers = await req(store('customers').getAll());
  const due = customers.filter(c => c.nextDue && c.nextDue <= today).sort((a, b) => a.nextDue.localeCompare(b.nextDue));

  if (due.length || force) {
    const names = due.slice(0, 3).map(c => c.name).join(', ');
    const body = due.length
      ? names + (due.length > 3 ? ` ve ${due.length - 3} kişi daha` : '')
      : 'Bildirimler çalışıyor. Bugün bakımı gelen müşteri yok.';
    await self.registration.showNotification(due.length ? `${due.length} müşterinin bakımı geldi` : 'Arıtma Bakım', {
      body, tag: 'bakim-gunluk', renotify: true, icon: 'icon-192.png', badge: 'icon-192.png', data: { url: './' }
    });
  }
  if (!force) {
    await new Promise((res, rej) => {
      const t = db.transaction('meta', 'readwrite');
      t.objectStore('meta').put({ key: 'lastNotified', value: today });
      t.oncomplete = res; t.onerror = () => rej(t.error);
    });
  }
}

self.addEventListener('periodicsync', e => {
  if (e.tag === 'bakim-kontrol') e.waitUntil(checkDue(false));
});

self.addEventListener('message', e => {
  if (e.data === 'test-bildirim') e.waitUntil(checkDue(true));
  if (e.data === 'kontrol') e.waitUntil(checkDue(false));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) { if ('focus' in c) { c.navigate('./#'); return c.focus(); } }
    return self.clients.openWindow('./');
  })());
});
