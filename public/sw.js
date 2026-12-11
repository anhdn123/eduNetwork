/* Service worker của Learning with NA (PWA).
   - Chỉ lưu đệm tệp giao diện tĩnh (HTML, CSS, JS, icon, thư viện vendor). KHÔNG BAO GIỜ lưu /api/ (điểm, bài làm, đề, tệp tải lên)
     để dữ liệu học sinh không còn trên máy dùng chung sau khi đăng xuất.
   - Giao diện: lấy mạng trước (luôn thấy bản mới nhất), mất mạng thì dùng bản đã lưu. Vendor (pdf.js, tesseract) hiếm đổi: lấy bản lưu trước. */
const VERSION = 'lbna-v1', SHELL = VERSION + '-shell', VENDOR = VERSION + '-vendor';
const CORE = ['/index.html', '/login.html', '/style.css', '/app.css', '/theme.css', '/api.js', '/feed.js', '/manifest.webmanifest',
  '/icons/logo-96.png', '/icons/icon-192.png', '/icons/favicon-32.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(CORE)).catch(() => { /* thiếu mạng lúc cài: bỏ qua, sẽ lưu dần khi dùng */ }).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => !k.startsWith(VERSION + '-')).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

const OFFLINE = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mất kết nối · Learning with NA</title></head><body style="font-family:Arial,sans-serif;text-align:center;padding:60px 20px;color:#172033">
<img src="/icons/icon-192.png" width="96" height="96" alt=""><h2>Không có kết nối mạng</h2><p>Hãy kiểm tra wifi hoặc dữ liệu di động rồi thử lại.</p>
<button onclick="location.reload()" style="padding:12px 20px;border:0;border-radius:10px;background:#2a2b86;color:#fff;font-size:16px">Thử lại</button></body></html>`;

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;   // API và trang ngoài: đi thẳng mạng
  if (url.pathname.startsWith('/vendor/')) {
    e.respondWith(caches.open(VENDOR).then(c => c.match(req).then(hit => hit || fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }))));
    return;
  }
  e.respondWith(fetch(req).then(r => {
    if (r.ok && r.type === 'basic') { const cp = r.clone(); caches.open(SHELL).then(c => c.put(req, cp)); }
    return r;
  }).catch(() => caches.match(req, {ignoreSearch: req.mode === 'navigate'}).then(hit => hit
    || (req.mode === 'navigate' ? new Response(OFFLINE, {headers: {'Content-Type': 'text/html; charset=utf-8'}}) : Response.error()))));
});
