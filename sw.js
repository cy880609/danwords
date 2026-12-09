/* 书词破 Service Worker：缓存静态资源，支持离线使用 */
const CACHE = 'shucizhan-standalone-v25';
const ASSETS = [
  './', './index.html', './style.css', './app.js', './data.js', './dict-data.js',
  './cloud-sdk.js', './cloud.js',
  './manifest.json', './icon-192.png', './icon-512.png', './icon-180.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const req = e.request;

  // 云服务接口 / 旧接口永远走网络，不缓存，保证多设备数据实时一致
  const path = new URL(req.url).pathname;
  if (path.indexOf('/api/') !== -1 || path.indexOf('/.cloud/') !== -1) return;

  // 页面导航：网络优先，服务端抖动(非200/断网)时回退缓存，避免 ERR_HTTP_RESPONSE_CODE_FAILURE 白屏
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req).then(res => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put('./index.html', copy));
        }
        return res;
      }).catch(async () => {
        const cached = await caches.match('./index.html') || await caches.match('./');
        return cached || Response.error();
      })
    );
    return;
  }

  // 静态资源：缓存优先，后台更新
  e.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req).then(res => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});
