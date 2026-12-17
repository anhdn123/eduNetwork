/* countdown.js — đồng hồ đếm ngược đến các kỳ thi (vào lớp 10, tốt nghiệp THPT…). Vẽ vào #lb-countdown (nếu trang có); mỗi kỳ thi một thẻ.
   Dữ liệu: GET /api/site/countdown · quản trị sửa qua PUT /api/site/countdown. Mốc: 00:00 ngày thi theo giờ Việt Nam (UTC+7). */
(function () {
'use strict';
const API = '/api/site/countdown';
const esc = s => (window.LB && LB.esc) ? LB.esc(s) : String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad = n => String(n).padStart(2, '0');
const DAY = 864e5, GRACE = 2 * DAY;
const MSGS = [
  'Mỗi ngày một chút, đến ngày thi là vững!',
  'Bình tĩnh, đều tay, kết quả sẽ đến.',
  'Hôm nay làm thêm một đề, ngày mai tự tin hơn một bậc.',
  'Sai ở bài tập hôm nay là đúng ở phòng thi.',
  'Ngủ đủ, ăn đủ, học đủ — đó là bí quyết.',
  'Cố gắng của hôm nay là điểm số của ngày thi.',
  'Không cần hoàn hảo, chỉ cần tiến bộ mỗi ngày.',
  'Thầy cô luôn đồng hành cùng các em!'
];

function injectStyle() {
  if (document.getElementById('cd-style')) return;
  const st = document.createElement('style'); st.id = 'cd-style';
  st.textContent = `
.cd-one+.cd-one .cd-card{margin-top:-2px}
.cd-card{position:relative;overflow:hidden;margin:12px 0;padding:14px 16px 14px;border-radius:16px;color:#fff;
  background:radial-gradient(120% 140% at 85% -20%,#4a4cc4 0%,rgba(74,76,196,0) 55%),linear-gradient(135deg,#0f1241 0%,#1b1d6b 55%,#2a2b86 100%);
  box-shadow:0 8px 28px rgba(42,43,134,.25);box-sizing:border-box;max-width:100%}
.cd-card *{box-sizing:border-box}
.cd-flake{position:absolute;color:rgba(255,255,255,.28);pointer-events:none;user-select:none;line-height:1}
.cd-f1{top:8px;right:60px;font-size:14px}.cd-f2{top:34px;right:18px;font-size:20px}.cd-f3{bottom:10px;right:110px;font-size:12px}
.cd-f4{bottom:36px;left:46%;font-size:16px;color:rgba(255,255,255,.16)}.cd-f5{top:12px;left:44%;font-size:11px}
.cd-head{position:relative;display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.cd-title{margin:0;font-size:16px;font-weight:800;line-height:1.3;overflow-wrap:anywhere}
.cd-date{margin-top:2px;font-size:13px;color:rgba(255,255,255,.78)}
.cd-edit{flex:none;border:1px solid rgba(255,255,255,.35);background:rgba(255,255,255,.12);color:#fff;border-radius:10px;width:36px;height:36px;font-size:15px;cursor:pointer}
.cd-edit:hover{background:rgba(255,255,255,.22)}
.cd-grid{position:relative;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:12px 0 10px}
.cd-box{background:rgba(255,255,255,.11);border:1px solid rgba(255,255,255,.2);border-radius:12px;padding:8px 2px 6px;text-align:center;backdrop-filter:blur(2px)}
.cd-num{display:block;font-size:30px;font-weight:800;line-height:1.1;font-variant-numeric:tabular-nums;font-feature-settings:"tnum"}
.cd-lab{display:block;margin-top:2px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:rgba(255,255,255,.75)}
.cd-msg{position:relative;margin:0;font-size:13px;color:#ffe3a3;font-weight:600}
.cd-soon{background:radial-gradient(120% 140% at 85% -20%,#ff9a3c 0%,rgba(255,154,60,0) 55%),linear-gradient(135deg,#2a1320 0%,#5a2a1c 55%,#a8481a 100%);box-shadow:0 8px 28px rgba(230,100,20,.3)}
.cd-soon .cd-num{color:#ffd28a}
.cd-soon .cd-box{border-color:rgba(255,190,110,.5)}
.cd-wish{text-align:center;padding:18px 16px}
.cd-wish .cd-big{position:relative;font-size:20px;font-weight:800;margin:6px 0 4px}
.cd-off{margin:12px 0;font-size:13px;color:#667085;opacity:.8}
.cd-off button{border:0;background:none;color:#2a2b86;font:inherit;text-decoration:underline;cursor:pointer;padding:0}
.cd-form label.cd-l{display:block;font-size:12px;font-weight:700;color:#667085;margin:10px 0 4px}
.cd-form input[type=date],.cd-form input[type=text]{width:100%;padding:9px 10px;border:1px solid #d5d8ec;border-radius:10px;font:inherit;font-size:14px}
.cd-form .cd-sw{display:flex;align-items:center;gap:8px;margin:12px 0;font-size:14px}
.cd-err{color:#b91c1c;font-size:12px;min-height:16px}
@media(max-width:420px){.cd-card{padding:12px 10px}.cd-num{font-size:24px}.cd-lab{font-size:12px;letter-spacing:0}.cd-grid{gap:6px}.cd-title{font-size:15px}}
`;
  document.head.append(st);
}

async function req(method, body) {
  const opt = {method, credentials: 'same-origin', headers: {'X-Requested-With': 'fetch'}};
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  const r = await fetch(API, opt);
  let data = null; try { data = await r.json(); } catch (e) { /* không phải JSON */ }
  if (!r.ok) { const e = new Error((data && data.error) || 'Lỗi ' + r.status); e.status = r.status; throw e; }
  return data;
}

// 00:00 ngày thi theo giờ Việt Nam, tính đúng bất kể múi giờ của máy
function target(date) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || ''); if (!m) return NaN;
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) - 7 * 3600e3;
}
const fmtDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? `${m[3]}/${m[2]}/${m[1]}` : ''; };

