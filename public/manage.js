/* manage.js — giáo viên: lớp, tài khoản học sinh/phụ huynh, bài đã giao, kết quả. */
(async () => {
'use strict';
const {$, $$, esc, toast, modal, api, fmtDate, fmtScore, download, csvCell} = LB;
await LB.ready;
const me = LB.me;
const view = $('#view');
let tab = 'classes', classes = [], curClass = null;

if (me.role === 'admin') $('#tab-teachers').hidden = false;
$$('#tabs button').forEach(b => b.onclick = () => { tab = b.dataset.tab; $$('#tabs button').forEach(x => x.classList.toggle('on', x === b)); draw(); });

const draw = () => ({classes: drawClasses, attend: drawAttend, practice: drawPractice, bonus: drawBonus, points: drawPoints, reports: drawReports, help: drawHelp, assign: drawAssign, library: drawLibrary, photo: drawPhoto, refs: () => LBRefs.draw(view, {role: 'teacher'}), crawl: () => LBCrawl.draw(view), parents: drawParents, teachers: drawTeachers})[tab]();
const hashTab = () => { if (['#practice', '#bonus', '#attend', '#points', '#reports', '#help', '#library', '#photo', '#refs', '#crawl'].includes(location.hash)) { tab = location.hash.slice(1); $$('#tabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === tab)); const on = $('#tabs button.on'); if (on) on.scrollIntoView({block: 'nearest', inline: 'center'}); return true; } };
hashTab();
window.addEventListener('hashchange', () => { if (hashTab()) draw(); });
const fail = e => toast(e.message || 'Có lỗi xảy ra');
setTimeout(() => { refreshReportBadge(); refreshHelpBadge(); }, 0);   // số báo cáo chờ duyệt hiện ngay trên tab

/* ---------- Mã QR đăng nhập: máy khác cùng mạng wifi/LAN quét để vào hệ thống, không phải gõ địa chỉ ---------- */
let SERVER = {lan: false, urls: []}, qrIdx = 0;
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(location.hostname);
// địa chỉ dùng cho QR: đang mở bằng IP mạng nội bộ thì dùng luôn; mở bằng localhost thì lấy IP máy chủ báo về
const loginUrls = () => LOCAL ? SERVER.urls : [`${location.origin}/login.html`, ...SERVER.urls.filter(u => !u.startsWith(location.origin + '/'))];
const loginUrl = () => loginUrls()[qrIdx] || loginUrls()[0] || `${location.origin}/login.html`;
const qrPref = (k, v) => { try { if (v === undefined) return localStorage.getItem('lbai_qr_' + k); localStorage.setItem('lbai_qr_' + k, v); } catch (e) { return null; } };
async function drawQrCard() {
  const box = $('#qr-card'); if (!box || !window.QR) return;
  try { SERVER = await api.get('/api/server-info'); } catch (e) { /* giữ mặc định */ }
  const urls = loginUrls();
  const open = qrPref('open') == null ? me.role === 'admin' : qrPref('open') === '1';
  if (!urls.length) {
    box.innerHTML = SERVER.lan
      ? '<div class="lb-note" style="margin:0">📱 <b>Mã QR đăng nhập chưa dùng được:</b> máy chủ chưa có địa chỉ mạng nội bộ. Hãy kết nối máy này vào wifi/LAN rồi tải lại trang.</div>'
      : '<div class="lb-note" style="margin:0">📱 <b>Mã QR đăng nhập chưa dùng được:</b> máy chủ đang chạy chế độ <b>chỉ máy này</b> (run.bat), điện thoại và máy khác không vào được. Hãy tắt cửa sổ máy chủ rồi chạy <b>run-lan.bat</b> — mã QR sẽ hiện ở đây để mọi người quét vào hệ thống.</div>';
    return;
  }
  qrIdx = Math.min(qrIdx, urls.length - 1);
  const url = loginUrl();
  if (!open) {
    box.innerHTML = `<div class="card" style="padding:10px 14px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span style="font-size:13px">📱 <b>Mã QR đăng nhập</b> · <span style="color:#667085">${esc(url)}</span></span><button class="btn btn-outline sm" id="qr-open" style="margin-left:auto">Hiện mã QR</button></div>`;
    $('#qr-open').onclick = () => { qrPref('open', '1'); drawQrCard(); };
    return;
  }
  box.innerHTML = `<div class="card" style="display:flex;gap:18px;align-items:center;flex-wrap:wrap">
    <div title="Quét bằng camera điện thoại" style="border:1px solid var(--line);border-radius:12px;padding:6px;background:#fff">${QR.svg(url, {px: 170, label: 'Mã QR đăng nhập ' + url})}</div>
    <div style="flex:1;min-width:240px">
      <h2 style="margin:0 0 4px;font-size:18px">📱 Quét mã để vào hệ thống</h2>
      <p style="font-size:12px;color:#475467;margin:0 0 8px">Học sinh, giáo viên, phụ huynh <b>dùng chung mạng wifi/LAN với máy này</b> mở camera điện thoại quét mã là vào trang đăng nhập, không cần gõ địa chỉ.</p>
      <div style="font-size:13px;margin-bottom:8px">Địa chỉ: <b id="qr-url" style="color:#2a2b86;word-break:break-all">${esc(url)}</b></div>
      ${urls.length > 1 ? `<label style="font-size:11px;color:#667085;display:block;margin-bottom:8px">Máy chủ có nhiều card mạng — chọn địa chỉ cùng mạng wifi với học sinh:
        <select id="qr-sel" style="display:block;margin-top:3px;padding:6px;border:1px solid var(--line);border-radius:8px">${urls.map((u, i) => `<option value="${i}" ${i === qrIdx ? 'selected' : ''}>${esc(u)}</option>`).join('')}</select></label>` : ''}
      <div class="lb-row"><button class="btn btn-blue sm" id="qr-big">⛶ Phóng to để chiếu</button><button class="btn btn-outline sm" id="qr-copy">📋 Sao chép địa chỉ</button><button class="btn btn-outline sm" id="qr-print">🖨 In mã QR</button><button class="btn btn-outline sm" id="qr-hide">Thu gọn</button></div>
    </div></div>`;
  const sel = $('#qr-sel'); if (sel) sel.onchange = () => { qrIdx = +sel.value; drawQrCard(); };
  $('#qr-hide').onclick = () => { qrPref('open', '0'); drawQrCard(); };
  $('#qr-copy').onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Đã sao chép địa chỉ'); } catch (e) { toast('Không sao chép được — hãy bôi đen địa chỉ để sao chép'); } };
  $('#qr-big').onclick = () => modal(`<div style="text-align:center"><h2 style="font-size:24px">📱 Quét mã để vào Learning with NA</h2>
    <div style="display:inline-block;padding:10px;background:#fff;border-radius:12px">${QR.svg(url, {px: Math.max(220, Math.min(520, Math.floor(window.innerHeight * 0.62))), label: 'Mã QR đăng nhập'})}</div>
    <div style="font-size:22px;font-weight:700;margin-top:10px;word-break:break-all">${esc(url)}</div>
    <p style="font-size:14px;color:#475467">Kết nối cùng mạng wifi → mở camera → quét mã → đăng nhập bằng tài khoản thầy cô đã phát.</p></div>`, true);
  $('#qr-print').onclick = () => {
    const w = window.open('', '_blank'); if (!w) return toast('Trình duyệt đang chặn cửa sổ in — hãy cho phép pop-up');
    w.document.write(`<html><head><meta charset="utf-8"><title>Mã QR đăng nhập</title><style>body{font-family:Arial,sans-serif;text-align:center;padding:30px}svg{margin:20px auto}</style></head><body>
      <h1>Quét mã để vào Learning with NA</h1>${QR.svg(url, {px: 380})}<div style="font-size:22px;font-weight:bold">${esc(url)}</div>
      <p style="font-size:16px">Kết nối cùng mạng wifi của trường → mở camera điện thoại → quét mã → đăng nhập bằng tài khoản được phát.</p></body></html>`);
    w.document.close(); w.focus(); w.print();
  };
}
drawQrCard();

/* ---------- phiếu tài khoản (mật khẩu chỉ hiện một lần) ---------- */
function showCredentials(title, accounts, errors) {
  const m = modal(`<h2>${esc(title)}</h2>
    <div class="lb-note">⚠ <b>Mật khẩu chỉ hiển thị một lần.</b> Hãy tải file CSV hoặc in phiếu ngay để phát cho học sinh. Lần đầu đăng nhập, học sinh sẽ được yêu cầu đổi mật khẩu.</div>
    <div style="max-height:46vh;overflow:auto"><table class="tbl"><tr><th>Họ tên</th><th>Tên đăng nhập</th><th>Mật khẩu</th></tr>
    ${accounts.map(a => `<tr><td>${esc(a.name)}</td><td><b>${esc(a.username)}</b></td><td><code style="font-size:13px;background:#f1f5f9;padding:2px 6px;border-radius:5px">${esc(a.password)}</code></td></tr>`).join('')}</table></div>
    ${errors && errors.length ? `<div class="lb-note" style="background:#fef2f2;border-color:#fecaca;color:#991b1b;margin-top:8px">Không tạo được ${errors.length} dòng: ${errors.slice(0, 5).map(e => `dòng ${e.row} (${esc(e.error)})`).join('; ')}</div>` : ''}
    <div class="lb-row" style="margin-top:12px"><button class="btn btn-blue" id="c-csv">⬇ Tải CSV</button><button class="btn btn-outline" id="c-print">🖨 In phiếu tài khoản</button><button class="btn btn-outline" id="c-ok">Đã lưu, đóng</button></div>`, true);
  $('#c-csv', m.b).onclick = () => download('tai-khoan.csv', 'Họ tên,Tên đăng nhập,Mật khẩu\n' + accounts.map(a => [a.name, a.username, a.password].map(csvCell).join(',')).join('\n'));
  $('#c-print', m.b).onclick = () => {
    const w = window.open('', '_blank'); if (!w) return toast('Trình duyệt đang chặn cửa sổ in — hãy cho phép pop-up');
    // địa chỉ đăng nhập trên phiếu: địa chỉ mạng nội bộ (không phải localhost) + mã QR để học sinh quét
    const url = loginUrl(), qr = window.QR && !/\/\/(localhost|127\.)/.test(url) ? QR.svg(url, {px: 92}) : '';
    w.document.write(`<html><head><meta charset="utf-8"><title>Phiếu tài khoản</title><style>body{font-family:Arial,sans-serif}.c{border:1px dashed #666;border-radius:8px;padding:10px 14px;margin:6px;display:inline-flex;gap:10px;align-items:center;width:46%;vertical-align:top;font-size:13px;break-inside:avoid;box-sizing:border-box}code{font-size:15px;font-weight:bold}</style></head><body>${accounts.map(a => `<div class="c">${qr}<div><b>${esc(a.name)}</b><br>Tên đăng nhập: <code>${esc(a.username)}</code><br>Mật khẩu: <code>${esc(a.password)}</code><br><small>${qr ? 'Quét mã QR hoặc vào' : 'Đăng nhập tại'}: ${esc(url)}</small></div></div>`).join('')}</body></html>`);
    w.document.close(); w.focus(); w.print();
  };
  $('#c-ok', m.b).onclick = m.close;
}

/* ---------- TAB: lớp & học sinh ---------- */
async function drawClasses() {
  try { classes = (await api.get('/api/classes')).classes; } catch (e) { return fail(e); }
  if (!curClass || !classes.find(c => c.id === curClass)) curClass = classes[0] ? classes[0].id : null;
  view.innerHTML = `<div class="grid2"><div>
      <button class="btn btn-blue" id="nc" style="width:100%;margin:0 0 10px">＋ Tạo lớp mới</button>
      ${classes.length ? classes.map(c => `<div class="cls-item ${c.id === curClass ? 'on' : ''}" data-c="${c.id}"><span>${esc(c.name)}${c.grade ? ' <small style="color:#667085">· Khối ' + esc(c.grade) + '</small>' : ''}</span><span class="pill">${c.students} HS</span></div>`).join('') : '<div class="empty">Chưa có lớp nào.<br>Hãy tạo lớp đầu tiên.</div>'}
    </div><div id="cpane"></div></div>`;
  $('#nc').onclick = classForm;
  $$('[data-c]').forEach(el => el.onclick = () => { curClass = +el.dataset.c; drawClasses(); });
  if (curClass) drawStudents();
  else $('#cpane').innerHTML = '<div class="card empty">Tạo lớp để bắt đầu thêm học sinh và giao đề.</div>';
}
function classForm(edit) {
  const c = edit && edit.id ? edit : null;
  const m = modal(`<h2>${c ? 'Sửa lớp' : 'Tạo lớp mới'}</h2>
    <label class="lb-field"><span>TÊN LỚP (ví dụ 9A1)</span><input id="cn" maxlength="60" value="${esc(c ? c.name : '')}"></label>
    <label class="lb-field"><span>KHỐI</span><select id="cg"><option value="">—</option>${[6, 7, 8, 9, 10, 11, 12].map(g => `<option ${c && c.grade == g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
    <button class="btn btn-blue" id="cs">Lưu</button>`);
  $('#cs', m.b).onclick = async () => {
    const name = $('#cn', m.b).value.trim(); if (!name) return toast('Hãy nhập tên lớp');
    try {
      if (c) await api.patch('/api/classes/' + c.id, {name, grade: $('#cg', m.b).value});
      else curClass = (await api.post('/api/classes', {name, grade: $('#cg', m.b).value})).id;
      m.close(); drawClasses();
    } catch (e) { fail(e); }
  };
}
async function drawStudents() {
  const cls = classes.find(c => c.id === curClass), pane = $('#cpane');
  let students = [];
  try { students = (await api.get('/api/students?class_id=' + curClass)).students; } catch (e) { return fail(e); }
  if (!pane || !pane.isConnected || !cls) return;   // đã chuyển tab / lớp khác trong lúc chờ tải: khung cũ không còn trên trang
  pane.innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">
      <h2 style="margin:0;font-size:18px">Lớp ${esc(cls.name)} <small style="color:#667085;font-weight:400">· ${students.filter(s => s.active).length} học sinh</small></h2>
      <div class="lb-row"><button class="btn btn-blue sm" id="as">＋ Thêm học sinh</button><button class="btn btn-blue sm" id="ab">＋ Thêm nhiều học sinh</button>
      <button class="btn btn-outline sm" id="pt">📚 Luyện tập tự do</button><button class="btn btn-outline sm" id="ec">Sửa lớp</button><button class="btn btn-outline sm" id="dc" style="color:#b91c1c">Xóa lớp</button></div></div>
    ${students.length ? `<table class="tbl"><tr><th>Họ tên</th><th>Tên đăng nhập</th><th>Đăng nhập gần nhất</th><th>Tự luyện tập</th><th>Trạng thái</th><th></th></tr>
    ${students.map(s => `<tr data-s="${s.id}"><td><b>${esc(s.name)}</b></td><td>${esc(s.username)}</td><td>${s.last_login ? fmtDate(s.last_login) : '<span class="pill">Chưa đăng nhập</span>'}</td>
      <td>${s.practice && s.practice.n ? `<a href="#" data-pr="1">${s.practice.n} lần · TB ${fmtScore(s.practice.avg)}</a>` : '<span style="color:#98a2b3">—</span>'}</td>
      <td>${!s.active ? '<span class="pill bad">Vô hiệu</span>' : s.must_change ? '<span class="pill warn">Chưa đổi MK</span>' : '<span class="pill ok">Hoạt động</span>'}</td>
      <td style="text-align:right;white-space:nowrap"><button class="btn btn-outline sm" data-a="pw">Cấp lại MK</button> <button class="btn btn-outline sm" data-a="ed">Sửa / chuyển lớp</button> <button class="btn btn-outline sm" data-a="ph">+ Phụ huynh</button> <button class="btn btn-outline sm" data-a="act">${s.active ? 'Vô hiệu' : 'Kích hoạt'}</button></td></tr>`).join('')}</table>`
      : '<div class="empty">Lớp chưa có học sinh.<br>Bấm “Thêm học sinh” hoặc “Thêm nhiều học sinh” (dán danh sách từ Excel).</div>'}</div>`;
  $('#as').onclick = () => studentForm(cls);
  $('#ab').onclick = () => bulkForm(cls);
  $('#ec').onclick = () => classForm(cls);
  $('#pt').onclick = () => practiceSettings(cls).catch(fail);
  $$('[data-pr]', pane).forEach(a => a.onclick = e => { e.preventDefault(); showPractice(students.find(x => x.id === +a.closest('tr').dataset.s)).catch(fail); });
  $('#dc').onclick = async () => { if (!confirm(`Xóa lớp ${cls.name}?`)) return; try { await api.del('/api/classes/' + cls.id); curClass = null; drawClasses(); } catch (e) { fail(e); } };
  $$('[data-a]', pane).forEach(b => b.onclick = async () => {
    const id = +b.closest('tr').dataset.s, s = students.find(x => x.id === id);
    try {
      if (b.dataset.a === 'pw') {
        if (!confirm(`Cấp lại mật khẩu cho ${s.name}? Mật khẩu cũ sẽ không dùng được nữa.`)) return;
        showCredentials('Mật khẩu mới', [(await api.post(`/api/users/${id}/reset-password`)).account]);
      } else if (b.dataset.a === 'act') {
        await api.post(`/api/users/${id}/active`, {active: !s.active}); drawStudents();
      } else if (b.dataset.a === 'ed') editStudent(s);
      else parentForm(s);
    } catch (e) { fail(e); }
  });
}
function editStudent(s) {
  const m = modal(`<h2>Sửa học sinh</h2>
    <label class="lb-field"><span>HỌ VÀ TÊN</span><input id="en" maxlength="80" value="${esc(s.name)}"></label>
    <label class="lb-field"><span>CHUYỂN SANG LỚP</span><select id="ec2">${classes.map(c => `<option value="${c.id}" ${c.id === s.class_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
    <p style="font-size:11px;color:#667085;margin:0 0 8px">Bài đã giao cho lớp cũ vẫn giữ nguyên; bài mới của lớp mới sẽ giao cho em sau khi chuyển.</p>
    <button class="btn btn-blue" id="ev2">Lưu</button>`);
  $('#ev2', m.b).onclick = async () => {
    const name = $('#en', m.b).value.trim(); if (!name) return toast('Hãy nhập họ tên');
    try { await api.patch('/api/students/' + s.id, {name, class_id: +$('#ec2', m.b).value}); m.close(); drawClasses(); } catch (e) { fail(e); }
  };
}
/* ---------- TAB: mở luyện tập tự do (chọn nhiều lớp + nhiều chuyên đề trong một màn hình) ---------- */
async function drawPractice() {
  let cls = [], groups = [];
  try {
    cls = (await api.get('/api/classes')).classes;
    if (cls.length) groups = (await api.get(`/api/classes/${cls[0].id}/practice`)).groups;
  } catch (e) { return fail(e); }
  if (!cls.length) { view.innerHTML = '<div class="card empty">Bạn chưa có lớp nào.<br>Hãy vào tab “Lớp & học sinh” tạo lớp và thêm học sinh trước.</div>'; return; }
  // trạng thái mở của từng lớp: {classId: Set(khóa chuyên đề)}
  const key = g => [g.subject, g.grade, g.topic].join('|||');
  const openBy = {};
  await Promise.all(cls.map(async c => { openBy[c.id] = new Set((await api.get(`/api/classes/${c.id}/practice`)).groups.filter(g => g.open).map(key)); }));
  const picked = new Set(cls.map(c => c.id)), chosen = new Set();
  const syncChosen = () => { chosen.clear(); const first = [...picked][0]; if (first) groups.forEach(g => { if (openBy[first].has(key(g))) chosen.add(key(g)); }); };
  syncChosen();
  const grades = [...new Set(groups.map(g => String(g.grade || '')).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi', {numeric: true}));
  const body = () => {
    const q = ($('#pq') ? $('#pq').value : '').trim().toLowerCase(), gr = $('#pg') ? $('#pg').value : '';
    return groups.filter(g => (!gr || String(g.grade || '') === gr) && (!q || (g.topic + ' ' + g.subject).toLowerCase().includes(q)));
  };
  const render = () => {
    const curG = $('#pg') ? $('#pg').value : '';
    const list = body(), box0 = $('#pbox', view), keep = box0 ? box0.scrollTop : 0, pageY = window.scrollY;   // giữ vị trí cuộn khi vẽ lại
    view.innerHTML = `<div class="lb-note" style="margin-bottom:12px"><b>Cách hoạt động:</b> (1) chọn lớp, (2) tick chuyên đề trong ngân hàng câu hỏi, (3) bấm <b>Lưu và mở</b>. Học sinh vào <b>Bài của tôi → 🎯 Tự luyện tập</b>, tự chọn chuyên đề, số câu, thời gian; nộp bài là có điểm, đáp án và lời giải ngay. Giáo viên xem kết quả ở bảng học sinh của lớp.</div>
      <div class="grid2" style="grid-template-columns:minmax(220px,300px) 1fr"><div class="card"><h2 style="margin:0 0 8px;font-size:15px">1. Chọn lớp</h2>
        ${cls.map(c => `<label style="display:flex;gap:8px;align-items:center;padding:6px 0;font-size:13px;border-bottom:1px solid var(--line)"><input type="checkbox" data-c="${c.id}" ${picked.has(c.id) ? 'checked' : ''}><span style="flex:1"><b>${esc(c.name)}</b> <small style="color:#667085">${c.students} HS</small></span><span class="pill ${openBy[c.id].size ? 'ok' : ''}" title="Số chuyên đề đang mở">${openBy[c.id].size} đang mở</span></label>`).join('')}</div>
      <div class="card"><div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px"><h2 style="margin:0;font-size:15px">2. Chọn chuyên đề được phép luyện</h2>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="pg" title="Lọc theo khối" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px"><option value="">Tất cả khối</option>${grades.map(x => `<option value="${esc(x)}" ${curG === x ? 'selected' : ''}>Khối ${esc(x)}</option>`).join('')}</select>
        <input id="pq" placeholder="Tìm chuyên đề..." value="${esc($('#pq') ? $('#pq').value : '')}" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;min-width:180px"></div></div>
        ${groups.length ? `<div id="pbox" style="max-height:50vh;overflow:auto"><table class="tbl"><tr><th style="width:30px"><input type="checkbox" id="pall" ${list.length && list.every(g => chosen.has(key(g))) ? 'checked' : ''} title="Chọn / bỏ chọn tất cả"></th><th>Môn · Khối</th><th>Chuyên đề</th><th>Số câu học sinh luyện được</th></tr>
        ${list.map(g => `<tr><td><input type="checkbox" data-g="${esc(key(g))}" ${chosen.has(key(g)) ? 'checked' : ''}></td><td>${esc(g.subject || '—')}${g.grade ? ' · ' + esc(g.grade) : ''}</td><td><b>${esc(g.topic || 'Chưa phân chuyên đề')}</b></td><td>${g.counts.mcq} TN · ${g.counts.tf} Đ/S · ${g.counts.short} TLN</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Không có chuyên đề khớp.</td></tr>'}</table></div>
        <div class="lb-row" style="margin-top:12px"><button class="btn btn-blue" id="psave">Lưu và mở cho ${picked.size} lớp đã chọn</button><span style="font-size:12px;color:#667085"><span id="pn">${chosen.size}</span> chuyên đề được chọn · bỏ tick rồi lưu để đóng lại</span></div>`
        : '<div class="empty">Ngân hàng của bạn chưa có câu nào có đáp án.<br>Vào <a href="teacher-builder.html">AI Copilot</a> bấm <b>📥 Import đề mẫu</b> hoặc import PDF kèm đáp án.</div>'}</div></div>`;
    $$('[data-c]', view).forEach(i => i.onchange = () => { const id = +i.dataset.c; i.checked ? picked.add(id) : picked.delete(id); syncChosen(); render(); });
    // tick từng chuyên đề / tick tất cả: chỉ cập nhật ô đã bấm + bộ đếm, KHÔNG vẽ lại danh sách (vẽ lại làm thanh cuộn nhảy về đầu)
    const all = $('#pall', view), sync = () => {
      $('#pn', view).textContent = chosen.size;
      if (all) all.checked = body().length > 0 && body().every(g => chosen.has(key(g)));
    };
    $$('[data-g]', view).forEach(i => i.onchange = () => { i.checked ? chosen.add(i.dataset.g) : chosen.delete(i.dataset.g); sync(); });
    if (all) all.onchange = () => { body().forEach(g => all.checked ? chosen.add(key(g)) : chosen.delete(key(g))); $$('[data-g]', view).forEach(i => { i.checked = chosen.has(i.dataset.g); }); sync(); };
    const pg = $('#pg', view); if (pg) pg.onchange = () => { const b = $('#pbox', view); if (b) b.scrollTop = 0; render(); const n = $('#pbox', view); if (n) n.scrollTop = 0; };
    const pq = $('#pq', view); if (pq) { pq.oninput = () => { const pos = pq.selectionStart; render(); const n = $('#pq', view); n.focus(); n.setSelectionRange(pos, pos); }; }
    const sv = $('#psave', view); if (sv) sv.onclick = async () => {
      if (!picked.size) return toast('Hãy chọn ít nhất một lớp');
      const open = groups.filter(g => chosen.has(key(g))).map(g => ({subject: g.subject, grade: g.grade, topic: g.topic}));
      try {
        for (const id of picked) { await api.post(`/api/classes/${id}/practice`, {open}); openBy[id] = new Set(chosen); }
        toast(open.length ? `Đã mở ${open.length} chuyên đề cho ${picked.size} lớp` : `Đã đóng luyện tập tự do cho ${picked.size} lớp`); render();
      } catch (e) { fail(e); }
    };
    const box = $('#pbox', view); if (box) box.scrollTop = keep;
    window.scrollTo(0, pageY);
  };
  render();
}
/* ---------- TAB: điểm danh (lịch học từng lớp · điểm danh theo ngày · thống kê tháng để thu học phí) ---------- */
const WD = ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'];
const WD_S = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const vnd = n => Number(n || 0).toLocaleString('vi-VN') + ' VNĐ';
const pts = n => Number(n || 0).toLocaleString('vi-VN');   // điểm thưởng/phạt (1 điểm = 1 đồng), vd 5.000
const dmy = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '';
const isoShift = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const DISC = [['noisy', 'Mất trật tự'], ['phone', 'Dùng điện thoại'], ['snack', 'Ăn quà vặt']];
const att = {sub: 'day', date: null, cls: '', q: '', month: null, scls: ''};
async function drawAttend() {
  view.innerHTML = `<div class="lb-row" style="margin-bottom:12px">${[['day', '✅ Điểm danh'], ['sched', '🗓 Lịch học các lớp'], ['stats', '📊 Thống kê tháng · học phí'], ['rules', '⚙ Phạt đi muộn · Thưởng điểm']].map(([k, l]) => `<button class="btn ${att.sub === k ? 'btn-blue' : 'btn-outline'} sm" data-asub="${k}">${l}</button>`).join('')}</div><div id="apane"><div class="card empty">Đang tải...</div></div>`;
  $$('[data-asub]', view).forEach(b => b.onclick = () => { att.sub = b.dataset.asub; drawAttend(); });
  try { await ({day: attDay, sched: attSched, stats: attStats, rules: attRules})[att.sub]($('#apane')); } catch (e) { fail(e); }
}
async function attDay(pane) {
  const r = await api.get('/api/attendance?' + (att.date ? 'date=' + att.date : ''));
  att.date = r.date;
  if (!r.classes.length) { pane.innerHTML = '<div class="card empty">Bạn chưa có lớp nào. Hãy tạo lớp ở tab “Lớp & học sinh”.</div>'; return; }
  const noSched = r.classes.filter(c => !c.has_schedule);
  const render = () => {
    const q = att.q.trim().toLowerCase();
    const list = r.students.filter(s => (!att.cls || s.class_id === +att.cls) && (!q || (s.name + ' ' + s.username).toLowerCase().includes(q)))
      .sort((a, b) => (b.scheduled - a.scheduled) || a.class_name.localeCompare(b.class_name, 'vi', {numeric: true}) || a.name.localeCompare(b.name, 'vi'));
    const cnt = st => list.filter(s => s.status === st).length, sch = list.filter(s => s.scheduled).length;
    const todayCls = r.classes.filter(c => c.scheduled && (!att.cls || c.id === +att.cls));
    const scope = r.classes.filter(c => (!att.cls || c.id === +att.cls) && (c.scheduled || r.students.some(s => s.class_id === c.id && s.marked)));   // lớp sẽ được chốt
    const isClosed = id => (r.classes.find(c => c.id === id) || {}).closed;
    const allClosed = scope.length > 0 && scope.every(c => c.closed), canClose = r.date <= r.today;
    const closedAt = (scope.find(c => c.closed) || {}).closed_at;
    pane.innerHTML = `<div class="card">
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
        <button class="btn btn-outline sm" id="ad-prev" title="Ngày trước">◀</button>
        <input type="date" id="ad-date" value="${r.date}" style="padding:7px;border:1px solid var(--line);border-radius:8px">
        <button class="btn btn-outline sm" id="ad-next" title="Ngày sau">▶</button>
        ${r.date !== r.today ? '<button class="btn btn-outline sm" id="ad-today">Hôm nay</button>' : ''}
        <h2 style="margin:0 8px;font-size:18px">${r.weekday}, ${dmy(r.date)}${r.date === r.today ? ' <span class="pill ok" style="font-size:11px">hôm nay</span>' : ''}</h2>
        <select id="ad-cls" style="margin-left:auto;padding:7px;border:1px solid var(--line);border-radius:8px"><option value="">Tất cả lớp</option>${r.classes.map(c => `<option value="${c.id}" ${+att.cls === c.id ? 'selected' : ''}>${esc(c.name)}${c.scheduled ? ' · có lịch' : ''}</option>`).join('')}</select>
        <input id="ad-q" placeholder="Tìm học sinh..." value="${esc(att.q)}" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;min-width:160px">
      </div>
      <div style="font-size:13px;margin-bottom:10px">Lớp có lịch hôm nay: ${todayCls.length ? todayCls.map(c => `<b>${esc(c.name)}</b>${c.time ? ` (${esc(c.time)})` : ''}`).join(', ') : '<span style="color:#667085">không có</span>'}
        · <span class="pill ok">${cnt('present')} đi học</span> <span class="pill bad">${cnt('absent')} nghỉ</span> <span class="pill">${sch} có lịch</span></div>
      ${noSched.length ? `<div class="lb-note" style="margin-bottom:10px">Lớp chưa đặt lịch học: ${noSched.map(c => esc(c.name)).join(', ')}. Vào <a href="#" id="ad-go-sched">🗓 Lịch học các lớp</a> để đặt — ngày có lịch, học sinh sẽ tự được tick đi học.</div>` : ''}
      <div class="lb-note" style="margin-bottom:10px;font-size:12px">Học sinh có lịch hôm nay được <b>tự tick đi học</b>. Em nào nghỉ thì tick <b>Nghỉ</b> (ghi lý do nếu cần). Em đi học muộn thì ghi <b>số phút muộn</b> (bị phạt theo quy tắc ở tab “Phạt đi muộn · Thưởng điểm”). Em <b>mất trật tự / dùng điện thoại / ăn quà vặt</b> thì ghi <b>số lần</b> trong buổi vào 3 cột tương ứng (mỗi lần trừ điểm). Em không có lịch nhưng đến học bù thì tick <b>Đi học</b>. Mọi thay đổi được lưu ngay; cuối buổi bấm <b>Chốt điểm danh</b>.</div>
      <div class="lb-row" style="margin-bottom:10px;align-items:center">
        ${allClosed ? `<span class="pill ok">🔒 Đã chốt${closedAt ? ' lúc ' + fmtDate(closedAt) : ''}</span><button class="btn btn-outline sm" id="ad-reopen">↺ Mở lại để sửa</button>`
          : `<button class="btn btn-blue sm" id="ad-close" ${canClose && scope.length ? '' : 'disabled'} title="${canClose ? '' : 'Chưa tới ngày này'}">🔒 Chốt điểm danh${att.cls ? '' : ' (' + scope.length + ' lớp)'}</button>${scope.some(c => c.closed) ? '<span class="pill warn">một số lớp đã chốt</span>' : ''}`}
        ${att.cls && todayCls.length && !isClosed(+att.cls) ? `<button class="btn btn-outline sm" id="ad-off">🚫 Lớp ${esc(r.classes.find(c => c.id === +att.cls).name)} không học hôm nay</button><button class="btn btn-outline sm" id="ad-reset">↺ Trả về theo lịch</button>` : ''}</div>
      ${list.length ? `<div style="max-height:62vh;overflow:auto"><table class="tbl"><tr><th>Họ tên</th><th>Lớp</th><th>Lịch hôm nay</th><th style="text-align:center">Đi học</th><th style="text-align:center">Nghỉ</th><th style="text-align:center">Muộn (phút)</th>${DISC.map(([k, l]) => `<th style="text-align:center" title="Số lần ${l.toLowerCase()} trong buổi học, mỗi lần trừ ${pts(r.discipline_fee)} điểm">${l}<br><small style="font-weight:400;color:#b91c1c">−${pts(r.discipline_fee)}/lần</small></th>`).join('')}<th>Ghi chú / lý do nghỉ</th></tr>
        ${list.map(s => { const lock = isClosed(s.class_id) ? 'disabled' : ''; return `<tr data-s="${s.id}" style="${s.status === 'absent' ? 'background:#fef2f2' : s.status === 'present' ? '' : 'color:#98a2b3'}"><td><b>${esc(s.name)}</b><br><small style="color:#667085">${esc(s.username)}</small></td><td>${esc(s.class_name)}</td>
          <td>${s.scheduled ? `<span class="pill ok">Có lịch</span>${s.time ? ' <small>' + esc(s.time) + '</small>' : ''}` : '<span style="color:#98a2b3">Không có lịch</span>'}${s.marked ? ' <small title="Giáo viên đã điểm danh" style="color:#2a2b86">✎</small>' : ''}</td>
          <td style="text-align:center"><input type="checkbox" data-st="present" ${s.status === 'present' ? 'checked' : ''} ${lock} style="width:20px;height:20px"></td>
          <td style="text-align:center"><input type="checkbox" data-st="absent" ${s.status === 'absent' ? 'checked' : ''} ${lock} style="width:20px;height:20px;accent-color:#dc2626"></td>
          <td style="text-align:center"><input type="number" data-late min="0" max="600" step="1" value="${s.late_min || ''}" placeholder="0" ${s.status === 'present' && !lock ? '' : 'disabled'} title="Số phút đi muộn của buổi này" style="width:64px;padding:5px;border:1px solid ${s.late_min ? '#f59e0b' : 'var(--line)'};border-radius:6px;text-align:center"></td>
          ${DISC.map(([k, l]) => `<td style="text-align:center"><input type="number" data-disc="${k}" min="0" max="99" step="1" value="${s[k] || ''}" placeholder="0" ${s.status === 'present' && !lock ? '' : 'disabled'} title="Số lần ${l.toLowerCase()} trong buổi học này" style="width:56px;padding:5px;border:1px solid ${s[k] ? '#dc2626' : 'var(--line)'};border-radius:6px;text-align:center"></td>`).join('')}
          <td><input data-note maxlength="200" value="${esc(s.note)}" ${lock} placeholder="${s.status === 'absent' ? 'Lý do nghỉ (ốm, việc gia đình...)' : ''}" style="width:100%;min-width:140px;padding:5px 8px;border:1px solid var(--line);border-radius:6px"></td></tr>`; }).join('')}</table></div>`
        : '<div class="empty">Không có học sinh nào khớp.</div>'}</div>`;
    const go = d => { att.date = d; attDay(pane).catch(fail); };
    $('#ad-prev', pane).onclick = () => go(isoShift(r.date, -1));
    $('#ad-next', pane).onclick = () => go(isoShift(r.date, 1));
    $('#ad-date', pane).onchange = e => e.target.value && go(e.target.value);
    const td = $('#ad-today', pane); if (td) td.onclick = () => go(r.today);
    $('#ad-cls', pane).onchange = e => { att.cls = e.target.value; render(); };
    const qi = $('#ad-q', pane); qi.oninput = () => { att.q = qi.value; const p = qi.selectionStart; render(); const n = $('#ad-q', pane); n.focus(); n.setSelectionRange(p, p); };
    const gs = $('#ad-go-sched', pane); if (gs) gs.onclick = e => { e.preventDefault(); att.sub = 'sched'; drawAttend(); };
    const save = async (items, msg) => {
      try { await api.post('/api/attendance', {date: r.date, items}); toast(msg || 'Đã lưu điểm danh'); attDay(pane).catch(fail); } catch (e) { fail(e); render(); }
    };
    $$('[data-st]', pane).forEach(cb => cb.onchange = () => {
      const s = r.students.find(x => x.id === +cb.closest('tr').dataset.s), note = $('[data-note]', cb.closest('tr')).value;
      // bỏ tick "Nghỉ" → trả về theo lịch; bỏ tick "Đi học" ở ngày có lịch → buổi này em không học (không tính tiền)
      const st = cb.checked ? cb.dataset.st : (cb.dataset.st === 'present' && s.scheduled ? 'none' : 'auto');
      save([{student_id: s.id, status: st, note}], cb.checked ? (st === 'absent' ? `Đã ghi nhận ${s.name} nghỉ` : `Đã ghi nhận ${s.name} đi học`) : `Đã bỏ đánh dấu ${s.name}`);
    });
    $$('[data-note]', pane).forEach(inp => inp.onchange = () => {
      const s = r.students.find(x => x.id === +inp.closest('tr').dataset.s);
      save([{student_id: s.id, status: s.status, note: inp.value}], 'Đã lưu ghi chú');
    });
    $$('[data-late]', pane).forEach(inp => inp.onchange = () => {
      const s = r.students.find(x => x.id === +inp.closest('tr').dataset.s), v = Math.max(0, Math.min(600, Math.floor(+inp.value || 0)));
      save([{student_id: s.id, status: 'present', note: $('[data-note]', inp.closest('tr')).value, late_min: v}], v ? `Đã ghi ${s.name} đi muộn ${v} phút` : `Đã bỏ số phút muộn của ${s.name}`);
    });
    $$('[data-disc]', pane).forEach(inp => inp.onchange = () => {   // số lần mất trật tự / dùng điện thoại / ăn quà vặt: mỗi lần trừ điểm theo quy tắc
      const tr = inp.closest('tr'), s = r.students.find(x => x.id === +tr.dataset.s), body = {student_id: s.id, status: 'present', note: $('[data-note]', tr).value};
      $$('[data-disc]', tr).forEach(i => { body[i.dataset.disc] = Math.max(0, Math.min(99, Math.floor(+i.value || 0))); });
      const n = body.noisy + body.phone + body.snack;
      save([body], n ? `Đã ghi ${s.name}: ${n} lần vi phạm (−${pts(n * r.discipline_fee)} điểm)` : `Đã bỏ ghi vi phạm của ${s.name}`);
    });
    const cl = $('#ad-close', pane); if (cl) cl.onclick = async () => {
      if (!confirm(`Chốt điểm danh ngày ${dmy(r.date)} cho: ${scope.map(c => c.name).join(', ')}?\n\nHọc sinh có lịch mà chưa đánh dấu sẽ được ghi cố định là đi học. Sau khi chốt không sửa được (bấm “Mở lại để sửa” nếu cần).`)) return;
      try { for (const c of scope) await api.post('/api/attendance/close', {date: r.date, class_id: c.id}); toast('🔒 Đã chốt điểm danh'); attDay(pane).catch(fail); } catch (e) { fail(e); }
    };
    const ro = $('#ad-reopen', pane); if (ro) ro.onclick = async () => {
      if (!confirm('Mở lại điểm danh ngày này để sửa?')) return;
      try { for (const c of scope.filter(x => x.closed)) await api.post('/api/attendance/close', {date: r.date, class_id: c.id, closed: false}); toast('Đã mở lại điểm danh'); attDay(pane).catch(fail); } catch (e) { fail(e); }
    };
    const off = $('#ad-off', pane); if (off) off.onclick = () => {
      const ids = r.students.filter(s => s.class_id === +att.cls && s.scheduled);
      if (confirm(`Đánh dấu lớp không học ngày ${dmy(r.date)}? Buổi này sẽ không tính cho ${ids.length} học sinh.`)) save(ids.map(s => ({student_id: s.id, status: 'none', note: 'Lớp nghỉ'})), 'Đã đánh dấu lớp không học');
    };
    const rs = $('#ad-reset', pane); if (rs) rs.onclick = () => {
      const ids = r.students.filter(s => s.class_id === +att.cls);
      if (confirm('Xóa mọi đánh dấu của lớp trong ngày này và trả về theo lịch học?')) save(ids.map(s => ({student_id: s.id, status: 'auto'})), 'Đã trả về theo lịch');
    };
  };
  render();
}
async function attSched(pane) {
  const cls = (await api.get('/api/classes')).classes;
  if (!cls.length) { pane.innerHTML = '<div class="card empty">Bạn chưa có lớp nào.</div>'; return; }
  const all = await Promise.all(cls.map(c => api.get(`/api/classes/${c.id}/schedule`)));
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  pane.innerHTML = `<div class="lb-note" style="margin-bottom:12px">Tick các thứ lớp có buổi học, ghi giờ học (không bắt buộc) và học phí mỗi buổi. <b>Ngày áp dụng</b>: lịch mới tính từ ngày này; các ngày trước vẫn theo lịch cũ nên thống kê các tháng đã qua không bị thay đổi.</div>
    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(min(330px,100%),1fr));gap:12px">${cls.map((c, i) => { const s = all[i]; return `<div class="card" data-sc="${c.id}">
      <h2 style="margin:0 0 4px;font-size:16px">Lớp ${esc(c.name)} <small style="color:#667085;font-weight:400">· ${c.students} HS</small></h2>
      <div style="font-size:12px;color:${s.has ? '#166534' : '#b45309'};margin-bottom:8px">${s.has ? `Đang áp dụng${s.from ? ' từ ' + dmy(s.from) : ''}: ${Object.keys(s.days).map(k => WD_S[k]).join(', ') || 'không có buổi'} · ${vnd(s.fee)}/buổi` : '⚠ Chưa có lịch học'}</div>
      ${WD.map((w, k) => `<label style="display:flex;gap:8px;align-items:center;font-size:13px;padding:3px 0"><input type="checkbox" data-wd="${k}" ${k in s.days ? 'checked' : ''}><span style="width:70px">${w}</span><input data-tm="${k}" maxlength="40" placeholder="giờ học, vd 18:00–19:30" value="${esc(s.days[k] || '')}" style="flex:1;padding:5px 8px;border:1px solid var(--line);border-radius:6px"></label>`).join('')}
      <label style="font-size:12px;color:#475467;display:block;margin-top:8px">Học phí mỗi buổi (VNĐ)<input type="number" min="0" step="1000" data-fee value="${s.fee || 0}" style="display:block;width:100%;padding:7px;border:1px solid var(--line);border-radius:8px;margin-top:3px"></label>
      <label style="font-size:12px;color:#475467;display:block;margin-top:8px">Áp dụng từ ngày<input type="date" data-from value="${s.has ? today : today.slice(0, 8) + '01'}" style="display:block;padding:7px;border:1px solid var(--line);border-radius:8px;margin-top:3px"></label>
      <div class="lb-row" style="margin-top:10px"><button class="btn btn-blue sm" data-save>Lưu lịch học</button></div>
      ${s.history.length > 1 ? `<details style="margin-top:8px;font-size:11px;color:#667085"><summary>Lịch các giai đoạn trước</summary>${s.history.map(h => `<div>Từ ${dmy(h.from)}: ${Object.keys(h.days).map(k => WD_S[k]).join(', ') || 'không có buổi'} · ${vnd(h.fee)}/buổi</div>`).join('')}</details>` : ''}
    </div>`; }).join('')}</div>`;
  $$('[data-sc]', pane).forEach(card => {
    $$('[data-tm]', card).forEach(t => t.oninput = () => { if (t.value.trim()) $(`[data-wd="${t.dataset.tm}"]`, card).checked = true; });
    $('[data-save]', card).onclick = async () => {
      const days = {}; $$('[data-wd]:checked', card).forEach(cb => { days[cb.dataset.wd] = $(`[data-tm="${cb.dataset.wd}"]`, card).value.trim(); });
      const fee = Math.floor(+$('[data-fee]', card).value || 0);
      if (fee < 0) return toast('Học phí không hợp lệ');
      try { await api.post(`/api/classes/${card.dataset.sc}/schedule`, {days, fee, from: $('[data-from]', card).value}); toast('Đã lưu lịch học'); attSched(pane).catch(fail); } catch (e) { fail(e); }
    };
  });
}
/* Quy tắc phạt đi muộn + thưởng điểm: đặt theo tháng (áp dụng từ tháng đặt trở đi), mỗi học sinh có thể có mức điểm được thưởng riêng */
async function attRules(pane) {
  const now = new Date(Date.now() + 7 * 3600e3), months = [];
  for (let i = -1; i < 12; i++) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); months.push(d.toISOString().slice(0, 7)); }
  if (!att.rmonth) att.rmonth = months[1];
  const r = await api.get('/api/att-rules?month=' + att.rmonth), ru = r.rules, mlabel = x => x.slice(5) + '/' + x.slice(0, 4);
  const fld = 'padding:8px;border:1px solid var(--line);border-radius:8px;width:120px;margin:0 6px';
  pane.innerHTML = `<div class="card"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">
      <h2 style="margin:0;font-size:18px">⚙ Phạt đi muộn · Thưởng điểm</h2>
      <select id="ar-m" style="margin-left:auto;padding:7px;border:1px solid var(--line);border-radius:8px">${months.map(x => `<option value="${x}" ${x === r.month ? 'selected' : ''}>Tháng ${mlabel(x)}</option>`).join('')}</select></div>
    <div class="lb-note" style="margin-bottom:12px">Quy tắc đặt cho một tháng sẽ <b>áp dụng từ tháng đó trở đi</b> cho tới khi bạn đặt lại ở tháng sau — nên mỗi tháng đều đổi được mà các tháng cũ vẫn giữ nguyên số liệu.
      ${ru.from ? `Tháng ${mlabel(r.month)} đang theo quy tắc đặt từ tháng <b>${mlabel(ru.from)}</b>.` : 'Chưa đặt quy tắc nào — đang dùng mặc định.'}</div>
    <div style="display:flex;flex-direction:column;gap:12px;font-size:14px">
      <div>⏰ <b>Phạt đi muộn:</b> mỗi phút muộn trừ <input type="number" id="ar-fee" min="0" max="1000000" step="100" value="${ru.late_fee}" style="${fld}"> điểm (mặc định ${pts(r.default.late_fee)} điểm = 1.000đ/phút)</div>
      <div>🏆 <b>Thưởng bài kiểm tra:</b> điểm từ <input type="number" id="ar-min" min="0" max="10" step="0.25" value="${ru.reward_min}" style="${fld};width:90px"> /10 trở lên được cộng <input type="number" id="ar-amt" min="0" max="100000000" step="500" value="${ru.reward_amount}" style="${fld}"> điểm cho <b>mỗi bài</b> (cộng dồn qua các bài; mặc định ≥ ${r.default.reward_min} → +${pts(r.default.reward_amount)})</div>
      <div>🚫 <b>Vi phạm trong buổi học</b> (mất trật tự, dùng điện thoại, ăn quà vặt): mỗi lần trừ <input type="number" id="ar-disc" min="0" max="100000000" step="500" value="${ru.discipline_fee}" style="${fld}"> điểm (mặc định ${pts(r.default.discipline_fee)}; giáo viên ghi số lần ở tab Điểm danh)</div>
      <div>⛔ <b>Phạt không làm bài:</b> mỗi bài được giao có hạn nộp mà quá hạn vẫn chưa nộp trừ <input type="number" id="ar-miss" min="0" max="100000000" step="500" value="${ru.missed_penalty}" style="${fld}"> điểm (mặc định ${pts(r.default.missed_penalty)}; chỉ tính bài có hạn nộp, trừ vào tháng của hạn nộp; gia hạn thì hết bị trừ)</div>
      <div><button class="btn btn-blue" id="ar-save">Lưu quy tắc từ tháng ${mlabel(r.month)}</button></div></div>
    <h3 style="margin:20px 0 6px;font-size:15px">Mức điểm được thưởng của từng học sinh</h3>
    <p style="font-size:12px;color:#667085;margin:0 0 8px">Để trống = dùng mức chung (${String(ru.reward_min).replace('.', ',')}). Nhập mức riêng nếu em cần ngưỡng cao hơn hoặc thấp hơn; áp dụng từ tháng ${mlabel(r.month)} trở đi. Lưu ngay khi đổi.</p>
    ${r.students.length ? `<div style="max-height:50vh;overflow:auto"><table class="tbl"><tr><th>Học sinh</th><th>Lớp</th><th>Mức điểm được thưởng (/10)</th><th></th></tr>
      ${r.students.map(s => `<tr data-s="${s.id}"><td><b>${esc(s.name)}</b></td><td>${esc(s.class_name)}</td><td><input type="number" data-sm min="0" max="10" step="0.25" value="${s.custom ? s.reward_min : ''}" placeholder="${String(ru.reward_min).replace('.', ',')} (chung)" style="width:150px;padding:6px;border:1px solid ${s.custom ? '#2a2b86' : 'var(--line)'};border-radius:6px"></td>
        <td>${s.custom ? '<a href="#" data-sr>Đặt lại mức chung</a>' : ''}</td></tr>`).join('')}</table></div>` : '<div class="empty">Chưa có học sinh.</div>'}</div>`;
  $('#ar-m', pane).onchange = e => { att.rmonth = e.target.value; attRules(pane).catch(fail); };
  $('#ar-save', pane).onclick = async () => {
    const body = {month: r.month, late_fee: Math.max(0, Math.floor(+$('#ar-fee', pane).value || 0)), reward_min: +$('#ar-min', pane).value, reward_amount: Math.max(0, Math.floor(+$('#ar-amt', pane).value || 0)), missed_penalty: Math.max(0, Math.floor(+$('#ar-miss', pane).value || 0)), discipline_fee: Math.max(0, Math.floor(+$('#ar-disc', pane).value || 0))};
    if (!(body.reward_min >= 0 && body.reward_min <= 10)) return toast('Mức điểm được thưởng phải từ 0 đến 10');
    try { await api.post('/api/att-rules', body); toast(`Đã lưu quy tắc từ tháng ${mlabel(r.month)}`); attRules(pane).catch(fail); } catch (e) { fail(e); }
  };
  const setStu = async (sid, v) => { try { await api.post('/api/att-rules/student', {student_id: sid, month: r.month, reward_min: v}); toast('Đã lưu mức điểm thưởng'); attRules(pane).catch(fail); } catch (e) { fail(e); } };
  $$('[data-sm]', pane).forEach(i => i.onchange = () => { const v = i.value === '' ? null : +i.value; if (v !== null && !(v >= 0 && v <= 10)) return toast('Mức điểm phải từ 0 đến 10'); setStu(+i.closest('tr').dataset.s, v); });
  $$('[data-sr]', pane).forEach(a => a.onclick = e => { e.preventDefault(); setStu(+a.closest('tr').dataset.s, null); });
}
async function attStats(pane) {
  const now = new Date(Date.now() + 7 * 3600e3), months = [];
  for (let i = 0; i < 12; i++) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); months.push(d.toISOString().slice(0, 7)); }
  if (!att.month) att.month = months[0];
  const r = await api.get(`/api/attendance/stats?month=${att.month}${att.scls ? '&class_id=' + att.scls : ''}`);
  const [y, m] = r.month.split('-').map(Number);
  const dayHead = [...Array(r.days)].map((_, i) => { const wd = (r.first_weekday + i) % 7; return `<th style="padding:4px 2px;text-align:center;font-size:10px;min-width:22px;${wd >= 5 ? 'color:#b45309' : ''}">${i + 1}<br><span style="font-weight:400">${WD_S[wd]}</span></th>`; }).join('');
  const CELL = {P: ['✓', '#dcfce7', '#166534', 'Đi học (đã điểm danh)'], p: ['✓', '#f0fdf4', '#16a34a', 'Đi học (theo lịch)'], A: ['✗', '#fee2e2', '#b91c1c', 'Nghỉ'], x: ['–', '#f1f5f9', '#64748b', 'Có lịch nhưng không học'], '.': ['', '', '', ''], ' ': ['', 'rgba(148,163,184,.08)', '', 'Chưa tới']};
  const mCur = `${String(m).padStart(2, '0')}/${y}`, mPrev = `${r.prev_month.slice(5)}/${r.prev_month.slice(0, 4)}`;
  const payCell = (s, k) => { const at = k === 'cur' ? s.paid : s.paid_prev; return `<td class="pay-c${at ? ' on' : ''}"><label title="${at ? 'Đánh dấu đã đóng lúc ' + fmtDate(at) : 'Bấm để đánh dấu đã đóng tháng ' + (k === 'cur' ? mCur : mPrev)}"><input type="checkbox" data-pay="${k}" data-sid="${s.id}" ${at ? 'checked' : ''}></label></td>`; };
  const paySum = () => { const n = r.students.filter(s => s.paid).length, owe = r.students.filter(s => !s.paid).reduce((a, s) => a + s.amount, 0), np = r.students.filter(s => s.paid_prev).length;
    return `💰 Tháng ${mCur}: <b>${n}/${r.students.length}</b> học sinh đã đóng${owe ? ` · còn chưa đóng <b style="color:#b91c1c">${vnd(owe)}</b>` : ''} · tháng ${mPrev}: <b>${np}/${r.students.length}</b> đã đóng`; };
  const cell = (ch, i, s) => { const [t, bg, fg, tip] = CELL[ch] || CELL['.']; const ed = ch !== ' '; return `<td ${ed ? `class="att-ed" data-sid="${s.id}" data-day="${i + 1}" title="${tip ? tip + ' · ' : ''}Bấm để sửa"` : `title="${tip}"`} style="padding:3px 2px;text-align:center;font-size:11px;font-weight:700;background:${bg};color:${fg};border:1px solid #f1f5f9">${t}</td>`; };
  pane.innerHTML = `<div class="card"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
      <h2 style="margin:0;font-size:18px">📊 Thống kê đi học tháng ${String(m).padStart(2, '0')}/${y}</h2>
      <select id="as-m" style="margin-left:auto;padding:7px;border:1px solid var(--line);border-radius:8px">${months.map(x => `<option value="${x}" ${x === r.month ? 'selected' : ''}>Tháng ${x.slice(5)}/${x.slice(0, 4)}</option>`).join('')}</select>
      <select id="as-c" style="padding:7px;border:1px solid var(--line);border-radius:8px"><option value="">Tất cả lớp</option>${r.classes.map(c => `<option value="${c.id}" ${+att.scls === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <button class="btn btn-outline sm" id="as-csv">⬇ Tải CSV</button><button class="btn btn-outline sm" id="as-print">🖨 In bảng học phí</button></div>
    <p style="font-size:12px;color:#667085;margin:0 0 8px">Tính đến hết ngày ${dmy(r.today < r.month + '-' + String(r.days).padStart(2, '0') ? r.today : r.month + '-' + String(r.days).padStart(2, '0'))}. Thành tiền = số buổi đi học × học phí mỗi buổi của lớp (theo lịch đang áp dụng ngày đó). ${r.students.length} học sinh · tổng <b style="color:#2a2b86">${vnd(r.total)}</b> · phạt muộn <b style="color:#b91c1c">−${pts(r.total_late_fine)}</b> · phạt vi phạm <b style="color:#b91c1c">−${pts(r.total_disc_fine)}</b> · phạt không làm bài <b style="color:#b91c1c">−${pts(r.total_missed_fine)}</b> · thưởng <b style="color:#166534">+${pts(r.total_reward)}</b> điểm. Điểm ròng = thưởng bài kiểm tra + thưởng luyện tập − phạt đi muộn − phạt vi phạm trong buổi − phạt bài quá hạn không làm (quy tắc đặt ở tab “Phạt đi muộn · Thưởng điểm”).</p>
    ${r.students.length ? `<div class="pay-sum" id="pay-sum">${paySum()}</div>` : ''}
    <div class="lb-note" style="margin:0 0 8px">✏️ Tick cột <b>Đã đóng</b> khi học sinh đóng học phí. <b>Bấm vào ô của một ngày</b> để sửa: Đi học, Nghỉ hoặc Không học. Học sinh <b>vào lớp giữa tháng</b>: bấm vào ngày cuối cùng em chưa học rồi chọn <b>“Chưa vào học từ đầu tháng đến ngày này”</b>, các buổi trước đó sẽ không bị tính tiền.</div>
    <div style="font-size:11px;color:#475467;margin-bottom:8px;display:flex;gap:12px;flex-wrap:wrap">${['P', 'p', 'A', 'x'].map(k => `<span><span style="display:inline-block;width:18px;text-align:center;background:${CELL[k][1]};color:${CELL[k][2]};font-weight:700;border-radius:3px">${CELL[k][0]}</span> ${CELL[k][3]}</span>`).join('')}</div>
    ${r.students.length ? `<div style="max-height:64vh;overflow:auto"><table class="tbl" style="font-size:12px"><tr><th style="position:sticky;left:0;background:#fff;z-index:1">Học sinh</th><th>Lớp</th><th class="pay-h" title="Đã đóng học phí tháng ${mPrev}">Đã đóng<br>T${mPrev}</th><th class="pay-h" title="Đã đóng học phí tháng ${mCur}">Đã đóng<br>T${mCur}</th>${dayHead}<th style="text-align:center">Có lịch</th><th style="text-align:center">Đi học</th><th style="text-align:center">Nghỉ</th><th style="text-align:right">Thành tiền</th><th style="text-align:center" title="Tổng số phút đi muộn trong tháng">Phút muộn</th><th style="text-align:right">Phạt muộn</th><th style="text-align:center" title="Số lần mất trật tự · dùng điện thoại · ăn quà vặt trong tháng">Vi phạm (lần)</th><th style="text-align:right">Phạt vi phạm</th><th style="text-align:right" title="Bài được giao đã quá hạn nộp mà chưa nộp">Phạt không làm bài</th><th style="text-align:right">Thưởng bài KT</th><th style="text-align:right">Thưởng luyện tập</th><th style="text-align:right" title="Thưởng bài kiểm tra + thưởng luyện tập − phạt đi muộn − phạt không làm bài">Điểm ròng</th></tr>
      ${r.students.map(s => `<tr><td style="position:sticky;left:0;background:#fff;white-space:nowrap" ${s.notes.length ? `title="${esc(s.notes.join('\n'))}"` : ''}><b>${esc(s.name)}</b>${s.notes.length ? ' <small style="color:#b91c1c">ⓘ</small>' : ''}</td><td>${esc(s.class_name)}</td>${payCell(s, 'prev')}${payCell(s, 'cur')}${[...s.marks].map((ch, i) => cell(ch, i, s)).join('')}
        <td style="text-align:center">${s.planned}</td><td style="text-align:center"><b style="color:#166534">${s.present}</b></td><td style="text-align:center">${s.absent ? `<b style="color:#b91c1c">${s.absent}</b>` : 0}</td><td style="text-align:right;white-space:nowrap"><b>${vnd(s.amount)}</b></td>
        <td style="text-align:center">${s.late_min ? `<b style="color:#b45309">${s.late_min}</b>` : 0}</td><td style="text-align:right;color:#b91c1c;white-space:nowrap">${s.late_fine ? '−' + pts(s.late_fine) : 0}</td>
        <td style="text-align:center;white-space:nowrap" ${s.disc_times ? `title="${DISC.map(([k, l]) => l + ': ' + s.disc[k]).join(' · ')}"` : ''}>${s.disc_times ? `<b style="color:#b91c1c">${s.disc_times}</b> <small style="color:#667085">(${DISC.map(([k]) => s.disc[k]).join('·')})</small>` : 0}</td><td style="text-align:right;color:#b91c1c;white-space:nowrap">${s.disc_fine ? '−' + pts(s.disc_fine) : 0}</td>
        <td style="text-align:right;color:#b91c1c;white-space:nowrap" ${s.missed.length ? `title="${esc(s.missed.map(t => t.title).join('\n'))}"` : ''}>${s.missed_fine ? '−' + pts(s.missed_fine) + (s.missed.length > 1 ? ` <small>(${s.missed.length} bài)</small>` : '') : 0}</td>
        <td style="text-align:right;color:#166534;white-space:nowrap" ${s.tests.length ? `title="${esc(s.tests.map(t => t.title + ': ' + String(t.score10).replace('.', ',') + ' điểm → +' + t.amount).join('\n'))}"` : ''}>${s.test_reward ? '+' + pts(s.test_reward) + (s.tests.length > 1 ? ` <small>(${s.tests.length} bài)</small>` : '') : 0}</td>
        <td style="text-align:right;color:#166534">${s.practice_bonus ? '+' + pts(s.practice_bonus) : 0}</td>
        <td style="text-align:right;white-space:nowrap"><b style="color:${s.net_points < 0 ? '#b91c1c' : '#2a2b86'}">${s.net_points > 0 ? '+' : s.net_points < 0 ? '−' : ''}${pts(Math.abs(s.net_points))}</b></td></tr>`).join('')}</table></div>`
      : '<div class="empty">Chưa có học sinh.</div>'}</div>`;
  // sửa điểm danh ngay trên bảng: bấm ô → chọn trạng thái; ngày đã chốt thì hỏi mở lại, sửa xong chốt lại như cũ
  const iso = d => `${r.month}-${String(d).padStart(2, '0')}`;
  const setDays = async (s, days, status) => {
    for (const d of days) {
      const body = {date: iso(d), items: [{student_id: s.id, status}]};
      try { await api.post('/api/attendance', body); }
      catch (e) {
        if (e.status !== 409 && !/đã chốt/.test(e.message)) throw e;
        if (!setDays.reopen && !confirm(`Ngày ${dmy(iso(d))} đã chốt điểm danh cho lớp ${s.class_name}. Mở lại để sửa rồi chốt lại như cũ?`)) throw new Error('Đã hủy');
        setDays.reopen = true;
        await api.post('/api/attendance/close', {date: iso(d), class_id: s.class_id, closed: false});
        await api.post('/api/attendance', body);
        await api.post('/api/attendance/close', {date: iso(d), class_id: s.class_id, closed: true});
      }
    }
  };
  const menu = (td, s, day) => {
    document.querySelectorAll('.att-menu').forEach(x => x.remove());
    const ch = s.marks[day - 1], earlier = [...s.marks.slice(0, day)].map((c, i) => [c, i + 1]).filter(([c]) => c === 'p' || c === 'P' || c === 'A').map(([, d]) => d);
    const box = document.createElement('div'); box.className = 'att-menu';
    box.innerHTML = `<b>${esc(s.name)} · ${dmy(iso(day))}</b>
      <button data-st="present">✓ Đi học</button><button data-st="absent">✗ Nghỉ</button><button data-st="none">– Không học (không tính tiền)</button>
      ${earlier.length ? `<button data-st="join">⏮ Chưa vào học từ đầu tháng đến ngày này (${earlier.length} buổi → không tính)</button>` : ''}
      ${ch === 'P' || ch === 'A' || ch === 'x' ? '<button data-st="auto">↺ Bỏ đánh dấu (theo lịch lớp)</button>' : ''}
      <button data-st="close" class="att-menu-x">Đóng</button>`;
    document.body.appendChild(box);
    const rc = td.getBoundingClientRect(), z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
    box.style.left = Math.max(8, Math.min(rc.left / z, innerWidth / z - box.offsetWidth - 8)) + 'px';
    const h = box.offsetHeight, below = rc.bottom / z + 4, above = rc.top / z - h - 4;   // dưới ô; không đủ chỗ thì lên trên ô để không che hàng đang sửa
    box.style.top = Math.max(8, below + h <= innerHeight / z - 8 ? below : above >= 8 ? above : innerHeight / z - h - 8) + 'px';
    box.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      const st = b.dataset.st; box.remove(); if (st === 'close') return;
      setDays.reopen = false;
      try {
        if (st === 'join') await setDays(s, earlier, 'none'); else await setDays(s, [day], st);
        toast(st === 'join' ? `Đã bỏ ${earlier.length} buổi trước khi ${s.name} vào học` : 'Đã lưu điểm danh');
        const sc = pane.querySelector('[style*="max-height:64vh"]'), top = sc ? sc.scrollTop : 0, left = sc ? sc.scrollLeft : 0;
        await attStats(pane);
        const sc2 = pane.querySelector('[style*="max-height:64vh"]'); if (sc2) { sc2.scrollTop = top; sc2.scrollLeft = left; }
      } catch (er) { if (er.message !== 'Đã hủy') fail(er); }
    };
    setTimeout(() => document.addEventListener('click', function off(e) { if (!box.contains(e.target)) { box.remove(); document.removeEventListener('click', off, true); } }, true), 0);
  };
  $$('[data-pay]', pane).forEach(cb => cb.onchange = async () => {
    const s = r.students.find(x => x.id === +cb.dataset.sid), cur = cb.dataset.pay === 'cur'; if (!s) return;
    cb.disabled = true;
    try {
      const res = await api.post('/api/tuition/paid', {student_id: s.id, month: cur ? r.month : r.prev_month, paid: cb.checked});
      s[cur ? 'paid' : 'paid_prev'] = res.paid;
      const td = cb.closest('td'); td.classList.toggle('on', !!res.paid); td.querySelector('label').title = res.paid ? 'Đánh dấu đã đóng lúc ' + fmtDate(res.paid) : 'Bấm để đánh dấu đã đóng';
      const ps = $('#pay-sum', pane); if (ps) ps.innerHTML = paySum();
      toast(res.paid ? `${s.name}: đã đóng học phí tháng ${cur ? mCur : mPrev}` : `${s.name}: bỏ đánh dấu đã đóng tháng ${cur ? mCur : mPrev}`);
    } catch (e) { cb.checked = !cb.checked; fail(e); }
    cb.disabled = false;
  });
  $$('.att-ed', pane).forEach(td => td.onclick = () => { const s = r.students.find(x => x.id === +td.dataset.sid); if (s) menu(td, s, +td.dataset.day); });
  $('#as-m', pane).onchange = e => { att.month = e.target.value; attStats(pane).catch(fail); };
  $('#as-c', pane).onchange = e => { att.scls = e.target.value; attStats(pane).catch(fail); };
  const fee = s => (r.classes.find(c => c.id === s.class_id) || {}).fee || 0;
  $('#as-csv', pane).onclick = () => download(`diem-danh-${r.month}.csv`, ['Họ tên', 'Tên đăng nhập', 'Lớp', ...[...Array(r.days)].map((_, i) => String(i + 1)), 'Buổi có lịch', 'Buổi đi học', 'Buổi nghỉ', 'Thành tiền (VNĐ)', `Đã đóng T${mPrev}`, `Đã đóng T${mCur}`, 'Phút muộn', 'Phạt muộn', 'Mất trật tự (lần)', 'Dùng điện thoại (lần)', 'Ăn quà vặt (lần)', 'Phạt vi phạm', 'Phạt không làm bài', 'Thưởng bài KT', 'Thưởng luyện tập', 'Điểm ròng', 'Ghi chú nghỉ'].join(',') + '\n'
    + r.students.map(s => [s.name, s.username, s.class_name, ...[...s.marks].map(ch => ({P: 'x', p: 'x', A: 'N', x: '-'})[ch] || ''), s.planned, s.present, s.absent, s.amount, s.paid_prev ? 'x' : '', s.paid ? 'x' : '', s.late_min, s.late_fine, s.disc.noisy, s.disc.phone, s.disc.snack, s.disc_fine, s.missed_fine, s.test_reward, s.practice_bonus, s.net_points, s.notes.join('; ')].map(csvCell).join(',')).join('\n'));
  $('#as-print', pane).onclick = () => {
    const w = window.open('', '_blank'); if (!w) return toast('Trình duyệt đang chặn cửa sổ in — hãy cho phép pop-up');
    w.document.write(`<html><head><meta charset="utf-8"><title>Học phí tháng ${r.month.slice(5)}/${r.month.slice(0, 4)}</title><style>body{font-family:Arial,sans-serif;font-size:13px;padding:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:5px 8px}th{background:#eee}td.n{text-align:right}</style></head><body>
      <h2>Bảng học phí tháng ${r.month.slice(5)}/${r.month.slice(0, 4)}${att.scls ? ' · lớp ' + esc(r.classes.find(c => c.id === +att.scls).name) : ''}</h2>
      <table><tr><th>STT</th><th>Họ tên</th><th>Lớp</th><th>Số buổi đi học</th><th>Số buổi nghỉ</th><th>Học phí/buổi</th><th>Thành tiền</th><th>Đã đóng</th><th>Ký nhận</th></tr>
      ${r.students.map((s, i) => `<tr><td>${i + 1}</td><td>${esc(s.name)}</td><td>${esc(s.class_name)}</td><td class="n">${s.present}</td><td class="n">${s.absent}</td><td class="n">${vnd(fee(s))}</td><td class="n"><b>${vnd(s.amount)}</b></td><td style="text-align:center">${s.paid ? '✓ ' + fmtDate(s.paid).split(' ')[0] : ''}</td><td style="width:90px"></td></tr>`).join('')}
      <tr><th colspan="6" style="text-align:right">Tổng cộng</th><th class="n">${vnd(r.total)}</th><th>${r.students.filter(s => s.paid).length}/${r.students.length}</th><th></th></tr></table></body></html>`);
    w.document.close(); w.focus(); w.print();
  };
}
/* ---------- TAB: điểm cộng tự luyện tập (cộng dồn theo tháng, sang tháng mới tự về 0) ---------- */
const fmtMonth = m => m ? m.slice(5) + '/' + m.slice(0, 4) : '';
const BONUS_VN = {mcq: 'Trắc nghiệm', tf: 'Đúng/Sai', short: 'Trả lời ngắn'};
let bonusClass = null, bonusMonth = null;
async function drawBonus() {
  let cls = [];
  try { cls = (await api.get('/api/classes')).classes; } catch (e) { return fail(e); }
  if (!cls.length) { view.innerHTML = '<div class="card empty">Bạn chưa có lớp nào.<br>Hãy vào tab “Lớp & học sinh” tạo lớp trước.</div>'; return; }
  if (!cls.find(c => c.id === bonusClass)) bonusClass = (cls.find(c => c.id === curClass) || cls[0]).id;
  let r;
  try { r = await api.get(`/api/classes/${bonusClass}/bonus` + (bonusMonth ? '?month=' + bonusMonth : '')); } catch (e) { return fail(e); }
  bonusMonth = r.month;
  const cur = r.month === r.current, top = r.students.filter(s => s.points > 0).length;
  const cfgIn = t => `<label style="font-size:11px;color:#475467">${BONUS_VN[t]}<span style="display:flex;align-items:center;gap:4px;margin-top:3px"><input type="number" min="0" max="10000" step="1" value="${r.config[t]}" data-bc="${t}" style="width:90px;padding:7px;border:1px solid var(--line);border-radius:8px"> điểm / câu đúng</span></label>`;
  view.innerHTML = `<div class="grid2" style="grid-template-columns:minmax(240px,320px) 1fr">
    <div>
      <div class="card"><h2 style="margin:0 0 8px;font-size:15px">Lớp</h2>
        ${cls.map(c => `<div class="cls-item ${c.id === bonusClass ? 'on' : ''}" data-bcl="${c.id}"><span>${esc(c.name)}</span><span class="pill">${c.students} HS</span></div>`).join('')}</div>
      <div class="card" style="margin-top:12px"><h2 style="margin:0 0 4px;font-size:15px">⚙ Cài đặt điểm cộng · lớp ${esc(r.class)}</h2>
        <p style="font-size:11px;color:#667085;margin:0 0 10px">Áp dụng cho <b>bài tự luyện tập</b> của học sinh. Đặt 0 để không cộng điểm cho dạng câu đó. Thay đổi chỉ áp dụng cho các lần nộp bài sau, điểm đã cộng giữ nguyên.</p>
        <div style="display:flex;flex-direction:column;gap:8px">${['mcq', 'tf', 'short'].map(cfgIn).join('')}</div>
        <div class="lb-row" style="margin-top:12px"><button class="btn btn-blue sm" id="bc-save">Lưu cài đặt</button><button class="btn btn-outline sm" id="bc-def" title="Trắc nghiệm ${r.default.mcq} · Đúng/Sai ${r.default.tf} · Trả lời ngắn ${r.default.short}">Về mặc định</button></div>
        <div class="lb-note" style="margin:12px 0 0;font-size:11px"><b>Quy tắc tính:</b><br>• Câu đúng/sai chỉ được cộng khi đúng <b>cả 4 ý</b>.<br>• Mỗi câu hỏi chỉ được cộng <b>một lần trong tháng</b> (lần đầu làm đúng); luyện lại câu đã làm đúng không được cộng thêm.<br>• Điểm cộng tính theo tháng (giờ Việt Nam); <b>ngày 1 hằng tháng tự về 0</b>, các tháng trước vẫn xem lại được.</div>
      </div>
    </div>
    <div class="card"><div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:12px">
        <h2 style="margin:0;font-size:18px">⭐ Bảng điểm cộng · lớp ${esc(r.class)} · tháng ${fmtMonth(r.month)}${cur ? ' <span class="pill ok" style="font-size:11px">tháng này</span>' : ''}</h2>
        <div class="lb-row"><select id="bm" style="padding:7px;border:1px solid var(--line);border-radius:8px">${r.months.map(m => `<option value="${m}" ${m === r.month ? 'selected' : ''}>Tháng ${fmtMonth(m)}${m === r.current ? ' (hiện tại)' : ''}</option>`).join('')}</select>
        <button class="btn btn-outline sm" id="b-csv">⬇ Tải CSV</button></div></div>
      <p style="font-size:12px;color:#667085;margin:0 0 8px">${top}/${r.students.length} học sinh có điểm cộng · tổng ${r.students.reduce((n, s) => n + s.points, 0).toLocaleString('vi-VN')} điểm</p>
      ${r.students.length ? `<div style="max-height:60vh;overflow:auto"><table class="tbl"><tr><th>Hạng</th><th>Họ tên</th><th style="text-align:right">Điểm cộng</th><th>Câu đúng được cộng (TN · Đ/S · TLN)</th><th>Số bài luyện</th><th>Lần gần nhất</th><th></th></tr>
        ${r.students.map(s => `<tr data-s="${s.id}"><td>${s.points ? (s.rank <= 3 ? ['🥇', '🥈', '🥉'][s.rank - 1] : s.rank) : '—'}</td><td><b>${esc(s.name)}</b><br><small style="color:#667085">${esc(s.username)}</small></td>
          <td style="text-align:right;font-size:16px"><b style="color:${s.points ? '#b45309' : '#98a2b3'}">${s.points.toLocaleString('vi-VN')}</b></td>
          <td>${s.mcq} · ${s.tf} · ${s.short}</td><td>${s.sessions}</td><td>${s.last ? fmtDate(s.last) : '<span style="color:#98a2b3">—</span>'}</td>
          <td>${s.sessions ? '<button class="btn btn-outline sm" data-bd="1">Chi tiết</button>' : ''}</td></tr>`).join('')}</table></div>`
        : '<div class="empty">Lớp chưa có học sinh.</div>'}
    </div></div>`;
  $$('[data-bcl]', view).forEach(el => el.onclick = () => { bonusClass = +el.dataset.bcl; drawBonus(); });
  $('#bm', view).onchange = e => { bonusMonth = e.target.value; drawBonus(); };
  const save = async cfg => { try { await api.post(`/api/classes/${bonusClass}/bonus-config`, cfg); toast('Đã lưu cài đặt điểm cộng'); drawBonus(); } catch (e) { fail(e); } };
  $('#bc-save', view).onclick = () => {
    const cfg = Object.fromEntries($$('[data-bc]', view).map(i => [i.dataset.bc, Math.floor(+i.value)]));
    if (Object.values(cfg).some(v => !(v >= 0 && v <= 10000))) return toast('Điểm cộng mỗi câu từ 0 đến 10.000');
    save(cfg);
  };
  $('#bc-def', view).onclick = () => save(r.default);
  $('#b-csv', view).onclick = () => download(`diem-cong-${r.class}-${r.month}.csv`, 'Hạng,Họ tên,Tên đăng nhập,Điểm cộng,Câu TN đúng,Câu Đ/S đúng,Câu TLN đúng,Số bài luyện\n'
    + r.students.map(s => [s.points ? s.rank : '', s.name, s.username, s.points, s.mcq, s.tf, s.short, s.sessions].map(csvCell).join(',')).join('\n'));
  $$('[data-bd]', view).forEach(b => b.onclick = async () => {
    try {
      const d = await api.get(`/api/students/${b.closest('tr').dataset.s}/bonus?month=${r.month}`);
      modal(`<h2>⭐ Điểm cộng · ${esc(d.student)}</h2><p style="font-size:13px;margin:0 0 8px">Tháng ${fmtMonth(d.month)} · tổng <b style="color:#b45309">${d.total.toLocaleString('vi-VN')}</b> điểm</p>
        <div style="max-height:56vh;overflow:auto"><table class="tbl"><tr><th>Bài luyện tập</th><th>Đúng/Tổng</th><th>Câu được cộng (TN · Đ/S · TLN)</th><th>Câu làm lại</th><th style="text-align:right">Điểm cộng</th><th>Lúc</th></tr>
        ${d.sessions.map(x => `<tr><td>${esc(x.title)}</td><td>${fmtScore(x.score)}/${x.max}</td><td>${x.mcq} · ${x.tf} · ${x.short}</td><td>${x.repeat ? `<span title="Câu đã làm đúng trước đó trong tháng, không cộng thêm">${x.repeat}</span>` : '—'}</td><td style="text-align:right"><b>+${x.points.toLocaleString('vi-VN')}</b></td><td>${fmtDate(x.at)}</td></tr>`).join('')}</table></div>`, true);
    } catch (e) { fail(e); }
  });
}
/* ---------- TAB: hỏi bài — học sinh gửi đề (ảnh / chữ); AI giải trước, giáo viên của lớp xem, trả lời hoặc xác nhận lời giải AI ---------- */
const hv = {status: 'waiting'};
async function refreshHelpBadge() {
  try { const r = await api.get('/api/help?status=none'); const b = $('#tab-help'); if (b) b.textContent = r.waiting ? `🙋 Hỏi bài (${r.waiting})` : '🙋 Hỏi bài'; return r.waiting; } catch (e) { return 0; }
}
async function drawHelp() {
  view.innerHTML = '<div class="card empty">Đang tải...</div>';
  let r;
  try { r = await api.get('/api/help?status=' + hv.status); } catch (e) { return fail(e); }
  const tb = $('#tab-help'); if (tb) tb.textContent = r.waiting ? `🙋 Hỏi bài (${r.waiting})` : '🙋 Hỏi bài';
  const ST = {ai: ['🤖 AI đã giải', 'ok'], waiting: ['⏳ Chờ giáo viên', 'warn'], answered: ['✅ Đã trả lời', 'ok'], closed: ['Học sinh đã hiểu', '']};
  const chips = [['waiting', `⏳ Chờ giáo viên${r.waiting ? ' (' + r.waiting + ')' : ''}`], ['ai', '🤖 AI đã giải'], ['answered', '✅ Đã trả lời'], ['closed', 'Đã hiểu'], ['all', 'Tất cả']];
  const card = x => { const [lb, cl] = x.pending ? ['🤖 AI đang giải', 'warn'] : (ST[x.status] || ['', '']);
    return `<div class="card" style="margin-bottom:12px" data-h="${x.id}">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><div><b>${esc(x.student)}</b> <span class="muted" style="font-size:12px">· Lớp ${esc(x.class_name || '—')} · ${esc(x.subject)} · ${fmtDate(x.created_at)}</span></div><span class="pill ${cl}">${lb}</span></div>
      ${x.text ? `<p style="white-space:pre-wrap;margin:8px 0;font-size:13px">${esc(x.text)}</p>` : ''}
      ${x.images.length ? `<div class="lb-row" style="margin:6px 0">${x.images.map(i => `<a href="/api/img/${i}" target="_blank"><img src="/api/img/${i}" style="max-height:150px;border-radius:8px;border:1px solid var(--line)"></a>`).join('')}</div>` : ''}
      ${x.ai ? `<details ${x.status === 'waiting' ? 'open' : ''} style="background:#f5f6ff;border:1px solid #d9dcfb;border-radius:10px;padding:10px;margin:8px 0"><summary style="cursor:pointer;font-weight:700;font-size:13px">🤖 AI: ${x.ai.answer ? esc(x.ai.answer) : '<span style="color:#b42318">không có đáp án</span>'} <small style="color:${x.ai.conf === 'high' ? '#067647' : '#b45309'}">(độ tin cậy: ${{high: 'cao', medium: 'vừa', low: 'thấp'}[x.ai.conf] || x.ai.conf})</small></summary>${x.ai.solution ? `<div style="white-space:pre-wrap;font-size:13px;margin-top:8px;line-height:1.6">${esc(x.ai.solution)}</div>` : ''}${x.ai.note ? `<div class="muted" style="font-size:12px;margin-top:6px">💡 ${esc(x.ai.note)}</div>` : ''}</details>` : (x.ai_error ? `<div class="muted" style="font-size:12px;margin:6px 0">⚠ ${esc(x.ai_error)}</div>` : '')}
      ${x.asked_teacher ? '<div style="font-size:12px;color:#b45309;margin:4px 0">🙋 Học sinh chủ động nhờ giáo viên giúp.</div>' : ''}
      ${x.verified ? `<div style="font-size:12px;color:#067647;margin:4px 0">✅ ${esc(x.teacher_name || 'Giáo viên')} đã xác nhận lời giải của AI.</div>` : ''}
      <textarea data-t rows="3" maxlength="4000" placeholder="Viết lời giải / hướng dẫn cho học sinh..." style="width:100%;padding:8px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;font-size:13px;margin-top:6px">${esc(x.teacher_answer)}</textarea>
      <div class="lb-row" style="margin-top:6px"><button class="btn btn-blue sm" data-send>Gửi lời giải cho học sinh</button>${x.ai && x.ai.answer && !x.verified ? '<button class="btn btn-outline sm" data-approve>✓ Xác nhận lời giải AI là đúng</button>' : ''}<button class="btn btn-outline sm" data-del style="color:#b42318">Xóa</button></div></div>`; };
  view.innerHTML = `<h3 style="margin:0 0 4px">Học sinh hỏi bài</h3><p class="section-sub" style="margin:0 0 10px">Học sinh gửi đề (ảnh hoặc chữ) và được AI giải trước. Câu nào AI không chắc chắn hoặc học sinh nhờ thêm sẽ nằm ở “Chờ giáo viên”. Bạn viết lời giải, hoặc xác nhận lời giải của AI là đúng.</p>
    <div class="lb-tabs" style="margin-bottom:10px">${chips.map(([k, t]) => `<button data-hs="${k}" class="${hv.status === k ? 'on' : ''}">${t}</button>`).join('')}</div>
    ${r.requests.length ? r.requests.map(card).join('') : '<div class="card empty">Không có câu hỏi nào.</div>'}`;
  $$('[data-hs]', view).forEach(b => b.onclick = () => { hv.status = b.dataset.hs; drawHelp(); });
  $$('[data-h]', view).forEach(el => { const id = +el.dataset.h;
    const send = o => api.post(`/api/help/${id}/answer`, o).then(() => { toast('Đã gửi cho học sinh'); drawHelp(); }).catch(fail);
    $('[data-send]', el).onclick = () => { const t = $('[data-t]', el).value.trim(); if (!t) return toast('Hãy viết lời giải / hướng dẫn'); send({text: t}); };
    const ap = $('[data-approve]', el); if (ap) ap.onclick = () => send({approve_ai: true, text: $('[data-t]', el).value.trim()});
    $('[data-del]', el).onclick = () => { if (confirm('Xóa câu hỏi này?')) api.del('/api/help/' + id).then(() => { toast('Đã xóa'); drawHelp(); }).catch(fail); };
  });
}
/* ---------- TAB: báo đáp án sai — học sinh báo (kèm ảnh), giáo viên / quản trị duyệt: sửa đáp án + chấm lại bài đã nộp ---------- */
const rpv = {status: 'pending'};
async function refreshReportBadge() {
  try { const r = await api.get('/api/reports?status=none'); const b = $('#tab-reports'); if (b) b.textContent = r.pending ? `🚩 Báo đáp án sai (${r.pending})` : '🚩 Báo đáp án sai'; return r.pending; } catch (e) { return 0; }
}
async function drawReports() {
  view.innerHTML = '<div class="card empty">Đang tải...</div>';
  let r;
  try { r = await api.get('/api/reports?status=' + rpv.status); } catch (e) { return fail(e); }
  const tb = $('#tab-reports'); if (tb) tb.textContent = r.pending ? `🚩 Báo đáp án sai (${r.pending})` : '🚩 Báo đáp án sai';
  const LET = 'ABCD', tfs = v => Array.isArray(v) ? v.map((x, k) => `${'abcd'[k]}) ${x === 0 ? 'Đúng' : 'Sai'}`).join(' · ') : '';
  const ansText = (sn, a) => a == null ? '' : sn.sts ? tfs(a) : sn.t === 'short' ? esc(a) : (a && typeof a === 'object' ? `${LET[a.idx]}${a.text && !sn.img ? '. ' + esc(a.text) : ''}` : Number.isInteger(a) ? LET[a] + (sn.opts && !sn.img ? '. ' + esc(sn.opts[a]) : '') : '');
  const NAME = {pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Đã từ chối'};
  const card = x => { const sn = x.snapshot, tf = !!sn.sts, done = x.status !== 'pending';
    const pick = tf ? `<div style="display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center">${sn.sts.map((s, k) => `<b>${'abcd'[k]})</b><select data-tf="${k}" style="padding:6px;border:1px solid var(--line);border-radius:8px"><option value="0" ${x.proposed && x.proposed[k] === 0 ? 'selected' : ''}>Đúng</option><option value="1" ${x.proposed && x.proposed[k] === 1 ? 'selected' : (!x.proposed && sn.ans[k] === 1 ? 'selected' : '')}>Sai</option></select>`).join('')}</div>`
      : sn.t === 'short' ? `<input data-short maxlength="60" value="${esc(x.proposed != null ? x.proposed : sn.ans != null ? sn.ans : '')}" style="padding:8px;border:1px solid var(--line);border-radius:8px;width:240px">`
      : `<div style="display:flex;flex-direction:column;gap:5px">${(sn.opts || []).map((o, j) => `<label style="display:flex;gap:8px;cursor:pointer"><input type="radio" name="o${x.id}" value="${j}" ${x.proposed && x.proposed.idx === j ? 'checked' : ''}><span><b>${LET[j]}.</b> ${sn.img ? '' : esc(o)}${sn.ans === j ? ' <span class="pill bad" style="font-size:10px">đáp án hiện tại</span>' : ''}${x.proposed && x.proposed.idx === j ? ' <span class="pill warn" style="font-size:10px">học sinh đề xuất</span>' : ''}</span></label>`).join('')}</div>`;
    return `<div class="card" data-r="${x.id}" style="margin-bottom:14px">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px"><b>${esc(x.student)}</b><span class="muted" style="font-size:12px">${esc(x.class_name)} · ${esc(x.title)} · câu ${x.qi + 1} · ${fmtDate(x.created_at)}</span>
        <span class="pill ${x.status === 'approved' ? 'ok' : x.status === 'rejected' ? 'bad' : 'warn'}" style="margin-left:auto">${NAME[x.status]}</span></div>
      <div style="border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:13px;max-height:34vh;overflow:auto">${LBX.qBody(sn)}${sn.opts && !sn.img ? `<div style="margin-top:6px">${sn.opts.map((o, j) => `<div><b>${LET[j]}.</b> ${esc(o)}</div>`).join('')}</div>` : ''}${tf && !sn.img ? `<div style="margin-top:6px">${sn.sts.map((s, k) => `<div><b>${'abcd'[k]})</b> ${esc(s)}</div>`).join('')}</div>` : ''}</div>
      <div style="margin:8px 0;font-size:13px">Đáp án hiện tại: <b style="color:#b91c1c">${ansText(sn, sn.ans) || '—'}</b>${x.proposed != null ? ` · Học sinh đề xuất: <b style="color:#166534">${ansText(sn, x.proposed)}</b>` : ' · <span class="muted">học sinh không đề xuất đáp án</span>'}</div>
      ${x.note ? `<div class="lb-note" style="margin:0 0 8px"><b>Học sinh ghi:</b> ${esc(x.note)}</div>` : ''}
      ${x.images.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">${x.images.map(i => `<a href="/api/img/${i}" target="_blank" rel="noopener"><img src="/api/img/${i}" style="height:90px;border-radius:8px;border:1px solid var(--line)" alt="Ảnh học sinh đính kèm"></a>`).join('')}</div>` : ''}
      ${done ? `<div style="font-size:12px;color:#475467">${x.status === 'approved' ? `Đáp án mới: <b>${ansText(sn, x.new_ans)}</b> · ` : ''}${esc(x.resolution)} · ${fmtDate(x.resolved_at)}${x.status === 'approved' && x.affected && x.affected.submissions != null ? ` · chấm lại ${x.affected.submissions} bài kiểm tra (${x.affected.changed} bài đổi điểm)${x.affected.practice ? `, ${x.affected.practice} bài luyện tập` : ''}` : ''}</div>`
      : `<b style="font-size:13px">Đáp án đúng là:</b><div style="margin:6px 0 8px">${pick}</div>
        <input data-note maxlength="500" placeholder="Ghi chú gửi học sinh (tùy chọn)" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;width:100%;margin-bottom:8px">
        <div class="lb-row"><button class="btn btn-blue sm" data-ok="1" title="Sửa đáp án ở ngân hàng, mọi đề đã giao và chấm lại các bài đã nộp có câu này">✓ Duyệt và sửa đáp án</button><button class="btn btn-outline sm" data-no="1">✗ Từ chối (giữ đáp án)</button></div>`}</div>`; };
  view.innerHTML = `<div class="card"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px"><h2 style="margin:0;font-size:18px">🚩 Báo đáp án sai của học sinh</h2>
      <div class="lb-row" style="margin-left:auto">${[['pending', `Chờ duyệt (${r.pending})`], ['approved', 'Đã duyệt'], ['rejected', 'Đã từ chối'], ['all', 'Tất cả']].map(([k, l]) => `<button class="btn ${rpv.status === k ? 'btn-blue' : 'btn-outline'} sm" data-rs="${k}">${l}</button>`).join('')}</div></div>
      <p style="font-size:12px;color:#667085;margin:0">Khi duyệt, đáp án được sửa ở ngân hàng câu hỏi và mọi đề đã giao có câu đó; các bài đã nộp được <b>chấm lại</b> nên điểm kiểm tra và điểm thưởng tự cập nhật. Phương án trắc nghiệm đã bị đảo thứ tự ở từng mã đề được đối chiếu theo nội dung.</p></div>
    <div style="margin-top:12px">${r.reports.length ? r.reports.map(card).join('') : '<div class="card empty">Không có báo cáo nào.</div>'}</div>`;
  $$('[data-rs]', view).forEach(b => b.onclick = () => { rpv.status = b.dataset.rs; drawReports(); });
  $$('[data-r]', view).forEach(el => {
    const id = +el.dataset.r, x = r.reports.find(z => z.id === id), sn = x.snapshot;
    const body = approve => {
      const o = {approve, note: ($('[data-note]', el) || {}).value || ''};
      if (approve) {
        if (sn.sts) o.answer = $$('[data-tf]', el).map(s => +s.value);
        else if (sn.t === 'short') o.answer = ($('[data-short]', el).value || '').trim();
        else { const c = $(`input[name=o${id}]:checked`, el); if (!c) return null; o.answer = {idx: +c.value}; }
      }
      return o;
    };
    const ok = $('[data-ok]', el), no = $('[data-no]', el);
    if (ok) ok.onclick = async () => {
      const o = body(true); if (!o) return toast('Hãy chọn đáp án đúng');
      if (!confirm('Sửa đáp án ở ngân hàng và các đề đã giao, rồi chấm lại các bài đã nộp có câu này?')) return;
      ok.disabled = true;
      try { const res = await api.post(`/api/reports/${id}/resolve`, o), f = res.affected; toast(`Đã sửa đáp án. Chấm lại ${f.submissions} bài kiểm tra (${f.changed} bài đổi điểm).`); drawReports(); } catch (e) { ok.disabled = false; fail(e); }
    };
    if (no) no.onclick = async () => {
      if (!confirm('Từ chối báo cáo này và giữ nguyên đáp án?')) return;
      try { await api.post(`/api/reports/${id}/resolve`, body(false)); toast('Đã từ chối báo cáo'); drawReports(); } catch (e) { fail(e); }
    };
  });
}
/* ---------- TAB: quản lý điểm — điểm cộng, điểm trừ, điểm hiện tại của cả lớp, xếp hạng, lịch sử từng học sinh ---------- */
const ptv = {cls: '', month: 'all'};
const PT_KIND = {tests: ['🏆', 'Thưởng bài kiểm tra'], practice: ['🎯', 'Thưởng tự luyện tập'], late: ['⏰', 'Phạt đi muộn'], missed: ['⛔', 'Phạt không làm bài'], discipline: ['🚫', 'Phạt vi phạm trong buổi'], adjust: ['✏️', 'Giáo viên điều chỉnh']};
const ptN = v => Math.abs(v).toLocaleString('vi-VN'), ptS = v => (v > 0 ? '+' : v < 0 ? '−' : '') + ptN(v);
async function drawPoints() {
  view.innerHTML = '<div class="card empty">Đang tải...</div>';
  let r;
  try { r = await api.get(`/api/points/board?month=${ptv.month}${ptv.cls ? '&class_id=' + ptv.cls : ''}`); } catch (e) { return fail(e); }
  const ml = x => x.slice(5) + '/' + x.slice(0, 4), T = r.totals;
  const chip = (label, val, color, sub) => `<div class="card" style="box-shadow:none;padding:12px 16px;flex:1;min-width:150px"><div style="font-size:11px;color:#667085">${label}</div><div style="font-size:24px;font-weight:800;color:${color}">${val}</div>${sub ? `<div style="font-size:11px;color:#667085">${sub}</div>` : ''}</div>`;
  const brk = (x, kinds, sign) => kinds.filter(k => x.parts[k] * sign > 0).map(k => `${PT_KIND[k][0]} ${ptN(x.parts[k])}`).join(' · ');
  view.innerHTML = `<div class="card"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:10px">
      <h2 style="margin:0;font-size:18px">🏅 Quản lý điểm</h2>
      <select id="pt-c" style="margin-left:auto;padding:7px;border:1px solid var(--line);border-radius:8px"><option value="">Tất cả lớp</option>${r.classes.map(c => `<option value="${c.id}" ${+ptv.cls === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select id="pt-m" style="padding:7px;border:1px solid var(--line);border-radius:8px"><option value="all" ${r.month === 'all' ? 'selected' : ''}>Từ trước đến nay</option>${r.months.map(m => `<option value="${m}" ${m === r.month ? 'selected' : ''}>Tháng ${ml(m)}${m === r.current ? ' (hiện tại)' : ''}</option>`).join('')}</select>
      <button class="btn btn-outline sm" id="pt-csv">⬇ Tải CSV</button></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px">
      ${chip('Tổng điểm cộng', '+' + ptN(T.plus), '#166534', 'thưởng bài kiểm tra + luyện tập + điều chỉnh cộng')}
      ${chip('Tổng điểm trừ', '−' + ptN(T.minus), '#b91c1c', 'phạt đi muộn + vi phạm + không làm bài + điều chỉnh trừ')}
      ${chip('Điểm hiện tại (ròng)', ptS(T.net), T.net < 0 ? '#b91c1c' : '#2a2b86', `${T.students} học sinh`)}
      ${chip('Học sinh âm điểm', T.negative, T.negative ? '#b91c1c' : '#667085', T.negative ? 'đang bôi đỏ trong bảng' : 'không có')}</div>
    ${r.students.length ? `<div style="max-height:62vh;overflow:auto"><table class="tbl"><tr><th>Hạng</th><th>Học sinh</th><th>Lớp</th><th style="text-align:right">Điểm cộng</th><th style="text-align:right">Điểm trừ</th><th style="text-align:right">Điểm hiện tại</th><th></th></tr>
      ${r.students.map(x => { const neg = x.net < 0; return `<tr data-s="${x.id}" style="${neg ? 'background:#fef2f2' : ''}">
        <td>${neg ? '<span title="Âm điểm">⚠</span>' : x.net > 0 && x.rank <= 3 ? ['🥇', '🥈', '🥉'][x.rank - 1] : x.rank}</td>
        <td><b style="${neg ? 'color:#b91c1c' : ''}">${esc(x.name)}</b><br><small style="color:#667085">${esc(x.username)}</small></td><td>${esc(x.class_name)}</td>
        <td style="text-align:right;white-space:nowrap"><b style="color:${x.plus ? '#166534' : '#98a2b3'}">${x.plus ? '+' + ptN(x.plus) : 0}</b><div style="font-size:10px;color:#667085">${brk(x, ['tests', 'practice', 'adjust'], 1)}</div></td>
        <td style="text-align:right;white-space:nowrap"><b style="color:${x.minus ? '#b91c1c' : '#98a2b3'}">${x.minus ? '−' + ptN(x.minus) : 0}</b><div style="font-size:10px;color:#667085">${brk(x, ['late', 'discipline', 'missed', 'adjust'], -1)}</div></td>
        <td style="text-align:right;font-size:17px;white-space:nowrap"><b style="color:${neg ? '#b91c1c' : x.net > 0 ? '#2a2b86' : '#667085'}">${ptS(x.net)}</b></td>
        <td><button class="btn btn-outline sm" data-pd="1">Chi tiết</button></td></tr>`; }).join('')}</table></div>
      <p style="font-size:11px;color:#667085;margin:8px 0 0">Điểm hiện tại = điểm cộng − điểm trừ. Xếp hạng từ cao xuống thấp; hàng đỏ là học sinh đang âm điểm. Bấm “Chi tiết” để xem lịch sử từng khoản.</p>`
      : '<div class="empty">Chưa có học sinh.</div>'}</div>`;
  $('#pt-c', view).onchange = e => { ptv.cls = e.target.value; drawPoints(); };
  $('#pt-m', view).onchange = e => { ptv.month = e.target.value; drawPoints(); };
  $('#pt-csv', view).onclick = () => download(`diem-lop-${r.month}.csv`, 'Hạng,Họ tên,Tên đăng nhập,Lớp,Điểm cộng,Điểm trừ,Điểm hiện tại\n'
    + r.students.map(x => [x.rank, x.name, x.username, x.class_name, x.plus, -x.minus, x.net].map(csvCell).join(',')).join('\n'));
  $$('[data-pd]', view).forEach(b => b.onclick = () => pointDetail(+b.closest('tr').dataset.s).catch(fail));
  $$('tr[data-s]', view).forEach(tr => tr.style.cursor = 'pointer');
  $$('tr[data-s]', view).forEach(tr => tr.onclick = e => { if (e.target.closest('button')) return; pointDetail(+tr.dataset.s).catch(fail); });
}
async function pointDetail(id) {
  const d = await api.get('/api/points/student/' + id), ml = x => x.slice(5) + '/' + x.slice(0, 4), ev = d.events.slice().reverse();
  const col = v => v < 0 ? '#b91c1c' : v > 0 ? '#166534' : '#667085';
  const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
  const m = modal(`<h2>🏅 Lịch sử điểm · ${esc(d.student.name)} <small style="font-weight:400;color:#667085">· lớp ${esc(d.student.class_name)}</small></h2>
    <div style="display:flex;gap:18px;flex-wrap:wrap;margin:6px 0 12px;font-size:13px">
      <span>Điểm cộng <b style="color:#166534;font-size:18px">+${ptN(d.plus)}</b></span><span>Điểm trừ <b style="color:#b91c1c;font-size:18px">−${ptN(d.minus)}</b></span>
      <span>Điểm hiện tại <b style="font-size:20px;color:${d.net < 0 ? '#b91c1c' : '#2a2b86'}">${ptS(d.net)}</b></span></div>
    ${d.net < 0 ? '<div class="lb-note" style="background:#fef2f2;border-color:#fecaca;color:#991b1b">Học sinh này đang âm điểm.</div>' : ''}
    <div class="card" style="box-shadow:none;background:#f8fafc;padding:10px 12px;margin:0 0 12px"><b style="font-size:13px">✏️ Điều chỉnh điểm</b>
      <div style="font-size:11px;color:#667085;margin:2px 0 8px">Cộng thêm hoặc trừ bớt điểm cho đúng thực tế, ví dụ học sinh nghỉ học có lý do thì bấm “Miễn” ở khoản phạt bên dưới, hoặc nhập số dương để hoàn điểm, số âm để trừ thêm. Có ghi lại lịch sử.</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input id="pa-amt" placeholder="Số điểm (vd +5000 hoặc -2000)" style="padding:7px 9px;border:1px solid var(--line);border-radius:8px;width:200px">
        <input id="pa-reason" maxlength="200" placeholder="Lý do (bắt buộc), vd: Nghỉ học có phép" style="padding:7px 9px;border:1px solid var(--line);border-radius:8px;flex:1;min-width:220px">
        <input id="pa-date" type="date" max="${today}" title="Ngày áp dụng (để trống = hôm nay)" style="padding:6px 8px;border:1px solid var(--line);border-radius:8px">
        <button class="btn btn-blue sm" id="pa-save">Lưu điều chỉnh</button></div></div>
    ${d.months.length ? `<b style="font-size:13px">Theo tháng</b><table class="tbl" style="margin:4px 0 14px;font-size:12px"><tr><th>Tháng</th><th style="text-align:right">Cộng</th><th style="text-align:right">Trừ</th><th style="text-align:right">Ròng</th></tr>
      ${d.months.map(m => `<tr><td>${ml(m.month)}</td><td style="text-align:right;color:#166534">${m.plus ? '+' + ptN(m.plus) : 0}</td><td style="text-align:right;color:#b91c1c">${m.minus ? '−' + ptN(m.minus) : 0}</td><td style="text-align:right"><b style="color:${col(m.net)}">${ptS(m.net)}</b></td></tr>`).join('')}</table>` : ''}
    <b style="font-size:13px">Từng khoản (mới nhất trước)</b>
    ${ev.length ? `<div style="max-height:46vh;overflow:auto"><table class="tbl" style="font-size:12px"><tr><th>Lúc</th><th>Loại</th><th>Nội dung</th><th style="text-align:right">Điểm</th><th style="text-align:right">Số dư</th><th></th></tr>
      ${ev.map((e, i) => `<tr><td style="white-space:nowrap">${e.at ? fmtDate(e.at) : ''}</td><td style="white-space:nowrap">${PT_KIND[e.kind][0]} ${PT_KIND[e.kind][1]}</td><td>${esc(e.title)}<div style="font-size:10px;color:#667085">${esc(e.detail || '')}</div></td>
        <td style="text-align:right;white-space:nowrap"><b style="color:${col(e.amount)}">${ptS(e.amount)}</b></td><td style="text-align:right;white-space:nowrap;color:${col(e.balance)}">${ptS(e.balance)}</td>
        <td style="white-space:nowrap">${e.kind === 'adjust' ? `<button class="btn btn-outline sm" data-adel="${e.adj_id}">Xóa</button>` : e.amount < 0 ? `<button class="btn btn-outline sm" data-waive="${i}" title="Hoàn lại điểm bị trừ (ghi thành một khoản điều chỉnh)">Miễn</button>` : ''}</td></tr>`).join('')}</table></div>`
      : '<div class="empty">Chưa có khoản cộng hay trừ nào.</div>'}`, true);
  const after = () => { m.close(); drawPoints(); pointDetail(id).catch(fail); };
  const parseAmt = v => { const t = String(v).replace(/[−–]/g, '-').replace(/[\s.,]/g, ''); return /^[+-]?\d+$/.test(t) ? parseInt(t, 10) : NaN; };
  const send = async body => { try { await api.post('/api/points/adjust', {student_id: id, ...body}); toast('Đã lưu điều chỉnh điểm'); after(); } catch (e) { fail(e); } };
  $('#pa-save', m.b).onclick = () => {
    const amount = parseAmt($('#pa-amt', m.b).value), reason = $('#pa-reason', m.b).value.trim(), date = $('#pa-date', m.b).value;
    if (!Number.isFinite(amount) || amount === 0) return toast('Hãy nhập số điểm khác 0, ví dụ +5000 hoặc -2000');
    if (!reason) return toast('Hãy ghi lý do điều chỉnh');
    send({amount, reason, ...(date ? {date} : {})});
  };
  $$('[data-waive]', m.b).forEach(b => b.onclick = () => {
    const e = ev[+b.dataset.waive], day = e.at ? new Date(e.at * 1000 + 7 * 3600e3).toISOString().slice(0, 10) : today;   // ghi vào đúng ngày của khoản phạt
    if (confirm(`Miễn khoản “${e.title}” (${ptS(e.amount)} điểm)?
Hệ thống sẽ cộng lại ${ptN(e.amount)} điểm cho học sinh.`)) send({amount: -e.amount, reason: 'Miễn: ' + e.title, date: day <= today ? day : today});
  });
  $$('[data-adel]', m.b).forEach(b => b.onclick = async () => {
    if (!confirm('Xóa khoản điều chỉnh này? Điểm của học sinh sẽ được tính lại.')) return;
    try { await api.del('/api/points/adjust/' + b.dataset.adel); toast('Đã xóa khoản điều chỉnh'); after(); } catch (e) { fail(e); }
  });
}
/* Giáo viên mở các chuyên đề trong ngân hàng của mình cho lớp để học sinh tự tạo đề luyện tập */
async function practiceSettings(cls) {
  const groups = (await api.get(`/api/classes/${cls.id}/practice`)).groups;
  const m = modal(`<h2>📚 Luyện tập tự do · lớp ${esc(cls.name)}</h2>
    <p style="font-size:12px;color:#667085;margin:0 0 8px">Tick các chuyên đề cho phép học sinh của lớp <b>tự tạo đề luyện tập</b> (hệ thống chấm và cho học sinh xem đáp án ngay). Chỉ tính các câu đã có đáp án; học sinh không xem được câu hỏi ngoài lúc làm bài. Kết quả luyện tập hiện trong bảng học sinh của lớp và ở trang phụ huynh.</p>
    ${groups.length ? `<div style="max-height:46vh;overflow:auto"><table class="tbl"><tr><th style="width:30px"><input type="checkbox" id="pall"></th><th>Môn · Khối</th><th>Chuyên đề</th><th>TN</th><th>Đ/S</th><th>TLN</th></tr>
    ${groups.map((g, i) => `<tr><td><input type="checkbox" data-i="${i}" ${g.open ? 'checked' : ''}></td><td>${esc(g.subject || '—')}${g.grade ? ' · ' + esc(g.grade) : ''}</td><td><b>${esc(g.topic || 'Chưa phân chuyên đề')}</b></td><td>${g.counts.mcq}</td><td>${g.counts.tf}</td><td>${g.counts.short}</td></tr>`).join('')}</table></div>
    <div class="lb-row" style="margin-top:12px"><button class="btn btn-blue" id="psave">Lưu</button></div>`
      : '<div class="empty">Ngân hàng câu hỏi của bạn chưa có câu nào có đáp án.<br>Hãy import đề và nhập đáp án ở trang <a href="teacher-builder.html">AI Copilot</a>.</div>'}`, true);
  const all = $('#pall', m.b); if (all) all.onchange = () => $$('[data-i]', m.b).forEach(c => { c.checked = all.checked; });
  const sv = $('#psave', m.b); if (sv) sv.onclick = async () => {
    const open = $$('[data-i]:checked', m.b).map(c => { const g = groups[+c.dataset.i]; return {subject: g.subject, grade: g.grade, topic: g.topic}; });
    try { const r = await api.post(`/api/classes/${cls.id}/practice`, {open}); m.close(); toast(`Đã mở ${r.open} chuyên đề cho lớp ${cls.name}`); } catch (e) { fail(e); }
  };
}
/* Giáo viên xem các bài tự luyện tập của một học sinh */
async function showPractice(s) {
  const r = await api.get(`/api/students/${s.id}/practice`);
  const m = modal(`<h2>Tự luyện tập · ${esc(r.student)}</h2><p style="font-size:12px;color:#667085;margin:0 0 8px">${r.sessions.length} bài · điểm trung bình ${fmtScore(r.avg)}</p>
    <div style="max-height:52vh;overflow:auto">${r.sessions.length ? `<table class="tbl"><tr><th>Bài</th><th>Điểm (10)</th><th>Đúng/Tổng</th><th>Lúc</th><th></th></tr>${r.sessions.map(x => `<tr data-id="${x.id}"><td>${esc(x.title)}</td><td><b>${fmtScore(x.score10)}</b></td><td>${fmtScore(x.score)}/${x.max}</td><td>${fmtDate(x.at)}</td><td><button class="btn btn-outline sm" data-v="1">Xem bài</button></td></tr>`).join('')}</table>` : '<div class="empty">Chưa có bài luyện tập nào.</div>'}</div>`, true);
  $$('[data-v]', m.b).forEach(b => b.onclick = async () => {
    try {
      const pid = b.closest('tr').dataset.id;
      const open = async () => {
        const d = await api.get(`/api/students/${s.id}/practice/${pid}`);
        const mv = modal(`<h2>${esc(d.title)}</h2><p style="font-size:13px">${esc(d.student)} · điểm <b>${fmtScore(d.score10)}</b>/10 · đúng ${fmtScore(d.score)}/${d.max} câu</p>
          <div class="lb-note" style="margin-bottom:8px">Thấy đáp án sai? Bấm <b>✎ Sửa đáp án</b> ở câu đó: đáp án được sửa ở ngân hàng, đề đã giao, các bài tự luyện có câu này và bài đã nộp được chấm lại. Bấm <b>📄 File gốc</b> để mở đúng trang trong file đã import và đối chiếu.</div>
          <div style="max-height:60vh;overflow:auto">${window.LBX.reviewHTML(d.questions, d.details, 'Học sinh chọn', undefined, {fix: true, src: true})}</div>`, true);
        bindFixAnswer(mv.b, d.questions, i => (d.details[i] || {}).key, `/api/students/${s.id}/practice/${pid}/fix-answer`, () => { mv.close(); open().catch(fail); });
      };
      await open();
    } catch (e) { fail(e); }
  });
}
function studentForm(cls) {
  const m = modal(`<h2>Thêm học sinh · lớp ${esc(cls.name)}</h2>
    <label class="lb-field"><span>HỌ VÀ TÊN</span><input id="sn" maxlength="80"></label>
    <label class="lb-field"><span>TÊN ĐĂNG NHẬP (bỏ trống = tự tạo từ họ tên)</span><input id="su" maxlength="32" autocapitalize="off"></label>
    <label class="lb-field"><span>MẬT KHẨU (bỏ trống = tự tạo ngẫu nhiên, khuyên dùng)</span><input id="sp" maxlength="100"></label>
    <button class="btn btn-blue" id="sv">Tạo tài khoản</button>`);
  $('#sv', m.b).onclick = async () => {
    const name = $('#sn', m.b).value.trim(); if (!name) return toast('Hãy nhập họ tên');
    try { const r = await api.post('/api/students', {class_id: cls.id, name, username: $('#su', m.b).value.trim(), password: $('#sp', m.b).value});
      showCredentials('Đã tạo tài khoản học sinh', [r.account]); drawStudents(); drawClassesCountOnly(); } catch (e) { fail(e); }
  };
}
function bulkForm(cls) {
  const m = modal(`<h2>Thêm nhiều học sinh · lớp ${esc(cls.name)}</h2>
    <p style="font-size:12px;color:#667085;margin:0 0 6px">Mỗi dòng một học sinh. Có thể dán thẳng cột “Họ tên” từ Excel. Tên đăng nhập và mật khẩu được tạo tự động (tối đa 200 dòng).</p>
    <textarea id="bl" style="width:100%;min-height:200px;padding:10px;border:1px solid var(--line);border-radius:8px;font:inherit" placeholder="Nguyễn Văn An&#10;Trần Thị Bình&#10;Lê Minh Châu"></textarea>
    <div class="lb-row" style="margin-top:10px"><button class="btn btn-blue" id="bv">Tạo tài khoản</button><span id="bc" style="font-size:12px;color:#667085"></span></div>`, true);
  const names = () => $('#bl', m.b).value.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  $('#bl', m.b).oninput = () => { $('#bc', m.b).textContent = names().length + ' học sinh'; };
  $('#bv', m.b).onclick = async () => {
    const rows = names().map(n => ({name: n})); if (!rows.length) return toast('Hãy dán danh sách học sinh');
    try { const r = await api.post('/api/students/bulk', {class_id: cls.id, rows}); showCredentials(`Đã tạo ${r.accounts.length} tài khoản học sinh`, r.accounts, r.errors); drawStudents(); drawClassesCountOnly(); } catch (e) { fail(e); }
  };
}
async function drawClassesCountOnly() { try { classes = (await api.get('/api/classes')).classes; $$('[data-c]').forEach(el => { const c = classes.find(x => x.id === +el.dataset.c); if (c) el.lastElementChild.textContent = c.students + ' HS'; }); } catch (e) { /* bỏ qua */ } }
function parentForm(s) {
  const m = modal(`<h2>Tạo tài khoản phụ huynh cho ${esc(s.name)}</h2>
    <p style="font-size:12px;color:#667085;margin:0 0 6px">Phụ huynh đăng nhập để xem kết quả học tập của con.</p>
    <label class="lb-field"><span>HỌ TÊN PHỤ HUYNH</span><input id="pn" maxlength="80"></label>
    <button class="btn btn-blue" id="pv">Tạo tài khoản</button>`);
  $('#pv', m.b).onclick = async () => {
    const name = $('#pn', m.b).value.trim(); if (!name) return toast('Hãy nhập họ tên phụ huynh');
    try { showCredentials('Tài khoản phụ huynh', [(await api.post('/api/parents', {name, student_id: s.id})).account]); } catch (e) { fail(e); }
  };
}

/* ---------- Xem đề (giáo viên): chọn mã đề, bật/tắt đáp án & lời giải ---------- */
function viewExam(title, sub, variations) {
  const X = window.LBX, vs = variations || [];
  if (!vs.length) return toast('Đề này chưa có câu hỏi');
  let vi = 0, ans = true;
  const m = modal(`<h2>👁 ${esc(title)}</h2>${sub ? `<p style="font-size:12px;color:#667085;margin:0 0 8px">${sub}</p>` : ''}
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px">${vs.length > 1 ? `<div class="lb-tabs" id="ve-v" style="margin:0">${vs.map((v, i) => `<button data-vi="${i}" class="${i ? '' : 'on'}">${esc(v.code || 'Mã ' + (i + 1))} · ${v.questions.length} câu</button>`).join('')}</div>` : `<b style="font-size:13px">${esc(vs[0].code || '')} · ${vs[0].questions.length} câu</b>`}
      <label style="display:flex;gap:6px;align-items:center;font-size:13px;margin-left:auto"><input type="checkbox" id="ve-a" checked> Hiện đáp án & lời giải</label></div>
    <div id="ve-b" style="max-height:62vh;overflow:auto;padding-right:4px"></div>`, true);
  const paint = () => { $('#ve-b', m.b).innerHTML = X.examHTML(vs[vi].questions, ans); };
  $$('[data-vi]', m.b).forEach(b => b.onclick = () => { vi = +b.dataset.vi; $$('[data-vi]', m.b).forEach(x => x.classList.toggle('on', x === b)); paint(); });
  $('#ve-a', m.b).onchange = e => { ans = e.target.checked; paint(); };
  paint();
}

/* ---------- TAB: Đề từ ảnh (chụp ảnh đề giấy → phiếu trả lời → điền đáp án → kho đề / giao bài) ---------- */
if (!document.getElementById('pe-style')) {
  const st = document.createElement('style'); st.id = 'pe-style';
  st.textContent = `.pe-fill{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px;align-items:start}
.pe-imgs{max-height:82vh;overflow:auto;border:1px solid #e4e7ec;border-radius:10px;padding:6px;background:#f8fafc;position:sticky;top:8px}
.pe-imgs img{display:block;width:100%;height:auto;margin:0 0 8px;cursor:zoom-in;border-radius:6px;background:#fff}
.pe-q{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 0;border-bottom:1px solid #f0f2f5}
.pe-q>b{min-width:34px}
.pe-opt{min-width:36px;height:34px;border:1px solid #cbd5e1;background:#fff;border-radius:8px;font-weight:700;cursor:pointer}
.pe-opt.on{background:#2a2b86;color:#fff;border-color:#2a2b86}
.pe-opt.tf.on{background:#166534;border-color:#166534}.pe-opt.tf.s.on{background:#b91c1c;border-color:#b91c1c}
.pe-tf{display:flex;flex-wrap:wrap;gap:10px 14px}.pe-tf span{display:inline-flex;align-items:center;gap:4px}
.pe-short{width:150px;max-width:100%;font-size:16px;padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px}
.pe-solbtn{font-size:12px;color:#2a2b86;cursor:pointer;margin-left:auto}
.pe-sol{width:100%;min-height:54px;font-size:16px;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:8px;padding:6px}
.pe-thumbs{display:flex;flex-wrap:wrap;gap:8px}.pe-thumbs img{width:70px;height:90px;object-fit:cover;border-radius:6px;border:1px solid #e4e7ec}
.pe-lay{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.pe-qi{flex:0 0 100%;max-width:100%;max-height:150px;object-fit:contain;object-position:left top;cursor:zoom-in;border:1px solid #e4e7ec;border-radius:6px;background:#fff;box-sizing:border-box}
.pe-cutbadge{display:inline-block;font-size:11px;color:#92400e;background:#fff7e6;border:1px solid #fcd9a0;border-radius:999px;padding:1px 7px;margin-top:3px}.pe-cutbadge.ok{color:#166534;background:#ecfdf3;border-color:#abefc6}
.pc-wrap{min-width:0}
.pc-bar{position:sticky;top:0;z-index:20;background:#fff;border-bottom:1px solid #e4e7ec;padding:8px 0;margin-bottom:8px}
.pc-btns{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.pc-status{margin-top:6px;font-size:13px;font-weight:600;display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center}
.pc-status.ok{color:#166534}.pc-status.warn{color:#b45309}.pc-status.busy{color:#2a2b86}
.pc-status small{font-weight:400;color:#667085}
.pc-help{font-size:12px;color:#667085;margin:0 0 10px}
.pc-page{position:relative;margin:0 auto 14px;max-width:900px;border:1px solid #cbd5e1;background:#fff;box-sizing:border-box}
.pc-page img{display:block;width:100%;height:auto;user-select:none;-webkit-user-drag:none}
.pc-pn{position:absolute;right:6px;bottom:6px;background:rgba(15,23,42,.65);color:#fff;font-size:11px;border-radius:6px;padding:1px 6px;pointer-events:none}
.pc-ov{position:absolute;left:0;top:0;right:0;bottom:0;cursor:crosshair}
.pc-seg{position:absolute;left:0;right:0;pointer-events:none;box-sizing:border-box;background:rgba(42,43,134,.06);border-top:1px solid rgba(42,43,134,.18)}
.pc-seg.cont{background:rgba(252,175,22,.16)}
.pc-seg.skip{background:rgba(100,116,139,.55)}
.pc-tag{position:absolute;left:4px;top:14px;z-index:2;pointer-events:auto;display:flex;flex-wrap:wrap;gap:3px 4px;align-items:center;background:rgba(255,255,255,.95);border:1px solid #cbd5e1;border-radius:8px;padding:2px 4px;font-size:12px;max-width:calc(100% - 44px);box-sizing:border-box;cursor:default}
.pc-tag small{color:#667085}
.pc-b{font-size:11px;min-height:26px;padding:0 7px;border:1px solid #cbd5e1;background:#fff;border-radius:6px;cursor:pointer;color:#334155}
.pc-b.on{background:#2a2b86;color:#fff;border-color:#2a2b86}
.pc-line{position:absolute;left:0;right:0;height:24px;margin-top:-12px;z-index:3;cursor:ns-resize;touch-action:none}
.pc-line:before{content:"";position:absolute;left:0;right:0;top:11px;border-top:2px dashed #e11d48}
.pc-line:after{content:"";position:absolute;left:50%;top:6px;width:44px;height:12px;margin-left:-22px;border-radius:6px;background:#e11d48;opacity:.85}
.pc-x{position:absolute;right:4px;top:0;width:24px;height:24px;border-radius:50%;border:1px solid #e11d48;background:#fff;color:#e11d48;font-size:12px;line-height:1;padding:0;cursor:pointer;z-index:4}
@media(max-width:760px){.pe-fill{grid-template-columns:minmax(0,1fr)}.pe-imgs{position:static;max-height:60vh}.pe-lay{grid-template-columns:repeat(2,minmax(0,1fr))}.pc-page{max-width:100%}.pc-tag{font-size:11px}}`;
  document.head.append(st);
}
const PE_STATUS = {draft: '<span class="pill">Nháp</span>', submitted: '<span class="pill warn">Học sinh gửi · chờ đáp án</span>', published: '<span class="pill ok">Đã công bố</span>'};
const peImg = id => '/api/img/' + encodeURIComponent(id);
async function drawPhoto() {
  let list = [];
  try { list = (await api.get('/api/photo-exams')).items || []; } catch (e) { return fail(e); }
  view.innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px"><h2 style="margin:0;font-size:18px">📷 Đề từ ảnh</h2><button class="btn btn-blue sm" id="pe-new">＋ Tạo đề từ ảnh</button></div>
    <p style="font-size:12px;color:#667085;margin:0 0 10px">Chụp hoặc chọn ảnh đề giấy, chọn số câu từng phần, điền đáp án rồi đưa vào Kho đề hoặc giao cho lớp. Học sinh làm trên phiếu trả lời, hệ thống tự chấm theo đáp án thầy cô điền.</p>
    ${list.length ? `<div style="overflow:auto"><table class="tbl" style="min-width:860px"><tr><th>Tên đề</th><th>Nguồn</th><th>Trang</th><th>Số câu</th><th>Đáp án</th><th>Trạng thái</th><th>Đã dùng</th><th></th></tr>
    ${list.map(x => { const nq = (x.layout ? (x.layout.mcq || 0) + (x.layout.tf || 0) + (x.layout.short || 0) : 0), ess = x.layout ? (x.layout.essay || 0) : 0;
      return `<tr data-p="${x.id}"><td><a href="#" data-x="open" style="font-weight:700;color:inherit">${esc(x.title)}</a><br><small style="color:#667085">${esc([x.grade ? 'Khối ' + x.grade : '', x.subject].filter(Boolean).join(' · '))}${x.note ? ' · ' + esc(x.note) : ''}</small></td>
      <td>${x.from_student ? `Học sinh ${esc(x.from_student.name)}${x.from_student.class_name ? ' · ' + esc(x.from_student.class_name) : ''}` : 'Tôi'}</td><td>${x.n_pages}</td>
      <td>${x.n_questions}${ess ? ` <small style="color:#667085">(${ess} tự luận)</small>` : ''}${x.n_cropped !== undefined ? `<br><span class="pe-cutbadge ${x.n_cropped && x.n_cropped >= x.n_questions ? 'ok' : ''}">✂ đã cắt ${+x.n_cropped || 0}/${x.n_questions}</span>` : ''}</td><td>${x.n_keyed}/${nq || x.n_questions}</td><td>${PE_STATUS[x.status] || esc(x.status)}</td>
      <td style="font-size:12px">${(x.library_ids || []).length ? `📚 ${x.library_ids.length} đề trong kho<br>` : ''}${x.used && (x.used.submissions || x.used.attempts) ? `${x.used.submissions} bài nộp · ${x.used.attempts} lượt` : (x.exam_id ? 'Đã công bố' : '—')}</td>
      <td style="text-align:right;white-space:nowrap"><button class="btn btn-blue sm" data-x="open">Mở / điền đáp án</button> <button class="btn btn-outline sm" data-x="lib">📚 Đưa vào kho</button> <button class="btn btn-outline sm" data-x="assign">📤 Giao bài</button> <button class="btn btn-outline sm" data-x="del" style="color:#b91c1c">Xóa</button></td></tr>`; }).join('')}</table></div>`
      : '<div class="empty">Chưa có đề nào.<br>Bấm “＋ Tạo đề từ ảnh” để chụp đề giấy thành đề online.</div>'}</div>`;
  $('#pe-new').onclick = () => peCreate();
  $$('[data-x]', view).forEach(b => b.onclick = async e => {
    e.preventDefault();
    const id = +b.closest('tr').dataset.p, x = list.find(z => z.id === id);
    try {
      if (b.dataset.x === 'open') await peFill(id);
      else if (b.dataset.x === 'lib') await pePublish(x, 'lib');
      else if (b.dataset.x === 'assign') await pePublish(x, 'assign');
      else if (confirm(`Xóa đề ảnh “${x.title}”? Đề đã giao hoặc đã đưa vào kho vẫn được giữ nguyên.`)) { await api.del('/api/photo-exams/' + id); toast('Đã xóa đề ảnh'); drawPhoto(); }
    } catch (er) { fail(er); }
  });
}
/* Trình chọn ảnh + sắp xếp trang: dùng LBPhoto.editor nếu có, không thì bản tối giản */
function peEditor(el, pages, onChange) {
  const P = window.LBPhoto;
  if (P && P.editor) return P.editor(el, {pages, onChange});
  const paint = () => {
    el.innerHTML = `<div class="pe-thumbs">${pages.map((id, i) => `<span style="position:relative"><img src="${peImg(id)}" alt=""><button type="button" data-rm="${i}" style="position:absolute;top:0;right:0">✕</button></span>`).join('')}</div><button type="button" class="btn btn-outline sm" id="pe-add" style="margin-top:6px">＋ Thêm trang</button>`;
    $$('[data-rm]', el).forEach(b => b.onclick = () => { pages.splice(+b.dataset.rm, 1); onChange(pages.slice()); paint(); });
    $('#pe-add', el).onclick = async () => {
      if (!P || !P.pick || !P.upload) return toast('Chưa tải được công cụ chọn ảnh');
      try { const urls = await P.pick({max: 30}); for (const u of urls) pages.push(await P.upload(u)); onChange(pages.slice()); paint(); } catch (er) { fail(er); }
    };
  };
  paint();
}
function peCreate() {
  let pages = [];
  const m = modal(`<h2>＋ Tạo đề từ ảnh</h2>
    <label class="lb-field"><span>TÊN ĐỀ</span><input id="pe-title" maxlength="150" placeholder="Ví dụ: Kiểm tra 15 phút - Chương 3"></label>
    <div class="pe-lay" style="grid-template-columns:repeat(2,minmax(0,1fr))"><label class="lb-field"><span>KHỐI</span><input id="pe-grade" maxlength="4" placeholder="9"></label><label class="lb-field"><span>MÔN</span><input id="pe-subject" maxlength="60" placeholder="Toán"></label></div>
    <div style="font-size:12px;font-weight:700;color:#667085;margin:6px 0 4px">ẢNH ĐỀ (CÁC TRANG)</div>
    <div class="lb-row" style="margin-bottom:6px">${window.LBPhoto && window.LBPhoto.pick && !window.LBPhoto.editor ? '<button type="button" class="btn btn-blue sm" id="pe-pick">🖼 Chọn ảnh</button> <button type="button" class="btn btn-outline sm" id="pe-cam">📷 Chụp</button>' : ''}</div>
    <div id="pe-ed"></div>
    <div style="font-size:12px;font-weight:700;color:#667085;margin:10px 0 4px">SỐ CÂU TỪNG PHẦN</div>
    <div class="pe-lay"><label class="lb-field"><span>I. Trắc nghiệm</span><input id="pe-mcq" type="number" min="0" max="120" value="12"></label><label class="lb-field"><span>II. Đúng/sai</span><input id="pe-tf" type="number" min="0" max="40" value="4"></label><label class="lb-field"><span>III. Trả lời ngắn</span><input id="pe-short" type="number" min="0" max="120" value="6"></label><label class="lb-field"><span>IV. Tự luận</span><input id="pe-essay" type="number" min="0" max="120" value="0"></label></div>
    <label class="lb-field"><span>GHI CHÚ (TÙY CHỌN)</span><input id="pe-note" maxlength="300"></label>
    <div class="lb-row"><button class="btn btn-blue" id="pe-save">Lưu và điền đáp án</button></div>`, true);
  const ed = $('#pe-ed', m.b); peEditor(ed, pages, p => { pages = p; });
  const addPick = async cap => {
    try { const urls = await window.LBPhoto.pick({max: 30, capture: cap}); if (!urls || !urls.length) return; for (const u of urls) pages.push(await window.LBPhoto.upload(u)); peEditor(ed, pages, p => { pages = p; }); } catch (er) { fail(er); }
  };
  if ($('#pe-pick', m.b)) { $('#pe-pick', m.b).onclick = () => addPick(false); $('#pe-cam', m.b).onclick = () => addPick(true); }
  $('#pe-save', m.b).onclick = async () => {
    const title = $('#pe-title', m.b).value.trim(), n = k => Math.max(0, Math.floor(+$('#pe-' + k, m.b).value) || 0);
    const layout = {mcq: n('mcq'), tf: n('tf'), short: n('short'), essay: n('essay')}, tot = layout.mcq + layout.tf + layout.short + layout.essay;
    if (!title) return toast('Hãy nhập tên đề');
    if (!pages.length) return toast('Hãy thêm ít nhất một ảnh đề');
    if (tot < 1 || tot > 120 || layout.tf > 40) return toast('Tổng số câu phải từ 1 đến 120 (đúng/sai tối đa 40)');
    const btn = $('#pe-save', m.b); btn.disabled = true;
    try {
      const r = await api.post('/api/photo-exams', {title, grade: $('#pe-grade', m.b).value.trim(), subject: $('#pe-subject', m.b).value.trim(), pages, layout, note: $('#pe-note', m.b).value.trim()});
      m.close(); toast('Đã tạo đề ảnh · hãy cắt đề thành từng câu'); await peCut(r.id);
    } catch (er) { btn.disabled = false; fail(er); }
  };
}
/* Màn điền đáp án: trái ảnh, phải lưới đáp án */
async function peFill(id) {
  const d = await api.get('/api/photo-exams/' + id);
  const L = d.layout || {}, N = {mcq: L.mcq || 0, tf: L.tf || 0, short: L.short || 0, essay: L.essay || 0};
  const K0 = d.keys || {}, keys = {mcq: [], tf: [], short: [], sol: Object.assign({}, K0.sol || {})};
  for (let i = 0; i < N.mcq; i++) { const v = (K0.mcq || [])[i]; keys.mcq.push(v === 0 || v === 1 || v === 2 || v === 3 ? v : null); }
  for (let i = 0; i < N.tf; i++) { const r = (K0.tf || [])[i] || []; keys.tf.push([0, 1, 2, 3].map(j => r[j] === 0 || r[j] === 1 ? r[j] : null)); }
  for (let i = 0; i < N.short; i++) { const v = (K0.short || [])[i]; keys.short.push(typeof v === 'string' && v !== '' ? v : null); }
  const qid = n => `ph${id}_${n}`;
  const off = {mcq: 0, tf: N.mcq, short: N.mcq + N.tf, essay: N.mcq + N.tf + N.short};
  const solBox = n => { const q = qid(n), has = keys.sol[q]; return `<span class="pe-solbtn" data-sol="${q}">${has ? '✎ lời giải' : '＋ lời giải'}</span><div style="width:100%" data-solbox="${q}" ${has ? '' : 'hidden'}><textarea class="pe-sol" data-solta="${q}" maxlength="2000" placeholder="Lời giải (tùy chọn)">${esc(has || '')}</textarea></div>`; };
  const letters = 'ABCD';
  const QI = Array.isArray(d.qimgs) ? d.qimgs : [], nCut = QI.filter(Boolean).length, nAll = N.mcq + N.tf + N.short + N.essay;
  const qi = k => QI[k] && typeof QI[k] === 'string' ? `<img class="pe-qi" src="${peImg(QI[k])}" data-zoom="${peImg(QI[k])}" alt="Ảnh câu ${k + 1}" loading="lazy">` : '';
  let h = '';
  if (N.mcq) h += `<h3 style="margin:10px 0 4px;font-size:15px">Phần I · Trắc nghiệm (${N.mcq} câu)</h3>` + keys.mcq.map((v, i) => `<div class="pe-q" data-k="mcq" data-i="${i}"><b>${i + 1}.</b>${qi(i)}${[0, 1, 2, 3].map(o => `<button type="button" class="pe-opt ${v === o ? 'on' : ''}" data-v="${o}">${letters[o]}</button>`).join('')}${solBox(off.mcq + i + 1)}</div>`).join('');
  if (N.tf) h += `<h3 style="margin:14px 0 4px;font-size:15px">Phần II · Đúng/sai (${N.tf} câu)</h3>` + keys.tf.map((r, i) => `<div class="pe-q" data-k="tf" data-i="${i}"><b>${off.mcq + i + 1}.</b>${qi(off.tf + i)}<div class="pe-tf">${r.map((v, j) => `<span>${'abcd'[j]})<button type="button" class="pe-opt tf d ${v === 0 ? 'on' : ''}" data-j="${j}" data-v="0">Đ</button><button type="button" class="pe-opt tf s ${v === 1 ? 'on' : ''}" data-j="${j}" data-v="1">S</button></span>`).join('')}</div>${solBox(off.tf + i + 1)}</div>`).join('');
  if (N.short) h += `<h3 style="margin:14px 0 4px;font-size:15px">Phần III · Trả lời ngắn (${N.short} câu)</h3><p style="font-size:12px;color:#667085;margin:0">Đáp án là số, số thập phân dùng dấu phẩy, ví dụ 1,25. Số vô tỉ làm tròn 2 chữ số thập phân.</p>` + keys.short.map((v, i) => `<div class="pe-q" data-k="short" data-i="${i}"><b>${off.short + i + 1}.</b>${qi(off.short + i)}<input class="pe-short" inputmode="decimal" maxlength="40" value="${esc(v || '')}" placeholder="vd 1,25">${solBox(off.short + i + 1)}</div>`).join('');
  if (N.essay) h += `<h3 style="margin:14px 0 4px;font-size:15px">Phần IV · Tự luận (${N.essay} câu, giáo viên chấm tay)</h3>` + Array.from({length: N.essay}, (_, i) => `<div class="pe-q"><b>${off.essay + i + 1}.</b>${qi(off.essay + i)}<span style="font-size:12px;color:#667085">Không có đáp án tự động</span>${solBox(off.essay + i + 1)}</div>`).join('');
  view.innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px"><div><button class="btn btn-outline sm" id="pe-back">← Danh sách</button> <b style="font-size:17px;margin-left:6px">${esc(d.title)}</b>${d.from_student ? ` <small style="color:#667085">· học sinh ${esc(d.from_student.name)} gửi</small>` : ''}</div>
      <div class="lb-row"><button class="btn btn-blue sm" id="pe-savekeys">💾 Lưu đáp án</button> <button class="btn btn-outline sm" id="pe-cut">✂ Cắt câu${nCut ? ` (${nCut}/${nAll})` : ''}</button> <button class="btn btn-outline sm" id="pe-lib">📚 Đưa vào kho</button> <button class="btn btn-outline sm" id="pe-assign">📤 Giao bài</button></div></div>
    ${d.note ? `<p style="font-size:12px;color:#667085;margin:0 0 8px">Ghi chú: ${esc(d.note)}</p>` : ''}
    <div class="pe-fill"><div class="pe-imgs">${(d.pages || []).map((p, i) => `<img src="${peImg(p)}" alt="Trang ${i + 1}" data-zoom="${peImg(p)}" loading="lazy">`).join('')}</div>
    <div style="min-width:0"><div style="background:#f8fafc;border:1px solid #e4e7ec;border-radius:10px;padding:8px;margin-bottom:8px"><div style="font-size:12px;font-weight:700;color:#667085;margin-bottom:4px">NHẬP NHANH</div>
      <input id="pe-qk" style="width:100%;box-sizing:border-box;font-size:16px;padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px" placeholder="Phần I: 1A 2C 3B hoặc ACBD…">
      <input id="pe-qt" style="width:100%;box-sizing:border-box;font-size:16px;padding:6px 8px;border:1px solid #cbd5e1;border-radius:8px;margin-top:6px" placeholder="Phần II (tùy chọn): ĐSĐS SSĐĐ… hoặc 1 ĐSĐS 3 SSĐĐ">
      <button type="button" class="btn btn-outline sm" id="pe-qgo" style="margin-top:6px">Áp dụng</button></div>
    <div id="pe-grid">${h}</div></div></div></div>`;
  $('#pe-back').onclick = () => drawPhoto();
  $$('[data-zoom]', view).forEach(im => im.onclick = () => { if (window.LBPhoto && window.LBPhoto.zoom) window.LBPhoto.zoom(im.dataset.zoom); else window.open(im.dataset.zoom, '_blank'); });
  $('#pe-cut').onclick = () => peCut(id).catch(fail);
  const grid = $('#pe-grid');
  const repaint = () => {
    $$('.pe-q[data-k="mcq"]', grid).forEach(r => $$('.pe-opt', r).forEach(b => b.classList.toggle('on', keys.mcq[+r.dataset.i] === +b.dataset.v)));
    $$('.pe-q[data-k="tf"]', grid).forEach(r => $$('.pe-opt', r).forEach(b => b.classList.toggle('on', keys.tf[+r.dataset.i][+b.dataset.j] === +b.dataset.v)));
  };
  grid.addEventListener('click', e => {
    const sb = e.target.closest('[data-sol]');
    if (sb) { const box = $(`[data-solbox="${sb.dataset.sol}"]`, grid); box.hidden = !box.hidden; if (!box.hidden) $('textarea', box).focus(); return; }
    const b = e.target.closest('.pe-opt'); if (!b) return;
    const r = b.closest('.pe-q'), i = +r.dataset.i, v = +b.dataset.v;
    if (r.dataset.k === 'mcq') keys.mcq[i] = keys.mcq[i] === v ? null : v;
    else { const j = +b.dataset.j; keys.tf[i][j] = keys.tf[i][j] === v ? null : v; }
    repaint();
  });
  $('#pe-qgo').onclick = () => {
    const a = $('#pe-qk').value.trim(), t = $('#pe-qt').value.trim();
    let n1 = 0, n2 = 0;
    if (a && N.mcq) {
      const L4 = {A: 0, B: 1, C: 2, D: 3}, pairs = [...a.matchAll(/(\d+)\s*[:.\-)]?\s*([A-Da-d])(?![A-Za-z])/g)];
      if (pairs.length) pairs.forEach(p => { const i = +p[1] - 1; if (i >= 0 && i < N.mcq) { keys.mcq[i] = L4[p[2].toUpperCase()]; n1++; } });
      else [...a.replace(/[^A-Da-d]/g, '').toUpperCase()].slice(0, N.mcq).forEach((c, i) => { keys.mcq[i] = L4[c]; n1++; });
    }
    if (t && N.tf) {
      const tok = t.split(/[\s,;]+/).filter(Boolean), conv = c => /[ĐđTt]/.test(c) ? 0 : /[SsFf]/.test(c) ? 1 : null;
      let pos = 0;
      for (let k = 0; k < tok.length; k++) {
        let idx = pos, s = tok[k];
        if (/^\d+$/.test(s) && tok[k + 1]) { idx = +s - 1; s = tok[++k]; }
        const cs = [...s].map(conv).filter(c => c !== null);
        if (idx >= 0 && idx < N.tf && cs.length) { cs.slice(0, 4).forEach((c, j) => { keys.tf[idx][j] = c; }); n2++; }
        pos = idx + 1;
      }
    }
    repaint(); toast(n1 || n2 ? `Đã điền ${n1} câu Phần I${n2 ? `, ${n2} câu Phần II` : ''} — nhớ bấm Lưu đáp án` : 'Không nhận ra chuỗi đáp án');
  };
  const collect = () => {
    $$('.pe-q[data-k="short"]', grid).forEach(r => { const v = $('.pe-short', r).value.trim().replace(/\./g, ','); keys.short[+r.dataset.i] = v || null; });
    keys.sol = {}; $$('[data-solta]', grid).forEach(t => { const v = t.value.trim(); if (v) keys.sol[t.dataset.solta] = v; });
    return keys;
  };
  const save = async () => {
    const r = await api.patch('/api/photo-exams/' + id, {keys: collect()});
    const g = r && r.regraded;
    toast(g && g.changed ? `Đã lưu đáp án · chấm lại ${g.submissions || 0} bài nộp, ${g.practice || 0} lượt luyện` : 'Đã lưu đáp án');
  };
  $('#pe-savekeys').onclick = () => save().catch(fail);
  $('#pe-lib').onclick = async () => { try { await save(); await pePublish(await api.get('/api/photo-exams/' + id), 'lib'); } catch (e) { fail(e); } };
  $('#pe-assign').onclick = async () => { try { await save(); await pePublish(await api.get('/api/photo-exams/' + id), 'assign'); } catch (e) { fail(e); } };
}
/* ---------- Trình cắt câu: kéo đường cắt trên ảnh đề → ảnh riêng từng câu ---------- */
const PC_SEC = [['mcq', 'I. Trắc nghiệm'], ['tf', 'II. Đúng-sai'], ['short', 'III. Trả lời ngắn'], ['essay', 'IV. Tự luận']];
const PC_RE_Q = /^[\s|\[(]*c[aâăáàảãạấầẩẫậắằẳẵặ]u\s*(?:h[oỏóòõọ]i\s*)?(\d{1,3})\b/i;
// "PHẦN II" — OCR hay đọc sai dấu (PHÀN, PHẢN, PHẨN…) và số La Mã (Il, lI, 11, IL) → nhận mọi biến thể rồi chuẩn hóa
const PC_RE_SEC = /^[\s|\[(]*P\s?H\s?[^\s\d]{1,3}\s?N\s*[.:]?\s*(IV|[IL1l|]{1,3}|[2-4])(?![A-Za-z0-9])/i;
const pcSecNo = g => /^[2-4]$/.test(g) ? +g : ({I: 1, II: 2, III: 3, IV: 4})[g.toUpperCase().replace(/[L1|]/g, 'I')] || 0;
const pcClamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pcLoadImg = src => new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('Không tải được ảnh trang đề')); im.src = src; });
function pcCanvas(im, w) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = Math.max(1, Math.round(w * im.naturalHeight / im.naturalWidth));
  const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
  return cv;
}
/* Đánh số đoạn qua các trang: trả {res[p][s] = {skip} | {q, cont}, n} */
function pcNumber(st) {
  let q = 0, any = false; const res = [];
  st.pages.forEach((pg, p) => {
    res[p] = [];
    for (let s = 0; s <= pg.lines.length; s++) {
      if (pg.skip.includes(s)) { res[p][s] = {skip: true}; continue; }
      const cont = pg.cont.includes(s) && any;
      if (!cont) q++;
      any = true; res[p][s] = {q, cont};
    }
  });
  return {res, n: q};
}
const pcBounds = (pg, s) => [s ? pg.lines[s - 1] : 0, s < pg.lines.length ? pg.lines[s] : 1];
/* Dự phòng: tìm các dải trắng ngang (khoảng cách giữa các câu) */
function pcGaps(im) {
  const W = 300, cv = pcCanvas(im, W), H = cv.height, d = cv.getContext('2d').getImageData(0, 0, W, H).data;
  const lum = new Float32Array(W * H); let sum = 0;
  for (let i = 0; i < W * H; i++) { const l = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; lum[i] = l; sum += l; }
  const thr = sum / (W * H) * 0.7, blank = [];
  for (let y = 0; y < H; y++) { let c = 0; for (let x = 0; x < W; x++) if (lum[y * W + x] < thr) c++; blank.push(c / W <= 0.008); }
  const out = []; let y = 0;
  while (y < H) {
    if (!blank[y]) { y++; continue; }
    let e = y; while (e < H && blank[e]) e++;
    if (y > 0 && e < H && (e - y) / H >= 0.012) out.push({y: (y + e) / 2 / H, len: (e - y) / H});
    y = e;
  }
  return out;
}
/* Vùng có chữ của một đoạn ảnh (bỏ lề trắng): trả {x0,x1,y0,y1} theo tọa độ ảnh gốc */
function pcInk(im, sy, sh) {
  const SW = 360, SH = Math.max(4, Math.min(600, Math.round(sh * SW / im.naturalWidth)));
  const c = document.createElement('canvas'); c.width = SW; c.height = SH;
  const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(im, 0, sy, im.naturalWidth, sh, 0, 0, SW, SH);
  let d; try { d = g.getImageData(0, 0, SW, SH).data; } catch (e) { return {x0: 0, x1: im.naturalWidth, y0: sy, y1: sy + sh}; }
  let sum = 0; for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
  const thr = sum / (SW * SH) * 0.72, col = new Uint16Array(SW), row = new Uint16Array(SH);
  for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) { const i = (y * SW + x) * 4; if (d[i] + d[i + 1] + d[i + 2] < thr) { col[x]++; row[y]++; } }
  const first = (a, n, min) => { for (let i = 0; i < n; i++) if (a[i] > min) return i; return -1; };
  const last = (a, n, min) => { for (let i = n - 1; i >= 0; i--) if (a[i] > min) return i; return -1; };
  const cx0 = first(col, SW, 0), cx1 = last(col, SW, 0), ry0 = first(row, SH, 0), ry1 = last(row, SH, 0);
  if (cx0 < 0 || ry0 < 0) return null;   // đoạn trắng hoàn toàn
  const kx = im.naturalWidth / SW, ky = sh / SH;
  return {x0: cx0 * kx, x1: (cx1 + 1) * kx, y0: sy + ry0 * ky, y1: sy + (ry1 + 1) * ky};
}
/* Cắt các đoạn của một câu từ ảnh gốc, bỏ lề trắng (trái/phải theo vùng chữ chung, trên/dưới từng đoạn), ghép dọc, lề 12px, rộng tối đa 1400px */
function pcRender(st, segs) {
  let parts = segs.map(([p, s]) => {
    const im = st.imgs[p], [y0, y1] = pcBounds(st.pages[p], s), sy = y0 * im.naturalHeight, sh = Math.max(1, (y1 - y0) * im.naturalHeight);
    return {im, sy, sh, ink: pcInk(im, sy, sh)};
  });
  const inked = parts.filter(t => t.ink); if (inked.length) parts = inked;
  const nw = Math.max(...parts.map(t => t.im.naturalWidth)), padX = nw * 0.015;
  let x0 = Math.max(0, Math.min(...parts.map(t => t.ink ? t.ink.x0 : 0)) - padX), x1 = Math.min(nw, Math.max(...parts.map(t => t.ink ? t.ink.x1 : nw)) + padX);
  if (x1 - x0 < nw * 0.25) { x0 = 0; x1 = nw; }   // vùng chữ quá hẹp (nhiễu) → giữ nguyên chiều ngang
  const sw = x1 - x0, W = Math.min(1400, Math.round(sw));
  parts = parts.map(t => {
    const padY = t.im.naturalHeight * 0.006, a = t.ink ? Math.max(t.sy, t.ink.y0 - padY) : t.sy, b = t.ink ? Math.min(t.sy + t.sh, t.ink.y1 + padY) : t.sy + t.sh;
    const sh = Math.max(1, b - a);
    return {im: t.im, sy: a, sh, dh: Math.max(1, Math.round(sh * W / sw))};
  });
  const cv = document.createElement('canvas'); cv.width = W + 24; cv.height = parts.reduce((a, b) => a + b.dh, 0) + 24;
  const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
  let y = 12; parts.forEach(t => { cx.drawImage(t.im, x0, t.sy, sw, t.sh, 12, y, W, t.dh); y += t.dh; });
  let q = 0.85, url = cv.toDataURL('image/jpeg', q);
  while (url.length > 3.8e6 && q > 0.5) { q -= 0.15; url = cv.toDataURL('image/jpeg', q); }
  return url;
}
async function peCut(id) {
  const d = await api.get('/api/photo-exams/' + id);
  const pageIds = d.pages || [];
  if (!pageIds.length) { toast('Đề này chưa có ảnh trang để cắt'); return peFill(id); }
  view.innerHTML = '<div class="card"><div class="empty">Đang tải ảnh đề…</div></div>';
  let imgs;
  try { imgs = await Promise.all(pageIds.map(i => pcLoadImg(peImg(i)))); } catch (e) { fail(e); return peFill(id); }
  const L0 = d.layout || {};
  const st = window.__pcState = {layout: {mcq: L0.mcq || 0, tf: L0.tf || 0, short: L0.short || 0, essay: L0.essay || 0}, layoutChanged: false, pages: pageIds.map(() => ({lines: [], skip: [], cont: []})), imgs, busy: '', detLay: null};
  const used = !!(d.used && (d.used.submissions || d.used.attempts));
  const total = () => st.layout.mcq + st.layout.tf + st.layout.short + st.layout.essay;
  const secOf = q => { let c = 0; for (const [k, l] of PC_SEC) { c += st.layout[k]; if (q <= c) return l; } return 'Thừa so với số câu'; };
  let hasCuts = false;
  const C = d.cuts;
  if (C && Array.isArray(C.pages) && C.pages.length === pageIds.length) {
    const ok = C.pages.every(pg => pg && Array.isArray(pg.lines) && pg.lines.every(v => typeof v === 'number' && v >= 0 && v <= 1));
    if (ok) {
      st.pages = C.pages.map(pg => { const lines = pg.lines.slice().sort((a, b) => a - b), mx = lines.length; const f = a => [...new Set((Array.isArray(a) ? a : []).filter(v => Number.isInteger(v) && v >= 0 && v <= mx))]; return {lines, skip: f(pg.skip), cont: f(pg.cont)}; });
      hasCuts = true;
    }
  }
  view.innerHTML = `<div class="card pc-wrap"><div class="pc-bar"><div class="pc-btns"><button type="button" class="btn btn-outline sm" id="pc-back">← Quay lại</button><b style="font-size:15px;margin:0 4px">✂ Cắt câu · ${esc(d.title)}</b>
    <button type="button" class="btn btn-outline sm" id="pc-auto">🪄 Tự dò câu</button> <button type="button" class="btn btn-outline sm" id="pc-add">＋ Thêm đường cắt</button> <button type="button" class="btn btn-blue sm" id="pc-save">💾 Lưu & cắt câu</button></div>
    <div class="pc-status" id="pc-status"></div></div>
    <p class="pc-help">Kéo đường đỏ để chỉnh vị trí cắt; bấm vào vùng trống của trang để thêm đường cắt mới, bấm ✕ để xóa. Mỗi đoạn giữa hai đường là một câu. Dùng <b>Bỏ qua</b> cho phần đầu đề, hướng dẫn, tiêu đề phần; dùng <b>Nối câu trước</b> khi câu bị ngắt sang trang sau.</p>
    <div id="pc-pages">${pageIds.map((_, p) => `<div class="pc-page" data-p="${p}"><img src="${esc(imgs[p].src)}" alt="Trang ${p + 1}" draggable="false"><div class="pc-ov" data-p="${p}"></div><span class="pc-pn">Trang ${p + 1}/${pageIds.length}</span></div>`).join('')}</div></div>`;
  const root = $('.pc-wrap', view), box = $('#pc-status'), pagesEl = $('#pc-pages');
  const alive = () => document.body.contains(root);
  const setBtns = () => ['#pc-auto', '#pc-add', '#pc-save', '#pc-back'].forEach(s => { const b = $(s); if (b && s !== '#pc-back') b.disabled = !!st.busy; });
  function paintStatus() {
    const {n} = pcNumber(st), T = total();
    setBtns();
    if (st.busy) { box.className = 'pc-status busy'; box.innerHTML = esc(st.busy); return; }
    let h;
    if (n === T) { box.className = 'pc-status ok'; h = `Đã cắt ${n}/${T} câu ✓`; }
    else {
      box.className = 'pc-status warn';
      h = `Đã cắt ${n}/${T} câu — ${n < T ? `thiếu ${T - n}` : `thừa ${n - T}`} câu so với số câu theo phần. <small>${n < T ? 'Thêm đường cắt, hoặc bấm Tự dò câu.' : 'Xóa bớt đường cắt, hoặc bật Bỏ qua cho đoạn tiêu đề / hướng dẫn.'} Câu bị ngắt sang trang sau: bật “Nối câu trước”.</small>`;
    }
    const dl = st.detLay;
    if (dl) {
      const dt = dl.mcq + dl.tf + dl.short + dl.essay, same = PC_SEC.every(([k]) => dl[k] === st.layout[k]);
      h += ` <small>Dò theo PHẦN: I ${dl.mcq} · II ${dl.tf} · III ${dl.short} · IV ${dl.essay} (tổng ${dt})</small>`;
      if (!same && !used) h += ` <button type="button" class="btn btn-outline sm" id="pc-uselay">Dùng số câu theo phần đã dò</button>`;
    }
    box.innerHTML = h;
    const ul = $('#pc-uselay', box);
    if (ul) ul.onclick = () => {
      const t = dl.mcq + dl.tf + dl.short + dl.essay;
      if (t < 1 || t > 120 || dl.tf > 40) return toast('Số câu dò được không hợp lệ (tổng 1–120, đúng/sai tối đa 40)');
      st.layout = {mcq: dl.mcq, tf: dl.tf, short: dl.short, essay: dl.essay}; st.layoutChanged = true; paint(); toast('Đã đổi số câu từng phần theo kết quả dò, sẽ áp dụng khi bấm Lưu');
    };
  }
  const placeSegs = p => {
    const pg = st.pages[p];
    $$(`.pc-seg[data-p="${p}"]`, pagesEl).forEach(el => { const [a, b] = pcBounds(pg, +el.dataset.s); el.style.top = a * 100 + '%'; el.style.height = Math.max(0, b - a) * 100 + '%'; });
  };
  function paint() {
    const {res} = pcNumber(st);
    st.pages.forEach((pg, p) => {
      let h = '';
      for (let s = 0; s <= pg.lines.length; s++) {
        const r = res[p][s], [a, b] = pcBounds(pg, s);
        const cls = r.skip ? 'skip' : r.cont ? 'cont' : '', attr = r.skip ? 'data-skip="1"' : `data-q="${r.q}"${r.cont ? ' data-cont="1"' : ''}`;
        const lab = r.skip ? '<b>Bỏ qua</b>' : r.cont ? `<b>↳ nối câu ${r.q}</b>` : `<b>Câu ${r.q}</b> <small>${secOf(r.q)}</small>`;
        h += `<div class="pc-seg ${cls}" data-p="${p}" data-s="${s}" ${attr} style="top:${a * 100}%;height:${Math.max(0, b - a) * 100}%"><div class="pc-tag">${lab}
          <button type="button" class="pc-b ${r.skip ? 'on' : ''}" data-skip-toggle aria-pressed="${!!r.skip}">Bỏ qua</button>${p === 0 && s === 0 ? '' : `<button type="button" class="pc-b ${pg.cont.includes(s) && !r.skip ? 'on' : ''}" data-cont-toggle aria-pressed="${pg.cont.includes(s)}">Nối câu trước</button>`}</div></div>`;
      }
      pg.lines.forEach((y, i) => { h += `<div class="pc-line" data-p="${p}" data-i="${i}" style="top:${y * 100}%"><button type="button" class="pc-x" data-del title="Xóa đường cắt" aria-label="Xóa đường cắt">✕</button></div>`; });
      $(`.pc-ov[data-p="${p}"]`, pagesEl).innerHTML = h;
    });
    paintStatus();
  }
  const addLine = (p, y) => {
    const pg = st.pages[p]; y = pcClamp(y, 0.005, 0.995);
    if (pg.lines.some(v => Math.abs(v - y) < 0.006)) return;
    const k = pg.lines.filter(v => v < y).length;
    pg.lines.splice(k, 0, y);
    pg.skip = pg.skip.flatMap(s => s < k ? [s] : s === k ? [k, k + 1] : [s + 1]);
    pg.cont = pg.cont.flatMap(s => s < k ? [s] : s === k ? [k] : [s + 1]);
    paint();
  };
  const delLine = (p, i) => {
    const pg = st.pages[p]; pg.lines.splice(i, 1);
    const f = a => a.filter(s => s !== i + 1).map(s => s > i + 1 ? s - 1 : s);
    pg.skip = f(pg.skip); pg.cont = f(pg.cont); paint();
  };
  const tog = (arr, other, s) => { const k = arr.indexOf(s); if (k >= 0) arr.splice(k, 1); else { arr.push(s); const j = other.indexOf(s); if (j >= 0) other.splice(j, 1); } };
  pagesEl.addEventListener('click', e => {
    if (st.busy) return;
    const seg = e.target.closest('.pc-seg'), ln = e.target.closest('.pc-line');
    if (e.target.closest('[data-skip-toggle]')) { const pg = st.pages[+seg.dataset.p]; tog(pg.skip, pg.cont, +seg.dataset.s); return paint(); }
    if (e.target.closest('[data-cont-toggle]')) { const pg = st.pages[+seg.dataset.p]; tog(pg.cont, pg.skip, +seg.dataset.s); return paint(); }
    if (e.target.closest('[data-del]')) return delLine(+ln.dataset.p, +ln.dataset.i);
    if (e.target.classList.contains('pc-ov')) { const r = e.target.getBoundingClientRect(); addLine(+e.target.dataset.p, (e.clientY - r.top) / r.height); }
  });
  pagesEl.addEventListener('pointerdown', e => {
    const ln = e.target.closest('.pc-line');
    if (!ln || e.target.closest('.pc-x') || st.busy) return;
    e.preventDefault();
    const p = +ln.dataset.p, i = +ln.dataset.i, pg = st.pages[p], ov = ln.parentNode;
    try { ln.setPointerCapture(e.pointerId); } catch (er) { /* bỏ qua */ }
    const mv = ev => {
      const r = ov.getBoundingClientRect(), lo = (i > 0 ? pg.lines[i - 1] : 0) + 0.004, hi = Math.max(lo, (i < pg.lines.length - 1 ? pg.lines[i + 1] : 1) - 0.004);
      pg.lines[i] = pcClamp((ev.clientY - r.top) / r.height, lo, hi); ln.style.top = pg.lines[i] * 100 + '%'; placeSegs(p);
    };
    const up = () => { ln.removeEventListener('pointermove', mv); ln.removeEventListener('pointerup', up); ln.removeEventListener('pointercancel', up); paint(); };
    ln.addEventListener('pointermove', mv); ln.addEventListener('pointerup', up); ln.addEventListener('pointercancel', up);
  });
  $('#pc-back').onclick = () => { if (!st.busy) peFill(id).catch(fail); };
  $('#pc-add').onclick = () => {
    const mid = innerHeight / 2; let p = 0, y = 0.5, best = 1e9;
    $$('.pc-page', pagesEl).forEach((el, i) => { const r = el.getBoundingClientRect(); const dist = mid < r.top ? r.top - mid : mid > r.bottom ? mid - r.bottom : 0; if (dist < best) { best = dist; p = i; y = pcClamp((mid - r.top) / r.height, 0.02, 0.98); } });
    addLine(p, y);
  };

  /* Tự dò câu: OCR theo dòng; không được thì tìm khoảng trắng */
  async function autoDetect(first) {
    if (st.busy) return;
    const np = pageIds.length, ocr = window.LBPhoto && window.LBPhoto.ocrLines;
    const events = pageIds.map(() => []), others = pageIds.map(() => []);
    let ocrOk = false, ocrErr = '';
    try {
      if (ocr) {
        for (let p = 0; p < np; p++) {
          st.busy = `Đang đọc trang ${p + 1}/${np}…`; paintStatus();
          const cv = pcCanvas(imgs[p], 1400), H = cv.height;
          const lines = (await window.LBPhoto.ocrLines(cv) || []).slice().sort((a, b) => a.y0 - b.y0);
          for (const l of lines) {
            const t = String(l.text || '').trim(), y = l.y0 / H;
            let m;
            if ((m = t.match(PC_RE_SEC))) events[p].push({t: 'sec', y, num: pcSecNo(m[1])});
            else if (PC_RE_Q.test(t)) events[p].push({t: 'q', y});
            else if (t) others[p].push(y);
          }
        }
        ocrOk = true;
      } else ocrErr = 'Chưa có công cụ đọc chữ';
    } catch (er) { ocrErr = er && er.message || 'Đọc chữ lỗi'; }
    if (!alive()) return;
    const nq = events.reduce((a, e) => a + e.filter(x => x.t === 'q').length, 0);
    let msg;
    if (ocrOk && nq >= 2) {
      const counts = [0, 0, 0, 0, 0]; let cur = 0, sawSec = false, lastQ = false;
      st.pages = pageIds.map((_, p) => {
        const evs = events[p], lines = [], skip = [], cont = [], types = []; let seg0 = null;
        for (const ev of evs) {
          const y = Math.max(0, ev.t === 'q' ? ev.y - 0.006 : ev.y);
          if (ev.t === 'sec') { cur = ev.num; sawSec = true; } else counts[cur || 1]++;
          if (y < 0.012) { seg0 = ev.t; continue; }
          if (lines.length && y - lines[lines.length - 1] < 0.004) { if (ev.t === 'q') types[lines.length] = 'q'; continue; }
          lines.push(y); types[lines.length] = ev.t;
        }
        const firstY = evs.length ? evs[0].y : 1, textAbove = others[p].some(y => y < firstY - 0.01);
        if (seg0 === 'sec') skip.push(0);
        else if (!seg0) { if (p === 0 || !textAbove) skip.push(0); else if (lastQ) cont.push(0); }
        types.forEach((t, s) => { if (t === 'sec') skip.push(s); });
        if (lines.length && 1 - lines[lines.length - 1] < 0.02 && !skip.includes(lines.length)) skip.push(lines.length);
        lastQ = !skip.includes(lines.length);
        return {lines, skip, cont};
      });
      st.detLay = sawSec ? {mcq: counts[1], tf: counts[2], short: counts[3], essay: counts[4]} : null;
      msg = `Đã dò được ${pcNumber(st).n} câu`;
    } else {
      st.busy = 'Đang tìm khoảng trắng giữa các câu…'; paintStatus();
      await new Promise(r => setTimeout(r, 30));
      const cands = [];
      imgs.forEach((im, p) => { try { pcGaps(im).forEach(g => cands.push({p, ...g})); } catch (er) { /* bỏ qua */ } });
      const k = pcClamp(total() - np, 0, cands.length), pick = cands.slice().sort((a, b) => b.len - a.len).slice(0, k);
      st.pages = pageIds.map((_, p) => ({lines: pick.filter(g => g.p === p).map(g => g.y).sort((a, b) => a - b), skip: [], cont: []}));
      st.detLay = null;
      msg = (ocrErr ? `Không đọc được chữ (${ocrErr}). ` : 'Chữ trong ảnh quá ít để nhận ra “Câu …”. ') + `Đã chia theo khoảng trắng thành ${pcNumber(st).n} đoạn; hãy kiểm tra và chỉnh lại.`;
    }
    st.busy = ''; paint(); toast(msg);
  }
  $('#pc-auto').onclick = () => {
    if (st.pages.some(pg => pg.lines.length) && !confirm('Tự dò lại sẽ thay toàn bộ đường cắt hiện có. Tiếp tục?')) return;
    autoDetect(false).catch(er => { st.busy = ''; paint(); fail(er); });
  };

  /* Lưu: cắt từ ảnh gốc, tải lên từng câu, rồi PATCH */
  $('#pc-save').onclick = async () => {
    if (st.busy) return;
    const {res, n} = pcNumber(st), T = total();
    if (!n) return toast('Chưa có câu nào được cắt. Hãy thêm đường cắt hoặc bấm Tự dò câu');
    if (n < T && !confirm(`Mới cắt ${n}/${T} câu. Các câu còn lại sẽ chưa có ảnh. Vẫn lưu?`)) return;
    if (n > T && !confirm(`Đã cắt ${n} câu nhưng đề chỉ có ${T} câu. Ảnh các câu thừa sẽ bị bỏ. Vẫn lưu?`)) return;
    if (!window.LBPhoto || !window.LBPhoto.upload) return toast('Chưa tải được công cụ tải ảnh lên');
    const qs = [];
    st.pages.forEach((pg, p) => res[p].forEach((r, s) => { if (r.skip) return; (qs[r.q - 1] = qs[r.q - 1] || []).push([p, s]); }));
    const m = Math.min(n, T), qimgs = new Array(T).fill(null);
    try {
      for (let k = 0; k < m; k++) {
        st.busy = `Đang lưu ảnh câu ${k + 1}/${m}…`; paintStatus();
        await new Promise(r => setTimeout(r, 0));
        qimgs[k] = await window.LBPhoto.upload(pcRender(st, qs[k]));
      }
      st.busy = 'Đang lưu đề…'; paintStatus();
      const cuts = {v: 1, pages: st.pages.map(pg => ({lines: pg.lines.map(v => Math.round(v * 10000) / 10000), skip: pg.skip.slice().sort((a, b) => a - b), cont: pg.cont.slice().sort((a, b) => a - b)}))};
      const body = {qimgs, cuts}; if (st.layoutChanged) body.layout = st.layout;
      await api.patch('/api/photo-exams/' + id, body);
      st.busy = ''; toast(`Đã cắt và lưu ${m} câu`);
      await peFill(id);
    } catch (er) { st.busy = ''; if (alive()) paint(); fail(er); }
  };
  paint();
  if (!hasCuts) autoDetect(true).catch(er => { st.busy = ''; if (alive()) paint(); fail(er); });
}
/* Công bố đề (dựng exam) rồi đưa vào kho hoặc giao bài */
async function pePublish(x, mode) {
  const nq = x.layout ? (x.layout.mcq || 0) + (x.layout.tf || 0) + (x.layout.short || 0) : x.n_questions;
  if ((x.n_keyed || 0) < nq && !confirm(`Mới có đáp án ${x.n_keyed || 0}/${nq} câu. Câu chưa có đáp án sẽ không được chấm (giống câu tự luận); bạn có thể bổ sung đáp án sau và hệ thống sẽ chấm lại. Vẫn tiếp tục?`)) return;
  const r = await api.post(`/api/photo-exams/${x.id}/exam`, {});
  if (mode === 'lib') {
    let sections = []; try { sections = [...new Set(((await api.get('/api/library')).items || []).map(z => z.section).filter(Boolean))]; } catch (e) { /* bỏ qua */ }
    await window.LBLib.form({heading: 'Đưa vào kho đề', title: x.title, sections, submitLabel: '✓ Thêm vào kho', save: async p => { await api.post('/api/library', {...p, exam_id: r.exam_id}); toast('Đã đưa vào kho đề'); if (tab === 'photo') drawPhoto(); }});
  } else await peAssign(x, r.variations);
}
async function peAssign(x, variations) {
  const cls = (await api.get('/api/classes')).classes || [];
  if (!cls.length) return toast('Chưa có lớp nào để giao bài');
  const m = modal(`<h2>📤 Giao bài · ${esc(x.title)}</h2>
    <label class="lb-field"><span>LỚP</span><select id="pa-c">${cls.map(c => `<option value="${c.id}">${esc(c.name)} (${c.students} HS)</option>`).join('')}</select></label>
    <label class="lb-field"><span>TIÊU ĐỀ BÀI</span><input id="pa-t" maxlength="150" value="${esc(x.title)}"></label>
    <div class="pe-lay" style="grid-template-columns:repeat(3,minmax(0,1fr))"><label class="lb-field"><span>HẠN NỘP</span><input id="pa-due" type="datetime-local"></label><label class="lb-field"><span>THỜI GIAN (PHÚT, 0 = TỰ DO)</span><input id="pa-min" type="number" min="0" max="300" value="0"></label><label class="lb-field"><span>SỐ LẦN LÀM</span><input id="pa-try" type="number" min="1" max="10" value="1"></label></div>
    <label class="lb-field"><span>HỌC SINH XEM ĐÁP ÁN</span><select id="pa-show"><option value="1">Ngay sau khi nộp bài</option><option value="2">Sau khi hết hạn nộp (hoặc khi đóng bài)</option><option value="0">Không cho xem</option></select></label>
    <label style="display:flex;gap:8px;align-items:flex-start;margin-top:4px"><input type="checkbox" id="pa-cb" checked style="margin-top:3px"><span>Được <b>cộng điểm</b> khi đạt mức thưởng</span></label>
    <label style="display:flex;gap:8px;align-items:flex-start;margin-top:2px"><input type="checkbox" id="pa-cn" checked style="margin-top:3px"><span>Bị <b>trừ điểm</b> khi quá hạn mà chưa nộp</span></label>
    <label style="display:flex;gap:8px;align-items:flex-start;margin-top:2px"><input type="checkbox" id="pa-pr" checked style="margin-top:3px"><span>Giám sát chống gian lận (rời trang, chuyển tab, chụp màn hình…)</span></label>
    <div class="lb-row"><button class="btn btn-blue" id="pa-go">Giao bài</button></div>`, true);
  $('#pa-go', m.b).onclick = async () => {
    const t = $('#pa-t', m.b).value.trim(), dv = $('#pa-due', m.b).value, show = +$('#pa-show', m.b).value;
    if (!t) return toast('Hãy nhập tiêu đề bài');
    if (show === 2 && !dv && !confirm('Chưa đặt hạn nộp: học sinh chỉ xem được đáp án khi bạn bấm “Đóng” bài ở trang quản lý. Tiếp tục?')) return;
    const btn = $('#pa-go', m.b); btn.disabled = true;
    try {
      const r = await api.post('/api/assignments', {title: t, class_id: +$('#pa-c', m.b).value, dist_mode: 'alt',
        due_at: dv ? Math.floor(new Date(dv).getTime() / 1000) : null, duration_min: +$('#pa-min', m.b).value || 0, max_attempts: +$('#pa-try', m.b).value || 1, show_result: show, count_bonus: $('#pa-cb', m.b).checked, count_penalty: $('#pa-cn', m.b).checked, proctor: $('#pa-pr', m.b).checked,
        exam: {title: t, subject: x.subject || '', grade: x.grade || '', topic: '', variations}});
      m.close(); toast(`Đã giao bài cho ${r.students} học sinh`);
    } catch (er) { btn.disabled = false; fail(er); }
  };
}
/* ---------- TAB: bài đã giao ---------- */
const statusPill = a => a.closed ? '<span class="pill bad">Đã đóng</span>' : (a.due_at && a.due_at * 1000 < Date.now() ? '<span class="pill warn">Quá hạn</span>' : '<span class="pill ok">Đang mở</span>');
async function drawAssign() {
  let list = [];
  try { list = (await api.get('/api/assignments')).assignments; } catch (e) { return fail(e); }
  view.innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px"><h2 style="margin:0;font-size:18px">Bài đã giao</h2><a class="btn btn-blue sm" href="teacher-builder.html">＋ Tạo đề & giao bài</a></div>
    ${list.length ? `<table class="tbl"><tr><th>Bài</th><th>Lớp</th><th>Hạn nộp</th><th>Thời gian</th><th>Đã nộp</th><th>Điểm TB</th><th title="Bài này có được cộng điểm thưởng và/hoặc bị trừ điểm phạt không">Tính điểm</th><th>Trạng thái</th><th></th></tr>
    ${list.map(a => `<tr data-a="${a.id}"><td><a href="#" data-x="view" title="Xem đề" style="font-weight:700;color:inherit">${esc(a.title)}</a><br><small style="color:#667085">${fmtDate(a.created_at)}</small></td><td>${esc(a.class_name)}</td><td>${a.due_at ? fmtDate(a.due_at) : 'Không giới hạn'}</td>
      <td>${a.duration_min ? a.duration_min + ' phút' : 'Tự do'}</td><td><a href="#" data-x="res" title="Xem kết quả và bài làm của từng học sinh">${a.submitted}/${a.total}</a></td><td>${fmtScore(a.avg)}</td><td style="white-space:nowrap;font-size:12px"><label title="Tick: học sinh đạt mức thưởng thì được cộng điểm ở bài này" style="cursor:pointer;display:block"><input type="checkbox" data-cp="count_bonus" ${a.count_bonus ? 'checked' : ''}> <span style="color:${a.count_bonus ? '#166534' : '#98a2b3'}">＋ Cộng</span></label><label title="Tick: quá hạn nộp mà chưa nộp bài này thì bị trừ điểm" style="cursor:pointer;display:block;margin-top:2px"><input type="checkbox" data-cp="count_penalty" ${a.count_penalty ? 'checked' : ''}> <span style="color:${a.count_penalty ? '#b91c1c' : '#98a2b3'}">− Trừ</span></label><label title="Giám sát chống gian lận khi làm online: ghi lại rời trang, chuyển tab/ứng dụng, chụp màn hình bằng phím, sao chép đề, mở nhiều tab${a.proctor_max ? ' — tự nộp sau ' + a.proctor_max + ' lần' : ''}" style="cursor:pointer;display:block;margin-top:2px"><input type="checkbox" data-cp="proctor" ${a.proctor ? 'checked' : ''}> <span style="color:${a.proctor ? '#92400e' : '#98a2b3'}">🛡 Giám sát${a.proctor && a.proctor_max ? ' (' + a.proctor_max + ')' : ''}</span></label></td><td>${statusPill(a)}</td>
      <td style="text-align:right;white-space:nowrap"><button class="btn btn-blue sm" data-x="res">Kết quả</button> <button class="btn btn-outline sm" data-x="view" title="Xem nội dung đề, đáp án và lời giải">👁 Xem đề</button> <button class="btn btn-outline sm" data-x="vars" title="Chỉ định / đổi mã đề, giao thêm hoặc bỏ giao cho từng học sinh">🔀 Mã đề</button> <button class="btn btn-outline sm" data-x="print">In đề</button> <button class="btn btn-outline sm" data-x="edit">Gia hạn</button> <button class="btn btn-outline sm" data-x="close">${a.closed ? 'Mở lại' : 'Đóng'}</button> <button class="btn btn-outline sm" data-x="del" style="color:#b91c1c">Xóa</button></td></tr>`).join('')}</table>`
      : '<div class="empty">Chưa giao bài nào.<br>Vào <a href="teacher-builder.html">AI Copilot</a> để tạo đề từ ngân hàng câu hỏi rồi giao cho lớp.</div>'}</div>`;
  $$('[data-cp]').forEach(i => i.onchange = async () => {   // tick / bỏ tick: bài này có cộng điểm / trừ điểm hay không
    const id = +i.closest('tr').dataset.a, a = list.find(x => x.id === id);
    const k = i.dataset.cp, lab = {count_bonus: 'cộng điểm', count_penalty: 'trừ điểm', proctor: 'giám sát chống gian lận'}[k];
    try { await api.patch('/api/assignments/' + id, {[k]: i.checked}); toast(`Bài “${a.title}”: ${i.checked ? 'CÓ' : 'KHÔNG'} ${lab}`); drawAssign(); }
    catch (e) { i.checked = !i.checked; fail(e); }
  });
  $$('[data-x]').forEach(b => b.onclick = async e => {
    e.preventDefault();
    const id = +b.closest('tr').dataset.a, a = list.find(x => x.id === id);
    try {
      if (b.dataset.x === 'view') { const r = await api.get('/api/assignments/' + id); viewExam(a.title, `${esc(a.class_name)} · ${a.duration_min ? a.duration_min + ' phút' : 'không giới hạn thời gian'}`, r.exam.variations); }
      else if (b.dataset.x === 'res') await showResults(a);
      else if (b.dataset.x === 'vars') await editVariations(a);
      else if (b.dataset.x === 'print') await printAssignment(a);
      else if (b.dataset.x === 'edit') editAssignment(a);
      else if (b.dataset.x === 'close') { await api.post(`/api/assignments/${id}/close`, {closed: !a.closed}); drawAssign(); }
      else if (confirm(`Xóa bài “${a.title}” và toàn bộ bài làm của học sinh?`)) { await api.del('/api/assignments/' + id); drawAssign(); }
    } catch (e) { fail(e); }
  });
}
/* ---------- TAB: Kho đề ---------- */
const libTime = (o, c) => o || c ? `${o ? 'Mở ' + fmtDate(o) : 'Mở ngay'}<br>${c ? 'Đóng ' + fmtDate(c) : 'Không đóng'}` : 'Luôn mở';
async function drawLibrary() {
  let list = [];
  try { list = (await api.get('/api/library')).items; } catch (e) { return fail(e); }
  const sections = [...new Set(list.map(x => x.section).filter(Boolean))];
  view.innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px"><h2 style="margin:0;font-size:18px">📚 Kho đề</h2><div class="lb-row"><button class="btn btn-blue sm" id="lib-add">＋ Thêm từ đề đã giao</button><a class="btn btn-outline sm" href="teacher-builder.html">Tạo đề mới</a></div></div>
    <p style="font-size:12px;color:#667085;margin:0 0 10px">Đề cố định thầy cô đưa vào kho cho lớp tự làm, bao nhiêu lần cũng được. Lượt làm không được cộng điểm thưởng. Muốn thêm đề vừa soạn: ở trang tạo đề bấm <b>📚 Đưa vào kho đề…</b>.</p>
    ${list.length ? `<div style="overflow:auto"><table class="tbl" style="min-width:820px"><tr><th>Tên đề · nhóm</th><th>Khối</th><th>Số câu · thời gian</th><th>Lớp</th><th>Mở / đóng</th><th>Lượt làm</th><th></th></tr>
    ${list.map(x => `<tr data-l="${x.id}" style="${x.hidden ? 'opacity:.6' : ''}"><td><a href="#" data-x="view" title="Xem đề" style="font-weight:700;color:inherit">${esc(x.title)}</a>${x.hidden ? ' <span class="pill">Đang ẩn</span>' : ''}<br><small style="color:#667085">${esc(x.section || 'Đề luyện tập')}${x.show_answers ? '' : ' · không xem đáp án'}${x.leaderboard ? '' : ' · không xếp hạng'}</small></td>
      <td>${x.grade ? esc(x.grade) : '—'}</td><td>${x.n_questions} câu${x.n_variations > 1 ? ` · ${x.n_variations} mã đề` : ''}<br><small style="color:#667085">${x.duration_min ? x.duration_min + ' phút' : 'Không giới hạn'}</small></td>
      <td>${(x.classes || []).map(k => esc(k.name)).join(', ') || '—'}</td><td style="font-size:12px">${libTime(x.open_at, x.close_at)}</td>
      <td><a href="#" data-x="res" title="Xem kết quả và bài làm của từng học sinh">${x.attempts} lượt</a><br><small style="color:#667085">${x.students} học sinh</small></td>
      <td style="text-align:right;white-space:nowrap"><button class="btn btn-blue sm" data-x="res">Kết quả</button> <button class="btn btn-outline sm" data-x="view" title="Xem nội dung đề, đáp án và lời giải">👁 Xem đề</button> <button class="btn btn-outline sm" data-x="edit">Sửa</button> <button class="btn btn-outline sm" data-x="hide">${x.hidden ? 'Hiện' : 'Ẩn'}</button> <button class="btn btn-outline sm" data-x="del" style="color:#b91c1c">Xóa</button></td></tr>`).join('')}</table></div>`
      : '<div class="empty">Kho đề đang trống.<br>Bấm “＋ Thêm từ đề đã giao” hoặc tạo đề ở <a href="teacher-builder.html">AI Copilot</a> rồi bấm “Đưa vào kho đề”.</div>'}</div>`;
  $('#lib-add').onclick = () => pickLibraryExam(sections).catch(fail);
  $$('[data-x]', view).forEach(b => b.onclick = async e => {
    e.preventDefault();
    const id = +b.closest('tr').dataset.l, x = list.find(z => z.id === id);
    try {
      if (b.dataset.x === 'view') { const r = await api.get('/api/library/' + id); viewExam(x.title, `${esc(x.section || 'Đề luyện tập')} · ${x.duration_min ? x.duration_min + ' phút' : 'không giới hạn thời gian'}`, r.exam.variations); }
      else if (b.dataset.x === 'res') await libraryResults(x);
      else if (b.dataset.x === 'edit') await window.LBLib.form({heading: 'Sửa đề trong kho', item: x, sections, save: async p => { await api.patch('/api/library/' + id, p); toast('Đã cập nhật'); drawLibrary(); }});
      else if (b.dataset.x === 'hide') { await api.patch('/api/library/' + id, {hidden: !x.hidden}); toast(x.hidden ? 'Đã hiện đề' : 'Đã ẩn đề với học sinh'); drawLibrary(); }
      else if (confirm(`Xóa “${x.title}” khỏi kho đề? Các lượt làm cũ của học sinh vẫn được giữ trong lịch sử tự luyện.`)) { await api.del('/api/library/' + id); toast('Đã xóa khỏi kho'); drawLibrary(); }
    } catch (e) { fail(e); }
  });
}
async function pickLibraryExam(sections) {
  const r = await api.get('/api/library/exams'), exams = r.exams || [];
  const m = modal(`<h2>＋ Thêm từ đề đã giao</h2><p style="font-size:12px;color:#667085;margin:0 0 8px">Chọn một đề thầy cô từng giao để đưa vào kho.</p>
    <div style="max-height:52vh;overflow:auto">${exams.length ? `<table class="tbl"><tr><th>Đề</th><th>Số câu</th><th>Ngày tạo</th><th></th></tr>${exams.map(e => `<tr data-e="${e.id}"><td><b>${esc(e.title)}</b></td><td>${e.n_questions}${e.n_variations > 1 ? ` · ${e.n_variations} mã đề` : ''}</td><td>${fmtDate(e.created_at)}</td><td><button class="btn btn-blue sm" data-pick="1">Chọn</button></td></tr>`).join('')}</table>` : '<div class="empty">Chưa có đề nào đã giao. Hãy tạo đề ở <a href="teacher-builder.html">AI Copilot</a> rồi bấm “Đưa vào kho đề”.</div>'}</div>`, true);
  $$('[data-pick]', m.b).forEach(b => b.onclick = () => {
    const e = exams.find(z => z.id === +b.closest('tr').dataset.e);
    m.close();
    window.LBLib.form({heading: 'Đưa vào kho đề', title: e.title, sections, submitLabel: '✓ Thêm vào kho', save: async p => { await api.post('/api/library', {...p, exam_id: e.id}); toast('Đã đưa vào kho đề'); drawLibrary(); }}).catch(fail);
  });
}
/* Giáo viên xem một bài làm kho đề của học sinh (cùng tuyến với bài tự luyện) */
async function viewPracticeOf(sid, pid) {
  const d = await api.get(`/api/students/${sid}/practice/${pid}`);
  const mv = modal(`<h2>${esc(d.title)}</h2><p style="font-size:13px">${esc(d.student)} · điểm <b>${fmtScore(d.score10)}</b>/10 · đúng ${fmtScore(d.score)}/${d.max} câu</p>
    <div style="max-height:60vh;overflow:auto">${window.LBX.reviewHTML(d.questions, d.details, 'Học sinh chọn', undefined, {fix: true, src: true})}</div>`, true);
  bindFixAnswer(mv.b, d.questions, i => (d.details[i] || {}).key, `/api/students/${sid}/practice/${pid}/fix-answer`, () => { mv.close(); viewPracticeOf(sid, pid).catch(fail); });
}
async function libraryResults(x) {
  const R = await api.get(`/api/library/${x.id}/results`), rows = R.rows || [];
  const m = modal(`<h2>Kết quả · ${esc(R.title || x.title)}</h2><p style="font-size:12px;color:#667085;margin:0 0 8px">${rows.filter(r => r.attempts).length}/${rows.length} học sinh đã làm · bấm tên học sinh để xem bài gần nhất, hoặc chọn từng lần làm</p>
    <div style="max-height:56vh;overflow:auto">${rows.length ? `<table class="tbl"><tr><th>Hạng</th><th>Học sinh</th><th>Lớp</th><th>Số lần</th><th>Cao nhất</th><th>Thời gian</th><th>Gần nhất</th><th>Lần cuối</th></tr>
    ${rows.map((r, i) => `<tr><td>${r.rank != null ? '<b>' + r.rank + '</b>' : '—'}</td><td>${r.attempts && (r.practice_ids || []).length ? `<a href="#" data-v="${i}" title="Xem bài làm gần nhất" style="font-weight:700">${esc(r.name)}</a>` : `<b>${esc(r.name)}</b>`}<br><small style="color:#667085">${esc(r.username || '')}</small></td><td>${esc(r.class_name || '')}</td>
      <td style="white-space:nowrap">${r.attempts && (r.practice_ids || []).length ? r.practice_ids.slice().reverse().map((pid, k) => `<button class="btn btn-outline sm" data-pv="${i}:${pid}" title="Xem bài làm lần ${k + 1}" style="padding:2px 7px;margin:1px">Lần ${k + 1}</button>`).join('') : '<span style="color:#98a2b3">0</span>'}</td>
      <td>${r.attempts ? '<b>' + fmtScore(r.best10) + '</b>' : '—'}</td><td>${r.best_spent_sec != null ? String(Math.floor(r.best_spent_sec / 60)).padStart(2, '0') + ':' + String(r.best_spent_sec % 60).padStart(2, '0') : '—'}</td><td>${r.attempts ? fmtScore(r.last10) : '—'}</td><td>${r.last_at ? fmtDate(r.last_at) : '—'}</td></tr>`).join('')}</table>` : '<div class="empty">Chưa gắn lớp nào có học sinh.</div>'}</div>`, true);
  $$('[data-v]', m.b).forEach(b => b.onclick = e => { e.preventDefault(); const r = rows[+b.dataset.v]; viewPracticeOf(r.student_id, r.practice_ids[0]).catch(fail); });
  $$('[data-pv]', m.b).forEach(b => b.onclick = () => { const [i, pid] = b.dataset.pv.split(':').map(Number); viewPracticeOf(rows[i].student_id, pid).catch(fail); });
}
function editAssignment(a) {
  const toLocal = ts => { if (!ts) return ''; const d = new Date(ts * 1000), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  const m = modal(`<h2>Gia hạn · ${esc(a.title)}</h2>
    <label class="lb-field"><span>HẠN NỘP MỚI (để trống = không giới hạn)</span><input id="ad" type="datetime-local" value="${toLocal(a.due_at)}"></label>
    <label class="lb-field"><span>SỐ LẦN LÀM TỐI ĐA (1–10)</span><input id="am" type="number" min="1" max="10" value="${a.max_attempts || 1}"></label>
    <label class="lb-field"><span>HỌC SINH XEM ĐÁP ÁN & LỜI GIẢI</span><select id="ash">${[[1, 'Ngay sau khi nộp bài'], [2, 'Sau khi hết hạn nộp (hoặc khi đóng bài)'], [0, 'Không cho xem']].map(([v, t]) => `<option value="${v}" ${a.show_result === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
    <button class="btn btn-blue" id="as2">Lưu</button>`);
  $('#as2', m.b).onclick = async () => {
    const v = $('#ad', m.b).value, due = v ? Math.floor(new Date(v).getTime() / 1000) : null;
    try { await api.patch('/api/assignments/' + a.id, {due_at: due, max_attempts: Math.min(10, Math.max(1, +$('#am', m.b).value || 1)), show_result: +$('#ash', m.b).value}); m.close(); toast('Đã cập nhật bài giao'); drawAssign(); } catch (e) { fail(e); }
  };
}
/* Chỉ định / đổi mã đề cho từng học sinh của bài đã giao; giao thêm cho em chưa được giao hoặc bỏ giao em chưa làm */
async function editVariations(a) {
  const r = await api.get(`/api/assignments/${a.id}/students`), X = window.LBX, vs = r.variations, roster = r.students;
  const pick = {}, orig = {};
  roster.forEach(s => { pick[s.id] = orig[s.id] = !s.assigned ? 'none' : (s.variation == null ? 'free' : s.variation); });
  const lock = s => s.doing ? 'Đang làm dở: giữ mã đề của lượt đang làm, mã đề mới áp dụng từ lượt sau' : s.started ? 'Đã nộp bài: không bỏ giao được; mã đề mới áp dụng nếu em còn lượt làm lại' : '';
  const m = modal('', true);
  const draw = () => {
    const changed = roster.filter(s => String(pick[s.id]) !== String(orig[s.id]));
    const cnt = vs.map((_, i) => roster.filter(s => pick[s.id] === i).length);
    m.b.innerHTML = `<h2>🔀 Mã đề từng học sinh · ${esc(a.title)}</h2>
      <p style="font-size:12px;color:#667085;margin:0 0 8px">Chọn mã đề cho từng em, giao thêm cho em chưa được giao, hoặc chọn “Không giao”. Các nút chia nhanh chỉ đổi học sinh <b>chưa làm bài</b>; em đã làm vẫn đổi tay được (áp dụng từ lượt làm sau).</p>
      ${X.varPickerHTML(vs, roster, pick, 'ev', lock)}
      <div style="font-size:11px;color:#475467;margin-top:6px">${vs.map((v, i) => `<b>${esc(v.code)}</b>: ${cnt[i]} HS`).join(' · ')}</div>
      <div class="lb-row" style="margin-top:10px"><button class="btn btn-blue" id="ev-save" ${changed.length ? '' : 'disabled'}>💾 Lưu ${changed.length} thay đổi</button><button class="btn btn-outline" id="ev-x">Đóng</button></div>`;
    X.bindVarPicker(m.b, vs, roster, pick, 'ev', draw, s => !s.started);
    $('#ev-x', m.b).onclick = m.close;
    $('#ev-save', m.b).onclick = async () => {
      const bad = changed.filter(s => s.started && pick[s.id] === 'none');
      if (bad.length) return toast(`${bad.map(s => s.name).join(', ')} đã làm bài nên không bỏ giao được`);
      try {
        const res = await api.post(`/api/assignments/${a.id}/students`, {variation_map: Object.fromEntries(changed.map(s => [s.id, pick[s.id]]))});
        m.close(); toast(`Đã cập nhật mã đề cho ${res.changed} học sinh`); drawAssign();
      } catch (e) { fail(e); }
    };
  };
  draw();
}
/* Giám sát làm bài online: ô số lần trong bảng kết quả và chi tiết (theo loại + nhật ký thời điểm tính từ lúc bắt đầu làm) */
const procCell = (p, i) => !p ? '<span style="color:#98a2b3">—</span>' : p.n || (p.ev && p.ev.length) ? `<button class="proc-cnt" data-pr="${i}" title="Bấm để xem chi tiết">${p.n}${p.auto ? ' ⛔' : ''}</button>` : '<span class="proc-cnt zero">0</span>';
function procHTML(p, L) {
  const by = Object.entries(p.by || {}), mmss = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return `<div style="font-size:13px">${p.auto ? '<div class="lb-note" style="background:#fef2f2;border-color:#fecaca;color:#991b1b">⛔ Bài bị <b>tự nộp</b> vì vi phạm đủ số lần giáo viên đặt.</div>' : ''}
    ${by.length ? `<ul style="margin:6px 0 10px;padding-left:18px">${by.map(([k, n]) => `<li>${esc(L[k] || k)}: <b>${n}</b> lần</li>`).join('')}</ul>` : '<p>Không có vi phạm.</p>'}
    ${p.devices > 1 ? `<p style="color:#92400e">Bài được mở trên <b>${p.devices}</b> tab / thiết bị khác nhau.</p>` : ''}
    ${p.ev && p.ev.length ? `<div style="max-height:40vh;overflow:auto"><table class="tbl"><tr><th>Thời điểm (từ lúc bắt đầu)</th><th>Sự kiện</th><th>Vắng mặt</th></tr>${p.ev.map(e => `<tr><td>${mmss(e[0])}</td><td>${esc(L[e[1]] || e[1])}</td><td>${e[2] != null ? e[2] + ' giây' : ''}</td></tr>`).join('')}</table></div>` : ''}
    <p style="font-size:11px;color:#667085;margin-top:8px">Đây là dấu hiệu để thầy cô xem xét, không phải bằng chứng chắc chắn: trang web không biết học sinh rời trang để làm gì, và không phát hiện được chụp màn hình bằng nút cứng điện thoại hay chụp bằng máy khác.</p></div>`;
}
const fmtDur = sec => { if (sec == null) return '—'; const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`; };   // thời gian làm bài: m:ss hoặc h:mm:ss
async function showResults(a) {
  const R = await api.get(`/api/assignments/${a.id}/results`), rs = R.results;
  const st = {done: '<span class="pill ok">Đã nộp</span>', doing: '<span class="pill warn">Đang làm</span>', todo: '<span class="pill">Chưa làm</span>'};
  const m = modal(`<h2>Kết quả · ${esc(a.title)}</h2><p style="font-size:12px;color:#667085;margin:0 0 8px">Lớp ${esc(a.class_name)} · ${a.submitted}/${a.total} đã nộp · điểm TB ${fmtScore(a.avg)} (thang 10, chỉ tính câu chấm tự động; tự luận giáo viên chấm riêng)${R.median_sec != null ? ` · thời gian làm trung vị <b>${fmtDur(R.median_sec)}</b>` : ''}</p>
    <label style="display:flex;gap:6px;align-items:center;font-size:12px;margin:0 0 8px;cursor:pointer"><input type="checkbox" id="rfast"> Chỉ hiện bài làm <b style="color:#b45309">quá nhanh</b> (nghi khoanh bừa: dưới ${R.fast_sec_per_q} giây/câu hoặc chưa bằng 35% thời gian trung vị của lớp) — ${R.fast_n} bài</label>
    ${R.proctor || R.proctor_n ? `<label style="display:flex;gap:6px;align-items:center;font-size:12px;margin:0 0 8px;cursor:pointer"><input type="checkbox" id="rproc"> Chỉ hiện bài có <b style="color:#b91c1c">cảnh báo giám sát</b> (rời trang, chuyển tab/ứng dụng, chụp màn hình, sao chép…) — ${R.proctor_n} học sinh${R.proctor_max ? ` · tự nộp sau ${R.proctor_max} lần` : ''}</label>` : ''}
    <div style="max-height:52vh;overflow:auto"><table class="tbl"><tr><th>Học sinh</th><th>Mã đề</th><th>Trạng thái</th><th>Điểm (10)</th><th title="Từ lúc bấm Bắt đầu làm bài đến lúc nộp">Thời gian làm</th><th title="Số lần vi phạm khi làm online — bấm để xem chi tiết">Giám sát</th><th>Nộp lúc</th><th></th></tr>
    ${rs.map((r, ri) => `<tr data-fast="${r.fast ? 1 : 0}" data-proc="${r.proctor && r.proctor.n ? 1 : 0}" style="${r.fast || (r.proctor && r.proctor.n) ? 'background:#fff7ed' : ''}"><td><b>${esc(r.name)}</b></td><td>${esc(r.code || '—')}</td><td>${st[r.status]}${r.late ? ' <span class="pill bad">Trễ</span>' : ''}</td><td><b>${fmtScore(r.score10)}</b>${r.max ? ` <small style="color:#667085">(${fmtScore(r.score)}/${r.max} câu)</small>` : ''}</td>
      <td style="white-space:nowrap">${r.spent_sec == null ? '<span style="color:#98a2b3">—</span>' : `<b>${fmtDur(r.spent_sec)}</b><div style="font-size:10px;color:#667085">${r.sec_per_q} giây/câu</div>`}${r.fast ? ` <span class="pill bad" title="${esc(r.fast_why)}">⚠ Quá nhanh</span>` : ''}</td><td>${procCell(r.proctor, ri)}</td><td>${fmtDate(r.submitted_at)}</td>
      <td>${r.sub_id ? `<button class="btn btn-outline sm" data-sub="${r.sub_id}">Xem bài</button>` : ''}</td></tr>`).join('')}</table></div>
    <div class="lb-row" style="margin-top:12px"><button class="btn btn-blue" id="rcsv">⬇ Xuất CSV</button></div>`, true);
  const filt = () => { const f = $('#rfast', m.b).checked, p = $('#rproc', m.b) && $('#rproc', m.b).checked; $$('tr[data-fast]', m.b).forEach(tr => { tr.hidden = (f && tr.dataset.fast !== '1') || (p && tr.dataset.proc !== '1'); }); };
  $('#rfast', m.b).onchange = filt; if ($('#rproc', m.b)) $('#rproc', m.b).onchange = filt;
  $$('[data-pr]', m.b).forEach(b => b.onclick = () => { const r = rs[+b.dataset.pr]; modal(`<h2>🛡 Giám sát · ${esc(r.name)}</h2>${procHTML(r.proctor, R.proctor_labels)}`); });
  $('#rcsv', m.b).onclick = () => download(`ket-qua-${a.id}.csv`, 'Học sinh,Tên đăng nhập,Mã đề,Trạng thái,Điểm (thang 10),Số câu đúng,Số câu chấm,Thời gian làm (giây),Giây mỗi câu,Làm quá nhanh,Số lần vi phạm (giám sát),Chi tiết giám sát,Nộp lúc\n' +
    rs.map(r => [r.name, r.username, r.code || '', r.status, r.score10 == null ? '' : r.score10, r.score == null ? '' : r.score, r.max == null ? '' : r.max, r.spent_sec == null ? '' : r.spent_sec, r.sec_per_q == null ? '' : r.sec_per_q, r.fast ? 'có' : '', r.proctor ? r.proctor.n : '', r.proctor ? Object.entries(r.proctor.by || {}).map(([k, n]) => `${R.proctor_labels[k] || k}: ${n}`).join('; ') + (r.proctor.auto ? '; bị tự nộp' : '') : '', r.submitted_at ? fmtDate(r.submitted_at) : ''].map(csvCell).join(',')).join('\n'));
  $$('[data-sub]', m.b).forEach(b => b.onclick = () => viewSubmission(+b.dataset.sub, () => showResults(a).catch(fail)).catch(fail));
}
function bindFixAnswer(root, qs, curOf, url, after) {
  $$('[data-fix]', root).forEach(b => b.onclick = () => {
    const i = +b.dataset.fix, q = qs[i], box = $(`[data-fixbox="${i}"]`, root);
    if (!box.hidden) { box.hidden = true; return; }
    const cur = curOf(i, q), sel = 'padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px';
    let form;
    if (q.t === 'mcq') form = (q.opts || []).map((o, k) => `<label style="display:block;font-size:12px;margin:2px 0"><input type="radio" name="fx${i}" value="${k}" ${cur === k ? 'checked' : ''}> <b>${(q.opts || []).length === 2 ? '' : 'ABCD'[k] + '.'}</b> ${esc(String(o).replace(/<[^>]*>/g, ' ').slice(0, 60)) || '(đáp án dạng ảnh)'}</label>`).join('');
    else if (q.t === 'tf') form = (q.sts || []).map((_, k) => `<label style="font-size:12px;margin-right:12px">${'abcd'[k]}) <select data-tf="${k}" style="${sel}"><option value="0" ${Array.isArray(cur) && cur[k] === 0 ? 'selected' : ''}>Đúng</option><option value="1" ${Array.isArray(cur) && cur[k] === 1 ? 'selected' : ''}>Sai</option></select></label>`).join('');
    else form = `<input data-short value="${esc(String(cur == null ? '' : cur))}" maxlength="60" placeholder="Đáp án đúng (một số)" style="${sel};width:200px">`;
    box.innerHTML = `<div style="border:1px solid #fcd9a6;background:#fffaf0;border-radius:10px;padding:10px;margin-top:6px"><b style="font-size:12px">Chọn đáp án ĐÚNG của câu ${i + 1}</b><div style="margin:6px 0">${form}</div>
      <div style="font-size:11px;color:#92400e;margin-bottom:6px">Đáp án mới được cập nhật ở ngân hàng, mọi đề đã giao và bài tự luyện có câu này; các bài đã nộp được chấm lại ngay.</div>
      <div class="lb-row"><button class="btn btn-blue sm" data-fixgo>Cập nhật & chấm lại</button><button class="btn btn-outline sm" data-fixx>Hủy</button></div></div>`;
    box.hidden = false;
    $('[data-fixx]', box).onclick = () => { box.hidden = true; };
    $('[data-fixgo]', box).onclick = async () => {
      let answer;
      if (q.t === 'mcq') { const r = $(`input[name="fx${i}"]:checked`, box); if (!r) return toast('Hãy chọn đáp án đúng'); answer = +r.value; }
      else if (q.t === 'tf') answer = $$('[data-tf]', box).map(x => +x.value);
      else { answer = $('[data-short]', box).value.trim(); if (!answer) return toast('Hãy nhập đáp án đúng'); }
      try {
        const r = await api.post(url, {qi: i, answer}), f = r.affected;
        toast(`Đã sửa đáp án. Chấm lại ${f.submissions} bài được giao (${f.changed} đổi điểm)${f.practice ? ` và ${f.practice} bài tự luyện (${f.practice_changed} đổi điểm)` : ''}.`);
        after();
      } catch (e) { fail(e); }
    };
  });
}
async function viewSubmission(id, onSaved) {
  const s = await api.get('/api/submissions/' + id), X = window.LBX;
  const given = (q, g) => g == null || g === '' ? '<i>(bỏ trống)</i>' : Array.isArray(g) ? g.map((v, i) => 'abcd'[i] + ':' + (v === 0 ? 'Đ' : v === 1 ? 'S' : '?')).join(' ') : q.t === 'essay' || q.t === 'short' ? esc(g) : (q.opts && q.opts.length === 2 ? q.opts[g] : 'ABCD'[g]);
  const manualN = s.details.filter(d => d.score == null && !(d.auto && d.auto.all)).length, anyGrade = s.details.some(d => d.score == null);
  const num4 = x => Math.round(x * 10000) / 10000;
  const m = modal(`<h2>Bài làm của ${esc(s.student)} · ${esc(s.code)}</h2><p style="font-size:12px;color:#667085" id="sscore">${s.spent_sec != null ? `⏱ Làm trong <b>${fmtDur(s.spent_sec)}</b> (${s.sec_per_q} giây/câu)${s.fast ? ' <span class="pill bad">⚠ Quá nhanh — nghi khoanh bừa</span>' : ''} · ` : ''}Điểm: <b>${fmtScore(s.score)}/${fmtScore(s.max)}</b> ${s.points ? 'điểm' : 'câu'}${manualN ? ` · ${manualN} câu cần giáo viên chấm tay (${s.points ? 'theo thang điểm của từng câu' : 'mỗi câu tối đa 1 điểm'})` : ''}</p>${s.proctor && (s.proctor.n || s.proctor.ev.length) ? `<details style="margin:0 0 8px"><summary style="cursor:pointer;font-size:12px;color:#b91c1c"><b>🛡 Giám sát: ${s.proctor.n} lần vi phạm</b>${s.proctor.auto ? ' · bị tự nộp' : ''} — bấm để xem</summary>${procHTML(s.proctor, s.proctor_labels)}</details>` : ''}<div style="max-height:60vh;overflow:auto">
    ${s.questions.map((q, i) => { const d = s.details[i] || {}, ok = d.score, man = s.manual[i];
      const es = q.t === 'essay', pts = es && q.pts > 0 ? q.pts : 1, au = es ? d.auto : null;
      // câu tự luận chấm theo điểm của câu (gửi về máy chủ dạng phân số); chưa chấm thì điền sẵn điểm máy chấm đáp số
      const val = man != null ? num4(man * pts) : au ? num4(au.pts) : '';
      const grader = ok == null ? `<div style="margin-top:6px;font-size:12px">Điểm giáo viên chấm (0–${fmtScore(pts)}${es && q.pts ? ' điểm' : ''}): <input type="number" min="0" max="${pts}" step="0.25" data-g="${i}" data-pts="${pts}" data-man="${man == null ? '' : 1}" data-auto="${au ? (au.all ? 'all' : 'part') : ''}" value="${val}" style="width:80px;padding:5px;border:1px solid var(--line);border-radius:6px">${au && man == null ? ` <small>Đã điền sẵn điểm máy chấm đáp số (${fmtScore(num4(au.pts))}/${fmtScore(num4(au.max))})${au.all ? '' : ' — hãy cộng thêm phần trình bày'}.</small>` : ''}</div>` : '';
      const answer = es ? X.essayAnswerHTML(q, d, s.answers[i], {who: 'Học sinh trả lời', keys: Object.fromEntries((q.parts || []).filter(p => p.ans).map(p => [p.k, p.ans]))})
        : `<div style="font-size:12px;white-space:pre-wrap">Học sinh trả lời: <b>${given(q, s.answers[i])}</b>${ok == null ? '' : ` · Đáp án: <b>${esc(X.ansText(q))}</b>`}</div>`;
      return `<div class="q-item"><div class="qn">Câu ${i + 1}.${es && q.pts ? ` (${fmtScore(q.pts)} điểm)` : ''} ${X.qBody(q)} ${ok == null ? (man != null ? `<span class="pill ok">${fmtScore(num4(man * pts))} điểm</span>` : au && au.all ? `<span class="pill ok">Chấm tự động ${fmtScore(num4(au.pts))} điểm</span>` : '<span class="pill warn">Chờ chấm</span>') : ok === 1 ? '<span class="pill ok">Đúng</span>' : ok > 0 ? `<span class="pill warn">${ok} điểm</span>` : '<span class="pill bad">Sai</span>'}</div>
      ${answer}${grader}
      ${X.srcLink ? `<div style="margin-top:6px;font-size:12px">${X.srcLink(q)}</div>` : ''}
      ${q.t === 'mcq' || q.t === 'tf' || q.t === 'short' ? `<div style="margin-top:6px"><button class="btn btn-outline sm" data-fix="${i}" title="Đáp án trong đề sai? Sửa luôn tại đây — hệ thống chấm lại các bài đã nộp">✎ Sửa đáp án</button></div><div data-fixbox="${i}" hidden></div>` : ''}
      ${q.solImg || q.sol ? `<details style="margin-top:6px;font-size:12px"><summary style="cursor:pointer;color:#166534;font-weight:700">📘 Lời giải chi tiết</summary><div class="sol" style="margin-top:4px">${X.solBody(q)}</div></details>` : ''}</div>`; }).join('')}</div>
    ${anyGrade ? '<div class="lb-row" style="margin-top:12px"><button class="btn btn-blue" id="gsave">Lưu điểm chấm tay</button></div>' : ''}`, true);
  bindFixAnswer(m.b, s.questions, (i, q) => q.ans, `/api/submissions/${id}/fix-answer`, () => { m.close(); if (onSaved) onSaved(); viewSubmission(id, onSaved).catch(fail); });
  $$('[data-g]', m.b).forEach(inp => inp.addEventListener('input', () => { inp.dataset.touched = '1'; }));
  const sv = $('#gsave', m.b); if (sv) sv.onclick = async () => {
    const grades = {}, prefilled = [];
    $$('[data-g]', m.b).forEach(inp => {
      const max = +inp.dataset.pts || 1, val = inp.value === '' ? null : Math.min(max, Math.max(0, +inp.value)) / max;
      if (inp.dataset.auto && !inp.dataset.man && !inp.dataset.touched) { if (inp.dataset.auto === 'part') prefilled.push([inp.dataset.g, val]); return; }   // ý tự chấm hết: giữ điểm máy chấm
      grades[inp.dataset.g] = val;
    });
    if (prefilled.length && confirm(`${prefilled.length} câu tự luận bạn chưa sửa điểm điền sẵn (mới gồm phần đáp số). Ghi luôn điểm đó làm điểm chấm?\nChọn “Hủy” để các câu này tiếp tục chờ chấm.`)) prefilled.forEach(([k, v]) => { grades[k] = v; });
    if (!Object.keys(grades).length) return toast('Chưa có điểm nào cần lưu');
    try { const r = await api.post(`/api/submissions/${id}/grade`, {grades}); toast(`Đã lưu — điểm mới ${fmtScore(r.score10)}/10`); m.close(); if (onSaved) onSaved(); } catch (e) { fail(e); }
  };
}
async function printAssignment(a) {
  const r = await api.get('/api/assignments/' + a.id), X = window.LBX, vs = r.exam.variations;
  const m = modal(`<h2>In đề · ${esc(a.title)}</h2>
    <label class="lb-field"><span>MÃ ĐỀ</span><select id="pv">${vs.map((v, i) => `<option value="${i}">${esc(v.code)} · ${v.questions.length} câu</option>`).join('')}</select></label>
    <label style="display:flex;gap:6px;font-size:12px;margin:6px 0"><input type="checkbox" id="psheet" checked> Kèm phiếu trả lời ở cuối mỗi đề</label>
    <div class="lb-row"><button class="btn btn-blue" id="p1">🖨 In mã đề này</button><button class="btn btn-blue" id="p4">🖨 In tất cả ${vs.length} mã đề</button><button class="btn btn-outline" id="p2">🖨 In đáp án</button><button class="btn btn-outline" id="p3">⬇ Tải .doc</button><button class="btn btn-outline" id="p5">📷 Chấm bài bằng ảnh phiếu</button></div>`);
  const cur = () => { const v = vs[+$('#pv', m.b).value]; return [`${a.title} — ${v.code}`, v.questions]; };
  const sheet = () => $('#psheet', m.b).checked;
  $('#p1', m.b).onclick = () => { const v = vs[+$('#pv', m.b).value]; X.printExams([{title: a.title, code: v.code, questions: v.questions}], {sheet: sheet()}); };
  $('#p4', m.b).onclick = () => X.printExams(vs.map(v => ({title: a.title, code: v.code, questions: v.questions})), {sheet: sheet()});
  $('#p2', m.b).onclick = () => X.printExam(...cur(), true);
  $('#p3', m.b).onclick = () => X.downloadExam(...cur(), false);
  $('#p5', m.b).onclick = () => X.openScan(vs, a.title);
}

/* ---------- TAB: phụ huynh ---------- */
async function drawParents() {
  let list = []; try { list = (await api.get('/api/parents')).parents; } catch (e) { return fail(e); }
  view.innerHTML = `<div class="card"><h2 style="margin:0 0 6px;font-size:18px">Tài khoản phụ huynh</h2><p class="section-sub" style="margin:0 0 10px">Tạo từ danh sách học sinh (nút “+ Phụ huynh”). Phụ huynh chỉ xem được kết quả của con mình.</p>
    ${list.length ? `<table class="tbl"><tr><th>Phụ huynh</th><th>Tên đăng nhập</th><th>Con</th><th>Trạng thái</th><th></th></tr>${list.map(p => `<tr data-p="${p.id}" data-sid="${p.sid}"><td><b>${esc(p.name)}</b></td><td>${esc(p.username)}</td><td>${esc(p.sname)}</td><td>${p.active ? '<span class="pill ok">Hoạt động</span>' : '<span class="pill bad">Vô hiệu</span>'}</td>
      <td style="text-align:right;white-space:nowrap"><button class="btn btn-outline sm" data-a="link">+ Liên kết thêm con</button> <button class="btn btn-outline sm" data-a="unlink">Gỡ liên kết</button> <button class="btn btn-outline sm" data-a="pw">Cấp lại MK</button> <button class="btn btn-outline sm" data-a="act">${p.active ? 'Vô hiệu' : 'Kích hoạt'}</button></td></tr>`).join('')}</table>` : '<div class="empty">Chưa có tài khoản phụ huynh.</div>'}</div>`;
  $$('[data-a]').forEach(b => b.onclick = async () => {
    const tr = b.closest('tr'), id = +tr.dataset.p, sid = +tr.dataset.sid, p = list.find(x => x.id === id && x.sid === sid);
    try {
      if (b.dataset.a === 'pw') { if (confirm(`Cấp lại mật khẩu cho ${p.name}?`)) showCredentials('Mật khẩu mới', [(await api.post(`/api/users/${id}/reset-password`)).account]); }
      else if (b.dataset.a === 'link') linkChild(p);
      else if (b.dataset.a === 'unlink') { if (confirm(`Gỡ liên kết ${p.name} với em ${p.sname}? Phụ huynh sẽ không còn xem được kết quả của em này.`)) { await api.post(`/api/parents/${id}/unlink`, {student_id: sid}); drawParents(); } }
      else { await api.post(`/api/users/${id}/active`, {active: !p.active}); drawParents(); }
    } catch (e) { fail(e); }
  });
}
async function linkChild(p) {
  const students = (await api.get('/api/students')).students.filter(s => s.active);
  const cname = id => (classes.find(c => c.id === id) || {}).name || '';
  if (!classes.length) classes = (await api.get('/api/classes')).classes;
  const m = modal(`<h2>Liên kết thêm con cho ${esc(p.name)}</h2>
    <label class="lb-field"><span>CHỌN HỌC SINH</span><select id="ls">${students.map(s => `<option value="${s.id}">${esc(s.name)} · lớp ${esc(cname(s.class_id))}</option>`).join('')}</select></label>
    <button class="btn btn-blue" id="lv">Liên kết</button>`);
  $('#lv', m.b).onclick = async () => {
    try { await api.post(`/api/parents/${p.id}/link`, {student_id: +$('#ls', m.b).value}); m.close(); toast('Đã liên kết'); drawParents(); } catch (e) { fail(e); }
  };
}

/* ---------- TAB: giáo viên (chỉ quản trị) ---------- */
async function drawTeachers() {
  let list = []; try { list = (await api.get('/api/teachers')).teachers; } catch (e) { return fail(e); }
  let bk = {enabled: false}; try { bk = await api.get('/api/backup/status'); } catch (e) { /* bỏ qua */ }
  const bkHTML = `<div class="card" style="margin-bottom:12px"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><h2 style="margin:0;font-size:16px">💾 Sao lưu dữ liệu ra kho ngoài</h2>
      ${!bk.enabled ? '<span class="pill warn">Chưa bật</span>' : bk.blocked ? '<span class="pill bad">Đang chặn để bảo vệ bản sao lưu</span>' : bk.last_ok ? `<span class="pill ok">Lần sao lưu gần nhất: ${fmtDate(bk.last_ok)}</span>` : '<span class="pill warn">Chưa có bản sao lưu nào từ lúc khởi động</span>'}
      ${bk.enabled ? `<button class="btn btn-blue sm" id="bk-run" style="margin-left:auto" ${bk.blocked ? 'disabled' : ''}>Sao lưu ngay</button>` : ''}</div>
    <p style="font-size:12px;color:#667085;margin:8px 0 0">${bk.enabled ? `Kho: <b>${esc(bk.provider)}</b> · tự sao lưu mỗi ${Math.round(bk.interval / 60)} phút khi có thay đổi${bk.last_size ? ` · bản gần nhất ${(bk.last_size / 1048576).toFixed(1).replace('.', ',')} MB` : ''}${bk.restored === 'ok' ? ' · lần khởi động này đã khôi phục dữ liệu từ kho' : ''}.` : 'Chưa cấu hình. Trên nền tảng có đĩa tạm thời (như gói free của Render), dữ liệu sẽ mất khi khởi động lại nếu không bật sao lưu. Xem mục 7 trong README (biến LBAI_BACKUP_URL, LBAI_BACKUP_KEY).'}${bk.last_error ? `<br><span style="color:#b91c1c">Lỗi: ${esc(bk.last_error)}</span>` : ''}</p></div>`;
  view.innerHTML = bkHTML + `<div class="card"><div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:space-between;align-items:center;margin-bottom:10px"><h2 style="margin:0;font-size:18px">Tài khoản giáo viên</h2><button class="btn btn-blue sm" id="nt">＋ Tạo tài khoản giáo viên</button></div>
    ${list.length ? `<table class="tbl"><tr><th>Họ tên</th><th>Tên đăng nhập</th><th>Đăng nhập gần nhất</th><th>Trạng thái</th><th></th></tr>${list.map(t => `<tr data-t="${t.id}"><td><b>${esc(t.name)}</b></td><td>${esc(t.username)}</td><td>${t.last_login ? fmtDate(t.last_login) : '—'}</td><td>${t.active ? '<span class="pill ok">Hoạt động</span>' : '<span class="pill bad">Vô hiệu</span>'}</td>
      <td style="text-align:right"><button class="btn btn-outline sm" data-a="pw">Cấp lại MK</button> <button class="btn btn-outline sm" data-a="act">${t.active ? 'Vô hiệu' : 'Kích hoạt'}</button></td></tr>`).join('')}</table>` : '<div class="empty">Chưa có giáo viên nào ngoài quản trị viên.</div>'}</div>`;
  const bkr = $('#bk-run'); if (bkr) bkr.onclick = async () => { bkr.disabled = true; bkr.textContent = 'Đang sao lưu...'; try { await api.post('/api/backup/run'); toast('Đã sao lưu dữ liệu'); } catch (e) { fail(e); } drawTeachers(); };
  $('#nt').onclick = () => {
    const m = modal(`<h2>Tạo tài khoản giáo viên</h2><label class="lb-field"><span>HỌ TÊN</span><input id="tn" maxlength="80"></label>
      <label class="lb-field"><span>TÊN ĐĂNG NHẬP (bỏ trống = tự tạo)</span><input id="tu" maxlength="32" autocapitalize="off"></label>
      <label class="lb-field"><span>MÔN GIẢNG DẠY</span><input id="ts" maxlength="60" placeholder="Toán"></label><button class="btn btn-blue" id="tv">Tạo tài khoản</button>`);
    $('#tv', m.b).onclick = async () => {
      const name = $('#tn', m.b).value.trim(); if (!name) return toast('Hãy nhập họ tên');
      try { const r = await api.post('/api/teachers', {name, username: $('#tu', m.b).value.trim(), subject: $('#ts', m.b).value.trim()}); showCredentials('Tài khoản giáo viên', [r.account]); drawTeachers(); } catch (e) { fail(e); }
    };
  };
  $$('[data-a]').forEach(b => b.onclick = async () => {
    const id = +b.closest('tr').dataset.t, t = list.find(x => x.id === id);
    try {
      if (b.dataset.a === 'pw') { if (confirm(`Cấp lại mật khẩu cho ${t.name}?`)) showCredentials('Mật khẩu mới', [(await api.post(`/api/users/${id}/reset-password`)).account]); }
      else { await api.post(`/api/users/${id}/active`, {active: !t.active}); drawTeachers(); }
    } catch (e) { fail(e); }
  });
}

draw();
})();
