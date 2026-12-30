/* api.js — lớp nền dùng chung cho mọi trang: gọi API, kiểm tra đăng nhập, thanh điều hướng theo vai trò. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

/* ---------- toast & modal ---------- */
function toast(msg) {
  $$('.lb-toast').forEach(x => x.remove());
  const t = document.createElement('div'); t.className = 'lb-toast'; t.textContent = msg; document.body.append(t);
  setTimeout(() => t.remove(), 3200);
}
function modal(html, wide, locked) {
  $$('.lb-overlay').forEach(x => x.remove());
  const o = document.createElement('div'); o.className = 'lb-overlay'; if (locked) o.dataset.locked = '1';
  o.innerHTML = `<div class="lb-modal ${wide ? 'wide' : ''}">${locked ? '' : '<button class="lb-x" aria-label="Đóng">×</button>'}<div class="lb-body">${html}</div></div>`;
  const close = () => o.remove();
  if (!locked) { o.addEventListener('mousedown', e => { if (e.target === o) close(); }); $('.lb-x', o).onclick = close; }
  document.body.append(o);
  return {b: $('.lb-body', o), close};
}
document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.lb-overlay:not([data-locked])').forEach(x => x.remove()); });

/* ---------- gọi API ---------- */
async function call(method, path, body) {
  const opt = {method, credentials: 'same-origin', headers: {'X-Requested-With': 'fetch'}};
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let r;
  try { r = await fetch(path, opt); } catch (e) { throw new Error('Không kết nối được máy chủ — hãy kiểm tra lại mạng / server'); }
  let data = null; try { data = await r.json(); } catch (e) { /* không phải JSON */ }
  if (r.status === 401 && !LB.publicPage && path !== '/api/login') {
    location.href = 'login.html?next=' + encodeURIComponent(location.pathname.split('/').pop() + location.search);
    await new Promise(() => {});
  }
  if (!r.ok) { const err = new Error((data && data.error) || 'Lỗi ' + r.status); err.status = r.status; throw err; }
  return data;
}
const api = {get: p => call('GET', p), post: (p, b) => call('POST', p, b === undefined ? {} : b), patch: (p, b) => call('PATCH', p, b), del: p => call('DELETE', p)};

/* ---------- tiện ích ---------- */
const pad = n => String(n).padStart(2, '0');
const fmtDate = ts => { if (!ts) return '—'; const d = new Date(ts * 1000); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtScore = v => v == null ? '—' : String(v).replace('.', ',');
const initials = name => { const p = String(name || '?').trim().split(/\s+/); return ((p.length > 1 ? p[0][0] : '') + p[p.length - 1][0]).toUpperCase(); };
const ROLE_VN = {admin: 'Quản trị', teacher: 'Giáo viên', student: 'Học sinh', parent: 'Phụ huynh'};
const HOME = {admin: 'manage.html', teacher: 'manage.html', student: 'students.html', parent: 'parents.html'};
function download(filename, text, mime) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿', text], {type: (mime || 'text/csv') + ';charset=utf-8'}));
  a.download = filename; document.body.append(a); a.click(); a.remove();
}
const csvCell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';