/* Một thẻ đếm ngược cho một kỳ thi (it = {id, date, title, grade, show}) */
function card(host, it, admin, reload) {
  let cfg = it, timer = null;
  const sid = String(it.id).replace(/[^\w-]/g, '');
  function stop() { if (timer) { clearInterval(timer); timer = null; } }

  function editModal() {
    const m = LB.modal(`<h2>✏️ Sửa đồng hồ đếm ngược</h2><div class="cd-form">
      <label class="cd-l" for="cd-in-date">NGÀY THI</label><input id="cd-in-date" type="date" min="2024-01-01" max="2100-12-31" value="${esc(cfg.date)}">
      <label class="cd-l" for="cd-in-title">TIÊU ĐỀ (tối đa 80 ký tự)</label><input id="cd-in-title" type="text" maxlength="80" value="${esc(cfg.title)}">
      <label class="cd-sw"><input id="cd-in-show" type="checkbox" ${cfg.show ? 'checked' : ''}> Hiện đồng hồ${cfg.grade ? ' cho học sinh khối ' + esc(cfg.grade) : ''}</label>
      <div class="cd-err" id="cd-err"></div>
      <div class="lb-row"><button class="btn btn-blue" id="cd-save" type="button">Lưu</button></div></div>`);
    const err = t => { m.b.querySelector('#cd-err').textContent = t; };
    m.b.querySelector('#cd-save').onclick = async () => {
      const body = {id: cfg.id, date: m.b.querySelector('#cd-in-date').value, title: m.b.querySelector('#cd-in-title').value.trim(), show: m.b.querySelector('#cd-in-show').checked};
      if (!body.date) return err('Hãy chọn ngày thi');
      if (!body.title) return err('Hãy nhập tiêu đề');
      try { const r = await req('PUT', body); cfg = r.item; m.close(); LB.toast('Đã lưu'); render(); }
      catch (e) { err(e.message); }
    };
  }

  function render() {
    stop();
    if (!host.isConnected) return;
    const t = target(cfg.date), diff = t - Date.now();
    const offLine = txt => { host.innerHTML = admin ? `<div class="cd-off" data-cd-off="${sid}">${esc(cfg.title)}: ${txt}</div>` : ''; const b = host.querySelector('.cd-off button'); if (b) b.onclick = editModal; };
    if (!cfg.show) return offLine('đồng hồ đang tắt · <button type="button">Sửa</button>');
    if (isNaN(t)) return offLine('ngày thi chưa hợp lệ · <button type="button">Sửa</button>');
    if (diff < -GRACE) return offLine('kỳ thi đã qua · <button type="button">Đặt ngày thi mới</button>');
    const flakes = '<i class="cd-flake cd-f1">❄</i><i class="cd-flake cd-f2">❄</i><i class="cd-flake cd-f3">❄</i><i class="cd-flake cd-f4">❄</i><i class="cd-flake cd-f5">❄</i>';
    const editBtn = admin ? `<button type="button" class="cd-edit" data-cd-edit="${sid}" title="Sửa đồng hồ" aria-label="Sửa đồng hồ">✏️</button>` : '';
    const sub = cfg.grade ? ` · dành cho khối ${esc(cfg.grade)}` : '';
    if (diff <= 0) {
      host.innerHTML = `<section class="cd-card cd-wish" data-cd="${sid}" aria-label="Đếm ngược">${flakes}<div class="cd-head"><div class="cd-title">${esc(cfg.title)} · ${fmtDate(cfg.date)}</div>${editBtn}</div><div class="cd-big">Chúc các em thi thật tốt! 🍀</div></section>`;
      const e = host.querySelector('.cd-edit'); if (e) e.onclick = editModal;
      return;
    }
    const days0 = Math.floor(diff / DAY), soon = days0 <= 30;
    host.innerHTML = `<section class="cd-card${soon ? ' cd-soon' : ''}" data-cd="${sid}" aria-label="Đếm ngược">${flakes}
      <div class="cd-head"><div><h3 class="cd-title">⏳ Đếm ngược đến ${esc(cfg.title)}</h3><div class="cd-date">${fmtDate(cfg.date)}${sub}</div></div>${editBtn}</div>
      <div class="cd-grid" role="timer">
        <div class="cd-box"><span class="cd-num" data-u="d">0</span><span class="cd-lab">Ngày</span></div>
        <div class="cd-box"><span class="cd-num" data-u="h">00</span><span class="cd-lab">Giờ</span></div>
        <div class="cd-box"><span class="cd-num" data-u="m">00</span><span class="cd-lab">Phút</span></div>
        <div class="cd-box"><span class="cd-num" data-u="s">00</span><span class="cd-lab">Giây</span></div>
      </div><p class="cd-msg"></p></section>`;
    const e = host.querySelector('.cd-edit'); if (e) e.onclick = editModal;
    const q = u => host.querySelector(`[data-u="${u}"]`);
    const tick = () => {
      if (!host.isConnected) { stop(); return; }
      const d = t - Date.now();
      if (d <= 0) { render(); return; }   // vừa tới mốc: vẽ lại sang trạng thái “chúc thi tốt”
      const s = Math.floor(d / 1000), days = Math.floor(s / 86400);
      q('d').textContent = days; q('h').textContent = pad(Math.floor(s % 86400 / 3600));
      q('m').textContent = pad(Math.floor(s % 3600 / 60)); q('s').textContent = pad(s % 60);
      host.querySelector('.cd-msg').textContent = days <= 0 ? 'Chỉ còn hôm nay thôi — cố lên các em!' : MSGS[(days + sid.length) % MSGS.length];
    };
    tick();
    if (!document.hidden) timer = setInterval(tick, 1000);
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else render(); });   // hiện lại tab: cập nhật ngay rồi chạy tiếp
  render();
}

function start(host) {
  injectStyle();
  req('GET').then(d => {
    const items = (d && d.items) || [];
    host.innerHTML = items.map(it => `<div class="cd-one" data-cd-host="${esc(it.id)}"></div>`).join('');
    items.forEach((it, i) => card(host.children[i], it, !!d.can_edit));
  }).catch(() => { host.innerHTML = ''; });
}

function boot() {
  const host = document.getElementById('lb-countdown');
  if (!host || host.dataset.cdInit) return;
  host.dataset.cdInit = '1';
  const go = () => start(host);
  if (window.LB && LB.ready && LB.ready.then) LB.ready.then(go, () => { /* chưa đăng nhập: không hiện */ }); else go();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
