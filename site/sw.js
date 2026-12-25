// 인터넷이 없을 때도 저장한 레시피를 볼 수 있게 화면 파일만 보관한다. 늘 새 파일을 먼저 받는다.
const NAME = 'shell-1', FILES = ['./', 'app.css', 'store.js', 'app.js', 'icon.png', 'manifest.webmanifest'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(NAME).then(c => c.addAll(FILES))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), base = new URL('./', self.location).pathname;
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(base)) return;
  const name = u.pathname.slice(base.length) || './'; if (!FILES.includes(name)) return;
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); e.waitUntil(caches.open(NAME).then(c => c.put(name, copy))); } return r; }).catch(async () => (await caches.match(name)) || Response.error()));
});