/* ---------- điều hướng & tài khoản ---------- */
const NAV = {
  teacher: [['index.html', 'Bảng tin', '📰'], ['teachers.html', 'Giáo viên', '👩‍🏫'], ['manage.html', 'Lớp & học sinh', '🏫'], ['teacher-builder.html', 'AI Copilot', '✨'], ['about.html', 'Về dự án', 'ℹ️']],
  student: [['index.html', 'Bảng tin', '📰'], ['students.html', 'Bài của tôi', '📝'], ['teachers.html', 'Giáo viên', '👩‍🏫'], ['about.html', 'Về dự án', 'ℹ️']],
  parent: [['index.html', 'Bảng tin', '📰'], ['parents.html', 'Con của tôi', '👪'], ['teachers.html', 'Giáo viên', '👩‍🏫'], ['about.html', 'Về dự án', 'ℹ️']]
};
function changePasswordModal(forced) {
  const m = modal(`<h2>${forced ? 'Đặt mật khẩu mới' : 'Đổi mật khẩu'}</h2>${forced ? '<p style="font-size:12px;color:#667085">Đây là lần đầu bạn đăng nhập bằng mật khẩu được cấp. Hãy đặt mật khẩu riêng (tối thiểu 8 ký tự).</p>' : ''}
    <label class="lb-field"><span>MẬT KHẨU HIỆN TẠI</span><input id="pw0" type="password" autocomplete="current-password"></label>
    <label class="lb-field"><span>MẬT KHẨU MỚI (≥ 8 ký tự)</span><input id="pw1" type="password" autocomplete="new-password"></label>
    <label class="lb-field"><span>NHẬP LẠI MẬT KHẨU MỚI</span><input id="pw2" type="password" autocomplete="new-password"></label>
    <div id="pwerr" style="color:#b91c1c;font-size:12px;min-height:16px"></div>
    <div class="lb-row"><button class="btn btn-blue" id="pws">Lưu mật khẩu</button>${forced ? '<button class="btn btn-outline" id="pwo">Đăng xuất</button>' : ''}</div>`, false, forced);
  const err = t => { $('#pwerr', m.b).textContent = t; };
  $('#pws', m.b).onclick = async () => {
    const a = $('#pw0', m.b).value, b = $('#pw1', m.b).value, c = $('#pw2', m.b).value;
    if (b !== c) return err('Hai mật khẩu mới không khớp');
    try { await api.post('/api/password', {old: a, new: b}); m.close(); toast('Đã đổi mật khẩu'); LB.me.must_change = false; }
    catch (e) { err(e.message); }
  };
  if (forced) $('#pwo', m.b).onclick = logout;
}
async function logout() { try { await api.post('/api/logout'); } catch (e) { /* bỏ qua */ } location.href = 'login.html'; }
function renderHeader(me) {
  const nav = $('.nav'), act = $('.header-actions');
  const page = location.pathname.split('/').pop() || 'index.html';
  if (nav) nav.innerHTML = (NAV[me.role === 'admin' ? 'teacher' : me.role] || []).map(([h, t, ic]) => `<a href="${h}" class="${h === page ? 'active' : ''}"><span class="nav-ic" aria-hidden="true">${ic}</span><span class="nav-t">${t}</span></a>`).join('');
  // ô tìm kiếm chung: ở Bảng tin lọc ngay bài viết, ở trang khác thì chuyển về Bảng tin kèm từ khóa
  if (nav && !$('#hdr-q')) {
    nav.insertAdjacentHTML('afterend', `<form class="hdr-search" id="hdr-q" role="search"><span class="hs-ic">⌕</span><input type="search" placeholder="Tìm bài viết, tài liệu, thẻ..." autocomplete="off" value="${esc(page === 'index.html' ? (new URLSearchParams(location.search).get('q') || '') : '')}"></form>`);
    const fire = v => { if (page === 'index.html') window.dispatchEvent(new CustomEvent('lb-search', {detail: v})); else location.href = 'index.html' + (v ? '?q=' + encodeURIComponent(v) : ''); };
    let t; $('#hdr-q input').oninput = e => { if (page !== 'index.html') return; clearTimeout(t); t = setTimeout(() => fire(e.target.value.trim()), 300); };
    $('#hdr-q').onsubmit = e => { e.preventDefault(); fire($('#hdr-q input').value.trim()); };
  }
  if (act) {
    act.innerHTML = `<div class="bell-wrap"><button class="icon-btn bell" id="bell" aria-label="Thông báo" title="Thông báo">🔔<i class="bell-n" hidden></i></button><div class="bell-menu" id="bellm" hidden></div></div>
      <div class="user-chip"><button class="avatar" id="uchip" aria-label="Tài khoản">${esc(initials(me.name))}</button>
      <div class="user-menu" id="umenu" hidden><div class="um-name">${esc(me.name)}</div><div class="um-role">${ROLE_VN[me.role]}${me.class_name ? ' · Lớp ' + esc(me.class_name) : ''} · @${esc(me.username)}</div>
      <button id="um-app" class="install-app" hidden>📲 Cài app lên điện thoại</button><button id="um-pw">Đổi mật khẩu</button><button id="um-out">Đăng xuất</button></div></div>`;
    $('#uchip').onclick = e => { e.stopPropagation(); $('#umenu').hidden = !$('#umenu').hidden; };
    document.addEventListener('click', () => { const m = $('#umenu'); if (m) m.hidden = true; });
    $('#um-pw').onclick = () => changePasswordModal(false);
    $('#um-out').onclick = logout;
    if (LB.syncInstall) LB.syncInstall();
    $('#bell').onclick = e => { e.stopPropagation(); $('#bellm').hidden = !$('#bellm').hidden; };
    document.addEventListener('click', e => { const m = $('#bellm'); if (m && !m.contains(e.target)) m.hidden = true; });
    loadBell(me);
  }
}
/* Chuông thông báo: giáo viên → báo đáp án sai chờ duyệt; học sinh → bài cần làm. Chưa có gì thì hiện “Chưa có thông báo mới”. */
async function loadBell(me) {
  const items = [];
  try {
    if (me.role === 'teacher' || me.role === 'admin') {
      const r = await api.get('/api/reports?status=none');
      if (r.pending) items.push([`🚩 ${r.pending} báo đáp án sai đang chờ duyệt`, 'manage.html#reports', r.pending]);
      const h = await api.get('/api/help?status=none');
      if (h.waiting) items.push([`🙋 ${h.waiting} câu hỏi bài đang chờ bạn trả lời`, 'manage.html#help', h.waiting]);
    } else if (me.role === 'student') {
      const r = await api.get('/api/assignments'), now = Date.now() / 1000;
      const n = r.assignments.filter(a => !a.closed && a.attempts < a.max_attempts && !(a.due_at && a.due_at < now)).length;
      if (n) items.push([`📝 ${n} bài đang chờ bạn làm`, 'students.html', n]);
      const h = await api.get('/api/help');
      if (h.unseen) items.push([`🙋 Thầy cô đã trả lời ${h.unseen} câu hỏi của bạn`, 'students.html#help', h.unseen]);
    }
  } catch (e) { /* không tải được thông báo: bỏ qua */ }
  const total = items.reduce((s, x) => s + x[2], 0), b = $('#bell .bell-n'), m = $('#bellm');
  if (b && total) { b.textContent = total > 9 ? '9+' : total; b.hidden = false; }
  if (m) m.innerHTML = '<div class="bm-title">Thông báo</div>' + (items.length ? items.map(([t, h]) => `<a href="${h}">${t}</a>`).join('') : '<div class="bm-empty">Chưa có thông báo mới</div>');
}

