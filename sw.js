/* Nocturne Atelier · Service Worker */
const VER = 'na-v16';
const SHELL = [
  './', './index.html', './manifest.webmanifest',
  './assets/style.css', './assets/app.js', './assets/frame.svg',
  './assets/img/hero-friedrich.jpg', './assets/img/hero-madonna.jpg', './assets/img/sistine-madonna.jpg',
  './assets/img/banner-angelico.jpg', './assets/img/banner-crivelli.jpg',
  './assets/img/icon-192.png', './assets/img/icon-512.png', './assets/img/icon-180.png',
  './assets/img/hero-clover.svg', './assets/img/hero-candy.svg', './assets/img/hero-y2k.svg',
  './assets/frame-clover.svg', './assets/frame-candy.svg', './assets/frame-y2k.svg',
  './assets/img/wall-arcade.svg', './assets/img/cursor.svg', './assets/img/cursor-point.svg',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VER)
      .then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' })).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VER).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  const isImg = /\.(png|jpe?g|webp|svg|ico)$/i.test(url.pathname);
  if (isImg) {
    // 图片：缓存优先
    e.respondWith(
      caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(VER).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }))
    );
    return;
  }
  // 页面 / 脚本 / 样式：网络优先，离线回退缓存
  e.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(VER).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('./index.html')))
  );
});
