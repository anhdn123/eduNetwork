/* student.js — học sinh xem bài được giao, làm bài online (server chấm), xem kết quả. */
(async () => {
'use strict';
const {$, $$, esc, toast, modal, api, fmtDate, fmtScore} = LB;
await LB.ready;
const me = LB.me;

const phPg = r => r && (r.pages || (r.variation && r.variation.pages)) || undefined;   // đề ảnh: các trang ảnh để xem lại

async function draw() {
  let list, res;
  try { [list, res] = await Promise.all([api.get('/api/assignments'), api.get('/api/my-results')]); } catch (e) { return toast(e.message); }
  const A = list.assignments, now = Date.now() / 1000;
  const todo = A.filter(a => !a.closed && a.attempts < a.max_attempts && !(a.due_at && a.due_at < now));
  $('#prof').innerHTML = `<div class="post-head"><div class="mini-avatar student-av">${esc(LB.initials(me.name))}</div><div><div class="post-name">${esc(me.name)}</div><div class="post-time">${me.class_name ? 'Lớp ' + esc(me.class_name) + ' · ' : ''}tài khoản học sinh</div></div></div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:14px 0"><div class="card" style="box-shadow:none;padding:12px;text-align:center"><b style="font-size:22px">${todo.length}</b><div class="muted" style="font-size:10px">bài cần làm</div></div>
    <div class="card" style="box-shadow:none;padding:12px;text-align:center"><b style="font-size:22px">${fmtScore(res.avg)}</b><div class="muted" style="font-size:10px">điểm trung bình</div></div></div>
    <b style="font-size:12px">Kết quả gần đây</b>${res.results.length ? res.results.slice(0, 8).map(r => `<div style="display:flex;justify-content:space-between;font-size:12px;padding:6px 0;border-bottom:1px solid var(--line)"><span>${esc(r.title)}</span><b>${fmtScore(r.score10)}</b></div>`).join('') : '<div class="muted" style="font-size:12px;margin-top:6px">Chưa có bài nào được chấm.</div>'}`;
  $('#list').innerHTML = A.length ? A.map(a => {
    const over = a.due_at && a.due_at < now, left = a.max_attempts - a.attempts;
    const st = a.doing ? '<span class="pill warn">Đang làm dở</span>' : a.attempts && left <= 0 ? '<span class="pill ok">Đã nộp</span>' : a.closed || over ? '<span class="pill bad">Hết hạn</span>' : a.attempts ? '<span class="pill blue">Làm lại được</span>' : '<span class="pill blue">Chưa làm</span>';
    const can = !a.closed && !over && (a.doing || left > 0);
    return `<div class="card" style="margin-bottom:12px" data-a="${a.id}"><div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><div><b style="font-size:15px">${esc(a.title)}</b><div style="font-size:11px;color:#667085;margin-top:3px">${a.duration_min ? '⏱ ' + a.duration_min + ' phút' : '⏱ Không giới hạn thời gian'} · ${a.due_at ? 'Hạn nộp: ' + fmtDate(a.due_at) : 'Không có hạn nộp'} · Làm tối đa ${a.max_attempts} lần (đã làm ${a.attempts})</div></div><div>${st}</div></div>
      ${over && !a.attempts && a.count_penalty ? '<div style="margin:8px 0;font-size:12px;color:#b91c1c"><b>⛔ Quá hạn mà chưa nộp</b> — bị trừ điểm (xem tab “⭐ Điểm của tôi”).</div>' : !over && a.due_at && !a.attempts && a.count_penalty ? '<div style="margin:6px 0 0;font-size:11px;color:#b45309">Nếu quá hạn nộp mà chưa làm bài này sẽ bị trừ điểm.</div>' : ''}
      ${a.best != null ? `<div style="margin:8px 0;font-size:13px">Điểm cao nhất: <b style="font-size:18px">${fmtScore(a.best)}</b>/10</div>` : ''}
      <div class="lb-row" style="margin-top:10px">${can ? `<button class="btn btn-blue sm" data-go="1">${a.doing ? '▶ Làm tiếp' : '▶ Bắt đầu làm bài'}</button>` : ''}
        ${a.attempts ? `<button class="btn btn-outline sm" data-rv="1">📖 Xem lại bài${a.reveal ? ' · đáp án & lời giải' : ''}</button>` : ''}
        ${a.attempts && !a.reveal && a.show_result === 2 ? '<span style="font-size:11px;color:#667085">Đáp án và lời giải sẽ mở sau khi hết hạn nộp.</span>' : ''}</div></div>`;
  }).join('') : '<div class="card empty">Giáo viên chưa giao bài nào cho bạn.<br>Khi có bài mới, bài sẽ hiện ở đây.</div>';
  $$('[data-a] [data-go]').forEach(b => b.onclick = () => start(A.find(x => x.id === +b.closest('[data-a]').dataset.a)));
  $$('[data-rv]').forEach(b => b.onclick = () => review(A.find(x => x.id === +b.closest('[data-a]').dataset.a)).catch(e => toast(e.message)));
}

/* ---------- Báo đáp án sai: học sinh chọn đáp án mình cho là đúng, ghi lý do, đính kèm ảnh → giáo viên duyệt ---------- */
const shrinkImage = (file, maxSide = 1600, quality = 0.85) => new Promise((ok, no) => {   // thu nhỏ ảnh chụp (cạnh dài tối đa 1600px, JPEG) cho nhẹ trước khi gửi
  const fr = new FileReader();
  fr.onerror = () => no(new Error('Không đọc được ảnh'));
  fr.onload = () => { const im = new Image(); im.onerror = () => no(new Error('Tệp không phải ảnh hợp lệ')); im.onload = () => {
    const k = Math.min(1, maxSide / Math.max(im.width, im.height)), cv = document.createElement('canvas'); cv.width = Math.round(im.width * k); cv.height = Math.round(im.height * k);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(im, 0, 0, cv.width, cv.height); ok(cv.toDataURL('image/jpeg', quality)); }; im.src = fr.result; };
  fr.readAsDataURL(file);
});
function reportDialog({source, source_id, qi, q, d, onDone}) {
  const tf = LBX.isTfg(q), isImg = !!q.img, files = [];
  const given = d.given, mine = tf ? (Array.isArray(given) ? given.map(v => v === 0 ? 'Đúng' : v === 1 ? 'Sai' : '—').join(' · ') : '—') : q.opts ? (Number.isInteger(given) ? 'ABCD'[given] : '—') : (given == null || given === '' ? '—' : esc(given));
  const key = d.key, cur = tf ? (Array.isArray(key) ? key.map(v => v === 0 ? 'Đúng' : 'Sai').join(' · ') : '') : q.opts ? (Number.isInteger(key) ? 'ABCD'[key] : '') : esc(key == null ? '' : key);
  const pick = tf ? `<div style="display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center">${q.sts.map((s, k) => `<b>${'abcd'[k]})</b><select data-tf="${k}" style="padding:6px;border:1px solid var(--line);border-radius:8px"><option value="">— chưa chọn —</option><option value="0">Đúng</option><option value="1">Sai</option></select>`).join('')}</div>`
    : q.opts ? `<div style="display:flex;flex-direction:column;gap:6px">${q.opts.map((o, j) => `<label style="display:flex;gap:8px;align-items:flex-start;cursor:pointer"><input type="radio" name="rp-opt" value="${j}" style="margin-top:3px"><span><b>${'ABCD'[j]}.</b> ${isImg ? '' : esc(o)}</span></label>`).join('')}</div>`
    : '<input id="rp-short" maxlength="60" placeholder="Đáp án bạn cho là đúng" style="padding:8px;border:1px solid var(--line);border-radius:8px;width:100%">';
  const m = modal(`<h2>🚩 Báo đáp án sai · Câu ${qi + 1}</h2>
    <div style="max-height:30vh;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:8px 10px;margin-bottom:8px;font-size:13px">${LBX.qBody(q)}</div>
    <div style="font-size:12px;color:#475467;margin-bottom:10px">Bạn chọn: <b>${mine}</b>${cur ? ` · Đáp án hiện tại của hệ thống: <b>${cur}</b>` : ''}</div>
    <b style="font-size:13px">Đáp án bạn cho là đúng</b> <small style="color:#667085">(không biết thì bỏ trống, chỉ ghi lý do / gửi ảnh)</small>
    <div style="margin:6px 0 10px">${pick}</div>
    <label class="lb-field"><span>LÝ DO / GIẢI THÍCH (tối đa 1000 ký tự)</span><textarea id="rp-note" maxlength="1000" rows="3" style="width:100%;padding:8px;border:1px solid var(--line);border-radius:8px" placeholder="Ví dụ: Theo bài giải trong sách giáo khoa trang 45 thì đáp án là B…"></textarea></label>
    <div style="margin:8px 0"><b style="font-size:13px">📎 Ảnh đính kèm</b> <small style="color:#667085">(tối đa 3 ảnh: chụp lời giải, sách, đề gốc…)</small>
      <div><input type="file" id="rp-f" accept="image/png,image/jpeg,image/*" multiple style="font-size:12px;margin-top:4px"></div><div id="rp-th" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px"></div></div>
    <div class="lb-row"><button class="btn btn-blue" id="rp-go">Gửi báo cáo</button><button class="btn btn-outline" id="rp-x">Hủy</button></div>`, true);
  const th = $('#rp-th', m.b), draw = () => { th.innerHTML = files.map((f, i) => `<span style="position:relative"><img src="${f}" style="height:64px;border-radius:6px;border:1px solid var(--line)"><button data-rm="${i}" title="Bỏ ảnh" style="position:absolute;top:-6px;right:-6px;border:0;border-radius:50%;background:#dc2626;color:#fff;width:18px;height:18px;cursor:pointer;line-height:18px;padding:0">×</button></span>`).join(''); $$('[data-rm]', th).forEach(b => b.onclick = () => { files.splice(+b.dataset.rm, 1); draw(); }); };
  $('#rp-f', m.b).onchange = async e => {
    for (const f of [...e.target.files]) { if (files.length >= 3) { toast('Chỉ đính kèm tối đa 3 ảnh'); break; } try { files.push(await shrinkImage(f)); } catch (er) { toast(er.message); } }
    e.target.value = ''; draw();
  };
  $('#rp-x', m.b).onclick = m.close;
  $('#rp-go', m.b).onclick = async () => {
    let proposed = null;
    if (tf) { const v = $$('[data-tf]', m.b).map(s => s.value); if (v.some(x => x !== '') && v.some(x => x === '')) return toast('Hãy chọn Đúng/Sai cho cả 4 ý, hoặc bỏ trống hết'); if (v.every(x => x !== '')) proposed = v.map(Number); }
    else if (q.opts) { const r = $('input[name=rp-opt]:checked', m.b); if (r) proposed = +r.value; }
    else { const t = $('#rp-short', m.b).value.trim(); if (t) proposed = t; }
    const note = $('#rp-note', m.b).value.trim();
    if (proposed === null && !note && !files.length) return toast('Hãy chọn đáp án bạn cho là đúng, ghi lý do hoặc đính kèm ảnh');
    const btn = $('#rp-go', m.b); btn.disabled = true; btn.textContent = 'Đang gửi…';
    try {
      const ids = []; for (const f of files) ids.push((await api.post('/api/reports/image', {data: f})).id);
      await api.post('/api/reports', {source, source_id, qi, proposed, note, images: ids});
      m.close(); toast('Đã gửi báo cáo. Giáo viên sẽ kiểm tra và cập nhật đáp án nếu đúng.'); onDone && onDone();
    } catch (e) { btn.disabled = false; btn.textContent = 'Gửi báo cáo'; toast(e.message); }
  };
}
async function attachReports(box, {source, source_id, questions, details, redraw}) {
  $$('[data-rep]', box).forEach(b => b.onclick = () => reportDialog({source, source_id, qi: +b.dataset.rep, q: questions[+b.dataset.rep], d: details[+b.dataset.rep] || {}, onDone: redraw}));
}
async function reportMap(source, source_id) {
  try { const r = await api.get(`/api/reports/mine?source=${source}&source_id=${source_id}`); const map = {}; r.reports.forEach(x => { map[x.qi] = x; }); return {map}; } catch (e) { return {map: {}}; }
}

/* Xem lại bài đã nộp: bài làm của mình, đúng/sai từng câu, đáp án đúng và lời giải chi tiết (khi giáo viên cho xem) */
async function review(a, subId) {
  const subs = (await api.get(`/api/assignments/${a.id}/my`)).submissions;
  if (!subs.length) return toast('Bạn chưa nộp bài này');
  const id = subId || subs[0].id, r = await api.get(`/api/assignments/${a.id}/my/${id}`), rep = await reportMap('assignment', id);
  const m = modal(`<h2>📖 Xem lại · ${esc(r.title)} · ${esc(r.code)}</h2>
    ${subs.length > 1 ? `<div class="lb-tabs" style="margin-bottom:8px">${subs.slice().reverse().map(s => `<button data-sub="${s.id}" class="${s.id === id ? 'on' : ''}">Lần ${s.attempt} · ${fmtScore(s.score10)}</button>`).join('')}</div>` : ''}
    <div style="display:flex;gap:14px;align-items:baseline;flex-wrap:wrap;margin:4px 0 10px"><div class="res-big" style="font-size:34px">${r.score10 == null ? '—' : fmtScore(r.score10)}<small style="font-size:14px;color:#667085"> / 10</small></div>
      <div style="font-size:12px;color:#475467">Lần làm thứ ${r.attempt} · nộp lúc ${fmtDate(r.submitted_at)} · ${r.points ? `${fmtScore(r.score)}/${fmtScore(r.max)} điểm` : `đúng ${fmtScore(r.score)}/${r.max} câu chấm tự động`}${r.late ? ' · <b style="color:#b91c1c">nộp trễ</b>' : ''}${r.details.some(d => d.t === 'essay' && d.manual == null && !(d.auto && d.auto.all)) ? ' · <b>Phần tự luận đang chờ giáo viên chấm</b>' : ''}</div></div>
    ${r.reveal ? '<div class="lb-note">Câu <b style="color:#166534">viền xanh</b> là làm đúng, <b style="color:#b91c1c">viền đỏ</b> là làm sai. Đọc kỹ đáp án đúng và <b>📘 lời giải chi tiết</b> để biết mình sai ở đâu.</div>'
      : `<div class="lb-note" style="background:#fff7ed;border-color:#fed7aa;color:#9a3412">${esc(r.reveal_note || 'Giáo viên chưa cho xem đáp án.')} Hiện bạn xem được bài làm của mình và câu nào đúng/sai.</div>`}
    <div>${LBX.reviewHTML(r.questions, r.details, undefined, r.reveal ? rep : undefined, undefined, phPg(r))}</div>`, true);
  $$('[data-sub]', m.b).forEach(b => b.onclick = () => review(a, +b.dataset.sub).catch(e => toast(e.message)));
  if (r.reveal) attachReports(m.b, {source: 'assignment', source_id: id, questions: r.questions, details: r.details, redraw: () => { m.close(); review(a, id).catch(e => toast(e.message)); }});
}

async function start(a) {
  try {
    let variation;
    if (a.free && !a.doing) {
      const vs = (await api.get(`/api/assignments/${a.id}/variations`)).variations;
      variation = await new Promise(ok => {
        const m = modal(`<h2>${esc(a.title)}</h2><p style="font-size:13px">Giáo viên cho phép bạn tự chọn mã đề. Sau khi bắt đầu sẽ không đổi được.</p>
          <div class="lb-tabs">${vs.map(v => `<button data-v="${v.idx}">📄 ${esc(v.code)} · ${v.count} câu</button>`).join('')}</div>`);
        $$('[data-v]', m.b).forEach(btn => btn.onclick = () => { m.close(); ok(+btn.dataset.v); });
      });
    }
    const proc = a.proctor ? `\n\n🛡 Bài có giám sát: rời trang bài làm (chuyển tab, mở ứng dụng khác), chụp màn hình bằng phím, sao chép đề, mở bài ở tab khác đều bị ghi lại và giáo viên sẽ thấy.${a.proctor_max ? ` Vi phạm ${a.proctor_max} lần bài sẽ tự nộp.` : ''}` : '';
    if (!confirm((a.doing ? 'Tiếp tục bài đang làm dở?' : `Bắt đầu làm bài “${a.title}”?${a.duration_min ? `\nĐồng hồ ${a.duration_min} phút sẽ chạy ngay và không dừng lại được.` : ''}`) + proc)) return;
    const data = await api.post(`/api/assignments/${a.id}/start`, {...(variation === undefined ? {} : {variation}), client: tabId()});
    LBX.runExam({...data, title: a.title}, {assignmentId: a.id, after: draw});
  } catch (e) { toast(e.message); }
}
// mã ngẫu nhiên của tab trình duyệt (giữ khi tải lại trang, khác nhau giữa các tab): giám sát biết bài được mở ở tab / thiết bị khác
function tabId() {
  try {
    let t = sessionStorage.getItem('lbna_tab');
    if (!t) { t = Array.from(crypto.getRandomValues(new Uint8Array(12)), x => x.toString(16).padStart(2, '0')).join(''); sessionStorage.setItem('lbna_tab', t); }
    return t;
  } catch (e) { return undefined; }
}
/* ---------- Tự luyện tập: học sinh tự tạo đề từ các chuyên đề giáo viên đã mở cho lớp ---------- */
const TYPE_VN = {mcq: 'Trắc nghiệm', tf: 'Đúng/Sai', short: 'Trả lời ngắn'};
const LVS = [[1, 'Nhận biết'], [2, 'Thông hiểu'], [3, 'Vận dụng'], [4, 'Vận dụng cao']], DEF = {mcq: [4, 4, 2, 0], tf: [0, 1, 1, 0], short: [0, 1, 1, 0]};
const mmss = sec => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
async function drawPractice() {
  const host = $('#v-practice');
  host.innerHTML = '<div class="card empty">Đang tải...</div>';
  let tp, hist, bn = null;
  try { [tp, hist] = await Promise.all([api.get('/api/practice/topics'), api.get('/api/practice')]); }
  catch (e) { host.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  try { bn = await api.get('/api/bonus/me'); } catch (e) { /* không có điểm cộng thì bỏ qua khung này */ }
  const G = tp.groups, R = tp.rules || {points: {mcq: 0.25, tf: 1, short: 0.5}, tf_steps: [0, 0.1, 0.25, 0.5, 1], minutes: {mcq: 2, tf: 7, short: 8}}, fmtM = m => m.slice(5) + '/' + m.slice(0, 4), cfg = bn && bn.config;
  const rule = cfg ? ['mcq', 'tf', 'short'].filter(t => cfg[t] > 0).map(t => `${TYPE_VN[t]} <b>+${cfg[t]}</b>`).join(' · ') : '';
  const prev = bn ? bn.history.filter(h => h.month !== bn.month).slice(0, 3) : [];
  host.innerHTML = (bn ? `<div class="card" style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;margin-bottom:14px;background:linear-gradient(90deg,#fffbeb,#fff)">
      <div style="font-size:34px">⭐</div>
      <div><div style="font-size:12px;color:#667085">Điểm cộng tháng ${fmtM(bn.month)}</div><div style="font-size:28px;font-weight:800;color:#b45309">${bn.points.toLocaleString('vi-VN')} <small style="font-size:13px;font-weight:400;color:#667085">điểm${bn.rank && bn.points ? ` · hạng ${bn.rank}/${bn.class_size} trong lớp` : ''}</small></div></div>
      <div style="flex:1;min-width:240px;font-size:12px;color:#475467">${rule ? `Mỗi câu làm đúng: ${rule}. ` : 'Giáo viên chưa bật điểm cộng cho lớp. '}Mỗi câu chỉ được cộng lần đầu làm đúng trong tháng; câu đúng/sai phải đúng cả 4 ý. Điểm cộng về 0 vào ngày 1 hằng tháng.
        ${prev.length ? `<div style="margin-top:4px;color:#667085">Các tháng trước: ${prev.map(h => `${fmtM(h.month)}: <b>${h.points.toLocaleString('vi-VN')}</b>`).join(' · ')}</div>` : ''}</div></div>` : '')
    + `<div class="grid2" style="grid-template-columns:minmax(300px,420px) 1fr"><div class="card">
      <h2 style="margin:0 0 4px;font-size:18px">🎯 Tự tạo đề luyện tập</h2>
      <p class="section-sub" style="margin:0 0 12px">Chọn chuyên đề và số câu, hệ thống tạo đề cho bạn. Nộp bài xong sẽ có điểm, đáp án và lời giải ngay.</p>
      ${G.length ? `<div style="font-size:11px;font-weight:700;margin-bottom:6px">1. Chọn khối, môn và chuyên đề</div>
        <div id="pf" style="display:flex;flex-direction:column;gap:6px;margin-bottom:8px"></div>
        <div id="pg" style="display:flex;flex-direction:column;gap:6px;max-height:240px;overflow:auto"></div>
        <div id="pcount" style="font-size:11px;color:#475467;margin-top:4px"></div>
        <div style="font-size:11px;font-weight:700;margin:14px 0 6px">2. Số câu theo dạng và mức độ${tp.matrix ? ' <span style="font-weight:400;color:#667085">(giáo viên đã gợi ý sẵn, bạn có thể sửa)</span>' : ''}</div>
        <table class="tbl" style="font-size:12px"><tr><th>Dạng câu</th>${LVS.map(([, n]) => `<th>${n}</th>`).join('')}<th>Điểm · giờ</th></tr>
          ${['mcq', 'tf', 'short'].map(t => `<tr><td><b>${TYPE_VN[t]}</b></td>${LVS.map(([lv], j) => `<td><input type="number" min="0" max="50" value="${(tp.matrix && tp.matrix[t] && tp.matrix[t][lv] != null ? tp.matrix[t][lv] : DEF[t][j])}" data-m="${t}:${lv}" style="width:50px;padding:6px;border:1px solid var(--line);border-radius:8px"><div data-a="${t}:${lv}" style="font-size:10px;color:#667085;margin-top:2px"></div></td>`).join('')}
            <td style="white-space:nowrap;font-size:11px;line-height:1.4">${t === 'tf' ? 'tối đa 1' : fmtScore(R.points[t])} điểm<br>${R.minutes[t]} phút</td></tr>`).join('')}</table>
        <div id="psum" style="font-size:12px;font-weight:700;color:#2a2b86;margin:8px 0 4px"></div>
        <div id="avail" style="font-size:11px;color:#2a2b86;margin:2px 0"></div>
        <div style="font-size:11px;color:#475467;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;margin-top:8px;line-height:1.5">
          <b>Cách tính điểm:</b> trắc nghiệm ${fmtScore(R.points.mcq)} điểm/câu · đúng/sai: đúng 1 ý ${fmtScore(R.tf_steps[1])}, 2 ý ${fmtScore(R.tf_steps[2])}, 3 ý ${fmtScore(R.tf_steps[3])}, đủ 4 ý ${fmtScore(R.tf_steps[4])} điểm · trả lời ngắn ${fmtScore(R.points.short)} điểm/câu.<br>
          <b>Thời gian:</b> tự tính theo số câu — trắc nghiệm ${R.minutes.mcq} phút/câu · đúng/sai ${R.minutes.tf} phút/câu · trả lời ngắn ${R.minutes.short} phút/câu. Đồng hồ chạy ngay khi bạn bắt đầu; hết giờ bài tự động nộp.</div>
        <div style="margin-top:16px"><button class="btn btn-blue" id="pstart">▶ Tạo đề và bắt đầu làm bài</button></div>`
      : '<div class="empty">Giáo viên chưa mở chuyên đề luyện tập cho lớp của bạn.<br>Khi giáo viên mở, chuyên đề sẽ hiện ở đây.</div>'}
    </div>
    <div class="card"><h2 style="margin:0 0 10px;font-size:18px">Lịch sử luyện tập${hist.avg != null ? ` <small style="font-weight:400;color:#667085">· điểm trung bình ${fmtScore(hist.avg)}</small>` : ''}</h2>
      ${hist.sessions.length ? `<table class="tbl"><tr><th>Bài</th><th>Điểm</th><th>Thời gian</th><th>Điểm cộng</th><th>Lúc</th><th></th></tr>${hist.sessions.map(s => `<tr data-s="${s.id}"><td>${esc(s.title)}</td><td>${s.points ? `<b>${fmtScore(s.score)}/${fmtScore(s.max)}</b><div style="font-size:10px;color:#667085">thang 10: ${fmtScore(s.score10)}</div>` : `<b>${fmtScore(s.score10)}</b>/10`}</td><td style="white-space:nowrap">${mmss(s.spent_sec || 0)}${s.duration_min ? ` / ${s.duration_min}'` : ''}</td><td>${s.bonus ? `<b style="color:#b45309">+${s.bonus.toLocaleString('vi-VN')}</b>` : '<span style="color:#98a2b3">0</span>'}</td><td>${fmtDate(s.at)}</td><td><button class="btn btn-outline sm" data-v="1">Xem lại</button></td></tr>`).join('')}</table>` : '<div class="empty">Bạn chưa luyện tập lần nào.</div>'}</div></div>`;

  // lọc theo khối / môn (mặc định: khối của lớp mình nếu có chuyên đề); các chuyên đề đã tick được giữ khi đổi bộ lọc
  const pick = new Set(), uniq = f => [...new Set(G.map(f).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi', {numeric: true}));
  const grades = uniq(g => g.grade), subjects = uniq(g => g.subject);
  const filt = {grade: grades.includes(String(me.class_grade)) ? String(me.class_grade) : 'all', subject: 'all'};
  const chips = (arr, cur, key, all) => ['all', ...arr].map(v => `<button type="button" data-f="${key}" data-v="${esc(v)}" class="btn ${cur === v ? 'btn-blue' : 'btn-outline'} sm" style="padding:4px 10px;font-size:11px">${v === 'all' ? all : (key === 'grade' ? 'Khối ' : '') + esc(v)}</button>`).join('');
  const shown = () => G.map((g, i) => [g, i]).filter(([g]) => (filt.grade === 'all' || g.grade === filt.grade) && (filt.subject === 'all' || g.subject === filt.subject));
  const drawList = () => {
    const pf = $('#pf', host); if (!pf) return;
    pf.innerHTML = `<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center"><small style="color:#667085;width:44px">Khối</small>${chips(grades, filt.grade, 'grade', 'Tất cả')}</div>${subjects.length > 1 ? `<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center"><small style="color:#667085;width:44px">Môn</small>${chips(subjects, filt.subject, 'subject', 'Tất cả')}</div>` : ''}`;
    $$('[data-f]', pf).forEach(b => b.onclick = () => { filt[b.dataset.f] = b.dataset.v; drawList(); });
    const rows = shown();
    $('#pg', host).innerHTML = rows.length ? rows.map(([g, i]) => `<label style="display:flex;gap:8px;align-items:center;font-size:12px;border:1px solid var(--line);border-radius:10px;padding:8px 10px;cursor:pointer"><input type="checkbox" data-g="${i}" ${pick.has(i) ? 'checked' : ''}><span>${esc(g.subject || '')}${g.grade ? ' · Khối ' + esc(g.grade) : ''} · <b>${esc(g.topic || 'Chưa phân chuyên đề')}</b></span><small style="margin-left:auto;color:#667085">${g.total} câu</small></label>`).join('') : '<div class="empty" style="padding:12px">Chưa có chuyên đề nào cho bộ lọc này — hãy chọn “Tất cả”.</div>';
    $$('[data-g]', host).forEach(c => c.onchange = () => { c.checked ? pick.add(+c.dataset.g) : pick.delete(+c.dataset.g); upd(); });
    upd();
  };
  const sel = () => [...pick].map(i => G[i]);
  const matrix = () => { const m = {mcq: {}, tf: {}, short: {}}; $$('[data-m]', host).forEach(i => { const [t, lv] = i.dataset.m.split(':'); m[t][lv] = Math.max(0, Math.min(50, Math.floor(+i.value || 0))); }); return m; };
  const upd = () => {
    const m = matrix(), g = sel(), tot = {mcq: 0, tf: 0, short: 0};
    $$('[data-a]', host).forEach(el => {
      const [t, lv] = el.dataset.a.split(':'), have = g.reduce((n, x) => n + (x.levels ? x.levels[t][lv - 1] : 0), 0);
      el.textContent = g.length ? `có ${have}` : ''; el.style.color = g.length && m[t][lv] > have ? '#b91c1c' : '#667085';
    });
    ['mcq', 'tf', 'short'].forEach(t => { tot[t] = Object.values(m[t]).reduce((x, y) => x + y, 0); });
    const n = tot.mcq + tot.tf + tot.short, pts = tot.mcq * R.points.mcq + tot.tf * R.points.tf + tot.short * R.points.short, min = tot.mcq * R.minutes.mcq + tot.tf * R.minutes.tf + tot.short * R.minutes.short;
    const sm = $('#psum', host); if (sm) sm.textContent = `Tổng ${n} câu · điểm tối đa ${fmtScore(Math.round(pts * 100) / 100)} · thời gian ${min} phút`;
    const box = $('#avail', host); if (!box) return;
    box.textContent = g.length ? '' : 'Hãy tick ít nhất một chuyên đề.';
  };
  $$('[data-m]', host).forEach(el => el.oninput = upd); drawList();
  const st = $('#pstart', host);
  if (st) st.onclick = async () => {
    const groups = sel(), m = matrix();
    if (!groups.length) return toast('Hãy chọn ít nhất một chuyên đề');
    if (Object.values(m).reduce((n, r) => n + Object.values(r).reduce((x, y) => x + y, 0), 0) < 1) return toast('Hãy nhập số câu');
    st.disabled = true;
    try {
      const data = await api.post('/api/practice/start', {groups: groups.map(g => ({subject: g.subject, grade: g.grade, topic: g.topic})), matrix: m});
      if (data.note) toast('Lưu ý — ' + data.note);
      LBX.runExam(data, {submitUrl: `/api/practice/${data.id}/submit`, after: drawPractice});
    } catch (e) { toast(e.message); st.disabled = false; }
  };
  $$('[data-v]', host).forEach(b => b.onclick = async () => {
    try {
      const pid = +b.closest('tr').dataset.s, r = await api.get('/api/practice/' + pid), rep = await reportMap('practice', pid);
      const m = modal(`<h2>${esc(r.title)}</h2><p style="font-size:13px">${r.points ? `Điểm: <b>${fmtScore(r.score)}</b>/${fmtScore(r.max)} (thang 10: ${fmtScore(r.score10)})` : `Điểm: <b>${fmtScore(r.score10)}</b>/10 · đúng ${fmtScore(r.score)}/${r.max} câu`} · thời gian ${mmss(r.spent_sec || 0)}${r.duration_min ? ` / ${r.duration_min} phút` : ''}</p><div style="max-height:60vh;overflow:auto">${LBX.reviewHTML(r.questions, r.details, undefined, rep, undefined, phPg(r))}</div>`, true);
      attachReports(m.b, {source: 'practice', source_id: pid, questions: r.questions, details: r.details, redraw: () => { m.close(); b.click(); }});
    } catch (e) { toast(e.message); }
  });
}

/* ---------- Kho đề: đề cố định do giáo viên đưa vào kho, học sinh tự làm nhiều lần ---------- */
let libGrade = null, libQ = '';   // giữ khối đang chọn và chuỗi tìm kiếm khi vẽ lại sau lúc nộp bài
const plain = t => String(t == null ? '' : t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/\b0+(\d)/g, '$1').replace(/\s+/g, ' ');   // bỏ số 0 đứng đầu: "đề số 3" khớp "ĐỀ SỐ 03"
const fmtLibTime = t => { const d = new Date(t * 1000), p = n => String(n).padStart(2, '0'); return `${p(d.getDate())}/${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}`; };
async function drawLibrary() {
  const host = $('#v-library');
  if (!host.dataset.init) host.innerHTML = '<div class="card empty">Đang tải...</div>';
  let r;
  try { r = await api.get('/api/library/my'); } catch (e) { host.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  host.dataset.init = '1';
  const items = r.items || [], grades = (r.grades || []).map(String), hasAny = items.some(x => !x.grade);
  const tabs = [...grades, ...(hasAny || !grades.length ? ['all'] : [])];
  if (libGrade === null || !tabs.includes(libGrade)) libGrade = grades.includes(String(me.class_grade)) ? String(me.class_grade) : tabs[0] || 'all';
  host.innerHTML = `<div class="lib">
    <h2 class="lib-title">Kho đề</h2><p class="lib-sub">Đề do thầy cô soạn sẵn, bạn tự làm bao nhiêu lần cũng được. Nộp bài xong có điểm, đáp án và lời giải (nếu thầy cô cho xem).</p>
    <div class="ph-send"><button type="button" class="btn btn-blue sm" id="ph-send">📷 Gửi đề cho thầy cô</button><span class="muted">Chụp đề giấy gửi thầy cô; thầy cô điền đáp án rồi công bố cho cả lớp làm.</span></div>
    ${items.length ? `<div class="lib-tabs">${tabs.map(g => `<button type="button" data-g="${esc(g)}" class="${g === libGrade ? 'on' : ''}">${g === 'all' ? 'Tất cả' : 'Khối ' + esc(g)}</button>`).join('')}</div>
    <input type="search" class="lib-search" id="lib-q" placeholder="Tìm đề theo tên, ví dụ: đề số 3" value="${esc(libQ)}" autocomplete="off">
    <div id="lib-list"></div>` : '<div class="card empty">Thầy cô chưa đưa đề nào vào kho cho lớp của bạn.<br>Khi có đề mới, đề sẽ hiện ở đây.</div>'}
    <p class="lib-note">Đề mới được thêm khi thầy cô đưa vào kho. Nếu đề đang đóng, hãy chờ đến giờ mở.</p>
    <div id="ph-mine"></div></div>`;
  $('#ph-send', host).onclick = () => photoForm();
  drawPhotoMine();
  if (!items.length) return;
  const row = x => {
    const st = x.status === 'open' ? '<span class="lib-pill open">Đang mở</span>' : x.status === 'soon' ? `<span class="lib-pill soon">Chưa mở${x.open_at ? ' · mở lúc ' + fmtLibTime(x.open_at) : ''}</span>` : '<span class="lib-pill closed">Đã đóng</span>';
    const done = x.attempts ? `<span class="lib-done">Đã làm ${x.attempts} lần${x.best10 != null ? ' · cao nhất ' + fmtScore(x.best10) : ''}</span>${x.last_id ? ` <a href="#library" class="lib-rv" data-rv="${x.last_id}">Xem lại</a>` : ''}` : '';
    const lb = x.leaderboard ? ` <a href="#library" class="lib-lb" data-lb="${x.id}">${x.my_rank ? `🏆 Hạng ${x.my_rank}/${x.ranked}` : '🏆 Xếp hạng'}</a>` : '';
    return `<div class="lib-row ${x.status === 'open' ? 'can' : ''}" data-id="${x.id}"><div class="lib-name">${esc(x.title)}</div>
      <div class="lib-meta"><span class="lib-info">${x.n_questions} câu, ${x.duration_min ? x.duration_min + ' phút' : 'không giới hạn thời gian'}</span>${done}${lb}${st}</div></div>`;
  };
  const drawList = () => {
    const q = plain(libQ.trim()), box = $('#lib-list', host);
    const shown = items.filter(x => (libGrade === 'all' || x.grade === libGrade) && (!q || plain(x.title).includes(q) || plain(x.section).includes(q)));
    shown.sort((a, b) => (a.section || '').localeCompare(b.section || '', 'vi') || a.title.localeCompare(b.title, 'vi', {numeric: true}));   // theo nhóm, trong nhóm Đề số 01, 02, … theo thứ tự số
    const groups = new Map(); shown.forEach(x => { const k = x.section || 'Đề luyện tập'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); });
    box.innerHTML = groups.size ? [...groups].map(([k, xs]) => `<h3 class="lib-group">${esc(k)}</h3><div class="lib-card">${xs.map(row).join('')}</div>`).join('') : '<div class="card empty">Không có đề nào khớp.</div>';
    $$('.lib-row.can', box).forEach(el => el.onclick = e => { if (e.target.closest('[data-rv],[data-lb]')) return; startLib(items.find(x => x.id === +el.dataset.id)); });
    $$('[data-rv]', box).forEach(a => a.onclick = e => { e.preventDefault(); e.stopPropagation(); reviewLib(+a.dataset.rv); });
    $$('[data-lb]', box).forEach(a => a.onclick = e => { e.preventDefault(); e.stopPropagation(); libBoard(+a.dataset.lb); });
  };
  $$('.lib-tabs [data-g]', host).forEach(b => b.onclick = () => { libGrade = b.dataset.g; $$('.lib-tabs [data-g]', host).forEach(x => x.classList.toggle('on', x === b)); drawList(); });
  $('#lib-q', host).oninput = e => { libQ = e.target.value; drawList(); };
  drawList();
}
/* ---------- Gửi đề chụp ảnh cho thầy cô ---------- */
function photoForm() {
  let pages = [];
  const L = {mcq: 12, tf: 4, short: 6, essay: 0};
  const m = modal(`<h2>📷 Gửi đề cho thầy cô</h2>
    <p class="muted" style="font-size:12px;margin:0 0 8px">Chụp rõ từng trang của đề. Thầy cô sẽ điền đáp án và công bố; bạn chưa làm được đề này trước khi thầy cô công bố.</p>
    <label class="lbp-l">Tên đề<input id="ph-t" maxlength="120" placeholder="Ví dụ: Đề kiểm tra giữa kì 1 - Toán 9" autocomplete="off"></label>
    <div class="lbp-l">Ảnh đề (theo thứ tự trang)</div><div id="ph-ed"></div>
    <details class="lbp-opt"><summary>Tùy chọn: số câu từng phần (mặc định 12 / 4 / 6 / 0)</summary>
      <div class="lbp-nums">${[['mcq', 'Phần I · Trắc nghiệm'], ['tf', 'Phần II · Đúng/sai'], ['short', 'Phần III · Trả lời ngắn'], ['essay', 'Phần IV · Tự luận']].map(([k, l]) => `<label>${l}<input type="number" min="0" max="${k === 'tf' ? 40 : 120}" data-n="${k}" value="${L[k]}" inputmode="numeric"></label>`).join('')}</div></details>
    <label class="lbp-l">Ghi chú cho thầy cô (không bắt buộc)<textarea id="ph-note" maxlength="500" rows="2"></textarea></label>
    <div class="lb-row" style="margin-top:10px"><button class="btn btn-blue" id="ph-go" type="button">Gửi cho thầy cô</button></div>`, true);
  const ed = LBPhoto.editor($('#ph-ed', m.b), {pages, onChange: p => { pages = p; }});
  $('#ph-go', m.b).onclick = async e => {
    const title = $('#ph-t', m.b).value.trim(), lay = {};
    pages = ed.pages;
    $$('[data-n]', m.b).forEach(i => { lay[i.dataset.n] = Math.max(0, Math.floor(+i.value || 0)); });
    if (!title) return toast('Hãy nhập tên đề');
    if (!pages.length) return toast('Hãy thêm ít nhất một ảnh');
    if (lay.mcq + lay.tf + lay.short + lay.essay < 1) return toast('Đề cần có ít nhất một câu');
    e.target.disabled = true;
    try { await api.post('/api/photo-exams', {title, pages, layout: lay, note: $('#ph-note', m.b).value.trim()}); m.close(); toast('Đã gửi đề cho thầy cô'); drawLibrary(); }
    catch (err) { toast(err.message); e.target.disabled = false; }
  };
}
async function drawPhotoMine() {
  const box = $('#ph-mine'); if (!box) return;
  let r;
  try { r = await api.get('/api/photo-exams/mine'); } catch (e) { box.innerHTML = ''; return; }   // máy chủ chưa hỗ trợ: ẩn mục này
  const it = r.items || []; if (!it.length) { box.innerHTML = ''; return; }
  box.innerHTML = `<h3 class="lib-group">Đề bạn đã gửi</h3><div class="lib-card">${it.map(x => `<div class="lib-row ph-row"><div class="lib-name">${esc(x.title)}</div><div class="lib-meta"><span class="lib-info">${+x.n_pages || 0} trang · ${+x.n_questions || 0} câu · ${esc(fmtLibTime(x.created_at))}</span>
    ${x.status === 'published' ? '<span class="lib-pill open">Đã công bố — xem trong Kho đề / Bài được giao</span>' : '<span class="lib-pill soon">Chờ thầy cô điền đáp án</span>'}
    ${x.status === 'submitted' ? `<button type="button" class="btn btn-outline sm" data-pdel="${+x.id}">Xóa</button>` : ''}</div></div>`).join('')}</div>`;
  $$('[data-pdel]', box).forEach(b => b.onclick = async () => {
    if (!confirm('Xóa đề đã gửi này?')) return;
    try { await api.del('/api/photo-exams/' + b.dataset.pdel); toast('Đã xóa'); drawPhotoMine(); } catch (e) { toast(e.message); }
  });
}
async function startLib(x) {
  if (!x) return;
  if (!confirm(`Bắt đầu làm “${x.title}”?\n${x.n_questions} câu, ${x.duration_min ? x.duration_min + ' phút' : 'không giới hạn thời gian'}.${x.duration_min ? '\nĐồng hồ sẽ chạy ngay và không dừng lại được.' : ''}`)) return;
  try {
    const data = await api.post(`/api/library/${x.id}/start`, {});
    LBX.runExam(data, {submitUrl: '/api/practice/' + data.id + '/submit', after: drawLibrary});
  } catch (e) { toast(e.message); }
}
/* Bảng xếp hạng của một đề trong kho: top 50 + dòng của mình; bấm tên để xem bài làm (khi được phép) */
async function libBoard(lid) {
  let r;
  try { r = await api.get(`/api/library/${lid}/leaderboard`); } catch (e) { toast(e.message); return; }
  if (!r.enabled) { toast('Đề này không có bảng xếp hạng'); return; }
  const medal = k => k === 1 ? '🥇' : k === 2 ? '🥈' : k === 3 ? '🥉' : String(k);
  const canOpen = r.can_view && r.viewable;
  const tr = x => `<tr class="${x.me ? 'lib-me' : ''}"><td>${medal(x.rank)}</td><td>${canOpen && x.key ? `<a class="lib-pk" href="#library" data-k="${esc(x.key)}">${esc(x.name)}</a>` : esc(x.name)}</td><td>${esc(x.class_name)}</td><td>${fmtScore(x.best10)}</td><td>${mmss(x.spent_sec || 0)}</td><td>${x.attempts}</td></tr>`;
  const body = r.rows.length ? `<div class="lib-lbw"><table class="lib-lbt"><tr><th>Hạng</th><th>Họ tên</th><th>Lớp</th><th>Điểm</th><th>Thời gian</th><th>Số lần</th></tr>
    ${r.rows.map(tr).join('')}${r.me ? `<tr><td colspan="6" style="text-align:center">…</td></tr>${tr(r.me)}` : ''}</table></div>` : '<div class="card empty">Chưa có ai nộp bài đề này.</div>';
  const hint = r.can_view && !r.viewable ? '<p class="muted" style="font-size:12px;margin:8px 0 0">Làm đề này ít nhất một lần để xem bài của các bạn.</p>' : '';
  const m = modal(`<h2>Bảng xếp hạng · ${esc(r.title)}</h2>${body}${hint}`, true);
  $$('[data-k]', m.b).forEach(a => a.onclick = e => { e.preventDefault(); libPeer(lid, a.dataset.k); });
}
async function libPeer(lid, key) {
  try {
    const r = await api.get(`/api/library/${lid}/leaderboard/${encodeURIComponent(key)}`);
    modal(`<h2>Bài làm của ${esc(r.name)} · ${fmtScore(r.score10)}/10 · ${mmss(r.spent_sec || 0)}</h2><p class="muted" style="font-size:12px;margin:0 0 8px">${esc(r.class_name)} · đúng ${fmtScore(r.score)}/${r.max} câu</p><div style="max-height:60vh;overflow:auto">${LBX.reviewHTML(r.questions, r.details, 'Bạn ấy chọn', undefined, undefined, phPg(r))}</div>`, true);
  } catch (e) { toast(e.message); }
}
async function reviewLib(pid) {
  try {
    const r = await api.get('/api/practice/' + pid), rep = await reportMap('practice', pid);
    const m = modal(`<h2>${esc(r.title)}</h2><p style="font-size:13px">Điểm: <b>${fmtScore(r.score10)}</b>/10 · đúng ${fmtScore(r.score)}/${r.max} câu · thời gian ${mmss(r.spent_sec || 0)}${r.duration_min ? ` / ${r.duration_min} phút` : ''}</p><div style="max-height:60vh;overflow:auto">${LBX.reviewHTML(r.questions, r.details, undefined, rep, undefined, phPg(r))}</div>`, true);
    attachReports(m.b, {source: 'practice', source_id: pid, questions: r.questions, details: r.details, redraw: () => { m.close(); reviewLib(pid); }});
  } catch (e) { toast(e.message); }
}

/* ---------- Lịch sử làm bài & Sổ câu sai: tổng hợp bài giao, tự luyện, kho đề; câu sai gom một chỗ để xem lại và làm lại ---------- */
let hsSrc = '', hsType = '', hsDone = false;   // giữ bộ lọc khi vẽ lại
const hsSel = new Set();
const HS_SRC = {assign: 'Bài giao', practice: 'Tự luyện', library: 'Kho đề'};
const hsPill = s => `<span class="hs-pill hs-${esc(s)}">${esc(HS_SRC[s] || s)}</span>`;
const hsNum = v => v == null ? '—' : fmtScore(v);
function hsSummaryHTML(sm) {
  const bt = sm.by_type || {}, tile = (v, l) => `<div class="hs-tile"><b>${v}</b><span>${l}</span></div>`;
  const bars = ['mcq', 'tf', 'short'].map(t => {
    const x = bt[t] || {done: 0, correct: 0}, pc = x.done ? Math.round(x.correct * 100 / x.done) : 0;
    return `<div class="hs-bar"><div class="hs-bar-h"><span>${TYPE_VN[t]}</span><b>${x.done ? pc + '%' : '—'}</b></div><div class="hs-track"><i style="width:${pc}%"></i></div><small>${x.correct}/${x.done} câu đúng</small></div>`;
  }).join('');
  const rate = sm.correct_rate == null ? '—' : Math.round(sm.correct_rate) + '%';
  return `<div class="hs-tiles">${tile(sm.works || 0, 'bài đã làm')}${tile(hsNum(sm.avg10), 'điểm trung bình /10')}${tile(rate, 'tỉ lệ câu đúng')}${tile(sm.mistakes_open || 0, 'câu sai chưa xem lại')}</div>
    <div class="hs-bars">${bars}</div>`;
}
function hsRecentHTML(recent) {
  if (!recent.length) return '<div class="card empty">Bạn chưa nộp bài nào.</div>';
  return `<div class="hs-recent">${recent.slice(0, 30).map((x, i) => `<div class="hs-rrow">${hsPill(x.source)}<div class="hs-rt"><b>${esc(x.title)}</b><small>${fmtDate(x.at)}</small></div><div class="hs-rs"><b>${hsNum(x.score10)}</b>/10</div><div class="hs-rw ${x.n_wrong ? 'bad' : ''}">${x.n_wrong ? x.n_wrong + ' câu sai' : 'Không sai'}</div><button class="btn btn-outline sm" data-rv="${i}">Xem lại</button></div>`).join('')}</div>${recent.length > 30 ? `<div class="muted" style="font-size:12px;margin-top:6px">Đang hiện 30 bài gần nhất.</div>` : ''}`;
}
function hsOpenReview(x) {
  const ref = x.ref || {};
  if (x.source === 'assign') return review({id: ref.assignment_id}, ref.submission_id).catch(e => toast(e.message));
  return reviewLib(ref.practice_id);
}
// Một câu sai: dựng detail rồi dùng lại LBX.reviewHTML cho đúng một câu để giữ cách vẽ trắc nghiệm / đúng sai / trả lời ngắn
function hsCardHTML(it) {
  const d = {score: it.score, given: it.given};
  if (it.reveal) { if (it.key !== undefined) d.key = it.key; if (it.sol !== undefined) d.sol = it.sol; if (it.solImg !== undefined) d.solImg = it.solImg; }
  let body;
  try { body = LBX.reviewHTML([it.question], [d]).replace(/<div class="rv-sum">.*?<\/div>/, '').replace('Câu 1. ', ''); }
  catch (e) { body = `<div>${LBX.qBody(it.question)}</div>`; }
  const sel = hsSel.has(it.qkey);
  return `<div class="hs-card ${sel ? 'sel' : ''}" data-k="${esc(it.qkey)}">
    <div class="hs-ch">${it.can_retry ? `<label class="hs-chk"><input type="checkbox" data-sel ${sel ? 'checked' : ''}><span>Chọn</span></label>` : ''}${hsPill(it.source)}<span class="hs-ct">${esc(it.title)} · ${fmtDate(it.at)}</span>${it.topic ? `<span class="hs-topic">${esc(it.topic)}</span>` : ''}<span class="hs-wc">Sai ${it.wrong_count || 1} lần</span></div>
    <div class="hs-body">${body}</div>
    ${it.reveal ? '' : `<div class="hs-note">${esc(it.reveal_note || 'Đáp án và lời giải chưa được mở.')}</div>`}
    <div class="hs-ca"><button class="btn ${hsDone ? 'btn-outline' : 'btn-blue'} sm" data-res>${hsDone ? '↺ Chưa hiểu' : '✓ Đã hiểu'}</button></div></div>`;
}
async function drawHistory() {
  const host = $('#v-history');
  if (!host.dataset.init) host.innerHTML = '<div class="card empty">Đang tải...</div>';
  let h;
  try { h = await api.get('/api/me/history'); } catch (e) { host.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  host.dataset.init = '1';
  const recent = h.recent || [];
  const opt = (arr, cur) => arr.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('');
  host.innerHTML = `<div class="hs">
    <h2 class="hs-h">📒 Lịch sử làm bài</h2>
    <div id="hs-sum">${hsSummaryHTML(h.summary || {})}</div>
    <h3 class="hs-h2">Bài đã làm gần đây</h3>
    <div id="hs-recent">${hsRecentHTML(recent)}</div>
    <h3 class="hs-h2">Sổ câu sai <small>— câu làm sai hoặc bỏ trống, xem lại để rút kinh nghiệm</small></h3>
    <div class="hs-filters">
      <div class="hs-seg"><button type="button" data-d="0" class="${hsDone ? '' : 'on'}">Chưa hiểu</button><button type="button" data-d="1" class="${hsDone ? 'on' : ''}">Đã hiểu</button></div>
      <select id="hs-src">${opt([['', 'Mọi nguồn'], ['assign', 'Bài giao'], ['practice', 'Tự luyện'], ['library', 'Kho đề']], hsSrc)}</select>
      <select id="hs-type">${opt([['', 'Mọi dạng câu'], ['mcq', 'Trắc nghiệm'], ['tf', 'Đúng/Sai'], ['short', 'Trả lời ngắn']], hsType)}</select>
    </div>
    <div id="hs-list"></div>
    <div class="hs-bar-act" id="hs-act" hidden><label class="hs-chk"><input type="checkbox" id="hs-all"><span>Chọn tất cả</span></label><button class="btn btn-blue" id="hs-go">🔁 Làm lại 0 câu đã chọn</button></div></div>`;
  $$('[data-rv]', host).forEach(b => b.onclick = () => hsOpenReview(recent[+b.dataset.rv]));
  $$('.hs-seg [data-d]', host).forEach(b => b.onclick = () => { hsDone = b.dataset.d === '1'; hsSel.clear(); $$('.hs-seg [data-d]', host).forEach(x => x.classList.toggle('on', x === b)); loadMistakes(); });
  $('#hs-src', host).onchange = e => { hsSrc = e.target.value; loadMistakes(); };
  $('#hs-type', host).onchange = e => { hsType = e.target.value; loadMistakes(); };
  loadMistakes();
}
async function loadMistakes() {
  const host = $('#v-history'), box = $('#hs-list', host); if (!box) return;
  let r;
  try { r = await api.get(`/api/me/mistakes?source=${encodeURIComponent(hsSrc)}&type=${encodeURIComponent(hsType)}&resolved=${hsDone ? 1 : 0}`); }
  catch (e) { box.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  const items = r.items || [], keys = new Set(items.filter(x => x.can_retry).map(x => x.qkey));
  [...hsSel].forEach(k => { if (!keys.has(k)) hsSel.delete(k); });
  box.innerHTML = items.length ? items.map(hsCardHTML).join('') : `<div class="card empty">${hsDone ? 'Chưa có câu nào đánh dấu đã hiểu.' : 'Chưa có câu sai nào — tốt lắm!'}</div>`;
  const act = $('#hs-act', host), all = $('#hs-all', host), go = $('#hs-go', host);
  const upd = () => {
    act.hidden = !keys.size;
    go.textContent = hsSel.size ? `🔁 Làm lại ${hsSel.size} câu đã chọn` : "🔁 Chọn câu để làm lại"; go.disabled = !hsSel.size;
    all.checked = keys.size > 0 && hsSel.size === keys.size;
    $$('.hs-card', box).forEach(c => c.classList.toggle('sel', hsSel.has(c.dataset.k)));
  };
  $$('.hs-card', box).forEach(c => {
    const k = c.dataset.k, cb = $('[data-sel]', c);
    if (cb) cb.onchange = () => { cb.checked ? hsSel.add(k) : hsSel.delete(k); upd(); };
    $('[data-res]', c).onclick = async e => {
      e.target.disabled = true;
      try {
        await api.post('/api/me/mistakes/resolve', {qkey: k, resolved: !hsDone}); hsSel.delete(k);
        toast(hsDone ? 'Đã chuyển về “Chưa hiểu”' : 'Đã đánh dấu đã hiểu');
        api.get('/api/me/history').then(h => { const s = $('#hs-sum', host); if (s) s.innerHTML = hsSummaryHTML(h.summary || {}); }).catch(() => {});
        loadMistakes();
      } catch (er) { e.target.disabled = false; toast(er.message); }
    };
  });
  all.onchange = () => { hsSel.clear(); if (all.checked) keys.forEach(k => hsSel.add(k)); $$('[data-sel]', box).forEach(cb => { cb.checked = all.checked; }); upd(); };
  go.onclick = async () => {
    const qkeys = [...hsSel].slice(0, 40); if (!qkeys.length) return;
    if (hsSel.size > 40) toast('Mỗi lượt làm lại tối đa 40 câu, hệ thống lấy 40 câu đầu');
    go.disabled = true;
    try {
      const data = await api.post('/api/me/mistakes/practice', {qkeys});
      hsSel.clear();
      LBX.runExam(data, {submitUrl: '/api/practice/' + data.id + '/submit', after: drawHistory});
    } catch (e) { toast(e.message); go.disabled = false; }
  };
  upd();
}

/* ---------- Điểm của tôi: thưởng/phạt trong tháng (bài kiểm tra, luyện tập, đi muộn, bài quá hạn không làm) ---------- */
let ptMonth = null;
async function drawPoints() {
  const host = $('#v-points');
  host.innerHTML = '<div class="card empty">Đang tải...</div>';
  let r;
  try { r = await api.get('/api/points/me' + (ptMonth ? '?month=' + ptMonth : '')); } catch (e) { host.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
  ptMonth = r.month;
  const ml = m => m.slice(5) + '/' + m.slice(0, 4), n = v => Math.abs(v).toLocaleString('vi-VN'), sg = v => (v > 0 ? '+' : v < 0 ? '−' : '') + n(v), col = v => v < 0 ? '#b91c1c' : v > 0 ? '#166534' : '#667085';
  const P = r.parts, ru = r.rules;
  const row = (icon, label, val, note) => `<tr><td style="width:34px;font-size:20px">${icon}</td><td><b>${label}</b><div style="font-size:11px;color:#667085">${note}</div></td><td style="text-align:right;white-space:nowrap"><b style="color:${col(val)};font-size:16px">${sg(val)}</b></td></tr>`;
  host.innerHTML = `<div class="grid2" style="grid-template-columns:minmax(300px,420px) 1fr"><div class="card">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px"><h2 style="margin:0;font-size:18px">⭐ Điểm của tôi</h2>
        <select id="pt-m" style="margin-left:auto;padding:6px;border:1px solid var(--line);border-radius:8px">${r.history.map(h => `<option value="${h.month}" ${h.month === r.month ? 'selected' : ''}>Tháng ${ml(h.month)}</option>`).join('')}</select></div>
      <div style="font-size:12px;color:#667085">Điểm ròng tháng ${ml(r.month)}</div>
      <div style="font-size:38px;font-weight:800;color:${r.net < 0 ? '#b91c1c' : '#2a2b86'};line-height:1.2">${sg(r.net)} <small style="font-size:14px;font-weight:400;color:#667085">điểm</small></div>
      <table class="tbl" style="margin-top:10px;font-size:13px">
        ${row('🏆', 'Thưởng bài kiểm tra', P.tests, `Bài giáo viên giao đạt từ ${String(ru.reward_min).replace('.', ',')}/10: +${n(ru.reward_amount)} mỗi bài`)}
        ${row('🎯', 'Thưởng tự luyện tập', P.practice, 'Cộng khi làm đúng câu trong bài tự luyện')}
        ${row('⏰', 'Phạt đi muộn', P.late, r.late_min ? `${r.late_min} phút muộn × ${n(ru.late_fee)} điểm/phút` : 'Không đi muộn')}
        ${r.adjusts.length ? row('✏️', 'Giáo viên điều chỉnh', P.adjust, `${r.adjusts.length} khoản điều chỉnh (xem chi tiết bên cạnh)`) : ''}
        ${row('🚫', 'Phạt vi phạm trong buổi', P.discipline, r.discipline.length ? `${r.discipline.reduce((n, x) => n + x.times, 0)} lần × ${n(ru.discipline_fee)} điểm` : `Mất trật tự, dùng điện thoại, ăn quà vặt: mỗi lần trừ ${n(ru.discipline_fee)} điểm`)}
        ${row('⛔', 'Phạt không làm bài', P.missed, r.missed.length ? `${r.missed.length} bài quá hạn chưa nộp` : `Bài quá hạn mà chưa nộp bị trừ ${n(ru.missed_penalty)} điểm/bài`)}
      </table>
      <div style="font-size:11px;color:#475467;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:8px 10px;margin-top:10px;line-height:1.5">
        <b>Luật:</b> mỗi bài được giao có hạn nộp mà đến hạn bạn <b>chưa nộp</b> thì bị trừ <b>${n(ru.missed_penalty)} điểm</b>. Nộp đúng hạn thì không bị trừ; nếu giáo viên gia hạn, điểm bị trừ được tính lại. Điểm tính theo từng tháng.</div></div>
    <div class="card"><h2 style="margin:0 0 10px;font-size:18px">Chi tiết tháng ${ml(r.month)}</h2>
      ${r.missed.length ? `<b style="font-size:13px;color:#b91c1c">Bài quá hạn chưa nộp</b><table class="tbl" style="margin:4px 0 14px;font-size:12px"><tr><th>Bài</th><th>Hạn nộp</th><th style="text-align:right">Điểm</th></tr>${r.missed.map(m => `<tr><td>${esc(m.title)}</td><td>${fmtDate(m.due_at)}</td><td style="text-align:right;color:#b91c1c"><b>−${n(m.amount)}</b></td></tr>`).join('')}</table>` : ''}
      ${r.discipline.length ? `<b style="font-size:13px;color:#b91c1c">Vi phạm trong buổi học</b><table class="tbl" style="margin:4px 0 14px;font-size:12px"><tr><th>Ngày</th><th>Mất trật tự</th><th>Dùng điện thoại</th><th>Ăn quà vặt</th><th style="text-align:right">Điểm</th></tr>${r.discipline.map(x => `<tr><td>${x.date.slice(8, 10)}/${x.date.slice(5, 7)}</td><td>${x.noisy}</td><td>${x.phone}</td><td>${x.snack}</td><td style="text-align:right;color:#b91c1c"><b>−${n(x.amount)}</b></td></tr>`).join('')}</table>` : ''}
      ${r.adjusts.length ? `<b style="font-size:13px;color:#2a2b86">Giáo viên điều chỉnh</b><table class="tbl" style="margin:4px 0 14px;font-size:12px"><tr><th>Lý do</th><th>Lúc</th><th style="text-align:right">Điểm</th></tr>${r.adjusts.map(a => `<tr><td>${esc(a.reason)}</td><td>${fmtDate(a.at)}</td><td style="text-align:right;color:${col(a.amount)}"><b>${sg(a.amount)}</b></td></tr>`).join('')}</table>` : ''}
      ${r.tests.length ? `<b style="font-size:13px;color:#166534">Bài kiểm tra được thưởng</b><table class="tbl" style="margin:4px 0 14px;font-size:12px"><tr><th>Bài</th><th>Điểm</th><th style="text-align:right">Thưởng</th></tr>${r.tests.map(t => `<tr><td>${esc(t.title)}</td><td>${fmtScore(t.score10)}/10</td><td style="text-align:right;color:#166534"><b>+${n(t.amount)}</b></td></tr>`).join('')}</table>` : ''}
      ${r.practice.length ? `<b style="font-size:13px;color:#b45309">Điểm cộng luyện tập</b><table class="tbl" style="margin:4px 0 14px;font-size:12px"><tr><th>Bài</th><th>Lúc</th><th style="text-align:right">Thưởng</th></tr>${r.practice.map(p => `<tr><td>${esc(p.title)}</td><td>${fmtDate(p.at)}</td><td style="text-align:right;color:#b45309"><b>+${n(p.points)}</b></td></tr>`).join('')}</table>` : ''}
      ${!r.missed.length && !r.tests.length && !r.practice.length && !r.late_min && !r.adjusts.length && !r.discipline.length ? '<div class="empty">Tháng này chưa có điểm thưởng hay điểm phạt nào.</div>' : ''}
      <b style="font-size:13px">Các tháng gần đây</b><table class="tbl" style="margin-top:4px;font-size:12px">${r.history.map(h => `<tr><td>Tháng ${ml(h.month)}</td><td style="text-align:right"><b style="color:${col(h.net)}">${sg(h.net)}</b></td></tr>`).join('')}</table></div></div>`;
  $('#pt-m', host).onchange = e => { ptMonth = e.target.value; drawPoints(); };
}

/* ---------- Hỏi bài: tải ảnh đề / gõ câu hỏi → AI giải từng bước; chưa hiểu hoặc AI không chắc thì nhờ thầy cô ---------- */
const HELP_ST = {ai: ['🤖 AI đã giải', 'ok'], waiting: ['⏳ Đang chờ thầy cô', 'warn'], answered: ['✅ Thầy cô đã trả lời', 'ok'], closed: ['Đã hiểu', '']};
let helpPics = [], helpTimer = null;
async function drawHelp() {
  const host = $('#v-help');
  if (!host.dataset.init) {
    host.dataset.init = '1';
    host.innerHTML = `<div class="grid2"><div><div class="card">
      <b style="font-size:15px">🙋 Hỏi bài</b>
      <p class="muted" style="font-size:12px;margin:6px 0 10px">Chụp hoặc tải ảnh đề bài (tối đa 4 ảnh), hoặc gõ câu hỏi. AI sẽ giải từng bước; nếu AI không chắc hoặc bạn chưa hiểu, thầy cô của lớp sẽ xem và trả lời.</p>
      <select id="hp-s" style="padding:8px;border:1px solid #cbd5e1;border-radius:8px;width:100%;margin-bottom:8px">${['Toán', 'Vật lí', 'Hóa học', 'Tiếng Anh', 'Ngữ văn', 'Khác'].map(s => `<option>${s}</option>`).join('')}</select>
      <textarea id="hp-t" rows="4" maxlength="4000" placeholder="Gõ đề bài hoặc điều em chưa hiểu (không bắt buộc nếu đã có ảnh)..." style="width:100%;padding:10px;border:1px solid #cbd5e1;border-radius:8px;font:inherit;font-size:13px"></textarea>
      <div id="hp-pics" class="lb-row" style="margin:8px 0"></div>
      <div class="lb-row"><button class="btn btn-outline sm" id="hp-add">📷 Chụp / chọn ảnh</button><button class="btn btn-blue" id="hp-go">Gửi câu hỏi</button></div>
      <input type="file" id="hp-f" accept="image/*" multiple hidden>
      <div id="hp-msg" class="muted" style="font-size:12px;margin-top:8px"></div>
      <p class="muted" style="font-size:11px;margin:10px 0 0">Ảnh / chữ của bạn được gửi tới dịch vụ AI để giải (không kèm tên hay lớp). Lời giải của AI có thể sai — hãy kiểm tra lại hoặc nhờ thầy cô.</p>
    </div></div><div id="hp-list"></div></div>`;
    const drawPics = () => { $('#hp-pics', host).innerHTML = helpPics.map((p, i) => `<span style="position:relative"><img src="${p}" style="height:70px;border-radius:8px;border:1px solid var(--line)"><button data-rm="${i}" title="Bỏ ảnh" style="position:absolute;top:-6px;right:-6px;border:0;background:#e53935;color:#fff;border-radius:50%;width:20px;height:20px;cursor:pointer">×</button></span>`).join(''); $$('[data-rm]', host).forEach(b => b.onclick = () => { helpPics.splice(+b.dataset.rm, 1); drawPics(); }); };
    const addFiles = async files => { for (const f of files) { if (helpPics.length >= 4) { toast('Tối đa 4 ảnh'); break; } try { helpPics.push(await shrinkImage(f, 1280, 0.8)); } catch (e) { toast(e.message); } } drawPics(); };
    $('#hp-add', host).onclick = () => $('#hp-f', host).click();
    $('#hp-f', host).onchange = e => { addFiles([...e.target.files]); e.target.value = ''; };
    $('#hp-t', host).addEventListener('paste', e => { const fs = [...(e.clipboardData && e.clipboardData.files || [])].filter(f => f.type.startsWith('image/')); if (fs.length) { e.preventDefault(); addFiles(fs); } });
    $('#hp-go', host).onclick = async () => {
      const text = $('#hp-t', host).value.trim();
      if (!text && !helpPics.length) return toast('Hãy chụp / tải ảnh đề bài hoặc gõ câu hỏi');
      const go = $('#hp-go', host), msg = $('#hp-msg', host); go.disabled = true; msg.textContent = '⏳ Đang gửi ảnh... AI đang đọc và giải bài (có thể mất tới 1 phút), đừng đóng trang nhé.';
      try {
        const ids = []; for (const p of helpPics) ids.push((await api.post('/api/help/image', {data: p})).id);
        const r = await api.post('/api/help', {text, images: ids, subject: $('#hp-s', host).value});
        helpPics = []; drawPics(); $('#hp-t', host).value = '';
        msg.textContent = r.pending ? '✅ Đã gửi! AI đang giải bài — lời giải sẽ tự hiện ở bên phải (thường dưới 1 phút), bạn có thể làm việc khác.' : '⏳ AI chưa được bật nên câu hỏi đã chuyển cho thầy cô của lớp.';
      } catch (e) { msg.textContent = ''; toast(e.message); }
      go.disabled = false; loadHelp();
    };
  }
  loadHelp();
}
async function loadHelp() {
  const host = $('#hp-list'); let r;
  try { r = await api.get('/api/help'); } catch (e) { return toast(e.message); }
  const card = x => { const [lb, cl] = x.pending ? ['🤖 AI đang giải bài…', 'warn'] : (HELP_ST[x.status] || ['', '']);
    return `<div class="card" style="margin-bottom:12px" data-h="${x.id}">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap"><span class="pill ${cl}">${lb}</span><small class="muted">${esc(x.subject)} · ${fmtDate(x.created_at)}</small></div>
      ${x.text ? `<p style="white-space:pre-wrap;margin:8px 0;font-size:13px">${esc(x.text)}</p>` : ''}
      ${x.images.length ? `<div class="lb-row" style="margin:6px 0">${x.images.map(i => `<a href="/api/img/${i}" target="_blank"><img src="/api/img/${i}" style="max-height:110px;border-radius:8px;border:1px solid var(--line)"></a>`).join('')}</div>` : ''}
      ${x.teacher_answer ? `<div style="background:#ecfdf3;border:1px solid #abefc6;border-radius:10px;padding:10px;margin:8px 0"><b style="font-size:12px;color:#067647">👩‍🏫 ${esc(x.teacher_name || 'Thầy cô')} trả lời</b><div style="white-space:pre-wrap;font-size:13px;margin-top:4px">${esc(x.teacher_answer)}</div></div>` : ''}
      ${x.verified ? '<div style="font-size:12px;color:#067647;margin:6px 0">✅ Thầy cô đã kiểm tra: lời giải của AI là đúng.</div>' : ''}
      ${x.ai && x.ai.solution ? `<details ${x.status === 'ai' || (x.verified && !x.seen) ? 'open' : ''} style="background:#f5f6ff;border:1px solid #d9dcfb;border-radius:10px;padding:10px;margin:8px 0"><summary style="cursor:pointer;font-weight:700;font-size:13px">🤖 Lời giải của AI${x.ai.answer ? ': ' + esc(x.ai.answer) : ''} ${x.ai.conf === 'medium' ? '<small style="color:#b45309">(AI chưa thật chắc — hãy kiểm tra lại)</small>' : ''}</summary><div style="white-space:pre-wrap;font-size:13px;margin-top:8px;line-height:1.6">${esc(x.ai.solution)}</div>${x.ai.note ? `<div class="muted" style="font-size:12px;margin-top:6px">💡 ${esc(x.ai.note)}</div>` : ''}</details>` : ''}
      ${x.pending ? '<div class="muted" style="font-size:12px;margin:6px 0">⏳ AI đang đọc đề và giải, vui lòng chờ — trang tự cập nhật.</div>' : ''}
      ${x.status === 'waiting' && !x.pending && x.ai_error ? `<div class="muted" style="font-size:12px;margin:6px 0">${esc(x.ai_error)}</div>` : ''}
      ${x.status === 'waiting' && x.ai && !x.ai.answer ? `<div class="muted" style="font-size:12px;margin:6px 0">AI chưa chắc chắn nên đã chuyển cho thầy cô${x.ai.note ? ': ' + esc(x.ai.note) : ''}.</div>` : ''}
      <div class="lb-row" style="margin-top:8px">${x.status === 'waiting' && !x.pending && !x.teacher_answer ? '<button class="btn btn-blue sm" data-retry>🔄 Nhờ AI giải lại</button>' : ''}${x.status === 'ai' ? '<button class="btn btn-outline sm" data-ask>🙋 Nhờ thầy cô giúp</button>' : ''}${x.status === 'ai' || x.status === 'answered' ? '<button class="btn btn-outline sm" data-ok>👍 Đã hiểu</button>' : ''}<button class="btn btn-outline sm" data-del style="color:#b42318">Xóa</button></div></div>`; };
  host.innerHTML = r.requests.length ? r.requests.map(card).join('') : '<div class="card empty">Bạn chưa hỏi câu nào. Hãy gửi đề bài đầu tiên nhé!</div>';
  $$('[data-h]', host).forEach(el => { const id = +el.dataset.h, x = r.requests.find(z => z.id === id);
    const run = async (fn, msg) => { try { await fn(); if (msg) toast(msg); loadHelp(); } catch (e) { toast(e.message); } };
    const a = $('[data-ask]', el), o = $('[data-ok]', el), d = $('[data-del]', el), rt = $('[data-retry]', el);
    if (rt) rt.onclick = () => run(() => api.post(`/api/help/${id}/retry-ai`), 'AI đang giải lại...');
    if (a) a.onclick = () => run(() => api.post(`/api/help/${id}/ask-teacher`), 'Đã gửi cho thầy cô');
    if (o) o.onclick = () => run(() => api.post(`/api/help/${id}/close`));
    if (d) d.onclick = () => { if (confirm('Xóa câu hỏi này?')) run(() => api.del('/api/help/' + id)); };
    if (x.status === 'answered' && !x.seen) api.post(`/api/help/${id}/seen`).catch(() => {});
  });
  clearTimeout(helpTimer); if (r.requests.some(x => x.pending)) helpTimer = setTimeout(() => { if (!$('#v-help').hidden) loadHelp(); }, 2000);   // AI chạy nền: tự cập nhật đến khi xong
  const tb = $('#stabs [data-t="help"]'); if (tb) tb.textContent = r.unseen ? `🙋 Hỏi bài (${r.unseen} trả lời mới)` : '🙋 Hỏi bài';
}

$$('#stabs button').forEach(b => b.onclick = () => {
  $$('#stabs button').forEach(x => x.classList.toggle('on', x === b)); b.scrollIntoView({block: 'nearest', inline: 'nearest'});   // điện thoại: hàng tab vuốt ngang
  $('#v-assigned').hidden = b.dataset.t !== 'assigned'; $('#v-practice').hidden = b.dataset.t !== 'practice'; $('#v-library').hidden = b.dataset.t !== 'library'; $('#v-history').hidden = b.dataset.t !== 'history'; $('#v-points').hidden = b.dataset.t !== 'points'; $('#v-help').hidden = b.dataset.t !== 'help'; $('#v-refs').hidden = b.dataset.t !== 'refs';
  if (b.dataset.t === 'practice') drawPractice();
  if (b.dataset.t === 'library') drawLibrary();
  if (b.dataset.t === 'history') drawHistory();
  if (b.dataset.t === 'points') drawPoints();
  if (b.dataset.t === 'help') drawHelp();
  if (b.dataset.t === 'refs') LBRefs.draw($('#v-refs'), {role: 'student'});
});

draw();
api.get('/api/help').then(r => { const tb = $('#stabs [data-t="help"]'); if (tb && r.unseen) tb.textContent = `🙋 Hỏi bài (${r.unseen} trả lời mới)`; }).catch(() => {});
const hashTab = () => { const t = location.hash.slice(1); if (t === 'practice' || t === 'library' || t === 'history' || t === 'points' || t === 'help' || t === 'refs') { const b = $('#stabs [data-t="' + t + '"]'); if (b) b.click(); } };
hashTab();
window.addEventListener('hashchange', hashTab);
})();