const LB = {$, $$, esc, toast, modal, api, fmtDate, fmtScore, initials, download, csvCell, ROLE_VN, HOME, me: null, publicPage: false, logout, changePasswordModal};
window.LB = LB;

/* Mỗi trang khai báo quyền truy cập bằng <body data-roles="teacher,admin"> hoặc <body data-public>. */
LB.ready = (async () => {
  const body = document.body;
  LB.publicPage = body.hasAttribute('data-public');
  let me = null;
  try { me = (await api.get('/api/me')).user; } catch (e) { if (!LB.publicPage) throw e; }
  LB.me = me;
  if (me) {
    const roles = (body.dataset.roles || '').split(',').filter(Boolean);
    if (roles.length && !roles.includes(me.role)) { location.href = HOME[me.role]; await new Promise(() => {}); }
    renderHeader(me);
    if (me.must_change) changePasswordModal(true);
  }
  return me;
})();
})();

/* PWA: đăng ký service worker (chỉ lưu đệm giao diện, không lưu /api/) và nút “Cài app lên điện thoại”.
   Trên điện thoại nút LUÔN hiện (trừ khi đang mở trong app đã cài): trình duyệt có hộp cài (Chrome/Edge Android) thì mở hộp đó,
   không có thì hiện hướng dẫn đúng theo trình duyệt (Safari/Chrome iPhone, Chrome/Cốc Cốc/Samsung Android, trình duyệt trong Zalo/Facebook).
   Thêm một thanh gợi ý nhỏ ở cuối màn hình; bấm × thì ẩn 30 ngày. */
(function () {
  if ('serviceWorker' in navigator && window.isSecureContext) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => { /* bỏ qua */ }));
  const ua = navigator.userAgent;
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /android/i.test(ua), mobile = ios || android || /mobile/i.test(ua);
  const inApp = /zalo|fban|fbav|fb_iab|fbios|instagram|line\/|messenger|tiktok/i.test(ua);
  let prompt = null;
  // biểu tượng nút của Safari để học sinh nhận ra đúng nút cần bấm
  const IC = {
    share: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" style="vertical-align:-4px;color:#0a84ff"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 3v12M8 7l4-4 4 4M7 11H5v10h14V11h-2"/></svg>',
    more: '<span style="display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;background:#e5e7eb;font-weight:900;letter-spacing:1px;vertical-align:-6px;color:#111">⋯</span>',
    add: '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" style="vertical-align:-4px"><rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 8v8M8 12h8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
  };
  const safariVer = () => { const m = /Version\/(\d+)/.exec(ua); return m ? +m[1] : 0; };
  const STEPS = () => {
    const li = a => '<ol style="font-size:15px;line-height:1.9;padding-left:20px;margin:0 0 12px">' + a.map(x => `<li>${x}</li>`).join('') + '</ol>';
    const note = t => `<p style="font-size:13px;line-height:1.6;color:#667085;margin:0 0 8px">${t}</p>`;
    const copy = '<button type="button" class="btn btn-outline" data-copy-link style="width:100%;margin:0 0 10px">📋 Sao chép link trang web</button>';
    if (inApp) return ['Mở bằng trình duyệt trước đã', li(['Bạn đang mở trang trong <b>Zalo / Facebook / Messenger</b>, ở đây không cài app được', `Bấm nút <b>⋯</b> (hoặc <b>⋮</b>) ở góc trên bên phải, chọn <b>Mở bằng trình duyệt</b>${ios ? ' / <b>Mở trong Safari</b>' : ''}`, 'Ở trang vừa mở, bấm lại <b>📲 Cài app lên điện thoại</b>']) + note(`Không thấy mục đó? Bấm nút dưới đây để sao chép link, mở <b>${ios ? 'Safari' : 'Chrome'}</b> rồi dán link vào thanh địa chỉ.`) + copy];
    if (ios && /crios|fxios|edgios/i.test(ua)) return ['Cài app lên iPhone / iPad', li([`Bấm nút <b>Chia sẻ</b> ${IC.share} ở bên phải thanh địa chỉ (hoặc trong menu <b>⋯</b>)`, `Kéo xuống, chọn <b>Thêm vào MH chính</b> ${IC.add}`, 'Bấm <b>Thêm</b>']) + note('Không thấy mục <b>Thêm vào MH chính</b>? Sao chép link, mở bằng <b>Safari</b> rồi làm theo hướng dẫn trong Safari.') + copy];
    if (ios) {
      const v = safariVer(), steps26 = [`Bấm nút ${IC.more} ở <b>góc dưới bên phải</b> (cạnh thanh địa chỉ)`, `Chọn <b>Chia sẻ</b> ${IC.share}`, `Kéo bảng lên (hoặc bấm <b>Xem thêm</b>), chọn <b>Thêm vào MH chính</b> ${IC.add}`, 'Để công tắc <b>Mở dưới dạng ứng dụng web</b> ở trạng thái bật, bấm <b>Thêm</b>'];
      const stepsOld = [`Bấm nút <b>Chia sẻ</b> ${IC.share} ở thanh dưới của Safari (iPad: ở góc trên bên phải)`, `Kéo bảng lên, chọn <b>Thêm vào MH chính</b> ${IC.add}`, 'Bấm <b>Thêm</b> ở góc trên bên phải'];
      return ['Cài app lên iPhone / iPad', (v >= 26 || !v ? li(steps26) + note(`Máy iOS cũ hơn: bấm nút <b>Chia sẻ</b> ${IC.share} ở thanh dưới của Safari → <b>Thêm vào MH chính</b> → <b>Thêm</b>.`) : li(stepsOld) + note(`Không thấy nút ${IC.share} ở thanh dưới? Bấm nút ${IC.more} ở góc dưới bên phải → <b>Chia sẻ</b> → <b>Xem thêm</b> → <b>Thêm vào MH chính</b>.`))
        + note('Vẫn không có mục <b>Thêm vào MH chính</b>? Kiểm tra Safari không ở chế độ <b>Riêng tư</b> (tab tối màu), rồi mở lại trang và thử lần nữa.')
        + note('Sau khi cài, mở app từ màn hình chính và <b>đăng nhập lại một lần</b> (app trên iPhone không dùng chung đăng nhập với Safari).')];
    }
    if (/samsungbrowser/i.test(ua)) return ['Cài app (Samsung Internet)', li(['Bấm nút <b>≡</b> (menu) ở thanh dưới', 'Chọn <b>Thêm trang vào</b> → <b>Màn hình chính</b>', 'Bấm <b>Thêm</b>'])];
    if (/coc_coc|coccoc/i.test(ua)) return ['Cài app (Cốc Cốc)', li(['Bấm nút <b>⋮</b> (menu)', 'Chọn <b>Thêm vào màn hình chính</b>', 'Bấm <b>Thêm</b>'])];
    return ['Cài app lên điện thoại', li(['Bấm nút <b>⋮</b> ở góc trên bên phải trình duyệt', 'Chọn <b>Cài đặt ứng dụng</b> hoặc <b>Thêm vào màn hình chính</b>', 'Bấm <b>Cài đặt</b> / <b>Thêm</b>'])];
  };
  document.addEventListener('click', async e => {
    const b = e.target.closest && e.target.closest('[data-copy-link]'); if (!b) return;
    const url = location.origin + '/login.html';
    try { await navigator.clipboard.writeText(url); LB.toast('Đã sao chép link — mở trình duyệt và dán vào thanh địa chỉ'); }
    catch (err) { window.prompt('Sao chép link này rồi dán vào trình duyệt:', url); }
  });
  async function install() {
    if (prompt) {   // hộp cài của trình duyệt; lỗi (hộp đã dùng / bị chặn) thì chuyển sang hướng dẫn
      try { await prompt.prompt(); const r = await prompt.userChoice; prompt = null; sync(); if (r && r.outcome === 'accepted') { hideBar(); LB.toast('Đã cài Learning with NA lên màn hình chính'); } return; } catch (e) { prompt = null; }
    }
    const [t, body] = STEPS();
    LB.modal(`<h2>📲 ${t}</h2>${body}<p style="font-size:13px;color:#667085;margin:0">Biểu tượng <b>Learning NA</b> sẽ xuất hiện trên màn hình chính, mở ra toàn màn hình như app.</p>`);
  }
  const KEY = 'lbna_install_hide', hidden = () => { try { return Date.now() - (+localStorage.getItem(KEY) || 0) < 30 * 864e5; } catch (e) { return false; } };
  function hideBar() { const b = document.getElementById('install-bar'); if (b) b.remove(); document.body.classList.remove('has-install-bar'); }
  function bar() {
    if (!document.body || document.getElementById('install-bar') || standalone() || !mobile || hidden()) return;
    const d = document.createElement('div'); d.id = 'install-bar';
    d.innerHTML = '<img src="icons/icon-192.png" alt="" width="40" height="40"><div><b>Cài Learning with NA</b><span>Mở nhanh từ màn hình chính như app</span></div><button type="button" class="ib-go">Cài app</button><button type="button" class="ib-x" aria-label="Ẩn gợi ý">×</button>';
    d.querySelector('.ib-go').onclick = install;
    d.querySelector('.ib-x').onclick = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch (e) { /* bỏ qua */ } hideBar(); };
    document.body.append(d); document.body.classList.add('has-install-bar');
  }
  const sync = () => { document.querySelectorAll('.install-app').forEach(b => { b.hidden = standalone() || !(prompt || mobile); b.onclick = install; }); if (standalone()) hideBar(); else bar(); };
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; sync(); });
  window.addEventListener('appinstalled', () => { prompt = null; hideBar(); sync(); });
  LB.syncInstall = sync;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', sync); else sync();
})();

/* Phóng to ảnh câu hỏi trên màn hình (học sinh đọc cho rõ): bề rộng gốc x QZOOM, không vượt khung chứa. Không ảnh hưởng bản in. */
(function () {
  const QZOOM = 1.6;
  document.addEventListener('load', e => {
    const im = e.target;
    if (!im || im.tagName !== 'IMG' || !im.classList.contains('q-img') || im.classList.contains('sol-img') || !im.naturalWidth) return;
    im.style.setProperty('--w', Math.round(im.naturalWidth * QZOOM) + 'px');
  }, true);
})();
