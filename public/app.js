/* app.js — chức năng cho prototype Learning with NA (JS thuần, lưu bằng localStorage) */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const PAGE = location.pathname.split('/').pop() || 'index.html';
const KEY = 'lbai_v1';
const DEF = () => ({likes:{},saved:{},shares:{},comments:{},follows:{'Thầy Minh':1,'Phòng Giáo dục & Đào tạo':1},posts:[],reg:false,uploads:[],needs:[],contacts:{},assign:null,profile:{algebra:78,geometry:61,real:43},results:[],teacher:{},tpl:'',kho:true,bank:[],useBank:true});
let S; try { S = Object.assign(DEF(), JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { S = DEF(); }
try { const lg = S.bank || []; if (lg.length && !localStorage.getItem('lbai_legacy_bank')) localStorage.setItem('lbai_legacy_bank', JSON.stringify(lg)); } catch (e) { /* bỏ qua */ }
S.bank = [];
const save = () => {
  try { const {bank, ...rest} = S; localStorage.setItem(KEY, JSON.stringify(rest)); } catch (e) { toast('Bộ nhớ trình duyệt đầy'); }
  scheduleBankSync();
};
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmt = n => String(n).replace('-', '−');

const {toast, modal} = LB;

/* ---------- Ngân hàng câu hỏi: lưu trên máy chủ, mỗi giáo viên một kho riêng ----------
   Toàn bộ code vẫn thao tác trên S.bank; mỗi lần save() hệ thống so sánh với bản đã đồng bộ
   rồi chỉ gửi phần thay đổi (thêm / sửa / xóa) lên server. */
let BANK_READY = false, bankSnap = new Map(), syncTimer = 0, syncing = false, syncAgain = false;
const bankJson = () => new Map((S.bank || []).map(q => [q.id, JSON.stringify(q)]));
async function loadBank() {
  S.bank = (await LB.api.get('/api/bank')).questions;
  bankSnap = bankJson(); BANK_READY = true;
}
let HOLD_SYNC = false, PENDING_DROP = [];   // HOLD_SYNC: màn quản lý ngân hàng chỉ ghi lên máy chủ khi bấm “Lưu thay đổi”
function scheduleBankSync() { if (BANK_READY && !HOLD_SYNC) { clearTimeout(syncTimer); syncTimer = setTimeout(flushBank, 500); } }
async function flushBank() {
  if (syncing) { syncAgain = true; return; }
  const cur = bankJson(), up = [], del = [];
  cur.forEach((js, id) => { if (bankSnap.get(id) !== js) up.push(JSON.parse(js)); });
  bankSnap.forEach((_, id) => { if (!cur.has(id)) del.push(id); });
  if (!up.length && !del.length) return;
  syncing = true;
  try {
    for (let i = 0; i < up.length; i += 150) await LB.api.post('/api/bank/sync', {upsert: up.slice(i, i + 150)});
    if (del.length) await LB.api.post('/api/bank/sync', {delete: del});
    bankSnap = cur;
  } catch (e) { toast('Không lưu được ngân hàng lên máy chủ: ' + e.message); }
  finally { syncing = false; if (syncAgain) { syncAgain = false; scheduleBankSync(); } }
}
// Ngân hàng cũ (lưu trên trình duyệt ở bản trước) có thể chuyển lên máy chủ một lần
const legacyCount = () => { try { return JSON.parse(localStorage.getItem('lbai_legacy_bank') || '[]').length; } catch (e) { return 0; } };
async function migrateLegacy() {
  const legacy = JSON.parse(localStorage.getItem('lbai_legacy_bank') || '[]');
  const imgs = await new Promise(ok => {
    try {
      const r = indexedDB.open('lbai_imgs', 1); r.onupgradeneeded = () => r.result.createObjectStore('img');
      r.onerror = () => ok(new Map());
      r.onsuccess = () => {
        const db = r.result; if (!db.objectStoreNames.contains('img')) return ok(new Map());
        const m = new Map(), cur = db.transaction('img').objectStore('img').openCursor();
        cur.onsuccess = () => { const c = cur.result; if (c) { m.set(c.key, c.value); c.continue(); } else ok(m); };
        cur.onerror = () => ok(m);
      };
    } catch (e) { ok(new Map()); }
  });
  for (const q of legacy) {
    if (q.img && imgs.get(q.img)) { try { q.img = (await LB.api.post('/api/img', {data: imgs.get(q.img)})).id; } catch (e) { delete q.img; } } else delete q.img;
  }
  const have = new Set((S.bank || []).map(x => x.id));
  S.bank = (S.bank || []).concat(legacy.filter(q => !have.has(q.id)));
  localStorage.removeItem('lbai_legacy_bank'); save();
  return legacy.length;
}

/* ---------- Sinh đề toán (tham số hóa, đáp án luôn đúng) ---------- */
const rng = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const ri = (r, a, b) => a + Math.floor(r() * (b - a + 1));
const term = (k, v, first) => { const a = Math.abs(k), m = a === 1 ? '' : a; return first ? (k < 0 ? '−' : '') + m + v : ' ' + (k < 0 ? '−' : '+') + ' ' + m + v; };
const eq = (a, b, c) => term(a, 'x', 1) + term(b, 'y', 0) + ' = ' + fmt(c);
const sys = s => `<span class="sys"><i>${eq(s.a, s.b, s.c)}</i><i>${eq(s.d, s.e, s.f)}</i></span>`;
const LV = {1:'Củng cố', 2:'Thông hiểu', 3:'Vận dụng', 4:'Vận dụng cao', 5:'Nâng cao'};
function mk(r, lv) {
  const R = lv < 2 ? 2 : lv < 3 ? 4 : 7, nz = () => { let v; do v = ri(r, -R, R); while (!v); return v; }; let s;
  do {
    const x = lv < 2 ? ri(r, 1, 6) : lv < 3 ? ri(r, -5, 8) : ri(r, -9, 12), y = lv < 2 ? ri(r, 1, 6) : lv < 3 ? ri(r, -5, 8) : ri(r, -9, 12);
    const a = lv < 2 ? 1 : nz(), b = lv < 2 ? ri(r, 1, 2) : nz(), d = lv < 2 ? 1 : nz(), e = lv < 2 ? -ri(r, 1, 2) : nz();
    s = {x, y, a, b, d, e, c: a * x + b * y, f: d * x + e * y};
  } while (s.a * s.e - s.b * s.d === 0);
  return s;
}
function shuf(r, right, others) {
  const o = [right, ...others.filter((v, i, a) => v !== right && a.indexOf(v) === i).slice(0, 3)];
  for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  return {opts: o, ans: o.indexOf(right)};
}
const P = (x, y) => `(${fmt(x)}; ${fmt(y)})`;
const GEN = {
  mcq(r, lv) {
    const s = mk(r, lv); let q, right, oth, sol;
    if (lv < 2) { q = `Nghiệm (x; y) của hệ phương trình ${sys(s)} là:`; right = P(s.x, s.y); oth = [P(s.y, s.x), P(-s.x, s.y), P(s.x, -s.y), P(s.x + 1, s.y), P(s.x, s.y + 1)]; sol = `Giải hệ được x = ${fmt(s.x)}, y = ${fmt(s.y)}.`; }
    else { const k = ri(r, 2, 3), v = k * s.x - s.y; q = `Hệ phương trình ${sys(s)} có nghiệm (x; y). Giá trị của ${k}x − y là:`; right = fmt(v); oth = [v + 1, v - 1, v + 2, v - 2, -v, v + 3].map(fmt); sol = `Giải hệ được x = ${fmt(s.x)}, y = ${fmt(s.y)} ⇒ ${k}x − y = ${fmt(v)}.`; }
    return {t:'mcq', lv, q, sol, ...shuf(r, right, oth)};
  },
  tf(r, lv) {
    const s = mk(r, lv), ok = r() < .5, p = ok ? s.x : s.x + ri(r, 1, 2);
    return {t:'tf', lv, q:`Cặp số ${P(p, s.y)} là nghiệm của hệ phương trình ${sys(s)}.`, opts:['Đúng', 'Sai'], ans: ok ? 0 : 1,
      sol: ok ? 'Thay vào cả hai phương trình đều thỏa mãn.' : `Nghiệm đúng của hệ là ${P(s.x, s.y)} nên khẳng định sai.`};
  },
  short(r, lv) {
    const s = mk(r, lv), m = ri(r, 1, 3), n = ri(r, 1, 3), v = m * s.x + n * s.y, ex = term(m, 'x', 1) + term(n, 'y', 0);
    return {t:'short', lv, q:`Giải hệ phương trình ${sys(s)} rồi tính giá trị biểu thức ${ex}.`, ans: v, sol:`x = ${fmt(s.x)}, y = ${fmt(s.y)} ⇒ ${ex} = ${fmt(v)}.`};
  },
  essay(r, lv) {
    if (lv < 2) { const s = mk(r, 1); return {t:'essay', lv, q:`Giải hệ phương trình ${sys(s)}`, sol:`Nghiệm: (x; y) = ${P(s.x, s.y)}.`}; }
    const w = lv < 3 ? ri(r, 0, 1) : ri(r, 2, 3);
    if (w === 0) { const x = ri(r, 10, 40), y = ri(r, 1, x - 1); return {t:'essay', lv, q:`Tổng của hai số bằng ${x + y}, hiệu của chúng bằng ${x - y}. Tìm hai số đó.`, sol:`Gọi hai số là x, y: x + y = ${x + y}, x − y = ${x - y}. Hai số là ${x} và ${y}.`}; }
    if (w === 1) { const a = ri(r, 5, 15), l = a + ri(r, 2, 10); return {t:'essay', lv, q:`Một hình chữ nhật có chu vi ${2 * (a + l)} m, chiều dài hơn chiều rộng ${l - a} m. Tính diện tích hình chữ nhật.`, sol:`Chiều dài ${l} m, chiều rộng ${a} m ⇒ diện tích ${a * l} m².`}; }
    if (w === 2) {
      const p = ri(r, 3, 9), q = ri(r, 5, 15); let a1, b1, a2, b2;
      do { a1 = ri(r, 1, 5); b1 = ri(r, 1, 5); a2 = ri(r, 1, 5); b2 = ri(r, 1, 5); } while (a1 * b2 - a2 * b1 === 0);
      return {t:'essay', lv, q:`Mua ${a1} bút và ${b1} quyển vở hết ${a1 * p + b1 * q} nghìn đồng; mua ${a2} bút và ${b2} quyển vở hết ${a2 * p + b2 * q} nghìn đồng. Tính giá của mỗi chiếc bút và mỗi quyển vở.`, sol:`Lập hệ theo giá bút x, giá vở y (nghìn đồng). Kết quả: bút ${p} nghìn, vở ${q} nghìn.`};
    }
    const k = ri(r, 1, 5);
    return {t:'essay', lv, q:`Cho hệ phương trình <span class="sys"><i>x + y = m</i><i>x − y = ${k}</i></span> (m là tham số). Tìm m để nghiệm (x; y) thỏa mãn x = 2y.`, sol:`x = (m + ${k})/2, y = (m − ${k})/2. Điều kiện x = 2y ⇒ m + ${k} = 2m − ${2 * k} ⇒ m = ${3 * k}.`};
  }
};
const pickLv = (r, sl) => Math.max(1, Math.min(3, 1 + Math.round(sl / 50 + (r() - .5) * 1.2)));
const ORD = ['mcq', 'tf', 'short', 'essay'];
function buildExam(c, seed) {
  const r = rng(seed), ty = c.types.length ? c.types : ['mcq'], out = [];
  for (let i = 0; i < c.n; i++) out.push(GEN[ty[i % ty.length]](r, pickLv(r, c.sl)));
  return out.sort((a, b) => ORD.indexOf(a.t) - ORD.indexOf(b.t));
}
function examHTML(qs, ans, edit) {
  return qs.map((q, i) => `<div class="lb-q"><div class="qh">Câu ${i + 1}. ${qBody(q)}${LV[q.lv] ? `<span class="lv">${LV[q.lv]}</span>` : ''}${edit ? `<button class="redo" data-i="${i}">↻ Đổi câu</button>` : ''}</div>` +
    (isTfg(q) ? tfgHTML(q, ans) : imgq(q) && q.t === 'mcq' ? '' : q.opts ? `<div class="opts">${q.opts.map((o, j) => `<span class="${ans && j === q.ans ? 'ok' : ''}">${'ABCD'[j]}. ${optText(q, o)}</span>`).join('')}</div>`
      : q.t === 'short' ? '<div style="margin-left:14px">Đáp số: ………………</div>' : '<div style="margin-left:14px;color:#98a2b3">Bài làm: ……………………………………………</div>') +
    (ans ? `<div class="sol"><b>Đáp án${ansText(q) ? ': ' + esc(ansText(q)) : ''}.</b> ${solBody(q)}</div>` : '') + '</div>').join('');
}
function examPrintHTML(title, qs, ans) {
  const headerHTML = `
    <div class="print-header">
      <div class="header-left">
        <div><b>TRƯỜNG: ..............................................................</b></div>
        <div>Họ và tên: ..............................................................</div>
        <div>Lớp: ........................ Số báo danh: .......................</div>
      </div>
      <div class="header-right">
        <div class="exam-title-badge">${ans ? 'ĐÁP ÁN & HƯỚNG DẪN CHẤM' : 'BÀI KIỂM TRA ĐÁNH GIÁ'}</div>
        <div class="exam-main-title">${esc(title)}</div>
        <div style="font-size:11px;margin-top:3px">Thời gian làm bài: 45 phút (Không kể phát đề)</div>
      </div>
    </div>
    <div class="grade-box">
      <div class="grade-col">Điểm số</div>
      <div class="comment-col">Lời phê của thầy / cô giáo</div>
    </div>
  `;

  const questionsHTML = qs.map((q, i) => {
    let optsHTML = '';
    if (isTfg(q)) {
      optsHTML = tfgHTML(q, ans);
    } else if (imgq(q) && q.t === 'mcq') {
      optsHTML = '';
    } else if (q.opts && q.opts.length > 0) {
      optsHTML = `<div class="print-opts">
        ${q.opts.map((o, j) => `<span><b>${'ABCD'[j]}.</b> ${optText(q, o)}</span>`).join('')}
      </div>`;
    } else if (q.t === 'short') {
      optsHTML = `<div style="margin:6px 0 10px 18px;font-style:italic">Đáp số: ........................................................................................</div>`;
    } else {
      optsHTML = `<div style="margin:6px 0 14px 18px;color:#888;font-style:italic">Bài làm: ....................................................................................................................................................<br>....................................................................................................................................................................</div>`;
    }

    const solHTML = ans ? `<div class="print-sol"><b>Đáp án đúng:</b> ${esc(ansText(q))} &nbsp;|&nbsp; <b>Lời giải:</b> ${solBody(q)}</div>` : '';

    return `
      <div class="print-q">
        <div class="print-qh"><b>Câu ${i + 1}:</b> ${qBody(q)} <span class="print-lv">[Mức: ${LV[q.lv] || 'Tiêu chuẩn'}]</span></div>
        ${optsHTML}
        ${solHTML}
      </div>
    `;
  }).join('');

  return headerHTML + questionsHTML;
}

async function downloadExam(title, qs, ans) {
  EMBED = await embedImages(qs);
  const css = `
    <style>
      body { font-family: "Times New Roman", Times, serif; font-size: 13pt; line-height: 1.45; color: #000; padding: 25px; }
      .header-table { width: 100%; border-bottom: 2px solid #000; padding-bottom: 10px; margin-bottom: 14px; }
      .header-table td { vertical-align: top; }
      .score-table { width: 100%; border: 1px solid #000; border-collapse: collapse; margin-bottom: 16px; height: 60px; }
      .score-table td { border: 1px solid #000; padding: 6px; font-weight: bold; font-size: 11pt; vertical-align: top; }
      .sys { display: inline-block; border-left: 2px solid #000; padding-left: 6px; }
      .sys i { display: block; font-style: normal; }
      .q-block { margin-bottom: 12px; }
      .opts-table { width: 100%; margin: 4px 0 8px 18px; }
      .opts-table td { width: 50%; padding: 2px 8px; }
      .sol-box { background: #f0f4f8; border-left: 3px solid #166534; padding: 6px 10px; margin: 6px 0 10px 18px; font-size: 11pt; color: #166534; }
    </style>
  `;

  const header = `
    <table class="header-table">
      <tr>
        <td style="width: 55%; font-size: 11pt; line-height: 1.6;">
          <b>TRƯỜNG: ..............................................................</b><br>
          Họ và tên: ..............................................................<br>
          Lớp: ........................ Số báo danh: .......................
        </td>
        <td style="width: 45%; text-align: center;">
          <b style="font-size: 12pt; text-transform: uppercase;">${ans ? 'ĐÁP ÁN & HƯỚNG DẪN CHẤM' : 'BÀI KIỂM TRA ĐÁNH GIÁ'}</b><br>
          <b style="font-size: 13pt;">${esc(title)}</b><br>
          <span style="font-size: 10pt;">Thời gian làm bài: 45 phút</span>
        </td>
      </tr>
    </table>
    <table class="score-table">
      <tr>
        <td style="width: 25%;">Điểm số</td>
        <td style="width: 75%;">Lời phê của thầy / cô giáo</td>
      </tr>
    </table>
  `;

  const body = qs.map((q, i) => {
    let opts = '';
    if (isTfg(q)) {
      opts = tfgHTML(q, ans);
    } else if (imgq(q) && q.t === 'mcq') {
      opts = '';
    } else if (q.opts && q.opts.length >= 2) {
      opts = `<table class="opts-table">
        <tr>
          <td><b>A.</b> ${optText(q, q.opts[0] || '')}</td>
          <td><b>B.</b> ${optText(q, q.opts[1] || '')}</td>
        </tr>
        ${q.opts.length > 2 ? `<tr>
          <td><b>C.</b> ${optText(q, q.opts[2] || '')}</td>
          <td><b>D.</b> ${optText(q, q.opts[3] || '')}</td>
        </tr>` : ''}
      </table>`;
    } else if (q.t === 'short') {
      opts = '<div style="margin: 6px 0 8px 18px; font-style: italic;">Đáp số: ............................................................................</div>';
    } else {
      opts = '<div style="margin: 6px 0 12px 18px; color: #888; font-style: italic;">Bài làm: ....................................................................................................................................................<br>....................................................................................................................................................................</div>';
    }

    const sol = ans ? `<div class="sol-box"><b>Đáp án đúng:</b> ${esc(ansText(q))} &nbsp;|&nbsp; <b>Lời giải:</b> ${solBody(q)}</div>` : '';

    return `<div class="q-block">
      <div><b>Câu ${i + 1}:</b> ${qBody(q)} <span style="font-size:9pt;color:#666">[Mức: ${LV[q.lv] || 'Tiêu chuẩn'}]</span></div>
      ${opts}
      ${sol}
    </div>`;
  }).join('');

  const html = `<html><head><meta charset="utf-8"><title>${esc(title)}</title>${css}</head><body>${header}${body}</body></html>`;
  EMBED = null;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff', html], {type: 'application/msword'}));
  a.download = title.replace(/[^\p{L}\p{N}]+/gu, '_') + '.doc';
  document.body.append(a);
  a.click();
  a.remove();
}

/* Câu đúng/sai 4 ý: chọn Đúng/Sai cho từng ý; điểm theo quy tắc đề thi (1 ý 0,1 · 2 ý 0,25 · 3 ý 0,5 · 4 ý 1) */
function tfgQuiz(q, qa, done) {
  const pick = q.sts.map(() => null);
  qa.innerHTML = q.sts.map((st, i) => `<div class="tfg-row" data-i="${i}" style="display:flex;gap:8px;align-items:center;margin:6px 0"><b>${'abcd'[i]})</b><span style="flex:1;font-size:13px">${imgq(q) ? '' : esc(st)}</span><button class="lb-opt" data-v="0" style="width:auto;margin:0;padding:6px 14px">Đúng</button><button class="lb-opt" data-v="1" style="width:auto;margin:0;padding:6px 14px">Sai</button></div>`).join('')
    + '<button class="btn btn-blue" id="tfg-ok" disabled style="margin-top:8px">Kiểm tra</button>';
  $$('.tfg-row', qa).forEach(row => $$('button', row).forEach(bt => bt.onclick = () => {
    pick[+row.dataset.i] = +bt.dataset.v;
    $$('button', row).forEach(x => x.classList.toggle('sel', x === bt));
    $('#tfg-ok', qa).disabled = pick.some(v => v === null);
  }));
  $('#tfg-ok', qa).onclick = () => {
    let right = 0;
    $$('.tfg-row', qa).forEach(row => {
      const i = +row.dataset.i, good = pick[i] === q.ans[i]; if (good) right++;
      $$('button', row).forEach(x => { x.disabled = true; if (+x.dataset.v === q.ans[i]) x.classList.add('good'); else if (x.classList.contains('sel')) x.classList.add('bad'); });
    });
    $('#tfg-ok', qa).disabled = true;
    done([0, 0.1, 0.25, 0.5, 1][right]);
  };
}

/* ---------- Quiz online ---------- */
function runQuiz(qs, o) {
  const G = qs.filter(q => q.t !== 'essay' && hasAns(q)), skip = qs.length - G.length;
  if (!G.length) return toast('Đề này chưa có câu nào chấm tự động — hãy nhập đáp án đúng ở “Quản lý & sửa đáp án”, hoặc dùng bản in');
  let i = 0, ok = 0; const m = modal('', 0), b = m.b;
  const next = () => { i++; draw(); };
  function draw() {
    if (i >= G.length) return finish();
    const q = G[i];
    b.innerHTML = `<h2>${esc(o.title)}</h2><div class="lb-prog"><span style="width:${i / G.length * 100}%"></span></div><div class="lb-q"><div class="qh">Câu ${i + 1}/${G.length}. ${qBody(q)}</div></div><div id="qa"></div><div id="qf"></div>`;
    const qa = $('#qa', b), fb = $('#qf', b);
    const done = (good, chosen) => {
      const sc = typeof good === 'number' ? good : (good ? 1 : 0), partial = sc > 0 && sc < 1;
      ok += sc; good = sc === 1 || partial;
      fb.innerHTML = `<div class="lb-q"><div class="sol" style="${good ? '' : 'border-color:#e85b4a;background:#fdecea'}"><b>${partial ? 'Đúng một phần (' + sc + ' điểm).' : good ? 'Chính xác!' : 'Chưa đúng.'}</b> ${solBody(q)}</div></div><button class="btn btn-blue" id="nx">${i + 1 < G.length ? 'Câu tiếp →' : 'Xem kết quả'}</button>`;
      $('#nx', b).onclick = next;
    };
    if (isTfg(q)) tfgQuiz(q, qa, done);
    else if (q.opts) q.opts.forEach((t, j) => { const bt = document.createElement('button'); bt.className = 'lb-opt'; bt.innerHTML = 'ABCD'[j] + '. ' + optText(q, t);
      bt.onclick = () => { $$('.lb-opt', qa).forEach((x, k) => { x.disabled = true; if (k === q.ans) x.classList.add('good'); }); if (j !== q.ans) bt.classList.add('bad'); done(j === q.ans); }; qa.append(bt); });
    else { qa.innerHTML = '<div class="lb-row"><input id="sa" type="text" placeholder="Nhập đáp án" style="padding:10px;border:1px solid #e5eaf1;border-radius:8px"><button class="btn btn-blue" id="sb">Kiểm tra</button></div>';
      const chk = () => { const v = $('#sa', b).value.trim(); if (v === '') return; $('#sa', b).disabled = $('#sb', b).disabled = true; done(sameAns(v, q.ans)); };
      $('#sb', b).onclick = chk; $('#sa', b).onkeydown = e => { if (e.key === 'Enter') chk(); }; $('#sa', b).focus(); }
  }
  function finish() {
    const pct = Math.round(ok / G.length * 100);
    S.results.push({title:o.title, who:o.who || '', ok, total:G.length, ts:Date.now()});
    if (o.profile) S.profile.algebra = Math.round(S.profile.algebra * .8 + pct * .2);
    save();
    b.innerHTML = `<h2>Kết quả: ${+ok.toFixed(2)}/${G.length} câu (${pct}%)</h2><p>${pct >= 80 ? 'Rất tốt! Bạn nắm vững phần này.' : pct >= 50 ? 'Khá ổn — xem lại các câu sai để củng cố.' : 'Cần luyện thêm dạng này, đừng nản nhé!'}</p>${skip ? `<div class="lb-note">${skip} câu tự luận hoặc chưa có đáp án cần giáo viên chấm.</div>` : ''}${o.profile ? '<div class="lb-note">Learning Profile (Đại số) đã được cập nhật.</div>' : ''}<div class="lb-row"><button class="btn btn-blue" id="again">Làm lại</button><button class="btn btn-outline" id="cl">Đóng</button></div>`;
    $('#again', b).onclick = () => { i = 0; ok = 0; draw(); }; $('#cl', b).onclick = () => { m.close(); if (o.after) o.after(); };
  }
  draw();
}

/* ---------- AI Teacher Copilot ---------- */
const ROSTER = {'An':2, 'Bình':3, 'Dũng':5};

/* ---------- DANH MỤC CHUYÊN ĐỀ THEO MÔN & KHỐI LỚP (GDPT) ---------- */
const TOPICS_CATALOG = {
  'Toán': {
    '6': ['Số tự nhiên & các phép tính', 'Số nguyên & tính chất chia hết', 'Phân số & số thập phân', 'Hình học trực quan (tam giác đều, hình vuông, lục giác)', 'Yếu tố thống kê & biểu đồ cột'],
    '7': ['Số hữu tỉ & số thực', 'Tỉ lệ thức & đại lượng tỉ lệ', 'Biểu thức đại số & đa thức một biến', 'Tam giác bằng nhau & tam giác cân', 'Góc & hai đường thẳng song song'],
    '8': ['Đa thức & hằng đẳng thức đáng nhớ', 'Phân thức đại số', 'Hàm số bậc nhất & đồ thị', 'Định lý Thalès & tam giác đồng dạng', 'Hình chóp tam giác & tứ giác đều'],
    '9': ['Hệ hai phương trình bậc nhất hai ẩn', 'Phương trình bậc hai & Định lý Viète', 'Căn bậc hai & căn bậc ba', 'Hệ thức lượng trong tam giác vuông', 'Đường tròn & góc với đường tròn'],
    '10': ['Mệnh đề & tập hợp', 'Bất phương trình & hệ bất phương trình bậc nhất hai ẩn', 'Hàm số bậc hai & tam thức bậc hai', 'Vectơ & hệ trục tọa độ', 'Xác suất cổ điển & thống kê'],
    '11': ['Hàm số & phương trình lượng giác', 'Dãy số, cấp số cộng & cấp số nhân', 'Giới hạn & đạo hàm', 'Hình học không gian: Quan hệ song song', 'Quan hệ vuông góc trong không gian'],
    '12': ['Đề giữa kì 1 Toán 12', 'Ứng dụng đạo hàm khảo sát & vẽ đồ thị hàm số', 'Nguyên hàm, tích phân & ứng dụng', 'Phương pháp tọa độ trong không gian Oxyz', 'Xác suất có điều kiện & công thức Bayes', 'Phương trình mũ & logarit']
  },

};

/* ---------- NGÂN HÀNG CÂU HỎI MẪU THEO MÔN & LỚP (OFFLINE) ---------- */
const OFFLINE_QUESTION_BANK = {
  'Toán': {
    '6': [
      { t:'mcq', lv:1, q:'Tập hợp các số tự nhiên nhỏ hơn 5 là:', opts:['{1; 2; 3; 4; 5}', '{0; 1; 2; 3; 4}', '{0; 1; 2; 3; 4; 5}', '{1; 2; 3; 4}'], ans:1, sol:'Số tự nhiên bắt đầu từ 0. Các số nhỏ hơn 5 là: 0, 1, 2, 3, 4.' },
      { t:'mcq', lv:2, q:'Kết quả của phép tính (-15) + 35 là:', opts:['20', '-20', '50', '-50'], ans:0, sol:'(-15) + 35 = 35 - 15 = 20.' },
      { t:'mcq', lv:3, q:'Ước chung lớn nhất của 24 và 36 là:', opts:['6', '8', '12', '18'], ans:2, sol:'24 = 2³ × 3; 36 = 2² × 3² => ƯCLN(24, 36) = 2² × 3 = 12.' },
      { t:'tf', lv:1, q:'Số 2 là số nguyên tố chẵn duy nhất.', opts:['Đúng', 'Sai'], ans:0, sol:'Đúng. Mọi số chẵn khác 2 đều chia hết cho 2 nên đều là hợp số.' },
      { t:'tf', lv:2, q:'Phân số 15/25 là phân số tối giản.', opts:['Đúng', 'Sai'], ans:1, sol:'Sai. Rút gọn cho 5 được phân số 3/5.' },
      { t:'short', lv:1, q:'Tìm số tự nhiên x biết: 3x - 12 = 18.', ans:10, sol:'3x = 18 + 12 = 30 => x = 10.' },
      { t:'short', lv:2, q:'Tính giá trị biểu thức: 2³ × 5 - 15.', ans:25, sol:'2³ × 5 - 15 = 8 × 5 - 15 = 40 - 15 = 25.' },
      { t:'essay', lv:2, q:'Một mảnh vườn hình chữ nhật có chiều dài 25m, chiều rộng 12m. Tính chu vi và diện tích mảnh vườn.', sol:'Chu vi: (25 + 12) × 2 = 74m. Diện tích: 25 × 12 = 300m².' },
      { t:'essay', lv:3, q:'Lớp 6A có 40 học sinh. Số học sinh giỏi chiếm 25% cả lớp. Số học sinh khá bằng 3/5 số còn lại. Tính số học sinh trung bình của lớp.', sol:'Số HS giỏi: 40 × 25% = 10. Số HS còn lại: 40 - 10 = 30. Số HS khá: 30 × 3/5 = 18. Số HS trung bình: 30 - 18 = 12 em.' }
    ],
    '7': [
      { t:'mcq', lv:1, q:'Số đối của số hữu tỉ -3/7 là:', opts:['3/7', '-7/3', '7/3', '-3/-7'], ans:0, sol:'Số đối của -a là a, vậy số đối của -3/7 là 3/7.' },
      { t:'mcq', lv:2, q:'Nếu x/4 = 9/x và x > 0 thì giá trị của x là:', opts:['6', '-6', '36', '3'], ans:0, sol:'x² = 4 × 9 = 36 => x = 6 (do x > 0).' },
      { t:'tf', lv:1, q:'Tổng ba góc trong một tam giác luôn bằng 180°.', opts:['Đúng', 'Sai'], ans:0, sol:'Đúng theo định lý tổng ba góc của tam giác.' },
      { t:'short', lv:2, q:'Cho tam giác ABC cân tại A có góc A = 50°. Tính số đo góc B (độ).', ans:65, sol:'Góc B = (180° - 50°) / 2 = 65°.' },
      { t:'essay', lv:2, q:'Cho đa thức P(x) = 2x² - 3x + 1 và Q(x) = x² + 3x - 5. Tính P(x) + Q(x) và tìm nghiệm của đa thức tổng.', sol:'P(x) + Q(x) = 3x² - 4. Cho 3x² - 4 = 0 => x = ±√(4/3) = ±2√3/3.' }
    ],
    '8': [
      { t:'mcq', lv:1, q:'Khai triển hằng đẳng thức (x - 2y)² ta được:', opts:['x² - 4xy + 4y²', 'x² - 2xy + 4y²', 'x² - 4y²', 'x² + 4xy + 4y²'], ans:0, sol:'(a - b)² = a² - 2ab + b² => (x - 2y)² = x² - 4xy + 4y².' },
      { t:'mcq', lv:2, q:'Cho tam giác ABC có AB = 6cm, AC = 8cm. Điểm M trên AB sao cho AM = 3cm. Kẻ MN // BC (N thuộc AC). Độ dài AN là:', opts:['4cm', '3cm', '5cm', '2cm'], ans:0, sol:'Theo định lý Thalès: AM/AB = AN/AC => 3/6 = AN/8 => AN = 4cm.' },
      { t:'tf', lv:1, q:'Hình bình hành có hai đường chéo bằng nhau là hình chữ nhật.', opts:['Đúng', 'Sai'], ans:0, sol:'Đúng theo dấu hiệu nhận biết hình chữ nhật.' },
      { t:'short', lv:2, q:'Tìm x biết: (x - 3)(x + 3) - x(x - 2) = 5.', ans:7, sol:'x² - 9 - x² + 2x = 5 => 2x = 14 => x = 7.' },
      { t:'essay', lv:2, q:'Rút gọn biểu thức A = (x² - 4)/(x - 2) + (x² + 4x + 4)/(x + 2) với x ≠ ±2.', sol:'A = (x-2)(x+2)/(x-2) + (x+2)²/(x+2) = (x+2) + (x+2) = 2x + 4.' }
    ],
    '10': [
      { t:'mcq', lv:1, q:'Mệnh đề nào sau đây là mệnh đề ĐÚNG?', opts:['Tổng hai số lẻ luôn là số lẻ', 'Số 12 chia hết cho 5', 'Hình vuông là hình chữ nhật', 'Mọi tam giác đều có góc tù'], ans:2, sol:'Hình vuông là trường hợp đặc biệt của hình chữ nhật có 4 cạnh bằng nhau.' },
      { t:'mcq', lv:2, q:'Tập nghiệm của bất phương trình x² - 4x + 3 < 0 là:', opts:['(1; 3)', '(-∞; 1) ∪ (3; +∞)', '[1; 3]', '(-3; -1)'], ans:0, sol:'Tam thức có 2 nghiệm x = 1, x = 3. Hệ số a = 1 > 0 nên khoảng nghiệm trái dấu là (1; 3).' },
      { t:'tf', lv:2, q:'Vectơ có điểm đầu trùng với điểm cuối được gọi là vectơ-không.', opts:['Đúng', 'Sai'], ans:0, sol:'Đúng theo định nghĩa vectơ-không.' },
      { t:'short', lv:2, q:'Tìm tung độ đỉnh của Parabol y = x² - 4x + 1.', ans:-3, sol:'Hoành độ đỉnh x = -b/(2a) = 2. Tung độ y = 2² - 4×2 + 1 = -3.' },
      { t:'essay', lv:3, q:'Giải bất phương trình: -2x² + 5x + 7 ≥ 0.', sol:'Tam thức có 2 nghiệm x = -1 và x = 7/2. Vì a = -2 < 0 nên tập nghiệm lấy dấu ≥ là đoạn [-1; 7/2].' }
    ],
    '11': [
      { t:'mcq', lv:1, q:'Nghiệm của phương trình sin x = 1/2 là:', opts:['x = π/6 + k2π hoặc x = 5π/6 + k2π', 'x = π/3 + k2π hoặc x = 2π/3 + k2π', 'x = ±π/6 + k2π', 'x = π/6 + kπ'], ans:0, sol:'sin x = sin(π/6) => x = π/6 + k2π hoặc x = π - π/6 + k2π = 5π/6 + k2π.' },
      { t:'mcq', lv:2, q:'Cho cấp số cộng (u_n) có u_1 = 3 và công sai d = 4. Số hạng thứ 10 bằng:', opts:['39', '43', '36', '40'], ans:0, sol:'u_10 = u_1 + 9d = 3 + 9 × 4 = 39.' },
      { t:'tf', lv:2, q:'Nếu một đường thẳng vuông góc với hai đường thẳng cắt nhau cùng thuộc một mặt phẳng thì nó vuông góc với mặt phẳng đó.', opts:['Đúng', 'Sai'], ans:0, sol:'Đúng theo định lý điều kiện để đường thẳng vuông góc với mặt phẳng.' },
      { t:'short', lv:2, q:'Tính đạo hàm của hàm số y = x⁴ - 2x² + 3 tại x = 1.', ans:0, sol:'y\' = 4x³ - 4x. Tại x = 1: y\'(1) = 4(1)³ - 4(1) = 0.' },
      { t:'essay', lv:3, q:'Tìm giới hạn: L = lim (x -> 2) của (x² - 5x + 6) / (x - 2).', sol:'Ta có: x² - 5x + 6 = (x - 2)(x - 3). Với x ≠ 2, biểu thức rút gọn thành x - 3. Khi x -> 2: L = 2 - 3 = -1.' }
    ],
    '12': [

      { t:'mcq', lv:1, topic:'Đề giữa kì 1 Toán 12', q:'Cho hàm số y = f(x) có bảng xét dấu f\'(x) như hình vẽ. Hàm số đồng biến trên khoảng nào trong các khoảng sau?', opts:['(-\infty; +\infty)', '(-2; +\infty)', '(-\infty; -2)', '(2; +\infty)'], ans:2, sol:'Hàm số đồng biến trên khoảng (-∞; -2) nơi f\'(x) > 0.' },
      { t:'mcq', lv:2, topic:'Đề giữa kì 1 Toán 12', q:'Hàm số y = -x^3 + 3x^2 + 1 đồng biến trên khoảng nào dưới đây?', opts:['(-\infty; 0)', '(2; +\infty)', '(0; 2)', '(-\infty; 1)'], ans:2, sol:'y\' = -3x^2 + 6x > 0 <=> 0 < x < 2.' },
      { t:'mcq', lv:2, topic:'Đề giữa kì 1 Toán 12', q:'Điểm cực tiểu của hàm số y = x^3 - 3x + 5 là:', opts:['x = -1', 'x = 1', 'y = 3', 'y = 7'], ans:1, sol:'y\' = 3x^2 - 3 = 0 => x = ±1. Đổi dấu từ - sang + tại x = 1.' },
      { t:'mcq', lv:1, topic:'Đề giữa kì 1 Toán 12', q:'Cho hàm số y = f(x) liên tục trên đoạn [-1; 2] và có GTLN bằng 5, GTNN bằng 1. Giá trị lớn nhất của hàm số trên đoạn [-1; 2] bằng:', opts:['4', '2', '5', '1'], ans:2, sol:'Giá trị lớn nhất trên đoạn [-1; 2] bằng 5 theo bảng biến thiên.' },
      { t:'mcq', lv:2, topic:'Đề giữa kì 1 Toán 12', q:'Đường tiệm cận đứng của đồ thị hàm số y = (3x - 2) / (x - 4) là đường thẳng có phương trình:', opts:['y = 3', 'x = -4', 'x = 4', 'y = 4'], ans:2, sol:'Mẫu số x - 4 = 0 => x = 4 là tiệm cận đứng.' },
      { t:'mcq', lv:2, topic:'Đề giữa kì 1 Toán 12', q:'Đường tiệm cận xiên của đồ thị hàm số y = 2x - 1 - 4 / (x + 2) có phương trình là:', opts:['y = x + 2', 'y = 2x - 1', 'y = 2x - 4', 'x = -2'], ans:1, sol:'Khi x -> ±infty, phần phân số tiến tới 0, tiệm cận xiên là y = 2x - 1.' },
      { t:'mcq', lv:1, topic:'Đề giữa kì 1 Toán 12', q:'Tọa độ tâm đối xứng I của đồ thị hàm số y = (2x + 3) / (x - 1) là:', opts:['I(-1; 2)', 'I(2; 1)', 'I(1; 2)', 'I(1; 3)'], ans:2, sol:'Giao điểm tiệm cận đứng x = 1 và tiệm cận ngang y = 2 là I(1; 2).' },
      { t:'mcq', lv:2, topic:'Đề giữa kì 1 Toán 12', q:'Một vật rơi tự do theo phương thẳng đứng có quãng đường s(t) = 5t^2 (mét). Vận tốc tức thời tại t = 4 giây bằng:', opts:['20 m/s', '40 m/s', '80 m/s', '10 m/s'], ans:1, sol:'v(t) = s\'(t) = 10t => v(4) = 40 m/s.' },
      { t:'tf', lv:2, topic:'Đề giữa kì 1 Toán 12', q:'Đồ thị hàm số y = (2x - 1) / (x + 2) có tiệm cận ngang y = 2.', opts:['Đúng', 'Sai'], ans:0, sol:'Đúng. lim(2x - 1)/(x + 2) khi x -> ±∞ bằng 2.' },
      { t:'tf', lv:2, topic:'Đề giữa kì 1 Toán 12', q:'Hàm số y = x^3 - 6x^2 + 9x đồng biến trên khoảng (1; 3).', opts:['Đúng', 'Sai'], ans:1, sol:'Sai. y\' = 3x^2 - 12x + 9 < 0 trên khoảng (1; 3) nên hàm số nghịch biến.' },
      { t:'short', lv:2, topic:'Đề giữa kì 1 Toán 12', q:'Tìm vận tốc lớn nhất của vật chuyển động với s(t) = -t^3 + 6t^2 + 12t trong 4 giây đầu tiên (m/s).', ans:24, sol:'v(t) = -3t^2 + 12t + 12 = -3(t-2)^2 + 24 <= 24. Max v = 24 tại t = 2.' },
      { t:'short', lv:2, topic:'Đề giữa kì 1 Toán 12', q:'Sau khi tiêm thuốc, nồng độ thuốc trong máu C(t) = 6t / (t^2 + 9). Sau bao nhiêu giờ thì nồng độ thuốc đạt mức cao nhất?', ans:3, sol:'C\'(t) = 6(9 - t^2)/(t^2+9)^2 = 0 => t = 3 giờ.' },
      { t:'essay', lv:3, topic:'Đề giữa kì 1 Toán 12', q:'Tìm giá trị lớn nhất và nhỏ nhất của hàm số y = x^3 - 3x^2 + 2 trên đoạn [0; 3].', sol:'y\' = 3x^2 - 6x = 0 => x = 0, x = 2. y(0) = 2, y(2) = -2, y(3) = 2. GTLN = 2, GTNN = -2.' }
,
      { t:'mcq', lv:1, q:'Đạo hàm của hàm số y = x³ - 3x + 5 là:', opts:['y\' = 3x² - 3', 'y\' = 3x² + 3', 'y\' = x² - 3', 'y\' = 3x²'], ans:0, sol:'y\' = (x³)\' - 3(x)\' = 3x² - 3.' },
      { t:'mcq', lv:2, q:'Họ tất cả các nguyên hàm của hàm số f(x) = 2x + cos x là:', opts:['x² + sin x + C', 'x² - sin x + C', '2 + sin x + C', 'x² + cos x + C'], ans:0, sol:'∫(2x + cos x)dx = x² + sin x + C.' },
      { t:'mcq', lv:3, q:'Giá trị lớn nhất của hàm số y = -x⁴ + 2x² + 1 trên đoạn [0; 2] bằng:', opts:['2', '1', '-7', '3'], ans:0, sol:'y\' = -4x³ + 4x = -4x(x² - 1) = 0 => x = 0 hoặc x = 1 (trên [0; 2]). y(0) = 1, y(1) = 2, y(2) = -7. Vậy Max = 2 tại x = 1.' },
      { t:'tf', lv:2, q:'Nếu hàm số y = f(x) có đạo hàm f\'(x) > 0 trên khoảng (a; b) thì hàm số đồng biến trên khoảng đó.', opts:['Đúng', 'Sai'], ans:0, sol:'Đúng theo định lý sự biến thiên của hàm số.' },
      { t:'short', lv:2, q:'Tính tích phân I = ∫ từ 0 đến 1 của (3x² + 2x) dx.', ans:2, sol:'I = [x³ + x²] từ 0 đến 1 = (1 + 1) - 0 = 2.' },
      { t:'essay', lv:3, q:'Trong không gian Oxyz, viết phương trình mặt phẳng (P) đi qua M(1; 2; -3) và vuông góc với đường thẳng d có VTPT n = (2; -1; 3).', sol:'Phương trình: 2(x - 1) - 1(y - 2) + 3(z + 3) = 0 <=> 2x - y + 3z + 9 = 0.' }
    ]
  }
};

/* ---------- NGÂN HÀNG CÂU HỎI: PARSER VĂN BẢN + IMPORT PDF ---------- */
const TYN = {mcq: 'trắc nghiệm', tf: 'đúng/sai', short: 'trả lời ngắn', essay: 'tự luận'};
const NOLET = 'A-Za-zÀ-ỹ';
// Câu đúng/sai theo chùm: 1 câu gồm 4 ý a) b) c) d), mỗi ý chọn Đúng (0) hoặc Sai (1)
const isTfg = q => !!q && Array.isArray(q.sts);
const hasAns = q => q.t === 'essay' ? true
  : isTfg(q) ? (Array.isArray(q.ans) && q.ans.length === q.sts.length && q.ans.every(v => v === 0 || v === 1))
  : q.t === 'short' ? (q.ans !== null && q.ans !== undefined && String(q.ans).trim() !== '')
  : (Number.isInteger(q.ans) && q.ans >= 0 && !!q.opts && q.ans < q.opts.length);
const ansText = q => isTfg(q) ? (hasAns(q) ? q.sts.map((_, i) => 'abcd'[i] + ': ' + (q.ans[i] === 0 ? 'Đ' : 'S')).join(', ') : 'chưa có')
  : q.opts ? (Number.isInteger(q.ans) && q.ans >= 0 ? 'ABCD'[q.ans] : 'chưa có')
  : q.t === 'short' ? (hasAns(q) ? fmt(q.ans) : 'chưa có') : '';
// Bảng chọn Đúng/Sai cho từng ý (dùng cho xem trước, in A4 và .doc)
const tfgHTML = (q, showAns) => `<table style="border-collapse:collapse;margin:4px 0 8px 18px;width:92%;font-size:inherit">${q.sts.map((st, i) => {
  const d = showAns && q.ans && q.ans[i] === 0, s = showAns && q.ans && q.ans[i] === 1;
  return `<tr><td style="width:24px;vertical-align:top"><b>${'abcd'[i]})</b></td>${imgq(q) ? '' : `<td style="padding-right:10px">${esc(st)}</td>`}<td style="white-space:nowrap;width:70px;${d ? 'color:#166534;font-weight:700' : ''}">${d ? '☑' : '☐'} Đúng</td><td style="white-space:nowrap;width:60px;${s ? 'color:#166534;font-weight:700' : ''}">${s ? '☑' : '☐'} Sai</td></tr>`;
}).join('')}</table>`;
const shuffleArr = (a, r) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sameAns = (v, a) => {
  const n = s => String(s).trim().toLowerCase().replace(/−/g, '-').replace(/\s+/g, '').replace(',', '.').replace(/\.$/, '');
  const x = n(v), y = n(a); if (x === y) return true;
  const fx = Number(x), fy = Number(y);
  return x !== '' && y !== '' && isFinite(fx) && isFinite(fy) && Math.abs(fx - fy) < 1e-9;
};
let BID = 0;

const SEC_HINT = [[/đúng\s*[-–\/]?\s*sai|đúng\s+hoặc\s+sai/i, 'tf'], [/trả\s*lời\s*ngắn|điền\s*(?:khuyết|đáp)|đáp\s*số/i, 'short'], [/tự\s*luận/i, 'essay'], [/trắc\s*nghiệm|nhiều\s*phương\s*án|lựa\s*chọn|chọn\s+một\s+phương\s+án/i, 'mcq']];
// Tiêu đề dạng câu: "PHẦN I", "PHẦN TRẮC NGHIỆM ĐÚNG SAI", "2. Câu hỏi trắc nghiệm đúng sai", "B. Bài tập tự luận"...
const PHAN_RE = '^[ \\t]*(?:PH[ẦÀẪẲẢẤA]N\\s+(?:[IVXlI1|]+|\\d|TRẮC|ĐÚNG|TRẢ|TỰ)|(?:[IVX]+|\\d+|[A-D])[.)]\\s+(?:Câu\\s+(?:hỏi\\s+)?)?(?:Trắc\\s*nghiệm|Tự\\s*luận|Bài\\s*tập\\s+(?:trắc|tự)))(?![' + NOLET + '])';

// Giáo viên tick “File có kèm lời giải” khi import: 'on' = ép dùng cách tách đề/lời giải theo thứ tự trong file; 'auto' = chỉ dùng khi nhìn thấy dấu hiệu rõ
let PARSE_PAIRED = 'auto';
const CAU_RE = /(?:^|\n)[ \t]*(?:Câu|Bài|Question)\s*(\d{1,3})\s*[:.)]/gi;
// File gồm đề (vài trang đầu) rồi lời giải (từ trang sau), phần lời giải bắt đầu lại bằng chữ “PHẦN I” lần thứ hai và in lại từng câu kèm dòng “Lời giải”.
// Trả về vị trí bắt đầu phần lời giải (để key bắt đầu ĐÚNG ở đó, gồm cả các tiêu đề PHẦN), hoặc -1.
function findPairedStart(text, force) {
  const sol = /\n[ \t]*Lời\s*giải[ \t]*(?:\n|$)/gi;
  const nSol = from => { sol.lastIndex = from; let n = 0; while (sol.exec(text)) n++; return n; };
  const cnt = (a, b) => ([...text.slice(a, b).matchAll(CAU_RE)]).length;
  const heads = [...text.matchAll(new RegExp('^[ \\t]*PH[ẦÀẪẲẢẤA]N\\s+(?:I(?![IVX' + NOLET + '])|1(?!\\d)|TRẮC)[^\\n]*$', 'gim'))];
  for (let i = 1; i < heads.length; i++) {
    const st = heads[i].index, before = cnt(heads[0].index, st), after = cnt(st, text.length);
    if (before < 2) continue;
    // dấu hiệu rõ: phần sau có nhiều dòng “Lời giải” (ít nhất một nửa số câu của đề) và số câu hai phần xấp xỉ nhau
    if (force ? nSol(st) >= 1 : nSol(st) >= Math.max(2, Math.round(before * 0.5)) && after >= before * 0.7) return st;
  }
  // không có chữ PHẦN I thứ hai: lấy chỗ số câu quay lại 1 ngay trước dòng “Lời giải” đầu tiên của phần sau đề
  const all = [...text.matchAll(CAU_RE)], firstSol = new RegExp(sol.source, 'i').exec(text);
  if (firstSol) {
    const pre = all.filter(m => m.index < firstSol.index);
    for (let k = pre.length - 1; k > 0; k--) if (+pre[k][1] === 1 && pre.slice(0, k).some(m => +m[1] >= 2)) {
      const ph = [...text.slice(0, pre[k].index).matchAll(/^[ \t]*PH[ẦÀẪẲẢẤA]N\s+[^\n]*$/gim)].pop();   // tiêu đề PHẦN ngay trước câu 1 (nếu có)
      const st = ph && !(text.slice(ph.index + ph[0].length, pre[k].index).trim()) ? ph.index : pre[k].index;
      if (force) return st;
      // không tick: chỉ nhận khi câu đầu của phần sau chính là câu 1 của đề được in lại và có nhiều dòng “Lời giải”
      const stem = m => { const a = m.index + m[0].length, e = text.indexOf('\n', a); return text.slice(a, e < 0 ? a + 120 : Math.min(e, a + 120)).toLowerCase().replace(/[^a-zà-ỹ0-9]/g, '').slice(0, 30); };   // dòng đầu của câu hỏi
      if (stem(pre[k]).length >= 8 && stem(pre[k]) === stem(all[0]) && nSol(pre[k].index) >= Math.max(2, Math.round(k * 0.5))) return st;
      break;
    }
  }
  return -1;
}

// File gồm NHIỀU ĐỀ nối tiếp (vd. “26 đề thi thử vào 10”): mỗi đề bắt đầu bằng chữ “PHẦN I” và số câu quay lại 1; nhãn “ĐỀ SỐ n” (hộp màu ở góc trang) nằm trong đề đó.
// Chỉ dùng khi import ở chế độ “Đây là các đề thi”. Trả về [{start, label}] (label = số in ở “ĐỀ SỐ n” hoặc null), rỗng nếu file chỉ có một đề.
let PARSE_MULTI = false;
function findExamSegments(text) {
  // ưu tiên dòng “ĐỀ SỐ n” đứng riêng (sách nhiều đề: chữ “PHẦN I” có thể nằm trong bảng điền đáp án chứ không ở đầu đề)
  const dh = [...text.matchAll(/^[ \t]*ĐỀ\s*(?:THI\s*)?SỐ\s*(\d{1,3})[ \t]*$/gm)];
  if (dh.length >= 2) {
    const ds = dh.map((h, i) => ({start: h.index, end: i + 1 < dh.length ? dh[i + 1].index : text.length, label: +h[1]}));
    const dg = ds.filter(g => ([...text.slice(g.start, g.end).matchAll(CAU_RE)]).length >= 3);
    if (dg.length >= 2 && dg.length >= ds.length * 0.8) return dg.map(g => ({start: g.start, label: g.label, code: (/Mã\s*đề(?:\s*thi)?\s*[:.\-]?\s*(\d{3,4})\b/i.exec(text.slice(g.start, g.end)) || [])[1] || null}));
  }
  const heads = [...text.matchAll(new RegExp('^[ \\t]*PH[ẦÀẪẲẢẤA]N\\s+(?:I(?![IVX' + NOLET + '])|1(?!\\d)|TRẮC)[^\\n]*$', 'gim'))];
  if (heads.length < 2) return [];
  const segs = heads.map((h, i) => ({start: h.index, end: i + 1 < heads.length ? heads[i + 1].index : text.length}));
  const good = segs.filter(g => ([...text.slice(g.start, g.end).matchAll(CAU_RE)]).length >= 3);
  if (good.length < 2 || good.length < segs.length * 0.8) return [];   // các “PHẦN I” còn lại không phải đầu một đề (vd. lời giải in lại)
  // nhãn “ĐỀ SỐ n” đứng riêng một dòng (không nhầm với chữ “đề số …” trong câu hỏi)
  // mã đề: in ở phần đầu đề, ngay trước “PHẦN I” (không lấy số ở chân trang của đề trước); không có thì lấy mã đầu tiên trong đề
  return good.map((g, i) => { const m = /^[ \t]*ĐỀ\s*SỐ\s*(\d+)[ \t]*$/m.exec(text.slice(g.start, g.end)), inn = /Mã\s*đề(?:\s*thi)?\s*[:.\-]?\s*(\d{3,4})\b/i.exec(text.slice(g.start, g.end));
    return {start: g.start, label: m ? +m[1] : null, code: codeBefore(text.slice(i ? good[i - 1].start : 0, g.start)) || (inn ? inn[1] : null)}; });
}
// mã đề in ở đầu đề (“Mã đề: 2601”, “Mã đề thi 1205”) gần nhất trước cuối đoạn t
function codeBefore(t) { const all = [...t.matchAll(/Mã\s*đề(?:\s*thi)?\s*[:.\-]?\s*(\d{3,4})\b/gi)]; return all.length ? all[all.length - 1][1] : null; }
// Bảng đáp án chung cho nhiều mã đề: dòng tiêu đề “Mã 2601 Mã 2602 …” rồi mỗi dòng “số câu + đáp án từng mã” (A–D · ĐĐSS · số).
// Trả về Map mã đề → {mcq, tf, short: Map số câu → đáp án}, hoặc null nếu không có bảng dạng này.
function parseMultiCodeKey(key) {
  const lines = String(key || '').split('\n');
  let codes = null, at = -1;
  for (let i = 0; i < lines.length && !codes; i++) { const c = [...lines[i].matchAll(/Mã(?:\s*đề)?\s*[:.]?\s*(\d{3,4})\b/gi)].map(m => m[1]); if (c.length >= 2) { codes = c; at = i; } }
  if (!codes) return null;
  const out = new Map(codes.map(c => [c, {mcq: new Map(), tf: new Map(), short: new Map()}]));
  let last = '', prev = 0;
  for (const raw of lines.slice(at + 1)) {
    const l = raw.replace(/\s+/g, ' ').trim(), m = /^(\d{1,2}) (.+)$/.exec(l); if (!m) continue;
    const n = +m[1], tk = m[2].split(' ').filter(Boolean); if (tk.length !== codes.length) continue;
    const kind = tk.every(x => /^[A-D]$/i.test(x)) ? 'mcq' : tk.every(x => /^[ĐSDđsd]{4}$/.test(x)) ? 'tf' : tk.every(x => /^-?\d+(?:[.,]\d+)?$/.test(x)) ? 'short' : '';
    if (!kind) continue;
    if (kind !== last) prev = 0; if (n <= prev) continue; prev = n; last = kind;
    codes.forEach((c, k) => { const v = tk[k], o = out.get(c)[kind]; o.set(n, kind === 'mcq' ? 'ABCD'.indexOf(v.toUpperCase()) : kind === 'tf' ? [...v.toUpperCase().replace(/D/g, 'Đ')].map(x => x === 'Đ' ? 0 : 1) : v.replace('.', ',')); });
  }
  return [...out.values()].some(o => o.mcq.size + o.tf.size + o.short.size) ? out : null;
}

// File gồm NHIỀU CHUYÊN ĐỀ / BÀI HỌC nối tiếp (vd. “Bộ đề kiểm tra theo bài học”: §1 …, §2 …; hoặc “CHUYÊN ĐỀ 3: …”): mỗi tiêu đề mở đầu một chuyên đề,
// các câu hỏi đứng sau tiêu đề thuộc chuyên đề đó. Chỉ dùng khi tick “File có nhiều chuyên đề”. Trả về [{start, title}], rỗng nếu file không có ≥ 2 tiêu đề.
let PARSE_TOPICS = false;
const PROPER = [['pythagore', 'Pythagore'], ['thalès', 'Thalès'], ['thales', 'Thales'], ['viète', 'Viète'], ['viet', 'Viet'], ['euclid', 'Euclid'], ['newton', 'Newton'], ['ohm', 'Ohm']];
function niceTitle(raw) {   // “ĐƠN THỨC NHIỀU BIẾN. ĐA THỨC” / “Hằng Đẳng Thức Đáng Nhớ” → “Đơn thức nhiều biến. Đa thức” (cùng tên thì gộp làm một chuyên đề)
  let s = String(raw || '').replace(/\s+/g, ' ').replace(/[\s.…·]+\d{1,3}\s*$/, '').replace(/[ .…·]{3,}/g, ' ').trim();
  s = s.toLowerCase();
  s = s.replace(/^\s*([a-zà-ỹ])/, (m, c) => c.toUpperCase()).replace(/([.!?]\s+)([a-zà-ỹ])/g, (m, a, c) => a + c.toUpperCase()).replace(/[\s.]+$/, '');
  PROPER.forEach(([lo, up]) => { s = s.replace(new RegExp('(^|[^a-zà-ỹ])' + lo + '(?![a-zà-ỹ])', 'gi'), (m, a) => a + up); });
  return s.replace(/\s+([,.;:])/g, '$1').replace(/\s*-\s*/g, ' - ').replace(/ - (?=\d)/g, '-').trim();
}
function dropRepeatedLines(text) {   // bỏ các dòng lặp ≥ 6 lần (khi bỏ chữ số): đầu / chân trang “Năm học … Trang 6/163”, “Kiểm tra theo bài học”. Giữ các dòng PHẦN, §, Câu, phương án.
  const norm = l => l.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim(), cnt = new Map(), lines = text.split('\n');
  lines.forEach(l => { const k = norm(l); if (k.length >= 8) cnt.set(k, (cnt.get(k) || 0) + 1); });
  return lines.map(l => { const k = norm(l); return (cnt.get(k) >= 6 && !/PH[ẦÀẪẲẢẤA]N|§|CHƯƠNG|^\s*(?:Câu|Bài|[A-D][.)]|[a-d]\))\s/i.test(l)) ? '' : l; }).join('\n');   // thay bằng dòng trống (không xóa dòng) để số dòng vẫn khớp với trang PDF khi cắt ảnh
}
function findTopicSegments(text) {
  const heads = [], re = new RegExp('^[ \\t]*(?:§[ \\t]*\\d{1,3}|(?:CHUYÊN\\s*ĐỀ|CHỦ\\s*ĐỀ|BÀI\\s*HỌC)[ \\t]*\\d{1,3}[ \\t]*[:.\\-–][ \\t]*|Chuyên\\s*đề[ \\t]*\\d{1,3}[ \\t]*[:.\\-–][ \\t]*|BÀI[ \\t]*\\d{1,3}[ \\t]*[:.\\-–][ \\t]*)[ \\t]*[.:\\-–]?[ \\t]*([^\\n]{3,140})$', 'gm');
  let m;
  while ((m = re.exec(text))) {
    let title = m[1].trim();
    if (/^(?:Câu|Bài)\s*\d/i.test(title) || /\.{4,}|(?:\. ){3,}/.test(title)) continue;   // dòng mục lục (“… . . . 25”) hoặc câu hỏi
    if (!/[A-Za-zÀ-ỹ]{3}/.test(title)) continue;
    // tiêu đề dài bị ngắt dòng: nối thêm dòng kế tiếp nếu cũng toàn chữ hoa và không phải “PHẦN …” / “Câu …”
    const rest = text.slice(m.index + m[0].length), nx = /^\n[ \t]*([^\n]{2,80})(?=\n|$)/.exec(rest);
    if (nx && nx[1] === nx[1].toUpperCase() && /[A-ZÀ-Ỹ]{2}/.test(nx[1]) && !/^(?:[A-D]\.|PH[ẦA]N\b|CÂU\b|CHƯƠNG\b|§)/i.test(nx[1].trim())) title += ' ' + nx[1].trim();
    heads.push({start: m.index, title: niceTitle(title)});
  }
  return heads.length >= 2 ? heads : [];
}

// Tách phần đề và phần đáp án / lời giải
function splitKeySection(text) {
  const re = /^[ \t]*(?:PH[ẦÀẪẲẢẤA]N\s+)?(?:BẢNG\s+)?(?:ĐÁP\s*ÁN|HƯỚNG\s+DẪN\s+(?:GIẢI|CHẤM)|LỜI\s+GIẢI)(?:[ \t]+[^\n]{0,90})?[ \t]*[:.]?[ \t]*$/gm;
  let m;
  const hdr = [];
  while ((m = re.exec(text))) hdr.push(m);
  // 1) file có dòng tiêu đề riêng (“HƯỚNG DẪN GIẢI”, “ĐÁP ÁN”…) → lấy phần sau tiêu đề đó (nhưng “Lời giải” đứng riêng một dòng giữa từng câu không phải tiêu đề)
  const lone = x => /^[ \t]*LỜI\s+GIẢI/i.test(x[0]);
  for (const x of hdr) {
    if (lone(x) && findPairedStart(text, false) >= 0) break;   // “Lời giải” từng câu của file đề kèm lời giải → xử lý ở bước 2
    const before = text.slice(0, x.index);
    if ((before.match(/(?:^|\n)\s*(?:Câu|Bài|Question)\s*\d+/gi) || []).length >= 3) return {body: before, key: text.slice(x.index + x[0].length)};
  }
  // 2) đề kèm lời giải trong cùng file: lời giải bắt đầu lại từ chữ “PHẦN I” lần thứ hai
  const ps = findPairedStart(text, PARSE_PAIRED === 'on');
  if (ps >= 0) return {body: text.slice(0, ps), key: text.slice(ps)};
  return {body: text, key: ''};
}

// Đọc đáp án từ một đoạn: {l:'A'} | {tfg:{a:true,..}} | {tf:true} | {val:'3,5'}  (+ sol)
const SOL_MAX = 5000;
const cleanSol = s => s.replace(/^\s*(?:Lời\s*giải(?:\s*chi\s*tiết)?|Hướng\s*dẫn(?:\s*giải)?|Giải\s*thích|Giải)\s*[:.]?/i, '').replace(/\s+/g, ' ').trim().slice(0, SOL_MAX);
function extractAns(seg) {
  if (!seg) return null;
  const r = extractAns0(seg);
  if (r && r.sol && seg.split(MATHMARK).length > 3) r.solBad = true;   // lời giải có công thức → chữ đọc từ PDF bị vỡ
  return r;
}
function extractAns0(seg) {
  seg = seg.split(MATHMARK).join('');
  const tl = /(?:^|\n)[ \t]*Trả\s*lời\s*:\s*([^\n]{1,40})/i.exec(seg);   // “Trả lời: 7,35” ngay sau dòng “Lời giải” (câu trả lời ngắn)
  if (tl) return {val: tl[1].trim().replace(/[.;]$/, ''), sol: cleanSol(seg.slice(tl.index + tl[0].length))};
  // “Đáp số: 2 4 6 6” / “Đáp số: 1 , 2” (mỗi chữ số in trong một ô vuông) → ghép lại “2466”, “1,2”
  const ds = /(?:^|\n)[ \t]*Đáp\s*số\s*[:：]\s*([^\n]{1,40})/i.exec(seg);
  if (ds) {
    let v = ds[1].trim().replace(/[.;]$/, '');
    if (/^[\d,.\-−](?:\s+[\d,.\-−])+$/.test(v)) v = v.replace(/\s+/g, '');
    return {val: v.replace(/^−/, '-'), sol: cleanSol(seg.slice(ds.index + ds[0].length))};
  }
  const sol = cleanSol(seg.replace(/^\s*(?:Chọn|Đáp\s*án)[^\n.]*[.\n]?/, ''));
  const after = m => cleanSol(seg.slice(m.index + m[0].length).replace(/^\s*[.;,]/, ''));   // phần lời giải viết sau dòng đáp án
  // "Đáp án: Đ - S - Đ - S" (4 ý a–d của câu đúng/sai, viết liền theo thứ tự)
  const seq = /(?:Đáp\s*án|ĐA)\s*[:.]?\s*(Đúng|Sai|[ĐÐD]|S)\s*[-–,;/ ]\s*(Đúng|Sai|[ĐÐD]|S)\s*[-–,;/ ]\s*(Đúng|Sai|[ĐÐD]|S)\s*[-–,;/ ]\s*(Đúng|Sai|[ĐÐD]|S)(?![A-Za-zÀ-ỹ])/.exec(seg);
  // OCR hay làm mất dấu gạch ("S - S-ĐĐ-S"): lấy đúng 4 chữ Đ/S đứng ngay sau "Đáp án:"
  const sq2 = !seq && /(?:Đáp\s*án|ĐA)\s*[:.]?\s*([ĐÐDS][\s\-–,;\/ĐÐDS]{3,20})(?![A-Za-zÀ-ỹ])/.exec(seg);
  if (sq2) {
    const tk = sq2[1].trim().split(/[\s\-–,;\/]+/).filter(Boolean), lt = sq2[1].replace(/[^ĐÐDS]/g, '');
    const L = tk.length === 4 && tk.every(t => /^([ĐÐDS])\1*$/.test(t)) ? tk.map(t => t[0]) : (lt.length === 4 ? lt.split('') : null);   // "ĐĐ" do OCR đọc lặp → coi là một ý
    if (L) return {tfg: {a: L[0] !== 'S', b: L[1] !== 'S', c: L[2] !== 'S', d: L[3] !== 'S'}, sol: after(sq2)};
  }
  if (seq) return {tfg: {a: /^[ĐÐD]/.test(seq[1]), b: /^[ĐÐD]/.test(seq[2]), c: /^[ĐÐD]/.test(seq[3]), d: /^[ĐÐD]/.test(seq[4])}, sol: after(seq)};
  // lời giải từng ý kết luận “Vậy a) đúng.” / “… nên b) sai.” (chữ thường)
  const tfv = [...seg.matchAll(/(?:Vậy|vậy|nên|Do\s+đó|do\s+đó|Suy\s+ra|suy\s+ra)\s*(?:ý\s*)?([a-d])\s*\)?\s*(đúng|sai|Đúng|Sai)(?![a-zà-ỹ])/g)];
  if (tfv.length >= 2) { const o = {}; tfv.forEach(x => { o[x[1]] = /^đ/i.test(x[2]); }); return {tfg: o, sol}; }
  const tfm = [...seg.matchAll(new RegExp('(?:^|[^' + NOLET + '])([a-d])\\s*[)\\-:.]?\\s*(Đúng|Sai|Đ|S)(?![' + NOLET + '])', 'g'))];
  if (tfm.length >= 2) { const o = {}; tfm.forEach(x => { o[x[1]] = /^Đ/.test(x[2]); }); return {tfg: o, sol}; }
  const l = new RegExp('(?:Chọn|chọn|Đáp\\s*án|ĐÁP\\s*ÁN|đáp\\s*án|ĐA)\\s*(?:đúng\\s*)?(?:là\\s*)?[:.]?\\s*\\(?([A-D])(?![' + NOLET + '])').exec(seg)
    || new RegExp('^\\s*([A-D])(?![' + NOLET + '])').exec(seg);
  if (l) return {l: l[1], sol};
  const t = /^\s*(?:(?:Đáp\s*án|ĐA)\s*[:.]?\s*)?(Đúng|Sai|Đ|S)\s*(?:[.,;]|$)/.exec(seg);
  if (t) return {tf: /^Đ/.test(t[1]), sol};
  let v = /(?:Đáp\s*án|ĐA|Kết\s*quả)\s*[:.]?\s*([^\n]{1,40})/.exec(seg);
  if (v) return {val: v[1].trim().replace(/[.;]$/, '').trim(), sol};
  v = /^\s*([\-−+]?\d[\d.,\/]*)\s*$/.exec(seg);
  if (v) return {val: v[1], sol: ''};
  return null;
}

// Câu hỏi được in lại nguyên văn (có đủ phương án A. B. C. D.; đáp án đúng có thể bị khoanh tròn nên mất dấu chấm) và dòng “Lời giải” tách riêng
const RESTATED_RE = /(?:^|\s)A\.\s[\s\S]*?\sB\.?\s[\s\S]*?\sC\.?\s[\s\S]*?\sD\.?\s/;
const SOLMARK_RE = /\n[ \t]*Lời\s*giải(?:\s*chi\s*tiết)?[ \t]*[:：.]?[ \t]*(?:\n|$)/i;   // “Lời giải”, “Lời giải:” hoặc “Lời giải.” đứng riêng một dòng
const solAfterMarker = seg => { const m = SOLMARK_RE.exec(seg); return m ? seg.slice(m.index + m[0].length) : null; };

// Đọc bảng đáp án cuối đề: "Câu 1. Chọn A", "1.A 2.B", hoặc bảng 2 dòng
// Bảng đáp án của đề thi theo cấu trúc mới (đọc theo từng token nên ô bị ngắt dòng vẫn đọc được; mỗi CỘT là một câu):
//   Phần 1  “Câu 1 2 3 … 12”  +  “Chọn C C D …”        Phần 3  “Câu 17 18 …”  +  “Chọn 4 14,8 …” (hoặc Đáp án / ĐA / Kết quả / Đáp số)
//   Phần 2  “Câu 13 14 15 16” +  “a) Đ Đ Đ S” “b) …” “c) …” “d) …”
// Thay mỗi bảng bằng dấu §Tn§ (giữ đúng vị trí để sắp xếp phần) và đưa các mục vào tabled.
function keyTables(key, tabled) {
  const toks = [...key.matchAll(/\S+/g)].map(m => ({t: m[0], s: m.index, e: m.index + m[0].length}));
  const isInt = t => /^\d{1,3}$/.test(t), isTF = t => /^(?:Đ|Ð|S|Đúng|Sai)$/.test(t);
  const tfv = t => !/^(?:S|Sai)$/.test(t);
  const found = [];
  for (let i = 0; i < toks.length; i++) {
    if (!/^(?:Câu|STT)$/i.test(toks[i].t)) continue;
    let j = i + 1; const ns = [];
    while (j < toks.length && (isInt(toks[j].t) || (/^Câu$/i.test(toks[j].t) && j + 1 < toks.length && isInt(toks[j + 1].t)))) { if (isInt(toks[j].t)) ns.push(+toks[j].t); j++; }
    if (ns.length < 2) continue;
    const N = ns.length;
    // dòng nhãn đáp án
    let k = j, lab = false;
    if (k < toks.length && /^(?:Chọn|ĐA)$/i.test(toks[k].t)) { k++; lab = true; }
    else if (k + 1 < toks.length && /^(?:Đáp|Kết)$/i.test(toks[k].t) && /^(?:án|số|quả)$/i.test(toks[k + 1].t)) { k += 2; lab = true; }
    if (lab) {
      const vs = toks.slice(k, k + N);
      if (vs.length === N && vs.every(v => /^[A-D]$/.test(v.t))) { found.push({from: i, to: k + N, rows: ns.map((n, q) => ({n, tbl: 'mcq', a: {l: vs[q].t}}))}); i = k + N - 1; continue; }
      if (vs.length === N && vs.every(v => /^[-−+]?[\d.,/]+%?$/.test(v.t))) { found.push({from: i, to: k + N, rows: ns.map((n, q) => ({n, tbl: 'short', a: {val: vs[q].t.replace(/^−/, '-').replace(/%$/, '')}}))}); i = k + N - 1; continue; }
      continue;
    }
    // bảng đúng/sai: 4 hàng a) b) c) d), mỗi hàng N ô Đ/S
    const rows = []; k = j;
    for (const L of 'abcd') {
      if (!(k < toks.length && new RegExp('^' + L + '[.)]$', 'i').test(toks[k].t))) break;
      const vs = toks.slice(k + 1, k + 1 + N);
      if (vs.length !== N || !vs.every(v => isTF(v.t))) break;
      rows.push(vs.map(v => tfv(v.t))); k += 1 + N;
    }
    if (rows.length === 4) { found.push({from: i, to: k, rows: ns.map((n, q) => ({n, tbl: 'tf', a: {tfg: {a: rows[0][q], b: rows[1][q], c: rows[2][q], d: rows[3][q]}}}))}); i = k - 1; }
  }
  for (let f = found.length - 1; f >= 0; f--) {   // thay từ cuối lên để chỉ số ký tự không lệch
    const x = found[f], id = tabled.length;
    tabled.push(x.rows);
    key = key.slice(0, toks[x.from].s) + `\n§T${id}§\n` + key.slice(toks[x.to - 1].e);
  }
  return key;
}

function parseKey(key) {
  if (!key.trim()) return [];
  let list = [];
  // Bảng đáp án dạng hàng ngang: "Câu 1 2 3 ... 12" rồi "Đáp án D D D ..." (trắc nghiệm) hoặc "Đáp án 27 22,5% 20,3 ..." (trả lời ngắn).
  // Đọc riêng rồi bỏ khỏi chuỗi để dòng "Câu 1 2 3..." không bị nhận nhầm là câu số 1.
  const tabled = [];
  // Bảng trắc nghiệm viết liền theo dòng: "1. B 2. C 3. D 4. A 5. A 6. B" (một hoặc vài dòng liên tiếp, số câu tăng dần liên tục)
  key = key.replace(new RegExp('(?:^|\\n)((?:[ \\t]*(?:\\d{1,3}[ \\t]*[.:)\\-]?[ \\t]*[A-D](?![' + NOLET + '0-9])[ \\t]*){3,}(?:\\n|$))+)', 'g'), (all, rows) => {
    const es = [...rows.matchAll(/(\d{1,3})[ \t]*[.:)\-]?[ \t]*([A-D])/g)].map(m => ({n: +m[1], tbl: 'mcq', inl: true, a: {l: m[2]}}));
    if (es.some((e, i) => i && e.n !== es[i - 1].n + 1)) return all;
    const id = tabled.length; tabled.push(es);
    return `\n§T${id}§\n`;
  });
  // Đáp án viết thành cặp trên một dòng: "Câu 1 2 Câu 2 1,2 Câu 3 25 Câu 4 2466" (trả lời ngắn) hoặc "Câu 1 B Câu 2 C …" (trắc nghiệm)
  key = key.replace(new RegExp('(?:^|\\n)[ \\t]*((?:Câu[ \\t]+\\d{1,3}[ \\t]+(?:[\\-−+]?\\d[\\d.,/]*%?|[A-D](?![' + NOLET + ']))[ \\t]*){2,})(?=\\n|$)', 'g'), (all, row) => {
    const ps = [...row.matchAll(/Câu[ \t]+(\d{1,3})[ \t]+(\S+)/g)].map(m => [+m[1], m[2]]);
    if (ps.some((p, i) => i && p[0] !== ps[i - 1][0] + 1)) return all;
    const letters = ps.every(p => /^[A-D]$/.test(p[1])), id = tabled.length;
    tabled.push(ps.map(([n, v]) => ({n, tbl: letters ? 'mcq' : 'short', a: letters ? {l: v} : {val: v.replace(/^−/, '-').replace(/%$/, '')}})));
    return `\n§T${id}§\n`;
  });
  // Bảng đáp án đúng/sai: "Câu a) b) c) d)" rồi mỗi dòng "1 Đ S Đ Đ" hoặc "Câu 1 Đ S Đ Đ" (số câu + 4 ý a–d)
  key = key.replace(/(?:^|\n)[ \t]*Câu[ \t]+a\)[ \t]+b\)[ \t]+c\)[ \t]+d\)[ \t]*\n((?:[ \t]*(?:Câu[ \t]+)?\d{1,3}(?:[ \t]+[ĐÐS]){4}[ \t]*(?:\n|$))+)/g, (all, rows) => {
    const id = tabled.length;
    tabled.push(rows.trim().split('\n').map(r => r.trim().replace(/^Câu\s+/i, '').split(/\s+/)).map(r => ({n: +r[0], tbl: 'tf', a: {tfg: {a: r[1] !== 'S', b: r[2] !== 'S', c: r[3] !== 'S', d: r[4] !== 'S'}}})));
    return `\n§T${id}§\n`;
  });
  key = key.replace(/Đáp[ \t]*\n[ \t]*án/g, 'Đáp án').replace(/(?:^|\n)[ \t]*(?:Câu|STT)((?:[ \t]+\d{1,3}){2,})[ \t]*\n[ \t]*(?:Đáp\s*án|ĐA)[ \t]*:?[ \t]*\n?[ \t]*([^\n]+)/g, (all, nums, vals) => {
    const ns = nums.trim().split(/\s+/), vs = vals.trim().split(/\s+/);
    if (ns.length !== vs.length) return all;
    const letters = vs.every(v => /^[A-D]$/.test(v)), id = tabled.length;
    tabled.push(ns.map((n, k) => ({n: +n, tbl: letters ? 'mcq' : 'short', a: letters ? {l: vs[k]} : {val: vs[k].replace(/%$/, '')}})));
    return `\n§T${id}§\n`;   // giữ nguyên vị trí của bảng trong chuỗi để sắp xếp đúng thứ tự phần
  });
  key = keyTables(key, tabled);   // bảng đáp án dạng “Câu 1 2 3…” + “Chọn C C D…”, bảng đúng/sai theo cột
  tabled.forEach((rows, id) => { const p = key.indexOf(`§T${id}§`); rows.forEach((r, k) => list.push({...r, pos: p + k / 100})); });
  const marks = [...key.matchAll(/(?:^|\n)[ \t]*(?:Câu|Bài|Question)\s*(\d{1,3})\s*[:.)]?/gi)];
  marks.forEach((mk, i) => {
    const seg = key.slice(mk.index + mk[0].length, i + 1 < marks.length ? marks[i + 1].index : undefined).split(/\n[ \t]*PH[ẦÀẪẲẢẤA]N\s+/)[0].trim();
    const sm = solAfterMarker(seg), pre = sm != null ? seg.slice(0, seg.length - sm.length) : '';
    // “Đáp số: 2 4 6 6” in ngay trên dòng “Lời giải” (câu trả lời ngắn) là đáp án chuẩn của mục này
    let a = (/Đáp\s*số\s*[:：]/i.test(pre) && extractAns(pre.split(MATHMARK).join(''))) || (sm != null && sm.trim() && extractAns(sm.split(MATHMARK).join(''))) || extractAns(seg);   // đáp án nằm ngay sau chữ “Lời giải” (Chọn D / a) Đúng… / Đáp án: …)
    // phần đáp án in lại cả đề: đoạn nào không nhận ra đáp án (đáp án lấy từ bảng cuối đề) vẫn phải có mục để giữ lời giải và để số phần (run) khớp với phần đề
    if (!a && ((sm != null && sm.trim()) || RESTATED_RE.test(seg))) a = {sol: ''};
    if (a) {
      // Phần đáp án trình bày lại cả đề: lời giải chỉ là phần sau dòng “Lời giải”; câu trắc nghiệm chỉ in lại câu hỏi (đáp án khoanh tròn) thì không có lời giải
      if (sm != null) { a.sol = cleanSol(sm.split(MATHMARK).join('')); if (sm.split(MATHMARK).length > 3) a.solBad = true; else delete a.solBad; }
      else if (RESTATED_RE.test(seg)) { a.sol = ''; delete a.solBad; }
      list.push({n: +mk[1], pos: mk.index, a});
    }
  });
  // chỉ khi phần đáp án không có các mục “Câu N” đọc được (khóa kiểu “1.A 2.B 3.C”): nếu không, “4. B” nằm rải rác trong lời giải bị nhặt nhầm thành đáp án
  if (!tabled.length && (marks.length < 3 || list.length < marks.length * 0.5)) for (const m of key.matchAll(new RegExp('(?:^|[\\s,;|])(\\d{1,3})\\s*[.\\-–:)]?\\s*([A-D])(?![' + NOLET + '0-9])', 'g'))) {
    if (!list.some(e => e.n === +m[1] && Math.abs(e.pos - m.index) < 15)) list.push({n: +m[1], pos: m.index, a: {l: m[2]}});
  }
  if (list.length < 3) {
    list = [];
    const lines = key.split('\n').map(s => s.trim());
    for (let i = 0; i + 1 < lines.length; i++) {
      const nums = lines[i].replace(/^(?:Câu|STT)\s*/i, '').match(/^(?:\d{1,3}\s+)*\d{1,3}$/);
      const lets = lines[i + 1].replace(/^(?:Đáp\s*án|ĐA)\s*/i, '').match(/^(?:[A-D]\s+)*[A-D]$/);
      if (nums && lets) {
        const ns = nums[0].split(/\s+/), ls = lets[0].split(/\s+/);
        if (ns.length === ls.length) ns.forEach((n, k) => list.push({n: +n, pos: i * 1000 + k, a: {l: ls[k]}}));
      }
    }
  }
  list.sort((x, y) => x.pos - y.pos);
  let run = 0, prev = 0; list.forEach((e, i) => { if (i && e.n <= prev) run++; e.run = run; prev = e.n; });
  return list;
}

// Tìm dãy phương án theo thứ tự (A,B,C,D hoặc a,b,c,d) trong chuỗi đã gộp dòng
function findSeq(flat, letters, closer) {
  const rx = L => new RegExp('(?:^|\\s|(?<=[.;\\s]))' + L + '\\s*' + closer + '\\s*', 'g');   // phương án có thể dính liền dấu chấm của phương án trước: “…(O).B. không có…”
  const r0 = rx(letters[0]); let m0, best = null;
  while ((m0 = r0.exec(flat))) {
    const pos = [{i: m0.index + (/^\s/.test(m0[0]) ? 1 : 0), e: m0.index + m0[0].length}];
    let from = r0.lastIndex, ok = true;
    for (let k = 1; k < letters.length; k++) {
      const r = rx(letters[k]); r.lastIndex = from; const m = r.exec(flat);
      if (!m) { ok = false; break; }
      pos.push({i: m.index + (/^\s/.test(m[0]) ? 1 : 0), e: m.index + m[0].length}); from = r.lastIndex;
    }
    if (ok && (!best || pos[pos.length - 1].i - pos[0].i < best[best.length - 1].i - best[0].i)) best = pos;
  }
  return best;
}

const TAIL_RE = new RegExp('(?:^|\\n)[ \\t]*(?:Đáp\\s*án|ĐÁP\\s*ÁN|Lời\\s*giải|LỜI\\s*GIẢI|Hướng\\s*dẫn|Giải\\s*thích|Chọn\\s+[A-D](?![' + NOLET + ']))');
let PARSE_DEFAULT = 'short';
// sec: dạng câu theo TIÊU ĐỀ trong đề (nếu đọc được); infer: gợi ý khi đề không có tiêu đề chữ (chỉ dùng cho câu không có phương án)
function parseBlock(raw, sec, ke, infer) {
  let s = raw.replace(/^\s*(?:(?:Câu|Bài|Question)\s*\d+\s*[:.)]?|\d+\s*[.)])\s*/i, '');
  const tm = TAIL_RE.exec(s);
  let tail = '';
  if (tm) { tail = s.slice(tm.index); s = s.slice(0, tm.index); }
  const flat = s.replace(/\s*\n\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!flat) return [];
  const info = extractAns(tail) || (ke && ke.a) || null;
  const sm = /(?:Lời\s*giải|LỜI\s*GIẢI|Hướng\s*dẫn(?:\s*giải)?|Giải\s*thích)\s*[:.]?\s*([\s\S]*)/.exec(tail);
  const solRaw = sm ? sm[1] : ((info && info.sol) || (ke && ke.a && ke.a.sol) || '');
  const sol = esc(solRaw.replace(/\s+/g, ' ').trim().slice(0, SOL_MAX));
  const mk = o => ({sol, ...o});   // chưa gắn mức độ (lv) — import tự phân mức, các nơi khác coi câu chưa gắn mức là “thông hiểu”

  // chữ C hay bị OCR đọc thành e / € / c nên chấp nhận khi đủ cả 4 phương án theo đúng thứ tự
  // trong phần ĐÚNG–SAI mà đủ 4 ý a) b) c) d) thì đó là câu đúng/sai (chữ “A)”, “B)” trong ngoặc ở đề bài, ví dụ “(điểm A)”, không phải phương án)
  const lowFirst = sec === 'tf' && !!findSeq(flat, ['a', 'b', '[ce©]', '[dđ]'], '[)]');
  const up = lowFirst ? null : findSeq(flat, ['A', 'B', '(?:C|c|e|E|€)', '(?:D|Đ)'], '[.)]') || (sec !== 'short' && sec !== 'essay' && sec !== 'tf' ? findSeq(flat, ['A', '(?:B|8|5)', '(?:C|c|e|E|€)', '(?:D|Đ)'], '[.)]') : null);
  if (up) {
    const opts = up.map((p, k) => flat.slice(p.e, k < 3 ? up[k + 1].i : undefined).trim());
    const stem4 = flat.slice(0, up[0].i);
    if (/(?:chọn|xét)\s+(?:là\s+)?đúng\s+hoặc\s+sai|đúng\s+hoặc\s+sai/i.test(stem4) && opts.every(o => o.replace(/[.\s]/g, '').length > 2))   // 4 ý đánh A. B. C. D. nhưng yêu cầu chọn đúng/sai từng ý
      return [mk({t: 'tf', q: esc(stem4.trim()), sts: opts, ans: [null, null, null, null]})];
    return [mk({t: 'mcq', q: esc(flat.slice(0, up[0].i).trim()), opts, ans: info && info.l ? 'ABCD'.indexOf(info.l) : null})];
  }
  // công thức làm hỏng phương án D: thấy đủ A, B, C vẫn là trắc nghiệm (phương án D để trống cho giáo viên sửa)
  const up3 = findSeq(flat, ['A', 'B', '(?:C|c|e|E|€)'], '[.)]');
  if (up3 && !lowFirst && sec !== 'short' && sec !== 'essay') {
    const o3 = up3.map((p, k) => flat.slice(p.e, k < 2 ? up3[k + 1].i : undefined).trim());
    return [mk({t: 'mcq', q: esc(flat.slice(0, up3[0].i).trim()), opts: [...o3, '…'], ans: info && info.l ? 'ABCD'.indexOf(info.l) : null, warn: true})];
  }
  // công thức làm mất nhãn “A.” (chỉ còn B. C. D.): vẫn là trắc nghiệm, phương án A để trống (ảnh cắt từ PDF vẫn có đủ A–D)
  const upBCD = !up3 && !lowFirst && sec !== 'short' && sec !== 'essay' && findSeq(flat, ['B', '(?:C|c|e|E|€)', '(?:D|Đ)'], '[.)]');
  if (upBCD) {
    const ob = upBCD.map((p, k) => flat.slice(p.e, k < 2 ? upBCD[k + 1].i : undefined).trim());
    return [mk({t: 'mcq', q: esc(flat.slice(0, upBCD[0].i).trim()), opts: ['…', ...ob], ans: info && info.l ? 'ABCD'.indexOf(info.l) : null, warn: true})];
  }
  const low = findSeq(flat, ['a', 'b', '[ce©]', '[dđ]'], '[)]');
  if (low && sec !== 'short' && sec !== 'essay' && (infer !== 'essay' || sec === 'tf')) {
    const stem = flat.slice(0, low[0].i).trim();
    const sts = low.map((p, k) => flat.slice(p.e, k < 3 ? low[k + 1].i : undefined).trim());
    const ans = 'abcd'.split('').map(L => info && info.tfg && L in info.tfg ? (info.tfg[L] ? 0 : 1) : null);
    return [mk({t: 'tf', q: esc(stem), sts, ans})];   // 1 câu gồm đủ 4 ý a, b, c, d
  }
  const up2 = findSeq(flat, ['A', 'B'], '[.)]');
  if (up2) {
    const o = up2.map((p, k) => flat.slice(p.e, k < 1 ? up2[1].i : undefined).trim());
    if (o.every(x => /^(đúng|sai)\.?$/i.test(x))) {
      let ans = null;
      if (info && info.l) ans = /đúng/i.test(o['AB'.indexOf(info.l)] || '') ? 0 : 1;
      else if (info && info.tf !== undefined) ans = info.tf ? 0 : 1;
      return [mk({t: 'tf', q: esc(flat.slice(0, up2[0].i).trim()), opts: ['Đúng', 'Sai'], ans})];
    }
  }
  // Đúng/sai CHỈ khi có đủ 4 ý a) b) c) d) (đã xử lý ở trên); mục “đúng/sai” mà không tách được 4 ý thì không tạo câu Đúng/Sai giả → trả lời ngắn
  const t = sec === 'short' || sec === 'tf' ? 'short' : sec === 'essay' ? 'essay'
    : (info && info.val != null ? 'short' : infer === 'essay' ? 'essay' : PARSE_DEFAULT);   // không có A–D, không có a–d: chỉ có câu hỏi → trả lời ngắn (Ngữ văn: tự luận)
  if (t === 'tf') {
    let ans = null;
    if (info && info.tf !== undefined) ans = info.tf ? 0 : 1;
    return [mk({t, q: esc(flat), opts: ['Đúng', 'Sai'], ans})];
  }
  if (t === 'short') return [mk({t, q: esc(flat), ans: info && info.val != null ? info.val : null, ...(sec === 'tf' ? {warn: true} : {})})];
  return [mk({t: 'essay', lv: 3, q: esc(flat)})];
}

// câu thuộc một đề thi (examId) được giữ riêng theo từng đề, không bị coi là trùng với câu cùng nội dung ở chuyên đề/đề khác
// Câu có số in trong đề (num) thì trùng chỉ khi cùng file + cùng số câu + cùng nội dung: một đề hay lặp lại cùng lời dẫn với công thức/hình khác nhau (chữ đọc ra giống hệt).
const bankBase = q => (q.examId ? q.examId + '|' : '') + q.t + '|' + q.q + '|' + (q.opts || []).join('|') + '|' + (q.sts || []).join('|') + (q.sig ? '|' + q.sig : '');
const bankKey = q => bankBase(q) + (q.num != null && q.src ? '|' + q.src + '#' + q.num : '');
const bankKeyLegacy = q => bankBase(q) + '|@' + (q.src || '');   // câu import từ bản cũ chưa lưu số câu: chỉ khớp với câu cùng file

/* ---- Đề TỰ LUẬN và đề TRẮC NGHIỆM + TỰ LUẬN (THCS): mỗi “Bài N” là một câu tự luận, cắt ảnh cả bài và ảnh lời giải ----
   Đọc theo DÒNG (chỉ số dòng trùng với ext.lines để cắt ảnh). File có thể gồm nhiều đề, mỗi đề có phần hướng dẫn giải đi sau (hoặc ở cuối file). */
let PARSE_TYPE = 'auto';   // “Loại đề” trong hộp thoại import: auto · new (cấu trúc Phần I/II/III) · essay (tự luận) · mixed (trắc nghiệm + tự luận)
const EMARK_RE = /^[ \t]*(Bài|BÀI|Câu|CÂU)[ \t]*(\d{1,2}|[IVX]{1,4})(?=[ \t]*[.:),(]|[ \t]*$)/;
const EEND_RE = /^[\s\-–—―_.*=~]*H[ẾÉế][Tt][\s\-–—―_.!*=~]*$/i;
const ESOL_RE = /^[ \t]*(?:Lời[ \t]*giải(?:[ \t]*chi[ \t]*tiết)?|Cách[ \t]*giải|Hướng[ \t]*dẫn[ \t]*giải)[ \t]*[:.]?[ \t]*$/i;
const EPTS_RE = /\([ \t]*(\d{1,2}(?:[ \t]*[.,][ \t]*\d{1,3})?)[ \t]*(?:điểm|đ)[ \t]*\)/i;
const ptsNum = s => { const n = parseFloat(String(s).replace(/\s/g, '').replace(',', '.')); return n > 0 && n <= 100 ? n : null; };
const ptsOf = s => { const m = EPTS_RE.exec(s); return m ? ptsNum(m[1]) : null; };
const romanNum = s => /^\d+$/.test(s) ? +s : [...s].reduce((n, c, i, a) => { const v = {I: 1, V: 5, X: 10}[c]; return n + ((({I: 1, V: 5, X: 10}[a[i + 1]] || 0) > v) ? -v : v); }, 0);
// tiêu đề phần “I. TRẮC NGHIỆM (3 điểm)”, “II. Tự luận”, “B. PHẦN TỰ LUẬN”, “Phần 2. Câu trắc nghiệm đúng sai” (bỏ hết dấu cách vì OCR / PDF hay tách chữ)
function essaySecOf(line) {
  const u = line.replace(/\s+/g, '').toUpperCase(), m = /^(PHẦN[IVXH1-4A-D]{0,3}[.:)\-]?|[IVXH1-4A-D]{1,3}[.:)\-])?(PHẦN)?(?:CÂU(?:HỎI)?|BÀITẬP)?(TR[ẮÁAĂ]CNGHIỆM|TỰLUẬN)/.exec(u);
  if (!m || line.length > 160) return null;
  const tl = m[3] === 'TỰLUẬN';
  return {type: tl ? 'tl' : 'tn', sub: tl ? '' : /ĐÚNG.{0,3}SAI/.test(u) ? 'tf' : /TRẢLỜINGẮN/.test(u) ? 'short' : '', pts: ptsOf(line)};
}
function essaySolHead(line) {   // “ĐÁP ÁN VÀ LỜI GIẢI THAM KHẢO”, “Đề số 03 HƯỚNG DẪN GIẢI CHI TIẾT”, “HƯỚNG DẪN CHẤM”, “GỢI Ý GIẢI …” (dòng tiêu đề, chữ in hoa)
  const t = line.trim(), m = /(HƯỚNG\s*DẪN\s*(?:GIẢI|CHẤM)|ĐÁP\s*ÁN|LỜI\s*GIẢI\s*(?:CHI\s*TIẾT|THAM\s*KHẢO)|GỢI\s*Ý\s*(?:GIẢI|ĐÁP\s*ÁN|LỜI\s*GIẢI))/.exec(t);
  return !!m && t.length < 130 && (m.index === 0 || /^\s*(?:ĐỀ|Đề)\s/.test(t)) && !/^ĐÁP\s*ÁN\s*[:.]?\s*[A-D]\b/.test(t);
}
const EHEAD_RE = /^[ \t]*(?:ĐỀ|Đề)[ \t]*(?:THI[ \t]*|thi[ \t]*)?(?:(?:SỐ|Số|số)[ \t]*)?(\d{1,3})(?=[ \t]*$|[ \t]+[A-ZĐ])/;
// Tự động: đề tự luận / trộn khi có tiêu đề “TỰ LUẬN” của đề kiểm tra hoặc nhiều “Bài N (x điểm)”; đề cấu trúc mới (Phần I/II/III) không có các dấu hiệu này
function looksEssayExam(text) {
  const L = text.split('\n');
  let tl = 0, tlPts = 0, ptsMarks = 0;
  L.forEach((l, i) => {
    const s = essaySecOf(l); if (s && s.type === 'tl') { tl++; if (s.pts) tlPts++; }
    if (EMARK_RE.test(l) && EPTS_RE.test(l + ' ' + (L[i + 1] || '').slice(0, 20)) && !/(?:^|\s)A\s*[.)]/.test(L[i + 1] || '')) ptsMarks++;
  });
  if (L.some(l => /^\s*PH[ẦA]N\s+(?:III|3)\b.*trả\s*lời\s*ngắn/i.test(l)) && !tl) return false;
  return tlPts > 0 || ptsMarks >= 3 || (tl > 0 && /Thời\s*gian(\s*làm\s*bài)?\s*[:.]?\s*\d+|\n[\s\-–—_.]*H[ẾÉ]T[\s\-–—_.]*\n/i.test(text));
}
// Nhãn các ý của một bài: “1) a) b) 2) a)” → 1a,1b,2a; “4.1. … 4.2. a) b)” → 4.1,4.2a,4.2b; “5A. 5B.” → 5A,5B. strict: chữ cái phải theo đúng thứ tự (dùng cho phần đề)
function essayLabels(rows, num, strict) {
  const out = []; let grp = '', next = 0, dn = 1;
  rows.forEach(({i, s}) => {
    const hits = [];
    let m = /^\s*(\d{1,2})\s*\.\s*(\d{1,2})(?!\d)\s*[.)]?(?=\s|$)/.exec(s);
    if (m && +m[1] === num) hits.push({at: m.index, g: m[1] + '.' + m[2]});
    else if ((m = /^\s*(\d{1,2})\s*([A-D])\s*[.)](?=\s|$)/.exec(s)) && +m[1] === num) hits.push({at: m.index, g: m[1] + m[2]});
    else if ((m = /^\s*([1-9])\s*(?:\)|\.(?=\s+\p{Lu}))/u.exec(s))) hits.push({at: m.index, g: m[1], n: +m[1]});
    for (const x of s.matchAll(/(^|[\s:;.\d)])([a-hđ])\s*(\)|\/(?=\s))/g)) {
      if (/(?:câu|ý|phần)\s*$/i.test(s.slice(0, x.index + x[1].length))) continue;
      hits.push({at: x.index + x[1].length, l: x[2]});
    }
    hits.sort((a, b) => a.at - b.at).forEach(h => {
      if (h.g !== undefined) {
        if (strict && h.n !== undefined && h.n !== dn) return;
        if (h.n !== undefined) dn = h.n + 1;
        grp = h.g; next = 0; out.push({k: grp, grp: true, i, at: h.at});
      } else {
        if (strict) { const seq = 'abcdefgh', p = h.l === 'đ' ? next : seq.indexOf(h.l); if (h.l === 'đ' ? next !== 4 : p !== next && !(h.l === 'e' && next === 5)) return; next++; }
        out.push({k: grp + h.l, parent: grp, i, at: h.at});
      }
    });
  });
  return out;
}
function essayParts(rows, num) {
  const lb = essayLabels(rows, num, true);
  lb.forEach((x, n) => { x.next = lb[n + 1]; });
  const parts = lb.filter(x => !(x.grp && lb.some(y => y.parent === x.k)));
  const lone = parts.filter(x => !x.grp).length === 1 && parts.length === 1;   // một chữ “a)” lẻ loi không phải ý
  return lone ? [] : parts.slice(0, 30);
}
// Một đáp số (chuỗi “-2; 7”) từ câu kết “Vậy …”; không chắc thì trả về ''
function essayValue(sentence) {
  let s = sentence.replace(/[−–]/g, '-').replace(/\s+/g, ' ').replace(/^.*?(?:Vậy|vậy)\s*[,:]?\s*/, '').trim();
  s = s.replace(/\s*[,;(]?\s*(?:tức\s+là|hay\s+là)\s.*$/i, '').replace(/\s+(?:tại|khi|với)\s+[a-zA-Z]\s*=.*$/, '').replace(/\s*\((?:thỏa\s*mãn[^)]*|phút|giờ|đồng|triệu\s*đồng|[kcdm]?m[²³23]?)\)/gi, '').replace(/[\s.]+$/, '');
  s = s.replace(/(\d), (?=\d)/g, '$1,').replace(/- ?\{ ?/g, '{-').replace(/- (?=\d)/g, '-').replace(/\.(?=\d{3}(?!\d))/g, '');
  if (!s || /[√π±^/≤≥<>≈]|\.\.\./.test(s)) return '';
  const N = '-?\\d+(?:,\\d+)?';
  let m = new RegExp('^([a-zA-Z])\\s*∈\\s*\\{\\s*(' + N + '(?:\\s*;\\s*' + N + ')*)\\s*\\}$').exec(s) || new RegExp('^(?:S|tập nghiệm[^={]*(?:là)?)\\s*=?\\s*\\{\\s*()(' + N + '(?:\\s*;\\s*' + N + ')*)\\s*\\}$', 'i').exec(s);
  if (m) return m[2].split(';').map(x => x.trim()).join('; ').replace(/^(.)/, '$1');
  const eq = s.split(/\s*(?:;|,(?=\s)|\bhoặc\b|\bhay\b|\bvà\b)\s*/).map(x => new RegExp('^([a-zA-Z])\\s*=\\s*(' + N + ')$').exec(x));
  if (eq.every(Boolean) && eq.every(x => x[1] === eq[0][1])) return eq.map(x => x[2]).join('; ');
  m = new RegExp('^[^=∈{}]*?(?:^|\\s)(?:là|bằng|dài|mất|cao|được|chiếm|có)\\s+(' + N + ')(?![\\d,])\\s*[%°]?(?:\\s?[\\p{L}²³]{1,7}[23]?(?:\\s[\\p{L}]{1,7}){0,4})?$', 'u').exec(s);
  return m && !new RegExp('\\d(?=[^\\d,])\\D+' + N + '\\s*[%°]?(?:\\s[\\p{L}²³]+)*$', 'u').test(s.replace(/(?:năm|lớp|tháng|ngày|Bài|câu)\s*\d+/gi, '')) ? m[1] : '';
}
function essayAnswer(rows) {   // rows: các dòng lời giải của một ý (đã xếp mảnh chữ theo vị trí trên trang)
  let at = -1; rows.forEach((r, k) => { if (/(?:^|\s)Vậy(?=\s|,|:)/.test(r.s)) at = k; });
  if (at < 0) return '';
  let s = rows[at].s, end = at;
  while (end - at < 2 && end + 1 < rows.length && !/[.!]\s*$/.test(s)) s += ' ' + rows[++end].s;
  if (rows.slice(end + 1).some(r => /[=≈]/.test(r.s) || /(?:^|\s)(?:Ta có|Do đó|Suy ra)(?=\s)/.test(r.s))) return '';   // còn tính tiếp sau câu “Vậy” → ý hỏi nhiều điều
  if (rows.slice(at, end + 1).some(r => r.stack)) return '';   // phân số / căn / số mũ nằm ở dòng kề bên → chữ đọc không đủ
  return essayValue(s);
}
// Câu trắc nghiệm có phương án xếp không theo thứ tự (hai cột: A C / B D) hoặc OCR đọc “C.” thành “C,”: lấy theo chữ cái
function looseOptions(block) {
  const flat = block.replace(/\s+/g, ' ').trim(), at = [];
  for (const c of 'ABCD') { const m = new RegExp('(?:^|[\\s;])' + c + '\\s*[.,)](?=\\s|$|[^\\s\\d])').exec(flat); if (m) at.push({c, i: m.index, e: m.index + m[0].length}); }
  if (at.length < 3 || !at.some(x => x.c === 'A') || !at.some(x => x.c === 'B')) return null;
  at.sort((a, b) => a.i - b.i);
  const opts = ['…', '…', '…', '…'];
  at.forEach((x, k) => { opts['ABCD'.indexOf(x.c)] = flat.slice(x.e, k + 1 < at.length ? at[k + 1].i : undefined).trim() || '…'; });
  return {stem: flat.slice(0, at[0].i).replace(/^[\s.:]+/, ''), opts, warn: at.length < 4};
}
// Đề dàn 2 cột trên một trang (thường khổ ngang): coi mỗi cột là một “trang ảo” để ảnh cắt không lẫn cột bên cạnh
function columnView(ext) {
  if (ext.cols !== undefined) return ext.cols;
  const two = {};
  Object.keys(ext.pages).forEach(p => {
    const pg = ext.pages[p], mid = (pg.l + pg.r) / 2, ls = ext.lines.filter(l => l && l.p === +p && !l.skip && l.text.trim().length > 3);
    const cross = ls.filter(l => l.l < mid - 15 && l.r > mid + 15).length, left = ls.filter(l => l.r <= mid + 15).length, right = ls.filter(l => l.l >= mid - 15).length;
    if (pg.r - pg.l > 620 && left >= 12 && right >= 12 && cross <= ls.length * 0.03) two[p] = mid;
  });
  if (!Object.keys(two).length) return (ext.cols = null);
  const pages = {};
  Object.entries(ext.pages).forEach(([p, pg]) => {
    if (two[p]) { pages[2 * p] = {...pg, r: two[p] - 8, real: +p}; pages[2 * p + 1] = {...pg, l: two[p] + 2, real: +p}; }
    else pages[2 * p] = {...pg, real: +p};
  });
  const lines = ext.lines.map(l => l && {...l, p: 2 * l.p + (two[l.p] && (l.l + l.r) / 2 > two[l.p] ? 1 : 0)});
  return (ext.cols = {lines, pages});
}
// sau khi cắt ảnh: bài tự luận không có ảnh thì giữ nguyên chữ của bài thay cho dòng tiêu đề
const essayDone = qs => qs.forEach(q => { delete q._ex; if (q._full) { if (!q.img) q.q = q._full; delete q._full; } });
function parseEssayExams(text, src, hasLines, objs, forceEssay) {
  const L = text.split('\n').map(l => l.split(MATHMARK).join(''));
  const raw = text.split('\n');
  // dòng với các mảnh chữ xếp lại từ trái sang phải (công thức MathType lưu mảnh chữ không đúng thứ tự)
  const sorted = i => {
    const o = objs && objs[i];
    if (!o || !o.it || !o.it.length) return L[i] || '';
    let out = '', end = null;
    [...o.it].sort((a, b) => a.x - b.x).forEach(c => { const t = fixPdfChars(c.s).split(MATHMARK).join(''); if (end != null && c.x - end > 1.5 && !/\s$/.test(out) && !/^\s/.test(t)) out += ' '; out += t; end = c.x + c.w; });
    return out.replace(/\s+/g, ' ');
  };
  const stacked = i => !!(objs && objs[i]) && [i - 2, i - 1, i + 1, i + 2].some(k => { const a = objs[i], b = objs[k]; return b && b.p === a.p && !b.skip && L[k].replace(/\s/g, '').length > 0 && L[k].replace(/\s/g, '').length <= 4 && Math.abs(b.top - a.top) < 16; });

  // 1) Chia file thành các khối: đề và hướng dẫn giải
  const chunks = []; let C = null, closed = false, pre = 0;
  const open = (i, kind) => { C = {start: i, kind: kind || 'exam', marks: [], secs: [], no: null}; chunks.push(C); closed = false; return C; };
  L.forEach((l, i) => {
    if (EEND_RE.test(l)) { if (C) { C.cuts = C.cuts || []; C.cuts.push(i); closed = true; pre = i + 1; } return; }
    const hd = EHEAD_RE.exec(l), sol = essaySolHead(l) || (objs == null && /^ĐÁP ÁN$/.test(l.trim()));
    if (hd || sol) {
      if (!C || closed || C.marks.length) open(i);
      if (hd) C.no = +hd[1];
      if (sol) C.kind = 'sol';
      return;
    }
    const sec = essaySecOf(l);
    if (sec) {
      if (!C || closed || (sec.type === 'tn' && !sec.sub && C.secs.some(s => s.type === 'tl') && C.marks.length)) open(i);
      C.secs.push({i, ...sec, head: l});
      return;
    }
    const m = EMARK_RE.exec(l); if (!m) return;
    const word = m[1].toLowerCase(), num = romanNum(m[2]);
    if (!C || closed) open(i);
    else if (num === 1 && C.marks.some(x => x.word === word) && !C.secs.some(s => s.i > C.marks[C.marks.length - 1].i)) open(i);
    C.marks.push({i, word, num, label: m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase() + ' ' + m[2]});
  });
  chunks.forEach((c, k) => {
    c.end = k + 1 < chunks.length ? chunks[k + 1].start : L.length;
    c.marks.forEach((mk, j) => {
      const cut = [j + 1 < c.marks.length ? c.marks[j + 1].i : c.end, ...c.secs.map(s => s.i), ...(c.cuts || [])].filter(x => x > mk.i);
      mk.end = Math.min(...cut);
      mk.sec = null; c.secs.forEach(s => { if (s.i < mk.i) mk.sec = s; });
      mk.solAt = -1; for (let x = mk.i + 1; x < mk.end; x++) if (ESOL_RE.test(L[x])) { mk.solAt = x; break; }
    });
  });
  // 2) Ghép hướng dẫn giải với đề: khối có nhiều dòng “Lời giải” đứng sau một đề cùng số câu cũng là hướng dẫn giải
  const full = chunks.filter(c => c.marks.length);
  full.forEach((c, k) => { const p = full[k - 1]; if (c.kind === 'exam' && p && p.kind === 'exam' && c.marks.filter(m => m.solAt >= 0).length >= c.marks.length * 0.6 && Math.abs(c.marks.length - p.marks.length) <= 1) c.kind = 'sol'; });
  let exams = full.filter(c => c.kind === 'exam');
  // mục “cấu trúc đề thi” liệt kê Bài 1…n (mô tả, không phải đề)
  const desc = c => /cấu\s*trúc\s*đề/i.test(L.slice(Math.max(0, c.start - 60), c.marks[0].i).join('\n')) && !/\n\s*ĐỀ\s+(?:THAM|KIỂM|THI)/i.test(L.slice(c.start, c.marks[0].i + 1).join('\n'));
  if (exams.length > 1) { const keep = exams.filter((c, k) => !(k === 0 && desc(c))); exams = keep.length ? keep : exams; }
  if (!exams.length) return null;
  const sols = full.filter(c => c.kind === 'sol');
  for (let k = 0; k < sols.length;) {   // nhóm các khối lời giải liền nhau
    let e = k; while (e + 1 < sols.length && full.indexOf(sols[e + 1]) === full.indexOf(sols[e]) + 1) e++;
    const before = exams.filter(x => !x.sol && x.start < sols[k].start), n = e - k + 1;
    before.slice(-n).forEach((x, j) => { x.sol = sols[k + j]; });
    k = e + 1;
  }
  // 3) Đọc từng câu của từng đề
  const out = [], segs = [];
  exams.forEach((ex, xi) => {
    segs.push({start: ex.start, label: ex.no && ex.no < 100 ? ex.no : null, code: ex.no && ex.no >= 100 ? String(ex.no) : null});
    const S0 = ex.sol, list = [], nums = new Set();
    const keyText = S0 ? raw.slice(S0.start, S0.end).join('\n') : '', table = new Map();
    if (keyText) parseKey(keyText).forEach(e => { if (e.tbl && e.a) table.set(e.tbl + ':' + e.n, e.a); });
    const sameN = S0 && S0.marks.length === ex.marks.length, used = new Set();
    const solOf = (mk, idx) => {
      if (!S0) return null;
      if (sameN) return S0.marks[idx];
      const fits = x => !used.has(x) && x.num === mk.num && (!x.sec || !mk.sec || x.sec.type === mk.sec.type);
      const hit = S0.marks.find(x => fits(x) && x.word === mk.word) || S0.marks.find(fits);
      if (hit) used.add(hit);
      return hit || null;
    };
    ex.marks.forEach((mk, idx) => {
      const sm = solOf(mk, idx), stemEnd = mk.solAt >= 0 ? mk.solAt : mk.end;
      const sr = sm ? [sm.solAt >= 0 ? sm.solAt : sm.i, sm.end] : mk.solAt >= 0 ? [mk.solAt, mk.end] : null;
      const solRaw = sr ? raw.slice(sr[0], sr[1]).join('\n') : '';
      const solTxt = solRaw.split(MATHMARK).join('').replace(EMARK_RE, '').replace(/^[\s.:]+/, '');
      const solSay = cleanSol(solTxt), solBad = solRaw.split(MATHMARK).length > 3;
      const stem = raw.slice(mk.i, stemEnd).join('\n'), plain = L.slice(mk.i, stemEnd).join('\n');
      const where = {_rs: [[mk.i, stemEnd]], ...(sr && solSay ? {_ss: [sr]} : {})};
      const tn = !forceEssay && mk.word === 'câu' && (!mk.sec || mk.sec.type !== 'tl');   // “Bài N” luôn là tự luận
      let q = null;
      if (tn) {
        const n = mk.num, ta = sm ? extractAns(solTxt) || table.get('mcq:' + n) || table.get('tf:' + n) : null;
        const p = parseBlock(stem.split(MATHMARK).join('').replace(EMARK_RE, mk.label + '.'), mk.sec && mk.sec.sub === 'tf' ? 'tf' : '', ta ? {a: ta} : null, '')[0];
        let mc = p && (p.t === 'mcq' || isTfg(p) || (mk.sec && mk.sec.sub === 'short' && p.t === 'short')) ? p : null;
        if (!mc && mk.sec && mk.sec.type === 'tn') {
          const o = looseOptions(plain.replace(EMARK_RE, ''));
          if (o) mc = {t: 'mcq', q: esc(o.stem), opts: o.opts, ans: ta && ta.l ? 'ABCD'.indexOf(ta.l) : null, ...(o.warn ? {warn: true} : {})};
        }
        if (mc) {
          q = {...mc, sol: esc(solSay)};
          if (stem.includes(MATHMARK)) q.warn = true;
          if (solBad) q.solBad = true;
        }
      }
      if (!q) {   // tự luận
        const head = L[mk.i] + (L[mk.i].replace(EMARK_RE, '').replace(/[\s.:]/g, '') ? '' : ' ' + (L[mk.i + 1] || '').slice(0, 25));
        const pm = EPTS_RE.exec(head), title = mk.label + (pm ? ` (${pm[1].replace(/\s/g, '')} điểm)` : '') + '.';
        let h = 0; for (const ch of plain.replace(/\s+/g, '')) h = (h * 31 + ch.charCodeAt(0)) | 0;
        q = {t: 'essay', lv: 3, q: esc(title), sol: solBad ? '' : esc(solSay), sig: (h >>> 0).toString(36), _full: esc(plain.trim()).replace(/\n/g, '<br>')};
        if (solBad) q.solBad = true;
        const pts = pm && ptsNum(pm[1]); if (pts) q.pts = pts;
        const rows = [], solRows = [];
        for (let x = mk.i; x < stemEnd; x++) rows.push({i: x, s: x === mk.i ? L[x].replace(EMARK_RE, ' ').replace(EPTS_RE, ' ').replace(/^[\s.:]+/, '') : L[x]});
        const partRows = essayParts(rows, mk.num);
        if (sr) for (let x = sr[0]; x < sr[1]; x++) solRows.push({i: x, s: sorted(x).replace(EMARK_RE, ' ').replace(EPTS_RE, ' ').replace(/^[\s.:]+/, ''), stack: stacked(x)});
        const found = essayLabels(solRows, mk.num, false);
        const textOf = (rs, a, b) => rs.filter(r => r.i >= a.i && (!b || r.i <= b.i)).map(r => r.s.slice(r.i === a.i ? a.at : 0, b && r.i === b.i ? b.at : undefined)).join(' ');
        const asks = t => !/chứng\s*minh|(?:^|\s)(?<!hình\s)vẽ\s|rút\s*gọn(?!.*(?:tính|tìm))|phân\s*tích|lập\s*bảng|hình\s*gì|vì\s*sao/i.test(t);
        const valueAt = k => {   // đoạn lời giải của ý k: lấy lần xuất hiện cuối (các lần trước là đề in lại)
          let j = -1; found.forEach((f, n) => { if (f.k === k) j = n; });
          if (j < 0) return '';
          const a = found[j], b = found[j + 1];
          return essayAnswer(solRows.filter(r => r.i >= a.i && (!b || r.i < b.i || (r.i === b.i && b.at > 2))).map(r => ({...r, s: r.s.slice(r.i === a.i ? a.at : 0, b && r.i === b.i ? b.at : undefined)})));
        };
        if (partRows.length) q.parts = partRows.map(p => {
          const ask = textOf(rows, p, p.next), v = sr && asks(ask) ? valueAt(p.k) : '';
          return v && v.length <= 60 ? {k: p.k.slice(0, 12), ans: v} : {k: p.k.slice(0, 12)};
        });
        else if (sr && asks(plain) && /(?:^|\s)(?:Tính|Tìm|bao\s*nhiêu)/i.test(plain) && solRows.filter(r => /(?:^|\s)Vậy\s/.test(r.s)).length === 1) { const v = essayAnswer(solRows); if (v) q.parts = [{k: '', ans: v}]; }
        if (q.parts && q.parts.some(p => p.ans)) q.aiAns = {c: 'low', n: 'Đáp số gợi ý từ lời giải — cần giáo viên kiểm tra'};
      }
      Object.assign(q, where, {_ex: true});
      if (!hasLines) { delete q._rs; delete q._ss; if (q._full) { q.q = q._full; delete q._full; } }
      let num = mk.num; while (nums.has((q.t === 'essay' ? 'e' : 'o') + num)) num++; nums.add((q.t === 'essay' ? 'e' : 'o') + num);
      q.num = num;
      list.push({q, mk});
    });
    essayPoints(list, L);
    list.forEach(({q}) => { if (exams.length > 1) q._seg = xi; out.push({id: 'b' + Date.now().toString(36) + (BID++), src, ...q}); });
  });
  const stats = {total: out.length, noAns: out.filter(q => !hasAns(q)).length};
  ORD.forEach(t => { stats[t] = out.filter(q => q.t === t).length; });
  return {questions: out, stats, segs: segs.length > 1 ? segs : [], topics: [], essayExam: true};
}
// Thang điểm: câu trắc nghiệm = điểm phần / số câu của phần (hoặc “mỗi câu đúng ghi 0,5 điểm”); câu tự luận theo “(x điểm)”. Chỉ đặt pts khi CẢ đề xác định được.
function essayPoints(list, L) {
  const groups = new Map();
  list.forEach(x => { if (x.q.t !== 'essay' || (x.mk.word === 'câu' && x.mk.sec && x.mk.sec.type === 'tn')) { const k = x.mk.sec; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); } });
  groups.forEach((xs, sec) => {
    xs.forEach(x => { if (!x.q.pts) { const p = ptsOf(L[x.mk.i]); if (p) x.q.pts = p; } });
    const rest = xs.filter(x => !x.q.pts); if (!rest.length || !sec) return;
    const intro = L.slice(sec.i, Math.max(sec.i + 1, xs[0].mk.i)).join(' ');
    const each = /[Mm]ỗi\s[^.]{0,70}?(?:ghi|được|chấm)\s*(\d(?:[.,]\d+)?)\s*(?:điểm|đ(?![\p{L}]))/u.exec(intro);
    if (each) { rest.forEach(x => { x.q.pts = ptsNum(each[1]); }); return; }
    const total = sec.pts || ptsOf(intro), left = total ? total - xs.reduce((n, x) => n + (x.q.pts || 0), 0) : 0;
    if (left > 0) rest.forEach(x => { x.q.pts = Math.round(left / rest.length * 10000) / 10000; });
  });
  if (!list.every(x => x.q.pts)) list.forEach(x => { delete x.q.pts; });
}

// File gồm NHIỀU ĐỀ, mỗi đề đi kèm đáp án / lời giải riêng ngay sau đề: “Đề số 1 … PHẦN ĐÁP ÁN … PHẦN LỜI GIẢI … Đề số 2 …”.
// Tách theo các dòng “Đề số n” rồi đọc từng đề với đáp án riêng của nó (số câu quay lại 1 ở mỗi đề); vị trí dòng giữ nguyên toàn file để cắt ảnh đúng.
function parseQuestionBank(raw, src, hasLines, objs) {
  let text = String(raw || '').replace(/\r/g, '').replace(/ /g, ' ').replace(/[ \t]+/g, ' ');
  text = text.replace(/^[ \t]*[Ll¤✎✍]\s+(?=(?:Câu|Bài)\s*\d{1,3}\s*[:.)])/gm, '');
  if (PARSE_TYPE === 'essay' || PARSE_TYPE === 'mixed' || (PARSE_TYPE === 'auto' && !PARSE_TOPICS && looksEssayExam(text.split(MATHMARK).join('')))) {
    const r = parseEssayExams(text, src, hasLines, objs, PARSE_TYPE === 'essay');
    if (r && r.questions.length) return r;
  }
  const heads = [...text.matchAll(/^[ \t]*(?:ĐỀ|Đề)\s*(?:THI\s*|thi\s*)?(?:SỐ|số)\s*(\d{1,3})[ \t]*$/gm)];
  if (heads.length >= 2) {
    const chunks = heads.map((h, i) => ({start: h.index, end: i + 1 < heads.length ? heads[i + 1].index : text.length, no: +h[1]}));
    const withKey = chunks.filter(c => { const t = text.slice(c.start, c.end); return (t.match(CAU_RE) || []).length >= 3 && splitKeySection(t).key.trim(); });
    if (withKey.length >= 2 && withKey.length >= chunks.length * 0.8) {
      const lines = hasLines ? text.split('\n') : null, out = [], segs = [];
      chunks.forEach((c, k) => {
        const t = text.slice(c.start, c.end), base = (text.slice(0, c.start).match(/\n/g) || []).length;
        segs.push({start: c.start, label: c.no});
        const r = parseQuestionBankOne(t, src, hasLines, {base, lines});
        r.questions.forEach(q => { q._seg = k; out.push(q); });
      });
      const stats = {total: out.length, noAns: out.filter(q => !hasAns(q)).length};
      ORD.forEach(t => { stats[t] = out.filter(q => q.t === t).length; });
      return {questions: out, stats, segs, topics: []};
    }
  }
  return parseQuestionBankOne(raw, src, hasLines);
}
function parseQuestionBankOne(raw, src, hasLines, ctx) {
  let text = String(raw || '').replace(/\r/g, '').replace(/ /g, ' ').replace(/[ \t]+/g, ' ');
  text = text.replace(/^[ 	]*[Ll¤✎✍]\s+(?=(?:Câu|Bài)\s*\d{1,3}\s*[:.)])/gm, '');   // biểu tượng cây bút ở đầu mỗi câu (“✎ Câu 1.”) đọc ra thành chữ “L”
  if (PARSE_TOPICS) text = dropRepeatedLines(text);   // đầu / chân trang lặp lại ở mọi trang
  // vị trí dòng (để cắt ảnh từ PDF): lineOf(off) = số dòng đứng trước vị trí off
  const nl = []; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) nl.push(i);
  const base = ctx ? ctx.base : 0;   // đề nằm trong một file nhiều đề: số dòng đứng trước đề này
  const lineOf = off => { let lo = 0, hi = nl.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (nl[mid] < off) lo = mid + 1; else hi = mid; } return lo + base; };
  const textLines = hasLines ? (ctx ? ctx.lines : text.split('\n')) : null;
  const {body, key} = splitKeySection(text);
  const segs = PARSE_MULTI ? findExamSegments(body) : [];   // nhiều đề trong một file (chỉ xét phần đề, không xét phần lời giải / bảng đáp án ở cuối)
  const segOf = off => { let k = -1; segs.forEach((g, i) => { if (g.start <= off) k = i; }); return k; };
  const tsegs = PARSE_TOPICS ? findTopicSegments(text) : [];   // nhiều chuyên đề trong một file
  const topicAt = off => { let t = ''; tsegs.forEach(g => { if (g.start <= off) t = g.title; }); return t; };
  const secs = [];
  for (const m of body.matchAll(new RegExp(PHAN_RE + '[^\\n]*(?:\\n(?![ \\t]*(?:Câu|Bài|Question)\\s*\\d)[^\\n]*)?', 'gim'))) {
    const hit = SEC_HINT.find(h => h[0].test(m[0]));
    secs.push({i: m.index, t: hit ? hit[1] : ''});
  }
  let marks = [...body.matchAll(/(?:^|\n)[ \t]*(?:Câu|Bài|Question)\s*(\d{1,3})\s*[:.)]/gi)];
  if (!marks.length) marks = [...body.matchAll(/(?:^|\n)[ \t]*(\d{1,3})\s*[.)]\s+(?=\S)/g)];
  // Đầu file (trước tiêu đề “PHẦN I”) còn sót phần cuối lời giải của đề trước (“Câu 22: 4 / Lời giải: …” do cắt trang): không phải câu hỏi của đề này
  if (secs.length) marks = marks.filter(m => m.index >= secs[0].i || !/Lời\s*giải/i.test(body.slice(m.index, secs[0].i)));

  // Bảng đáp án cuối đề (TN · Đ/S · TLN) là đáp án chuẩn: ưu tiên hơn đáp án suy ra từ phần lời giải. Mỗi loại chỉ dùng khi có đúng một bảng.
  const allKey = parseKey(key), byRun = new Map(), byNum = new Map(), tbl = {mcq: new Map(), tf: new Map(), short: new Map()}, tblOk = {};
  ['mcq', 'tf', 'short'].forEach(k => { const es = allKey.filter(e => e.tbl === k); tblOk[k] = es.length && new Set(es.map(e => e.run)).size === 1; if (tblOk[k]) es.forEach(e => tbl[k].set(e.n, e.a)); });
  // dòng “1.A 2.B …” xuất hiện ở nhiều phần (nhiều đề trong một phần đáp án) thì không phải một bảng duy nhất: dùng như các mục đáp án thường
  const keyEntries = allKey.filter(e => !e.tbl || (e.inl && !tblOk[e.tbl]));
  { let rr = 0, pp = 0; keyEntries.forEach((e, i) => { if (i && e.n <= pp) rr++; e.run = rr; pp = e.n; }); }   // đánh số lại phần (run) khi bỏ các bảng đáp án ra
  keyEntries.forEach(e => { byRun.set(e.run + ':' + e.n, e); if (!byNum.has(e.n)) byNum.set(e.n, e); });
  const kRuns = keyEntries.length ? keyEntries[keyEntries.length - 1].run + 1 : 0;
  let r0 = -1, p0 = Infinity; marks.forEach(m => { const n = +m[1]; if (n <= p0) r0++; p0 = n; });
  const useRun = kRuns === r0 + 1;
  // Khoảng dòng của lời giải chi tiết (để cắt ảnh lời giải, giữ nguyên công thức / hình vẽ)
  const endLine = (a, b) => b > a ? lineOf(b - 1) + 1 : lineOf(a) + 1;   // dòng kết thúc (không gồm) của đoạn [a,b)
  const solRun = new Map(), solNum = new Map(), solTxtRun = new Map(), solTxtNum = new Map(), optRun = new Map(), optNum = new Map(); let sRuns = 0;
  if (hasLines && key) {   // mục "Câu N." trong phần đáp án / hướng dẫn giải cuối đề (hoặc file đáp án riêng)
    const keyOff = text.length - key.length, km = [...key.matchAll(/(?:^|\n)[ \t]*(?:Câu|Bài|Question)\s*(\d{1,3})\s*[:.)]/gi)];
    let kr = -1, kp = Infinity;
    km.forEach((m, i) => {
      const n = +m[1]; if (n <= kp) kr++; kp = n;
      const st = m.index + (key[m.index] === '\n' ? 1 : 0);
      let en = i + 1 < km.length ? km[i + 1].index : key.length;
      const ph = key.slice(st, en).search(/\n[ \t]*PH[ẦÀẪẲẢẤA]N\s+/); if (ph >= 0) en = st + ph;
      // phần đáp án in lại cả câu hỏi: ảnh lời giải chỉ lấy từ dòng “Lời giải” trở xuống; câu chỉ in lại đề (không có “Lời giải”) thì không có ảnh lời giải
      const bt = key.slice(st, en), lm = SOLMARK_RE.exec(bt);
      let from = keyOff + st;
      if (lm) {
        from = keyOff + st + lm.index + 1;
        const orng = [lineOf(keyOff + st), lineOf(from)];   // đề in lại + các phương án (phương án đúng được gạch chân)
        optRun.set(kr + ':' + n, orng); if (!optNum.has(n)) optNum.set(n, orng);
        const tx = bt.slice(lm.index + lm[0].length), o = {text: cleanSol(tx.split(MATHMARK).join('')), bad: tx.split(MATHMARK).length > 3};   // lời giải chữ (đọc được cả khi không nhận ra đáp án trong đoạn này)
        solTxtRun.set(kr + ':' + n, o); if (!solTxtNum.has(n)) solTxtNum.set(n, o);
      } else if (RESTATED_RE.test(bt)) return;
      else {
        // không thấy dòng “Lời giải” (nhãn đỏ bị mất khi đọc chữ) nhưng câu đúng/sai được in lại a) b) c) d) rồi lời giải cũng bắt đầu bằng a) b) c) d) → lời giải bắt đầu ở “a)” thứ hai
        const as = [...bt.matchAll(/\n[ \t]*a\)/g)];
        if (as.length >= 2) {
          from = keyOff + st + as[1].index + 1;
          const tx = bt.slice(as[1].index + 1), o = {text: cleanSol(tx.split(MATHMARK).join('')), bad: tx.split(MATHMARK).length > 3};
          solTxtRun.set(kr + ':' + n, o); if (!solTxtNum.has(n)) solTxtNum.set(n, o);
        }
      }
      const rg = [lineOf(from), endLine(from, keyOff + en)];
      solRun.set(kr + ':' + n, rg); if (!solNum.has(n)) solNum.set(n, rg);
    });
    sRuns = kr + 1;
  }
  const useSolRun = sRuns === r0 + 1;
  // Đề đánh số lại từ 1 ở mỗi phần (Phần II: Câu 1–4, Phần III: Câu 1–6) trong khi đáp án / lời giải đánh số liên tục (13–16, 17–22):
  // đổi số câu của đề sang số trong phần đáp án theo THỨ TỰ trong phần (chỉ khi tổng số câu các phần khớp số mục của phần đáp án) — dùng cho cả đáp án, lời giải chữ và ảnh lời giải.
  const kNums = [...new Set([...allKey.map(e => e.n), ...solNum.keys()])].sort((a, b) => a - b);
  let remap = null;
  {
    const secAt = i => { let s = ''; for (const x of secs) { if (x.i < i) s = x.t; else break; } return s; };
    const pn = {mcq: new Set(), tf: new Set(), short: new Set()};
    marks.forEach(mk => { const s = secAt(mk.index); if (pn[s]) pn[s].add(+mk[1]); });
    const order = ['mcq', 'tf', 'short'].filter(k => pn[k].size);
    if (order.length > 1 && kNums.length) {
      let off = 0, need = false; const mp = {};
      order.forEach(k => {
        const nums = [...pn[k]].sort((a, b) => a - b), sl = kNums.slice(off, off + nums.length); off += nums.length;
        mp[k] = new Map(nums.map((n, i) => [n, sl[i]]));
        if (nums.some((n, i) => sl[i] !== n)) need = true;
      });
      if (need && off === kNums.length) remap = mp;
    }
  }

  const out = [], seen = new Set(); let prev = Infinity, run = -1, seenStruct = false;
  marks.forEach((mk, bi) => {
    const n = +mk[1]; if (n <= prev) run++; prev = n;
    let blk = body.slice(mk.index, bi + 1 < marks.length ? marks[bi + 1].index : undefined);
    const hp = blk.search(new RegExp('\\n' + PHAN_RE.slice(1), 'i')); if (hp >= 0) blk = blk.slice(0, hp);
    blk = blk.split(/\n[ \t\-–—._]*H[ẾếEe][Tt][ \t\-–—._!]*(?:\n|$)/)[0];
    blk = blk.replace(/(?:\n[ \t]*[“"']?Trang\s*\d+\s*[\/⁄]\s*\d+[^\n]{0,40})+\s*$/, '');   // chân trang “Trang 2/4 - Mã đề 1205” ở cuối câu: không cắt vào ảnh
    const hd = blk.search(/\n[ \t]*(?:Dạng\s*\d+\b|Chuyên\s*đề\s*\d+\b|CHỦ\s*ĐỀ\b|[A-D]\.\s+(?:Bài\s*tập|Lý\s*thuyết|Trắc\s*nghiệm|Tự\s*luận)|[IVX]+\.\s+[A-ZÀ-Ỵ]{3,})/);
    if (hd > 0) blk = blk.slice(0, hd);
    let sec = ''; for (const s of secs) { if (s.i < mk.index) sec = s.t; else break; }
    const kn = remap && remap[sec] && remap[sec].has(n) ? remap[sec].get(n) : n;   // số câu trong phần đáp án
    const ke = useRun && !remap ? byRun.get(run + ':' + n) : byNum.get(kn);
    // khoảng dòng [a,b) của câu hỏi (không gồm phần "Đáp án/Lời giải" ghi ngay sau câu)
    let ra = 0, rb = 0, ss = null;
    if (hasLines) {
      const startOff = mk.index + (body[mk.index] === '\n' ? 1 : 0), tt = TAIL_RE.exec(blk);
      ra = lineOf(startOff);
      if (tt) {
        rb = lineOf(mk.index + tt.index + (blk[tt.index] === '\n' ? 1 : 0));
        const se = endLine(startOff, mk.index + blk.length);   // lời giải viết ngay sau câu hỏi
        if (se > rb) ss = [[rb, se]];
      } else { const eo = mk.index + blk.length; rb = eo >= text.length ? nl.length + 1 + base : (body[eo] === '\n' ? lineOf(eo) + 1 : lineOf(eo)); }
      if (!ss) { const kg = useSolRun && !remap ? solRun.get(run + ':' + n) : solNum.get(kn); if (kg) ss = [kg]; }
    }
    const mathy = blk.includes(MATHMARK), tt0 = TAIL_RE.exec(blk);
    const solMathy = !!tt0 && blk.slice(tt0.index).split(MATHMARK).length > 3;   // lời giải ngay sau câu chứa công thức (font ký hiệu)
    blk = blk.split(MATHMARK).join('');
    // không có tiêu đề chữ: "Bài N." → tự luận; "Câu N." không phương án đứng sau câu trắc nghiệm/đúng-sai → trả lời ngắn
    const infer = /^\s*Bài/i.test(mk[0]) ? 'essay' : (seenStruct ? 'short' : '');
    const parsed = parseBlock(blk, sec, ke, infer);
    const stx = useSolRun && !remap ? solTxtRun.get(run + ':' + n) : solTxtNum.get(kn);
    if (stx && stx.text) parsed.forEach(q => { if (!q.sol) { q.sol = stx.text; if (stx.bad) q.solBad = true; } });
    parsed.forEach(q => {
      // chỉ áp bảng đáp án đúng loại với phần chứa câu (câu số 3 của phần Đ/S không được nhận đáp án câu 3 của phần trắc nghiệm)
      if (q.t === 'mcq' && (!sec || sec === 'mcq') && tbl.mcq.has(kn) && tbl.mcq.get(kn).l) q.ans = 'ABCD'.indexOf(tbl.mcq.get(kn).l);
      else if (isTfg(q) && (!sec || sec === 'tf') && tbl.tf.has(kn)) { const g = tbl.tf.get(kn).tfg; q.ans = ['a', 'b', 'c', 'd'].map(c => g[c] ? 0 : 1); }
      else if (q.t === 'short' && (!sec || sec === 'short') && tbl.short.has(kn) && tbl.short.get(kn).val != null) q.ans = tbl.short.get(kn).val;
    });
    parsed.forEach(q => { q._sec = sec; });   // phần chứa câu (dùng khi ghép bảng đáp án theo thứ tự)
    if (parsed.some(q => q.t === 'mcq' || isTfg(q))) seenStruct = true;
    // nhóm đúng/sai a) b) c) d): tìm dòng bắt đầu từng ý để mỗi ý có ảnh riêng (kèm phần dẫn)
    let aLines = null;
    if (hasLines && parsed.length === 4 && parsed.every(q => q.grp !== undefined)) {
      const found = []; let from = ra;
      for (const L of 'abcd') {
        let i = from; while (i < rb && !new RegExp('^[ \\t\\u2063]*' + L + '[ \\t\\u2063]*\\)').test(textLines[i] || '')) i++;
        if (i >= rb) { found.length = 0; break; } found.push(i); from = i + 1;
      }
      if (found.length === 4 && found[0] > ra) aLines = found;
    }
    parsed.forEach(q => {
      if (!q.q) return;
      if (mathy) q.warn = true;
      if (hasLines) q._rs = aLines ? [[ra, aLines[0]], [aLines[q.grp], q.grp < 3 ? aLines[q.grp + 1] : rb]] : [[ra, rb]];
      if (q.t === 'mcq') { const og = useSolRun && !remap ? optRun.get(run + ':' + n) : optNum.get(kn); if (og) q._os = og; }   // vùng phương án trong phần lời giải (dò phương án gạch chân)
      if (ss && String(q.sol || '').replace(/<[^>]*>|&nbsp;|\s/g, '').length) q._ss = ss;   // chỉ cắt khi đoạn đó thực sự có lời giải
      if (q.sol && (solMathy || (ke && ke.a && ke.a.solBad) || solGarbled(q))) q.solBad = true;
      delete q.grp;
      q.num = n;   // số câu in trong đề (“Câu 61.”): để nhập nhanh đáp án theo đúng số câu thay vì thứ tự trong danh sách
      if (segs.length) q._seg = segOf(mk.index);
      if (tsegs.length) { const tp = topicAt(mk.index); if (tp) q._tp = tp; }
      const k = bankKey({...q, src}) + (segs.length ? '|s' + q._seg : ''); if (seen.has(k)) return; seen.add(k);
      out.push({id: 'b' + Date.now().toString(36) + (BID++), src, ...q});
    });
  });
  // Bảng đáp án đánh số liên tục (Phần II: Câu 13–16, Phần III: Câu 17–22) nhưng đề đánh số lại từ 1 trong mỗi phần: ghép theo thứ tự trong phần (hạng của số câu) với số câu trong bảng.
  // Chỉ ghép khi số câu của phần bằng số mục trong bảng (không thì để trống, tránh gán nhầm).
  ['mcq', 'tf', 'short'].forEach(k => {
    const K = [...tbl[k].keys()].sort((a, b) => a - b); if (!K.length) return;
    const Q = out.filter(q => (k === 'tf' ? isTfg(q) : q.t === k) && q.num != null && (!q._sec || q._sec === k));
    const nums = [...new Set(Q.map(q => q.num))].sort((a, b) => a - b);
    if (!Q.length || nums.length !== K.length) return;
    Q.forEach(q => {
      if (hasAns(q)) return;
      const a = tbl[k].get(K[nums.indexOf(q.num)]); if (!a) return;
      if (k === 'mcq' && a.l) q.ans = 'ABCD'.indexOf(a.l);
      else if (k === 'tf' && a.tfg) q.ans = ['a', 'b', 'c', 'd'].map(c => a.tfg[c] ? 0 : 1);
      else if (k === 'short' && a.val != null) q.ans = a.val;
    });
  });
  const mck = parseMultiCodeKey(key);
  if (mck) {
    const codeOf = k => k >= 0 && segs[k] ? segs[k].code : codeBefore(body);
    out.forEach(q => {
      const kind = isTfg(q) ? 'tf' : q.t, c = codeOf(segs.length ? q._seg : -1), col = c && mck.get(c);
      if (!['mcq', 'tf', 'short'].includes(kind) || q._sec && q._sec !== kind) return;
      if (!col) { if (segs.length) q.ans = kind === 'tf' ? [null, null, null, null] : null; return; }   // không rõ mã đề: bỏ đáp án (tránh lấy nhầm cột)
      const v = col[kind].get(q.num); if (v != null && v !== -1) q.ans = v;
    });
  }
  out.forEach(q => { delete q._sec; });
  const stats = {total: out.length, noAns: out.filter(q => !hasAns(q)).length};
  ORD.forEach(t => { stats[t] = out.filter(q => q.t === t).length; });
  return {questions: out, stats, segs, topics: tsegs};
}

// Thêm câu mới vào ngân hàng; câu trùng câu đã có thì bỏ qua, nhưng nếu lần import này đọc được lời giải tốt hơn
// (có ảnh lời giải, hoặc chữ không bị vỡ) thì bổ sung lời giải vào câu cũ → import lại file cũ để lấy ảnh lời giải.
let SOL_MERGED = 0;
function addToBank(list) {
  S.bank = S.bank || [];
  const idx = new Map(); let n = 0; SOL_MERGED = 0;
  S.bank.forEach(q => { idx.set(bankKey(q), q); if (q.num == null && !idx.has(bankKeyLegacy(q))) idx.set(bankKeyLegacy(q), q); });
  list.forEach(q => {
    delete q._os;
    const k = bankKey(q), old = idx.get(k) || (q.num != null ? idx.get(bankKeyLegacy(q)) : undefined);
    if (!old) { idx.set(k, q); S.bank.push(q); n++; return; }
    let got = false;
    if (q.solImg && !old.solImg) { old.solImg = q.solImg; delete q.solImg; got = true; }   // chuyển ảnh sang câu cũ (ảnh câu trùng bị xóa sau đó)
    if (q.sol && (!old.sol || (solGarbled(old) && !solGarbled(q)) || got)) {
      old.sol = q.sol; if (q.solBad) old.solBad = true; else delete old.solBad; got = true;
    }
    if (got) SOL_MERGED++;
  });
  save(); return n;
}

/* ---- Đề mẫu có sẵn: import bằng một nút, đã phân dạng và có đáp án (xem sample_exam.js) ---- */
function importSample(onChange) {
  const ex = (window.LB_SAMPLES && window.LB_SAMPLES.EXAMS) || [];
  if (!ex.length) return toast('Không tải được dữ liệu đề mẫu');
  const cnt = (e, t) => e.questions.filter(q => q.t === t).length;
  const m = modal(`<h2>📥 Import đề mẫu</h2><p style="font-size:12px;color:#667085;margin:0 0 10px">Đề đã được phân dạng sẵn (trắc nghiệm, đúng/sai, trả lời ngắn) và có đáp án. Câu trùng với câu đã có trong ngân hàng sẽ được bỏ qua.</p>
    ${ex.map((e, i) => `<div class="card" style="box-shadow:none;border:1px solid #e2e8f0;margin-bottom:8px"><b>${esc(e.title)}</b><div style="font-size:11px;color:#475467;margin:4px 0 8px">${e.questions.length} câu: ${cnt(e, 'mcq')} trắc nghiệm · ${cnt(e, 'tf')} đúng/sai · ${cnt(e, 'short')} trả lời ngắn · nhãn ${esc(e.subject)} · Khối ${esc(e.grade)}</div><button class="btn btn-blue sm" data-i="${i}">Import vào ngân hàng</button></div>`).join('')}`);
  $$('[data-i]', m.b).forEach(btn => btn.onclick = () => {
    const e = ex[+btn.dataset.i];
    const sb = 'i' + Date.now().toString(36), sat = Math.floor(Date.now() / 1000);
    const list = e.questions.map(q => { const o = {...q, subject: e.subject, grade: e.grade, src: window.LB_SAMPLES.SRC, batch: sb, at: sat, q: esc(q.q)}; if (o.sol) o.sol = esc(o.sol); return o; });
    const n = addToBank(list); m.close();
    onChange && onChange();
    modal(`<h2>${n ? '✓ Đã import ' + n + ' câu' : 'Đề mẫu đã có trong ngân hàng'}</h2>${n && list.length - n ? `<p style="font-size:12px;color:#667085">${list.length - n} câu trùng được bỏ qua.</p>` : ''}
      <p style="font-size:13px">Bước tiếp theo — bạn muốn làm gì với đề này?</p>
      <div class="lb-row" style="flex-direction:column;align-items:stretch;gap:8px">
        <a class="btn btn-blue" href="manage.html#practice">🎯 Mở cho học sinh tự luyện tập ngay</a>
        <button class="btn btn-outline" id="sm-gen">✦ Tạo đề kiểm tra từ ngân hàng này để giao bài</button>
        <button class="btn btn-outline" id="sm-mg">🗂 Xem & sửa câu hỏi vừa import</button></div>`);
    $('#sm-gen').onclick = () => { $$('.lb-overlay').forEach(x => x.remove()); const c = $('#cfg-subject'); if (c) c.scrollIntoView({behavior: 'smooth'}); };
    $('#sm-mg').onclick = () => { $$('.lb-overlay').forEach(x => x.remove()); openBankManager(onChange, n ? {batch: sb} : undefined); };
  });
}

/* ---- Đọc PDF bằng pdf.js (tải từ cdnjs lần đầu, cần Internet) ---- */
const PDFJS_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';
const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Không tải được thư viện đọc PDF (cần Internet ở lần đầu)')); document.head.append(s); });
const PDFJS_LOCAL = '/vendor/pdfjs/';   // bản cài sẵn trên máy chủ → import PDF chạy được cả khi không có Internet
async function getPdfLib() {
  let base = PDFJS_LOCAL;
  if (!window.pdfjsLib) {
    try { await loadScript(PDFJS_LOCAL + 'pdf.min.js'); }
    catch (e) { base = PDFJS_BASE; await loadScript(PDFJS_BASE + 'pdf.min.js'); }
  } else if (window.pdfjsLib.GlobalWorkerOptions.workerSrc) base = null;
  const lib = window.pdfjsLib;
  if (!lib.GlobalWorkerOptions.workerSrc) {
    try {
      const code = await (await fetch(base + 'pdf.worker.min.js')).text();
      lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}));
    } catch (e) { lib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.js'; }
  }
  return lib;
}
// Phông Symbol của Word/MathType lưu ký hiệu toán ở vùng U+F0xx → đổi về ký tự Unicode đúng
const SYM_MAP = {0xA3:'≤',0xB3:'≥',0xB4:'×',0xB1:'±',0xB9:'≠',0xBB:'≈',0xA5:'∞',0xD6:'√',0xB7:'·',0xB0:'°',0xB8:'÷',0xAE:'→',0xAC:'←',0xDE:'⇒',0xDC:'⇐',0xDB:'⇔',0xCE:'∈',0xCF:'∉',0xCC:'⊂',0xC7:'∩',0xC8:'∪',0xC6:'∅',0xD0:'∠',0xA2:'′',0xD7:'⋅',0xB6:'∂',0xF2:'∫',0xB5:'∝',
  0x61:'α',0x62:'β',0x63:'χ',0x64:'δ',0x65:'ε',0x66:'φ',0x67:'γ',0x68:'η',0x69:'ι',0x6B:'κ',0x6C:'λ',0x6D:'μ',0x6E:'ν',0x6F:'ο',0x70:'π',0x71:'θ',0x72:'ρ',0x73:'σ',0x74:'τ',0x75:'υ',0x77:'ω',0x78:'ξ',0x79:'ψ',0x7A:'ζ',
  0x44:'Δ',0x46:'Φ',0x47:'Γ',0x4C:'Λ',0x50:'Π',0x51:'Θ',0x53:'Σ',0x57:'Ω',0x58:'Ξ',0x59:'Ψ',
  0xEC:'{',0xED:'',0xEE:'',0xFC:'}',0xFD:'',0xFE:'',0xE6:'',0xE7:'',0xE8:'',0xF6:'',0xF7:'',0xF8:''};
const MATHMARK = '⁣';
function fixPdfChars(str) {
  return str.replace(/[-]/g, ch => {
    const c = ch.charCodeAt(0) - 0xF000;
    const r = c in SYM_MAP ? SYM_MAP[c] : (c >= 0x20 && c < 0x7F ? String.fromCharCode(c) : '');
    return r + MATHMARK;
  }).replace(/�/g, '');
}
/* ---- Ảnh câu hỏi: lưu trên máy chủ (/api/img/<id>) ---- */
let EMBED = null;   // Map id → dataURL, chỉ dùng khi xuất .doc (Word không tải được ảnh cần đăng nhập)
const imgq = q => !!(q && q.img);
const imgSrc = id => (EMBED && EMBED.get(id)) || '/api/img/' + id;
const qBody = q => imgq(q) ? `<br><img class="q-img" src="${imgSrc(q.img)}" alt="Nội dung câu hỏi" style="max-width:100%;height:auto;margin:4px 0">` : q.q;
const optText = (q, o) => imgq(q) && q.t === 'mcq' ? '' : esc(o);
// Lời giải dạng chữ lấy từ lớp chữ của PDF: công thức (phân số, tích phân, π...) bị tách thành chuỗi ký hiệu rời
// ("2 2 33 3 020 0 1 ... π π π = = − =") → không đọc được. Nhận biết bằng dấu hiệu lúc import (solBad) hoặc
// các dấu vết chỉ có ở công thức bị tách (đã thử: không bắt nhầm lời giải viết tay có công thức).
function solGarbled(q) {
  if (!q || !q.sol) return false;
  if (q.solBad) return true;
  const s = String(q.sol);
  if (s.includes(MATHMARK)) return true;   // ký tự đánh dấu công thức còn sót trong chữ
  const txt = ' ' + s.replace(/<[^>]*>/g, ' ').replace(/&[a-z]+;/g, ' ').replace(/\s+/g, ' ') + ' ';
  // dấu hiệu chắc chắn (chữ viết tay không bao giờ có): ký hiệu lặp liền "= =", "π π"; dãy ≥ 6 con số rời; dãy ≥ 5 chữ cái rời
  if (/ ([=−π∫∑]) \1 /.test(txt) || / (?:\d+ ){5,}\d+ /.test(txt) || / (?:[A-Za-z] ){4,}[A-Za-z] /.test(txt)) return true;
  // dấu vết công thức bị tách: "( )" rỗng, biến dính dấu "=" rồi cách ("t= ", "dx= "), ∫ đứng trơ không có biểu thức, ký tự ký hiệu lạ
  const cnt = rx => (txt.match(rx) || []).length;
  return cnt(/\(\s+\)/g) + cnt(/[A-Za-z′][=<>≤≥] /g) + cnt(/∫ /g) + cnt(/[υρ]/g) >= 2;
}
// Lời giải: ưu tiên ảnh cắt từ file đề (giữ nguyên công thức, hình vẽ); không có ảnh thì dùng lời giải dạng chữ (trừ khi chữ bị vỡ công thức)
const solBody = q => q && q.solImg ? `<img class="q-img sol-img" src="${imgSrc(q.solImg)}" alt="Lời giải chi tiết" style="max-width:100%;height:auto;margin:4px 0;display:block">`
  : (q && q.sol && !solGarbled(q) ? q.sol : '');
const hasSol = q => !!(q && (q.solImg || (q.sol && !solGarbled(q))));
function dropImgs(list) { list.forEach(q => ['img', 'solImg'].forEach(k => { if (q[k]) LB.api.del('/api/img/' + q[k]).catch(() => {}); })); }
async function embedImages(qs) {
  const m = new Map();
  await Promise.all([...new Set(qs.flatMap(q => [q.img, q.solImg]).filter(Boolean))].map(async id => {
    try {
      const b = await (await fetch('/api/img/' + id, {credentials: 'same-origin'})).blob();
      m.set(id, await new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }));
    } catch (e) { /* giữ liên kết */ }
  }));
  return m;
}

/* ---- Đọc PDF: văn bản + toạ độ từng dòng (để cắt ảnh câu hỏi) ---- */
const LAB_RE = /^\s*(?:Câu|Bài|Question)\s*\d+\s*[:.)]/i;
const PAGENUM_RE = /^\s*(?:Trang|Page)?\s*\d{1,3}(?:\s*[\/\-–]\s*\d{1,3})?\s*[-–—]?\s*$/i;
// Một số PDF (xuất từ Word) lưu vài dòng của trang SAI THỨ TỰ trong luồng chữ: ví dụ “Câu 1”, “Câu 2” và các phương án của chúng nằm ở CUỐI trang dù hiển thị ở đầu trang.
// Phát hiện chỗ “nhảy ngược lên” bất thường (cùng một cột chữ) rồi chèn các dòng phía sau về đúng vị trí theo tọa độ dọc. Trang nhiều cột (nhảy sang cột phải) giữ nguyên.
function reorderStray(pl, W) {
  const L = pl;
  for (let k = 1; k < L.length; k++) {
    const a = L[k - 1], b = L[k];
    if (a.text.trim() === '' || b.text.trim() === '') continue;
    if (!(b.top - a.top > 60 && b.l < a.l + 80 && b.l < W * 0.4)) continue;
    const main = L.slice(0, k), tail = L.slice(k);
    // phần đuôi phải ngắn và cùng cột với phần chính (chân trang ở đầu luồng chữ, trang nhiều cột… thì bỏ qua, xét chỗ nhảy kế tiếp)
    if (tail.length > 24 || tail.some(t => t.l > W * 0.55 && t.text.trim().length > 20)) continue;
    tail.forEach(t => {
      if (t.text.trim() === '') { main.push(t); return; }
      let last = -1;   // vị trí dòng cuối cùng nằm CAO hơn (hoặc ngang) dòng cần chèn; đầu / chân trang nằm lẫn đầu luồng không ảnh hưởng
      main.forEach((m, i) => { if (m.text.trim() !== '' && m.top >= t.top - 3) last = i; });
      let j = last + 1;
      // cùng một hàng: dòng bên trái đứng trước; các mảnh công thức ngắn (tử / mẫu, ngoặc hệ phương trình…) ở bên phải và quanh hàng đó cũng thuộc về câu này → chèn trước chúng để ảnh cắt đủ công thức
      while (j > 0) { const m = main[j - 1], tl = m.text.trim().length, dy = Math.abs(m.top - t.top); if (!((tl > 0 && dy <= 3 && m.l > t.l + 2) || (tl <= 6 && dy <= 28 && m.l > t.l + 100))) break; j--; }
      main.splice(j, 0, t);
    });
    return main;
  }
  return pl;
}
async function extractPdfText(file, onProgress, ocr, pdfOverride) {
  const lib = await getPdfLib();
  const pdf = pdfOverride || await lib.getDocument({data: new Uint8Array(await file.arrayBuffer())}).promise;
  const lines = [], pages = {}, pdata = []; let ocrPages = 0;
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p), vp1 = page.getViewport({scale: 1}), H = vp1.height;
    const tc = await page.getTextContent();
    const pl = []; let cur = null;
    const flush = () => {
      if (!cur) return;
      const plain = cur.text.split(MATHMARK).join(''), m = LAB_RE.exec(plain);
      if (m) {   // vị trí x kết thúc nhãn "Câu N." để che đi khi cắt ảnh (đề sẽ đánh số lại)
        let idx = 0, c = 0; for (; idx < cur.text.length && c < m[0].length; idx++) if (cur.text[idx] !== MATHMARK) c++;
        const it = cur.items.find(i => idx - 1 >= i.a && idx - 1 < i.b);
        if (it) cur.lab = it.x + it.w * ((idx - it.a) / Math.max(1, it.b - it.a));
      }
      if (/[A-D]\./.test(plain)) {   // vị trí các chữ cái phương án: dùng dò phương án được gạch chân trong phần lời giải
        const opt = [];
        for (const mm of cur.text.matchAll(/(?:^|[\s\u2063])([A-D])\.(?=[\s\u2063]|$)/g)) {
          const idx = mm.index + mm[0].indexOf(mm[1]), it = cur.items.find(i => idx >= i.a && idx < i.b);
          if (it) { const cw = it.w / Math.max(1, it.b - it.a), x0 = it.x + cw * (idx - it.a); opt.push({c: mm[1], x0, x1: x0 + cw * 1.2, y: it.y}); }
        }
        if (opt.length) cur.opt = opt;
      }
      pl.push(cur); cur = null;
    };
    for (const it of tc.items) {
      if (typeof it.str !== 'string') continue;
      const x = it.transform[4], y = it.transform[5], h = it.height || Math.abs(it.transform[3]) || 10;
      if (cur && Math.abs(y - cur.y) > Math.max(2, h * 0.6)) flush();
      if (it.str !== '') {
        if (!cur) cur = {p, y, text: '', top: -1e9, bot: 1e9, l: 1e9, r: -1e9, prevEnd: null, items: []};
        const s = fixPdfChars(it.str), w = it.width || 0;
        if (cur.prevEnd !== null && x - cur.prevEnd > 1.5 && !/\s$/.test(cur.text) && !/^\s/.test(s)) cur.text += ' ';
        const a = cur.text.length; cur.text += s; cur.prevEnd = x + w;
        cur.top = Math.max(cur.top, y + h * 0.95); cur.bot = Math.min(cur.bot, y - h * 0.3);
        cur.l = Math.min(cur.l, x); cur.r = Math.max(cur.r, x + w);
        cur.items.push({x, w, a, b: cur.text.length, y, s});
      }
      if (it.hasEOL) flush();
    }
    flush();
    { const re = reorderStray(pl, vp1.width); if (re !== pl) { pl.length = 0; pl.push(...re); } }
    // trang không có lớp chữ (ảnh scan): đọc bằng OCR rồi xử lý như trang có chữ
    if (ocr && pl.reduce((n, l) => n + l.text.replace(/\s/g, '').length, 0) < 30) { const o = await ocr(p, page, H); if (o && o.length) { pl.length = 0; pl.push(...o); ocrPages++; } }
    pdata.push({p, pl, H, W: vp1.width});
    onProgress && onProgress(p, pdf.numPages);
  }
  // Đầu / chân trang = dòng lặp lại trên nhiều trang (tên website, số điện thoại, tên trường, SỐ TRANG…). Số trang chỉ được coi là số trang khi
  // lặp lại ở cùng vị trí trên nhiều trang — một chữ số lẻ (mẫu số phân số, chỉ số) nằm gần đáy trang KHÔNG phải số trang.
  const zone = (l, H) => l.top > H * 0.88 || l.bot < H * 0.12;
  const keyOf = (l, H) => { const t = l.text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase(), up = l.top > H / 2; return t + '|' + (up ? 'T' : 'B') + (PAGENUM_RE.test(l.text.trim()) ? Math.round((up ? H - l.top : l.bot) / 6) : ''); };
  // Dòng chữ đầu/chân trang: đủ dài (≥ 10 chữ cái), không phải nhãn "Câu N." hay dòng phương án A./B. — tránh loại nhầm nội dung đề ở cuối trang
  const hfText = l => { const t = l.text.trim(); return t.length >= 4 && !PAGENUM_RE.test(t) && !LAB_RE.test(t) && !/^[A-Da-d][.)]/.test(t) && (t.match(/\p{L}/gu) || []).length >= 10; };
  // Lớp chữ ẩn: một số PDF chèn dưới MỌI trang cùng một khối chữ (vd. trang đề của file khác, không nhìn thấy nhưng vẫn nằm trong văn bản) → câu bị trùng,
  // lẫn đáp án. Khối chữ lặp y hệt cùng vị trí trên ≥ 3 trang (và ≥ 25% số trang) với ≥ 8 dòng mỗi trang thì bỏ cả khối.
  const okey = l => l.text.replace(/\s+/g, ' ').trim() + '|' + Math.round(l.top / 3) + '|' + Math.round(l.l / 4);
  const orep = new Map(), overlay = new Set(), minOv = Math.max(3, Math.ceil(pdata.length * 0.25));
  if (pdata.length >= 3) {
    pdata.forEach(({pl}) => new Set(pl.filter(l => l.text.trim().length >= 1).map(okey)).forEach(k => orep.set(k, (orep.get(k) || 0) + 1)));
    pdata.forEach(({pl}) => { const hit = pl.filter(l => l.text.trim().length >= 1 && orep.get(okey(l)) >= minOv); if (hit.length >= 8) hit.forEach(l => overlay.add(l)); });
  }
  const rep = new Map();   // không đếm dòng của lớp chữ ẩn: chữ số lẻ / dòng nội dung lặp ở sát mép trang không phải số trang hay đầu/chân trang
  pdata.forEach(({pl, H}) => new Set(pl.filter(l => !overlay.has(l) && zone(l, H) && (hfText(l) || PAGENUM_RE.test(l.text.trim()))).map(l => keyOf(l, H))).forEach(k => rep.set(k, (rep.get(k) || 0) + 1)));
  const many = pdata.length >= 4, minTxt = Math.max(3, Math.ceil(pdata.length * 0.04)), minNum = Math.max(3, Math.ceil(pdata.length * 0.1));
  pdata.forEach(({p, pl, H, W}) => {
    pl.forEach(l => {
      const t = l.text.trim(), n = zone(l, H) ? (rep.get(keyOf(l, H)) || 0) : 0;
      l.skip = overlay.has(l) ? true : PAGENUM_RE.test(t) ? (many ? n >= (/^(?:Trang|Page)/i.test(t) ? minTxt : minNum) && (/^(?:Trang|Page)/i.test(t) || l.top > H * 0.92 || l.bot < H * 0.08) : (l.top > H * 0.94 || l.bot < H * 0.06))   // số trang trần phải nằm sát mép (8%): chữ số lẻ (mẫu số phân số) ở cao hơn không phải số trang
        : many ? (hfText(l) && n >= minTxt)   // nhiều trang: chỉ coi là đầu/chân trang khi lặp lại (nội dung đề có thể bắt đầu sát mép trang)
        : t.length <= 40 && (l.top > H * 0.96 || l.bot < H * 0.04) && !LAB_RE.test(t) && !/^[A-Da-d][.)]/.test(t);   // file ngắn không so được các trang với nhau: chỉ bỏ dòng ngắn sát mép, nhưng KHÔNG bao giờ bỏ nhãn “Câu N.” hay dòng phương án
    });
    // đầu/chân trang thật = dòng bị bỏ có chữ (≥ 3 ký tự) nằm sát mép trang; các dòng của lớp chữ ẩn ở giữa trang hoặc ký tự lẻ không được tính (kẻo đẩy lề cắt vào giữa trang)
    // dòng của lớp chữ ẩn chỉ tính là đầu/chân trang khi là dòng chữ dài nằm sát mép (5% trên/dưới trang): nội dung ẩn lặp ở các vị trí khác không được làm lề cắt nhích vào nội dung thật
    const hf = l => l.skip && (!overlay.has(l) || ((l.top > H * 0.95 || l.bot < H * 0.05) && hfText(l)));
    const real = pl.filter(l => !l.skip), hdr = pl.filter(l => hf(l) && l.top > H / 2), ftr = pl.filter(l => hf(l) && l.bot <= H / 2);
    pages[p] = {h: H, l: real.length ? Math.min(...real.map(l => l.l)) : 0, r: real.length ? Math.max(...real.map(l => l.r)) : W,
      ct: hdr.length ? Math.min(...hdr.map(l => l.bot)) : H * 0.97, cb: ftr.length ? Math.max(...ftr.map(l => l.top)) : H * 0.03};
    pl.forEach(l => lines.push({p: l.p, top: l.top, bot: l.bot, l: l.l, r: l.r, lab: l.lab, opt: l.skip ? undefined : l.opt, skip: l.skip, ov: overlay.has(l), it: l.skip ? undefined : l.items, raw: l.skip ? l.text : undefined, text: l.skip ? '' : l.text}));
    lines.push(null);   // ngắt trang
  });
  return {text: lines.map(l => l ? l.text : '').join('\n'), lines, pages, pdf, ocrPages};
}

// Đổi khoảng dòng [a,b) thành các đoạn cắt theo trang (toạ độ PDF, y tính từ dưới lên)
function regionSegs(rs, ext, strict) {   // strict (đề tự luận): mảnh chữ lạc của câu trước không được kéo đường cắt lên
  const view = strict && columnView(ext) || ext, L = view.lines, out = [];
  rs.forEach(([a, b], ri) => {
    const has = i => L[i] && !L[i].skip && L[i].text.trim();   // dòng có chữ thật (bỏ dòng trống, đầu/chân trang)
    while (a < b && !has(a)) a++;
    let la = Math.min(b, L.length) - 1; while (la > a && !has(la)) la--;
    if (a >= b || !L[a] || !L[la]) return;
    let e = b; while (e < L.length && (!L[e] || L[e].skip)) e++;
    const end = e < L.length ? L[e] : null, first = L[a];
    // Đỉnh thật của cụm đầu câu tại dòng mốc i: các mảnh công thức (tử số phân số, dấu ngoặc nhọn của hệ) đứng ngay sau dòng nhãn trong văn bản
    // nhưng nằm cao hơn nó trên trang → nâng điểm mốc lên tới đỉnh các mảnh đó (dừng khi gặp phương án A./a) hoặc nhãn câu kế tiếp).
    const aTop = i => {
      const m = L[i]; let top = m.top;
      for (let k = i + 1; k < Math.min(L.length, i + 16); k++) {
        const o = L[k]; if (!o || o.p !== m.p) break;
        if (o.skip) continue;
        if (LAB_RE.test(o.text) || /^\s*[A-Da-d][.)]/.test(o.text)) break;
        if (strict) { let above = false; for (let j = i - 1; j >= 0 && j >= i - 6; j--) { const b = L[j]; if (b && !b.skip && b.p === m.p && b.text.trim().length > 4 && b.bot > m.top + 3 && o.bot >= b.bot - 1) above = true; } if (above) continue; }
        if (o.top > top && o.top - m.top < 30) top = o.top;
      }
      return top;
    };
    // đáy thấp nhất của các dòng ngay trước dòng mốc i (cùng trang): đường cắt phía trên i không được vượt lên quá đáy các dòng đó,
    // nếu không ảnh sẽ lẫn dòng cuối của câu trước khi hai câu dính sát nhau (không có khe trắng)
    const prevBot = i => { let lo = null; for (let k = i - 1, n = 0; k >= 0 && n < 8; k--) { const o = L[k]; if (!o) break; if (o.skip || !o.text.trim()) continue; if (o.p !== L[i].p) break; if (o.bot < L[i].top - 1) continue; /* nằm thấp hơn dòng mốc = mảnh chữ lạc thứ tự, không phải câu trước */ lo = lo == null ? o.bot : Math.min(lo, o.bot); n++; } return lo; };
    // Trong một số file (xuất từ Word), công thức / phương án của câu bị tách thành các khối chữ rời nằm CUỐI luồng văn bản, không đứng sau dòng "Câu N." của nó.
    // Vì vậy vùng cắt chỉ dựa vào VỊ TRÍ THẬT trên trang: từ dòng nhãn của câu này đến dòng nhãn của câu kế tiếp (ảnh vẽ lại đủ mọi thứ nằm giữa hai nhãn).
    const lastP = end && end.p >= first.p ? end.p : L[la].p;
    for (let p = first.p; p <= lastP; p++) {
      const pg = view.pages[p];
      if (!pg) continue;
      const ft = p === first.p ? aTop(a) : 0, et = end && end.p === p ? aTop(e) : 0;
      const t = p === first.p ? ft + 2.5 : pg.ct;
      const bt = et ? et + 0.5 : pg.cb;
      if (t - bt < 6) continue;
      const sg = {p, t, b: bt};
      if (p === first.p) { sg.tA = ft; const pb = prevBot(a); if (pb != null) sg.tMin = Math.min(pb, ft); }   // dòng mốc đầu đoạn (nhãn "Câu N." hoặc dòng a) b)): cắt ảnh sẽ đi lên từ đây tới dải trắng
      // đáy thấp nhất / đỉnh cao nhất của các dòng thuộc câu trên trang này: đường cắt không được cắt vào các dòng đó
      const topLim = p === first.p ? ft + 2 : pg.ct, botLim = et ? end.top - 4 : -1e9;   // chỉ các dòng nằm trong dải giữa hai nhãn; mảnh chữ lạc ở xa bị bỏ qua
      let lo = 1e9, hi = -1e9; for (let i = a; i <= la; i++) if (has(i) && L[i].p === p && L[i].top <= topLim && L[i].bot >= botLim) { lo = Math.min(lo, L[i].bot); hi = Math.max(hi, L[i].top); }
      if (lo < 1e9) { sg.minBot = lo; sg.maxTop = hi; }
      if (et) sg.bA = et;   // dòng mốc kết thúc đoạn (đầu câu kế tiếp) — cùng giá trị với tA của câu đó nên hai ảnh chung một đường cắt
      if (view !== ext) { sg.pg = pg; sg.p = pg.real; }
      if (ri === 0 && p === first.p && first.lab) sg.mask = {x1: first.lab + 1, t: first.top, b: first.bot};
      out.push(sg);
    }
  });
  return out;
}

// Đưa điểm cắt (hàng điểm ảnh y) về dải trắng ngang gần nhất để không cắt phải chữ / lẹm chữ câu bên cạnh
function snapRow(g, x0, x1, y, lim) {
  const W = 36, a = Math.max(0, Math.floor(y - W)), b = Math.min(lim, Math.ceil(y + W)), w = x1 - x0;
  if (b - a < 4 || w < 4) return y;
  const d = g.getImageData(x0, a, w, b - a).data, white = [];
  for (let r = 0; r < b - a; r++) {
    let ink = false;
    for (let c = 0, o = r * w * 4; c < w; c += 2, o += 8) if (d[o] < 235 || d[o + 1] < 235 || d[o + 2] < 235) { ink = true; break; }
    white.push(!ink);
  }
  const runs = []; let st = -1;
  white.forEach((wh, r) => { if (wh) { if (st < 0) st = r; } else if (st >= 0) { runs.push([st, r - 1]); st = -1; } });
  if (st >= 0) runs.push([st, white.length - 1]);
  let best = y, bd = 1e9;
  runs.filter(r => r[1] - r[0] >= 1).forEach(([s0, e0]) => {
    const A = a + s0, B = a + e0; let c, dist;
    if (y >= A && y <= B) { c = y; dist = 0; } else if (y < A) { c = Math.min(A + 2, B); dist = A - y; } else { c = Math.max(B - 2, A); dist = y - B; }
    if (dist < bd) { bd = dist; best = c; }
  });
  return best;
}

// Đường cắt giữa hai câu liền nhau: đi LÊN từ dòng mốc (nhãn "Câu N.") qua mọi nét mực nối liền — dấu ngoặc nhọn của hệ phương trình,
// tử số phân số, chỉ số trên đều cao hơn dòng nhãn — tới dải trắng đầu tiên. Câu trước (đáy) và câu sau (đỉnh) dùng chung đường này
// nên không câu nào bị mất đỉnh công thức và không lẫn công thức của câu kia. Không thấy dải trắng thì trả về y gần nguyên.
function edgeUp(g, x0, x1, y, lim) {
  const w = x1 - x0, CAP = 100, top = Math.max(0, Math.floor(y) - CAP), h = Math.min(lim, Math.ceil(y) + 2) - top;
  if (h < 6 || w < 8) return y;
  const d = g.getImageData(x0, top, w, h).data;
  const ink = r => { for (let c = 0, o = r * w * 4; c < w; c++, o += 4) if (d[o] < 235 || d[o + 1] < 235 || d[o + 2] < 235) return true; return false; };
  let r = Math.min(h - 1, Math.floor(y) - top - 1);
  while (r >= 1 && (ink(r) || ink(r - 1))) r--;   // đi lên khi còn mực (cần ≥ 2 hàng trắng liên tiếp mới coi là dải trắng)
  if (r < 1) return y - 2;
  let u = r; while (u > 0 && !ink(u - 1)) u--;   // mép trên của dải trắng
  return top + Math.max(u, r - 3);
}
// Vùng điểm ảnh cần cắt cho một đoạn (đoạn có dòng mốc thì dùng edgeUp, còn lại — đầu/cuối trang — dùng snapRow)
function segPixels(g0, pg, sg, SC, W, H) {
  const x0 = Math.max(0, Math.floor((pg.l - 6) * SC)), x1 = Math.min(W, Math.ceil((pg.r + 6) * SC));
  let y0 = Math.max(0, Math.floor((pg.h - sg.t) * SC)), y1 = Math.min(H, Math.ceil((pg.h - sg.b) * SC));
  if (x1 - x0 > 8) {
    y0 = Math.round(sg.tA != null ? edgeUp(g0, x0, x1, (pg.h - sg.tA) * SC, H) : snapRow(g0, x0, x1, y0, H));
    y1 = Math.round(sg.bA != null ? edgeUp(g0, x0, x1, (pg.h - sg.bA) * SC, H) : snapRow(g0, x0, x1, y1, H));
    // không cắt vào chính các dòng của câu: đáy ảnh phải thấp hơn đáy dòng cuối, đỉnh ảnh phải cao hơn đỉnh dòng đầu
    if (sg.minBot != null) y1 = Math.min(H, Math.max(y1, Math.ceil((pg.h - sg.minBot) * SC) + 1));
    if (sg.tMin != null) y0 = Math.max(y0, Math.min(y1 - 8, Math.floor((pg.h - sg.tMin) * SC)));   // đỉnh ảnh không vượt lên trên đáy dòng liền trước…
    if (sg.maxTop != null) y0 = Math.max(0, Math.min(y0, Math.floor((pg.h - sg.maxTop) * SC) - 1));   // …nhưng LUÔN giữ đủ các dòng của chính câu (ưu tiên hơn việc tránh vệt của câu trước)
  }
  return {x0, x1, y0, y1};
}

// Bỏ khoảng trắng thừa ở đáy ảnh cắt (câu / lời giải cuối cùng của file không có dòng kế tiếp nên vùng cắt kéo tới cuối trang);
// hình vẽ nằm dưới dòng chữ cuối vẫn được giữ vì có nét mực
function trimBottom(c) {
  const w = c.width, h = c.height; if (w < 4 || h < 24) return c;
  const d = c.getContext('2d').getImageData(0, 0, w, h).data;
  const dark = y => { let n = 0, t = 0; for (let x = 0, o = y * w * 4; x < w; x += 2, o += 8) { t++; if (d[o] < 225 || d[o + 1] < 225 || d[o + 2] < 225) n++; } return n / t; };
  const findLast = from => { for (let y = from; y >= 0; y--) if (dark(y) > 0) return y; return -1; };
  let last = findLast(h - 1);
  if (last >= 0 && dark(last) >= 0.85) {   // vạch kẻ ngang suốt bề rộng ở đáy (đường kẻ trang trí chân trang) tách khỏi nội dung bằng khoảng trắng → bỏ vạch, giữ nội dung
    let top = last, gap = 0;
    for (let y = last - 1; y >= 0 && last - y < 20; y--) { const f = dark(y); if (f >= 0.85) { top = y; gap = 0; } else if (f === 0 && gap < 3) gap++; else break; }
    let white = 0; for (let y = top - 1; y >= 0 && white < 4 && dark(y) === 0; y--) white++;
    if (white >= 4 && top > 8) last = findLast(top - 1);
  }
  const nh = Math.min(h, last + 10);
  if (last < 0 || nh >= h - 4) return c;
  const t = document.createElement('canvas'); t.width = w; t.height = nh;
  t.getContext('2d').drawImage(c, 0, 0); return t;
}
// Render từng trang PDF, cắt ảnh cho mỗi câu hỏi (q._rs → q.img) và lời giải chi tiết (q._ss → q.solImg), lưu lên máy chủ.
// Lời giải nằm trong file đáp án riêng (dòng ≥ kOff của văn bản đã ghép) được cắt từ kExt.
async function attachImages(ext, qs, onProg, kExt, kOff) {
  const SC = 2, jobs = [], parts = new Map();
  qs.forEach(q => {
    if (q._rs && ext) { const sg = regionSegs(q._rs, ext, q._ex); jobs.push({q, f: 'img', x: ext, segs: sg}); if (sg.length) q.page = sg[0].p; }
    if (q._ss) {
      const inK = kOff != null && q._ss[0][0] >= kOff, x = inK ? kExt : ext;   // file đáp án riêng là TXT → không có ảnh để cắt
      if (x) { const sg = regionSegs(inK ? q._ss.map(([a, b]) => [a - kOff, b - kOff]) : q._ss, x, q._ex); jobs.push({q, f: 'solImg', x, segs: sg}); if (sg.length) { q.solPage = sg[0].p; if (inK) q.solInKey = 1; } }
    }
    delete q._rs; delete q._ss; delete q._ex;
  });
  const srcs = [ext, kExt].filter((x, i, a) => x && a.indexOf(x) === i);
  const plan = srcs.map(x => {
    const byPage = new Map();
    jobs.forEach((j, ji) => { if (j.x === x) j.segs.forEach((sg, k) => { if (!byPage.has(sg.p)) byPage.set(sg.p, []); byPage.get(sg.p).push({ji, k}); }); });
    return {x, byPage};
  });
  const totalPages = plan.reduce((s, p) => s + p.byPage.size, 0); let donePages = 0;
  for (const {x, byPage} of plan) {
    for (const p of [...byPage.keys()].sort((a, b) => a - b)) {
      const page = await x.pdf.getPage(p), vp = page.getViewport({scale: SC}), pg = x.pages[p];
      const cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
      const g0 = cv.getContext('2d'); g0.fillStyle = '#fff'; g0.fillRect(0, 0, cv.width, cv.height);
      await page.render({canvasContext: g0, viewport: vp}).promise;
      byPage.get(p).forEach(({ji, k}) => {
        const sg = jobs[ji].segs[k];
        const {x0, x1, y0, y1} = segPixels(g0, sg.pg || pg, sg, SC, cv.width, cv.height);
        if (y1 - y0 < 8 || x1 - x0 < 8) return;
        const c2 = document.createElement('canvas'); c2.width = x1 - x0; c2.height = y1 - y0;
        const g = c2.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c2.width, c2.height);
        g.drawImage(cv, x0, y0, x1 - x0, y1 - y0, 0, 0, c2.width, c2.height);
        if (sg.mask) { g.fillStyle = '#fff'; g.fillRect(0, (pg.h - sg.mask.t) * SC - y0 - 2, sg.mask.x1 * SC - x0, (sg.mask.t - sg.mask.b) * SC + 4); }
        parts.set(ji + ':' + k, trimBottom(c2));
      });
      cv.width = cv.height = 0;
      onProg && onProg(++donePages, totalPages);
    }
  }
  let n = 0;
  for (let ji = 0; ji < jobs.length; ji++) {
    const j = jobs[ji], cs = j.segs.map((_, k) => parts.get(ji + ':' + k)).filter(Boolean);
    if (!cs.length) continue;
    const W = Math.max(...cs.map(c => c.width)), Ht = cs.reduce((s, c) => s + c.height, 0) + 4 * (cs.length - 1);
    const out = document.createElement('canvas'); out.width = W; out.height = Ht;
    const g = out.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, Ht);
    let y = 0; cs.forEach(c => { g.drawImage(c, 0, y); y += c.height + 4; });
    const url = out.toDataURL('image/jpeg', 0.78);
    j.q[j.f] = (await LB.api.post('/api/img', {data: url})).id;
    if (j.f === 'img') { delete j.q.warn; n++; }
  }
  return n;
}

// Lưu file gốc lên máy chủ (tối đa 20 MB); lỗi thì bỏ qua — câu hỏi vẫn được import, chỉ không có link file gốc
async function saveSource(f, log) {
  if (!f || f.size > 20 * 1048576) { if (f && log) log(`   ℹ File ${f.name} lớn hơn 20 MB nên không lưu bản gốc để đối chiếu.`); return null; }
  try {
    const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
    return (await LB.api.post('/api/bank/source', {file: {name: f.name, data}})).id;
  } catch (e) { if (log) log(`   ⚠ Không lưu được file gốc ${f.name} (${e.message}) — vẫn import câu hỏi bình thường.`, 'warn'); return null; }
}
// Link mở file import gốc đúng trang của câu (trình xem PDF của trình duyệt nhảy tới #page=N)
function srcLink(q) {
  if (!q) return '';
  if (q.srcFile) {
    const pg = n => n ? `#page=${n}` : '';
    const sol = q.solPage ? ` · <a href="/api/files/${q.keyFile || q.srcFile}${pg(q.solPage)}" target="_blank" rel="noopener">lời giải trang ${q.solPage}${q.keyFile ? ' (file đáp án)' : ''}</a>` : '';
    return `<span class="src-link">📄 <a href="/api/files/${q.srcFile}${pg(q.page)}" target="_blank" rel="noopener" title="${esc(q.src || 'File gốc')}">File gốc${q.page ? ' · trang ' + q.page : ''}</a>${sol}</span>`;
  }
  return q.src ? `<span class="src-link" title="Câu import trước khi hệ thống lưu file gốc">📄 Nguồn: ${esc(q.src)}</span>` : '';
}

/* ---- Import đề tự động: chọn khối → hệ thống tự cắt câu, đọc đáp án, phân dạng ----
   Trang không có lớp chữ (ảnh scan) được đọc bằng OCR Tesseract.js cài sẵn ở /vendor/tesseract (chạy ngay trên máy, không gửi đề ra ngoài). */
let OCRW = null, OCR_LOG = null;
async function getOcr() {
  if (OCRW) return OCRW;
  if (!window.Tesseract) await loadScript('/vendor/tesseract/tesseract.min.js');
  // createWorker có thể không bao giờ trả về nếu worker lỗi khi nạp → đặt giới hạn thời gian để báo lỗi thay vì treo
  const err = new Promise((_, no) => { const h = e => no(new Error('Không nạp được bộ nhận dạng chữ: ' + ((e.reason && e.reason.message) || e.message || 'lỗi không rõ'))); window.addEventListener('unhandledrejection', h, {once: true}); window.addEventListener('error', h, {once: true}); setTimeout(() => no(new Error('Nạp bộ nhận dạng chữ quá lâu')), 120000); });
  OCRW = await Promise.race([Tesseract.createWorker('vie', 1, {workerPath: '/vendor/tesseract/worker.min.js', corePath: '/vendor/tesseract/', langPath: '/vendor/tesseract/lang', gzip: true, logger: m => OCR_LOG && OCR_LOG(m)}), err]);
  return OCRW;
}
// sửa lỗi OCR thường gặp ở nhãn câu: "Cau l:" → "Câu 1."; "Ð" → "Đ"
const fixOcr = t => t.replace(/^\s*C[aăâàáảãạầấẩẫậêeèéẻẽẹềếểễệ][unm]\s*([0-9lIO]{1,3})\s*[.:,;)]\s*/i, (m, n) => `Câu ${n.replace(/[lI]/g, '1').replace(/O/g, '0')}. `).replace(/Ð/g, 'Đ').replace(/^\s*PH[ÀẢẤẨÂA]N\b/, 'PHẦN').replace(/^\s*[©€]\s*\)/, 'c)').replace(/^\s*đ\s*\)/, 'd)');   // ý “c)” đọc thành “©)”, “d)” thành “đ)”
async function ocrLines(w, cv, p, H, SC) {
  const {data} = await w.recognize(cv);
  return (data.lines || []).map(l => {
    const t = fixOcr((l.text || '').replace(/\s+/g, ' ').trim()); if (!t) return null;
    const o = {p, text: t, top: H - l.bbox.y0 / SC, bot: H - l.bbox.y1 / SC, l: l.bbox.x0 / SC, r: l.bbox.x1 / SC, items: []};
    const m = LAB_RE.exec(t);
    if (m) { let cur = ''; const need = m[0].replace(/\s/g, '').length; for (const wd of l.words || []) { cur += wd.text; if (cur.replace(/\s/g, '').length >= need) { o.lab = wd.bbox.x1 / SC; break; } } }
    return o;
  }).filter(Boolean);
}
async function imageAsPdf(file) {   // bọc 1 ảnh thành đối tượng giống PDF 1 trang (đơn vị = nửa điểm ảnh để render x2 giữ nguyên độ nét)
  const img = await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('Không đọc được ảnh ' + file.name)); im.src = URL.createObjectURL(file); });
  const W = img.naturalWidth / 2, H = img.naturalHeight / 2;
  const page = {getViewport: ({scale}) => ({width: W * scale, height: H * scale}), getTextContent: async () => ({items: []}),
    render: ({canvasContext: g, viewport: v}) => ({promise: Promise.resolve().then(() => g.drawImage(img, 0, 0, v.width, v.height))})};
  return {numPages: 1, getPage: async () => page};
}
async function smartRead(f, log, seg) {
  const isImg = /\.(png|jpe?g)$/i.test(f.name) || /^image\//.test(f.type), isPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
  if (!isPdf && !isImg) return {text: await f.text(), ext: null};
  const ocr = async (p, page, H) => {
    log(`   Trang ${p} không có lớp chữ (ảnh scan) — đang nhận dạng chữ bằng OCR, vui lòng đợi...`);
    const first = !OCRW; if (first) log('   Đang nạp bộ nhận dạng chữ tiếng Việt (lần đầu mất vài giây)...');
    const w = await getOcr(), SC = 2.2, vp = page.getViewport({scale: SC});
    const cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    await page.render({canvasContext: g, viewport: vp}).promise;
    const out = await ocrLines(w, cv, p, H, SC); cv.width = cv.height = 0; return out;
  };
  const ext = await extractPdfText(f, (p, n) => seg(p / n), ocr, isImg ? await imageAsPdf(f) : null);
  return {text: ext.text, ext};
}
// Đoán chuyên đề từ nội dung câu (hiện có bộ từ khóa cho Toán 9; các môn/khối khác để trống để giáo viên gắn sau)
const TOPIC_KW = {'Toán|9': [
  ['Phương trình bậc hai & Định lý Viète', /viète|viet\b|tổng hai nghiệm|tích hai nghiệm|hai nghiệm phân biệt|phương trình bậc hai|\bx²|\bx2\b|biệt thức|\bnghiệm\b/i],
  ['Hệ hai phương trình bậc nhất hai ẩn', /hệ phương trình|hệ pt|giải hệ|phương trình bậc nhất hai ẩn|cặp số/i],
  ['Căn bậc hai & căn bậc ba', /\bcăn\b|căn bậc|điều kiện xác định|rút gọn biểu thức|trục căn|biểu thức chứa căn/i],
  ['Đường tròn & góc với đường tròn', /đường tròn|nội tiếp|ngoại tiếp|tiếp tuyến|dây cung|\bcung\b(?!\s+cấp)|lục giác đều|góc ở tâm|tiếp xúc|bán kính|\btâm\b/i],
  ['Hệ thức lượng trong tam giác vuông', /vuông tại|\bsin\b|\bcos\b|\btan\b|\bcot\b|hệ thức lượng|tỉ số lượng giác|góc nhọn|đường cao/i]]};
// Đoán theo từ khóa có tính điểm: chuyên đề nào khớp nhiều từ khóa nhất (hòa thì lấy chuyên đề đứng trước). Ký hiệu √ lẻ không đủ để kết luận “Căn bậc hai”.
const guessTopic = (s, g, q) => {
  const t = (q.q || '') + ' ' + (q.sts || []).join(' ') + ' ' + (q.opts || []).join(' '); let best = '', bs = 0;
  (TOPIC_KW[s + '|' + g] || []).forEach(([name, rx]) => { const n = (t.match(new RegExp(rx.source, 'gi')) || []).length; if (n > bs) { bs = n; best = name; } });
  return bs >= 2 ? best : '';   // chỉ 1 từ khóa khớp thì chưa đủ chắc → để trống cho giáo viên gắn
};
// Đoán chuyên đề bằng cách so với các câu ĐÃ có chuyên đề trong ngân hàng (cùng môn, khối): lấy chuyên đề của các câu giống nhất về từ ngữ (TF-IDF + cosine).
// Ngân hàng chưa đủ câu có chuyên đề thì trả về '' để dùng bộ từ khóa.
const topicTokens = q => ([q.q, ...(q.opts || []), ...(q.sts || [])].join(' ')).replace(/<[^>]*>/g, ' ').toLowerCase().match(/[a-zà-ỹ]{2,}|[√π∑∫]/g) || [];
function buildTopicIndex(labels, skipBatch) {
  const pool = (S.bank || []).filter(x => x.topic && x.batch !== skipBatch && (!x.subject || x.subject === labels.subject) && (!x.grade || x.grade === labels.grade));
  if (pool.length < 15 || new Set(pool.map(x => x.topic)).size < 2) return () => '';
  const df = new Map(), toks = pool.map(topicTokens);
  toks.forEach(t => new Set(t).forEach(w => df.set(w, (df.get(w) || 0) + 1)));
  const N = pool.length, idf = w => Math.log((N + 1) / ((df.get(w) || 0) + 1)) + 0.1;
  const vec = t => { const tf = new Map(); t.forEach(w => tf.set(w, (tf.get(w) || 0) + 1)); const v = new Map(); tf.forEach((c, w) => { if (df.has(w)) v.set(w, (1 + Math.log(c)) * idf(w)); }); return v; };
  const norm = v => Math.sqrt([...v.values()].reduce((a, x) => a + x * x, 0)) || 1;
  const inv = new Map(), dn = [];
  toks.forEach((t, i) => { const v = vec(t); dn[i] = norm(v); v.forEach((wt, w) => (inv.get(w) || inv.set(w, []).get(w)).push([i, wt])); });
  return q => {
    const v = vec(topicTokens(q)), qn = norm(v), sc = new Map();
    v.forEach((wq, w) => (inv.get(w) || []).forEach(([i, wd]) => sc.set(i, (sc.get(i) || 0) + wq * wd)));
    const top = [...sc].map(([i, d]) => [i, d / (qn * dn[i])]).sort((a, b) => b[1] - a[1]).slice(0, 7);
    if (!top.length || top[0][1] < 0.22) return '';
    const vote = new Map(); top.forEach(([i, c]) => vote.set(pool[i].topic, (vote.get(pool[i].topic) || 0) + c * c));
    const tot = [...vote.values()].reduce((a, b) => a + b, 0), [bt, bv] = [...vote].sort((a, b) => b[1] - a[1])[0];
    return bv / tot >= 0.45 ? bt : '';
  };
}
const KEY_NAME = /đ[aá]p\s*[aá]n|dap[\s_.-]*an|l[oờ]i\s*gi[aả]i|loi[\s_.-]*giai|huong[\s_.-]*dan|hdc|\bkey\b/i;

/* ---- Nhờ AI (Claude) giải đáp án cho các câu chưa có đáp án ----
   Ảnh/chữ của câu hỏi được máy chủ gửi tới dịch vụ AI; kết quả gắn nhãn q.aiAns = {c: mức tin cậy, n: ghi chú} cho tới khi giáo viên xác nhận hoặc tự sửa đáp án. */
let AI_ST = null;
async function aiStatus() { if (!AI_ST) { try { AI_ST = await LB.api.get('/api/ai/status'); } catch (e) { AI_ST = {ready: false}; } } return AI_ST; }
const aiOffMsg = st => st.configured && !st.sdk ? 'Máy chủ chưa cài thư viện AI cho Claude — quản trị viên chạy “pip install -r requirements.txt” rồi khởi động lại.' : 'AI chưa bật — quản trị viên cần đặt khóa GEMINI_API_KEY (miễn phí, lấy ở Google AI Studio) trên máy chủ.';
const IMG_ID = /^[a-f0-9]{16,40}$/, AI_CONF = {high: 'cao', medium: 'trung bình', low: 'thấp'};
const plainText = h => String(h || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const aiCandidates = qs => qs.filter(q => (q.t === 'mcq' || q.t === 'short' || (q.t === 'tf' && isTfg(q))) && !hasAns(q) && ((q.img && IMG_ID.test(q.img)) || plainText(q.q)));
// Giải từng câu một (số luồng song song do máy chủ quyết định: Gemini miễn phí 1, Claude 3). Ảnh phải đã lưu lên máy chủ (q.img là mã ảnh). Trả về {ok, fail, errors}
async function aiFill(qs, onProgress) {
  const todo = aiCandidates(qs), out = {ok: 0, fail: 0, errors: [], total: todo.length};
  let i = 0, done = 0, bad = 0;
  const item = q => q.img && IMG_ID.test(q.img) ? {id: q.id, t: q.t, img: q.img}
    : {id: q.id, t: q.t, text: [plainText(q.q), ...(q.opts || []).map((o, k) => 'ABCD'[k] + '. ' + plainText(o)), ...(q.sts || []).map((s, k) => 'abcd'[k] + ') ' + plainText(s))].join('\n')};
  const worker = async () => {
    while (i < todo.length && bad < 3) {
      const q = todo[i++];
      try {
        const x = (await LB.api.post('/api/ai/solve', {items: [item(q)]})).results[0];
        if (x && x.ok) {
          q.ans = x.ans; q.aiAns = {c: x.conf, n: x.note || ''}; out.ok++; bad = 0;
          if (x.sol && !q.sol && !q.solImg) { q.sol = esc('🤖 Lời giải do AI viết (giáo viên chưa kiểm tra):\n' + x.sol).replace(/\n/g, '<br>'); q.solAi = true; out.sols = (out.sols || 0) + 1; }   // lời giải chi tiết do AI viết, có ghi chú ở đầu để học sinh biết
        }
        else { out.fail++; out.errors.push(`${(x && x.error) || 'AI không trả lời'}`); }
      } catch (e) { out.fail++; bad++; out.errors.push(e.message); }
      done++; onProgress && onProgress(done, todo.length);
    }
  };
  await Promise.all(Array.from({length: Math.max(1, (AI_ST && AI_ST.concurrency) || 1)}, worker));   // gói miễn phí giới hạn số yêu cầu mỗi phút → máy chủ báo số luồng phù hợp
  out.stopped = bad >= 3;
  return out;
}
const aiConsent = st => (st && st.free
  ? 'Gửi ảnh/nội dung các câu hỏi chưa có đáp án tới Google Gemini (gói MIỄN PHÍ) để giải?\n\nLưu ý: ở gói miễn phí, Google ghi rõ nội dung gửi lên có thể được dùng để cải thiện sản phẩm của Google. Chỉ gửi nội dung đề, không kèm thông tin học sinh — đừng gửi đề còn mật.'
  : 'Gửi ảnh/nội dung các câu hỏi chưa có đáp án tới dịch vụ AI (Claude của Anthropic) để giải?\n\nChỉ gửi nội dung đề, không kèm thông tin học sinh.')
  + '\n\nĐáp án AI có thể SAI — hãy xem lại (câu AI giải được đánh dấu 🤖 cho tới khi bạn xác nhận) trước khi giao cho học sinh.';

/* Phương án đúng được GẠCH CHÂN trong phần “hướng dẫn giải” (đề được in lại, chữ cái đáp án đúng có nét gạch dưới). Nét gạch là hình vẽ, không có trong lớp chữ
   nên dò bằng điểm ảnh: vẽ trang ra canvas rồi so mức “đậm” của dải ngay dưới chữ cái A. B. C. D.; chỉ nhận khi có đúng một phương án nổi bật rõ rệt. */
const UL_SC = 3;
function underlineScore(g, H, o) {   // tỉ lệ điểm tối lớn nhất trên một hàng điểm ảnh nằm ngay dưới chân chữ (0–1)
  const base = o.y != null ? o.y : o.bot + (o.top - o.bot) * 0.24, x0 = Math.max(0, Math.floor((o.x0 - 0.5) * UL_SC)), w = Math.max(4, Math.ceil((o.x1 - o.x0 + 1) * UL_SC));
  const yTop = Math.floor((H - (base - 0.6)) * UL_SC), yBot = Math.ceil((H - (base - 6)) * UL_SC), h = yBot - yTop + 1;
  if (h < 2 || w < 4) return 0;
  const d = g.getImageData(x0, yTop, w, h).data; let best = 0;
  for (let r = 0; r < h; r++) { let dark = 0; for (let c = 0; c < w; c++) { const i = (r * w + c) * 4; if (d[i] < 170 && d[i + 1] < 170 && d[i + 2] < 170) dark++; } best = Math.max(best, dark / w); }
  return best;
}
// Trả về số câu đã gán đáp án; dbg (mảng) nếu truyền vào sẽ nhận điểm từng phương án để hiệu chỉnh
async function detectUnderlined(ext, qs, kExt, kOff, dbg) {
  const todo = qs.filter(q => q.t === 'mcq' && q._os && q.ans == null), cands = [], byPage = new Map();
  qs.forEach(q => { if (!todo.includes(q)) delete q._os; });
  todo.forEach(q => {
    const [a, b] = q._os, inK = kOff != null && a >= kOff, x = inK ? kExt : ext, off = inK ? kOff : 0;
    delete q._os;
    if (!x || !x.pdf) return;
    const opts = [];
    for (let i = a - off; i < b - off && i < x.lines.length; i++) { const l = x.lines[i]; if (l && !l.skip && l.opt) l.opt.forEach(o => opts.push({...o, p: l.p, top: l.top, bot: l.bot})); }
    const pick = ['A', 'B', 'C', 'D'].map(c => opts.find(o => o.c === c));
    if (pick.some(o => !o)) return;   // không thấy đủ 4 chữ cái phương án → không dò
    cands.push({q, x, pick});
    const key = cands.length - 1;
    pick.forEach(o => { const k = (inK ? 'k' : 'e') + o.p; if (!byPage.has(k)) byPage.set(k, {x, p: o.p, list: []}); byPage.get(k).list.push({o, key}); });
  });
  for (const {x, p, list} of byPage.values()) {
    const page = await x.pdf.getPage(p), vp = page.getViewport({scale: UL_SC}), H = x.pages[p].h;
    const cv = document.createElement('canvas'); cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
    const g = cv.getContext('2d', {willReadFrequently: true}); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    await page.render({canvasContext: g, viewport: vp}).promise;
    list.forEach(({o, key}) => { (cands[key].sc || (cands[key].sc = {}))[o.c] = underlineScore(g, H, o); });
    cv.width = cv.height = 0;
  }
  let n = 0;
  cands.forEach(cd => {
    const sc = ['A', 'B', 'C', 'D'].map(c => (cd.sc || {})[c] || 0), order = sc.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]);
    if (dbg) dbg.push(sc.map(v => Math.round(v * 100)));
    if (order[0][0] >= 0.6 && order[0][0] - order[1][0] >= 0.3) { cd.q.ans = order[0][1]; n++; }
  });
  return n;
}

async function importSmart(files, labels, withImg, onChange, examOpt, aiOn, multiTopic, runOpt) {
  const quiet = !!(runOpt && runOpt.quiet), results = [];   // quiet: gọi từ trang khác (Cào đề) — không hiện nút sau import, tự đóng khung log
  const m = modal(`<h2>⬆ Đang import đề mới</h2><div class="lb-prog"><span id="ip" style="width:0%"></span></div><div id="il" class="crawl-console" style="display:block;max-height:240px;overflow:auto"></div><div id="idone"></div>`, 1);
  const b = m.b, logBox = $('#il', b), bar = $('#ip', b);
  const log = (t, c = '') => { const d = document.createElement('div'); if (c) d.className = c; d.textContent = t; logBox.append(d); logBox.scrollTop = logBox.scrollHeight; };
  OCR_LOG = ev => { if (ev && /loading/.test(ev.status || '') && ev.progress != null && ev.progress < 1) bar.title = ev.status; };
  const keys = files.filter(f => KEY_NAME.test(f.name)), exams = keys.length === files.length ? files.slice() : files.filter(f => !keys.includes(f));
  let added = 0, noAns = 0, imgs = 0, ocrN = 0, sols = 0, merged = 0;
  const aiTot = {ok: 0, fail: 0};
  const batchId = 'i' + Date.now().toString(36), batchAt = Math.floor(Date.now() / 1000);   // mã lần import: để chỉ xử lý riêng các câu của lần này
  for (let fi = 0; fi < exams.length; fi++) {
    const f = exams[fi], R = {name: f.name, ok: false, examIds: [], n: 0, noAns: 0, error: ''}, seg = v => { bar.style.width = ((fi + v * 0.6) / exams.length * 100) + '%'; };
    results.push(R);
    try {
      log(`[${fi + 1}/${exams.length}] Đang đọc đề ${f.name}...`);
      const rd = await smartRead(f, log, seg); let text = rd.text, ext = rd.ext, kExt = null, kOff;
      if (rd.ext && rd.ext.ocrPages) ocrN += rd.ext.ocrPages;
      const kf = keys.length === exams.length && keys.length ? keys[fi] : (keys.length === 1 && exams.length === 1 ? keys[0] : null);
      if (kf && kf !== f) {
        log(`   Đang đọc file đáp án ${kf.name}...`); const kr = await smartRead(kf, log, () => {});
        kOff = text.split('\n').length + 1;   // dòng đầu của file đáp án trong văn bản ghép (sau dòng "ĐÁP ÁN")
        text += '\nĐÁP ÁN\n' + kr.text; kExt = kr.ext || null; if (kr.ext && kr.ext.ocrPages) ocrN += kr.ext.ocrPages;
      }
      else if (keys.length && !kf) log('⚠ Có nhiều file đề nhưng số file đáp án không khớp — bỏ qua file đáp án riêng, chỉ đọc đáp án nằm trong file đề.', 'warn');
      if (text.replace(/\s/g, '').length < 40) { log('✗ Không đọc được chữ trong file này (ảnh quá mờ hoặc file rỗng).', 'err'); R.error = 'Không đọc được chữ trong file'; continue; }
      PARSE_DEFAULT = labels.subject === 'Ngữ văn' ? 'essay' : 'short';
      PARSE_MULTI = !!examOpt; PARSE_TOPICS = !!multiTopic && !examOpt;
      let res; try {
        let objs = null;
        if (ext) objs = ext.lines.slice();
        if (kExt) { objs = objs || []; kExt.lines.forEach((l, i) => { objs[kOff + i] = l; }); }
        res = parseQuestionBank(text, f.name, !!((ext || kExt) && withImg), objs);
      } finally { PARSE_MULTI = false; PARSE_TOPICS = false; }
      if (!res.questions.length) { log('✗ Không nhận diện được câu hỏi nào (cần dạng "Câu 1. ... A. ... B. ..." hoặc có nhãn Câu/Bài).', 'err'); R.error = 'Không nhận diện được câu hỏi nào'; continue; }
      const topicOf = buildTopicIndex(labels, batchId);
      res.questions.forEach(q => { const tp = q._tp; delete q._tp; Object.assign(q, labels); if (tp) q.topic = tp; q.batch = batchId; q.at = batchAt; if (!q.topic) { const t = q._full ? {q: q._full} : q; q.topic = topicOf(t) || guessTopic(labels.subject, labels.grade, t); } });
      if (multiTopic && !examOpt) {   // một file chứa nhiều chuyên đề: mỗi tiêu đề (§n …, CHUYÊN ĐỀ n: …) mở một chuyên đề, cùng tên thì gộp
        const cnt = new Map(); res.questions.forEach(q => { if (q.topic) cnt.set(q.topic, (cnt.get(q.topic) || 0) + 1); });
        if (res.topics && res.topics.length) {
          log(`   📚 File có ${res.topics.length} tiêu đề → tự tách thành ${cnt.size} chuyên đề (môn ${labels.subject} · khối ${labels.grade}):`, 'ok');
          [...cnt].forEach(([t, n]) => log(`      • ${t}: ${n} câu`, 'ok'));
        } else log('⚠ Không tìm thấy tiêu đề chuyên đề (dạng “§1 …”, “CHUYÊN ĐỀ 1: …”, “BÀI 1: …”) — các câu được xếp vào một chuyên đề chung.', 'warn');
      }
      const eo = examOpt && examOpt.byName.get(f.name);
      if (!(eo && res.segs && res.segs.length > 1)) res.questions.forEach(q => { delete q._seg; });   // nhãn đề tạm: chỉ giữ khi tách thành nhiều đề
      if (eo && res.segs && res.segs.length > 1) {   // một file chứa nhiều đề: mỗi “PHẦN I” (hoặc một đề tự luận) mở đầu một đề; số đề lấy từ “ĐỀ SỐ n” (trùng số thì lấy số trống nhỏ nhất kế tiếp)
        const used = new Set(), nos = res.segs.map(g => { let no = g.label && !used.has(g.label) ? g.label : 0; if (!no) { no = 1; while (used.has(no)) no++; } used.add(no); return no; });
        const cnts = res.segs.map(() => ({}));
        res.questions.forEach(q => {
          const k = q._seg; delete q._seg;
          if (k == null || k < 0) return;
          const part = {mcq: 'I', tf: 'II', short: 'III', essay: 'IV'}[q.t] || 'IV', cnt = cnts[k]; cnt[part] = (cnt[part] || 0) + 1;
          Object.assign(q, {examId: batchId + '-' + eo.no + '-' + nos[k], examCat: examOpt.cat, examName: res.segs[k].code ? 'Mã đề ' + res.segs[k].code : 'Đề ' + nos[k], examNo: nos[k], examPart: part, examIdx: cnt[part]});
        });
        log(`   📑 File có ${res.segs.length} đề — tự tách thành ${res.segs.length} đề trong nhóm “${examOpt.cat}”:`, 'ok');
        res.segs.forEach((g, k) => log(`      Đề ${nos[k]}${g.code ? ` · Mã đề ${g.code}` : ''}${g.label && g.label !== nos[k] ? ` (nhãn trong file: ĐỀ SỐ ${g.label})` : ''}: ${cnts[k].I || 0} TN · ${cnts[k].II || 0} Đ/S · ${cnts[k].III || 0} TLN${cnts[k].IV ? ` · ${cnts[k].IV} TL` : ''}`, 'ok'));
      } else if (eo) {   // đề thi: mỗi file là một đề — lưu kèm nhóm đề, tên đề, số đề, phần (I TN · II Đ/S · III TLN) và số câu trong phần
        const cnt = {};
        res.questions.forEach(q => { const part = {mcq: 'I', tf: 'II', short: 'III', essay: 'IV'}[q.t] || 'IV'; cnt[part] = (cnt[part] || 0) + 1; Object.assign(q, {examId: batchId + '-' + eo.no, examCat: examOpt.cat, examName: eo.name, examNo: eo.no, examPart: part, examIdx: cnt[part]}); });
        log(`   📑 Lưu thành “${examOpt.cat} · ${eo.name}” (Đề ${eo.no}): ${cnt.I || 0} TN · ${cnt.II || 0} Đ/S · ${cnt.III || 0} TLN${cnt.IV ? ` · ${cnt.IV} TL` : ''}.`, 'ok');
      }
      if (ext || kExt) {   // đáp án trắc nghiệm = phương án được gạch chân trong phần hướng dẫn giải (nếu đề trình bày kiểu đó)
        try { const nu = await detectUnderlined(ext, res.questions, kExt, kOff); if (nu) log(`   ✓ Đọc được ${nu} đáp án trắc nghiệm từ phương án được gạch chân trong phần hướng dẫn giải.`, 'ok'); }
        catch (e) { log('⚠ Không dò được phương án gạch chân (' + (e && e.message || e) + ')', 'warn'); res.questions.forEach(q => { delete q._os; }); }
      } else res.questions.forEach(q => { delete q._os; });
      const lvT = autoLevels(res.questions);
      log(`   🎯 Tự phân mức độ: ${lvT[1]} nhận biết · ${lvT[2]} thông hiểu · ${lvT[3]} vận dụng · ${lvT[4]} vận dụng cao (có thể chỉnh trong “Quản lý & sửa đáp án”).`, 'ok');
      let nImg = 0;
      if ((ext || kExt) && withImg) {
        log(`Đang cắt ảnh ${res.questions.length} câu hỏi và lời giải để giữ nguyên định dạng...`);
        try { nImg = await attachImages(ext, res.questions, (i, n) => { bar.style.width = ((fi + 0.6 + 0.4 * i / n) / exams.length * 100) + '%'; }, kExt, kOff); }
        catch (e) { log('⚠ Không cắt được ảnh (' + (e && e.message || e) + ') — dùng văn bản thuần.', 'warn'); res.questions.forEach(q => { delete q._rs; delete q._ss; }); }
      }
      essayDone(res.questions);
      if (res.essayExam) {
        const nKey = res.questions.filter(q => q.t === 'essay' && q.aiAns).length, nPts = res.questions.filter(q => q.pts).length;
        log(`   ✍ Đề tự luận: mỗi “Bài” là một câu${nPts ? `, chấm theo thang điểm của đề (${nPts} câu có điểm)` : ''}${nKey ? `; ${nKey} câu có đáp số gợi ý từ lời giải — cần kiểm tra lại` : ''}.`, 'ok');
      }
      const nSol = res.questions.filter(hasSol).length, nBad = res.questions.filter(q => !q.solImg && solGarbled(q)).length;
      if (nSol) log(`   📘 Đọc được lời giải chi tiết của ${nSol}/${res.questions.length} câu.`, 'ok');
      if (nBad) log(`   ⚠ ${nBad} câu có lời giải chứa công thức nhưng không cắt được ảnh — chữ đọc từ PDF bị vỡ nên sẽ không hiện cho học sinh.`, 'warn');
      {   // lưu file đề gốc (và file đáp án riêng) lên máy chủ: giáo viên mở lại đúng trang của câu để đối chiếu đáp án đã import
        const sid = await saveSource(f, log), kid = kf && kf !== f ? await saveSource(kf, log) : null;
        res.questions.forEach(q => { if (sid) q.srcFile = sid; if (q.solInKey) { if (kid) q.keyFile = kid; else delete q.solPage; } delete q.solInKey; });
      }
      const n = addToBank(res.questions), d = res.questions.length - n, kept = new Set((S.bank || []).map(x => x.id));
      if (SOL_MERGED) log(`   📘 Bổ sung lời giải cho ${SOL_MERGED} câu đã có sẵn trong ngân hàng.`, 'ok');
      dropImgs(res.questions.filter(q => !kept.has(q.id)));
      R.n = n; R.examIds = [...new Set(res.questions.filter(q => kept.has(q.id) && q.examId).map(q => q.examId))];
      added += n; noAns += res.questions.filter(q => !hasAns(q)).length; imgs += nImg; sols += res.questions.filter(q => kept.has(q.id) && hasSol(q)).length; merged += SOL_MERGED;
      await flushBank();   // lưu ngay file này vào cơ sở dữ liệu, không chờ các file sau
      log(`💾 Đã lưu ${n} câu của file ${f.name} vào cơ sở dữ liệu.`, 'ok');
      if (aiOn) {   // nhờ AI giải các câu chưa đọc được đáp án (ảnh đã lên máy chủ sau flushBank)
        const need = aiCandidates(res.questions.filter(q => kept.has(q.id)));
        if (need.length) {
          log(`🤖 Đang nhờ AI giải ${need.length} câu chưa có đáp án (mỗi câu vài chục giây)...`);
          const r = await aiFill(need, (d, t) => { bar.title = `AI: ${d}/${t}`; });
          aiTot.ok += r.ok; aiTot.fail += r.fail;
          log(`🤖 AI giải được ${r.ok}/${r.total} câu${r.fail ? `, ${r.fail} câu không giải được (${[...new Set(r.errors)].slice(0, 2).join('; ')})` : ''}${r.stopped ? ' — đã dừng vì lỗi liên tiếp' : ''}.`, r.fail ? 'warn' : 'ok');
          noAns -= r.ok;
          await flushBank();
        }
      }
      R.noAns = res.questions.filter(q => kept.has(q.id) && !hasAns(q)).length; R.ok = true;
      log(`✓ ${f.name}: ${res.stats.total} câu — ${res.stats.mcq} trắc nghiệm · ${res.stats.tf} đúng/sai · ${res.stats.short} trả lời ngắn · ${res.stats.essay} tự luận; thêm mới ${n}${d ? `, bỏ ${d} câu trùng` : ''}${nImg ? `, đã cắt ảnh ${nImg} câu` : ''}`, 'ok');
    } catch (e) { log('✗ Lỗi: ' + (e && e.message || e), 'err'); R.ok = false; R.error = (e && e.message) || String(e); }
  }
  bar.style.width = '100%'; onChange && onChange();
  if (quiet) { m.close(); return results; }
  $('#idone', b).innerHTML = `<p style="margin:10px 0 6px"><b>Đã thêm ${added} câu vào ngân hàng</b> (Khối ${esc(labels.grade)} · ${esc(labels.subject)}; tổng ${(S.bank || []).length} câu${imgs ? `, ${imgs} câu có ảnh cắt từ file` : ''}).</p>`
    + (merged ? `<div class="lb-note">📘 Đã <b>bổ sung lời giải chi tiết cho ${merged} câu đã có sẵn</b> trong ngân hàng (các câu này không bị thêm trùng).</div>` : '')
    + (added ? `<div class="lb-note">📘 <b>${sols}/${added}</b> câu có lời giải chi tiết đi kèm. ${sols < added ? 'Câu chưa có lời giải: thêm file lời giải (tên có chữ “lời giải” / “đáp án”) khi import, hoặc gõ lời giải trong “Xử lý câu vừa import” → 📘 Lời giải.' : 'Học sinh sẽ xem được lời giải này khi xem lại bài.'}</div>` : '')
    + (ocrN ? `<div class="lb-note">🔎 ${ocrN} trang là ảnh scan nên được nhận dạng bằng OCR — chữ có thể sai chút, nhưng ảnh câu hỏi vẫn giữ nguyên đề gốc. Hãy mở “Xem & sửa” kiểm tra nhanh đáp án.</div>` : '')
    + (aiTot.ok ? `<div class="lb-note" style="background:#eef2ff;border-color:#c7d2fe;color:#3730a3">🤖 <b>AI đã giải ${aiTot.ok} câu</b> (đáp án gắn nhãn 🤖). AI có thể sai — hãy mở “Xử lý câu vừa import”, lọc <b>“Đáp án AI chưa xác nhận”</b> và xem lại từng câu trước khi giao bài.</div>` : '')
    + (noAns ? `<div class="lb-note" style="background:#fff7ed;border-color:#fed7aa;color:#9a3412">⚠ ${noAns} câu chưa đọc được đáp án (file không có phần đáp án hoặc định dạng lạ). Dùng “✎ Nhập nhanh đáp án” hoặc chọn đáp án trong màn xem & sửa.</div>` : '')
    + `<div class="lb-row"><button class="btn btn-blue" id="ib-mg">🗂 Xử lý ${added} câu vừa import</button><a class="btn btn-outline" href="manage.html#practice">🎯 Mở cho học sinh luyện tập</a><button class="btn btn-outline" id="ib-cl">Đóng</button></div>`;
  $('#ib-cl', b).onclick = m.close;
  $('#ib-mg', b).onclick = () => { m.close(); openBankManager(onChange, added ? {batch: batchId} : undefined); };
  return results;
}
function openSmartImport(onChange, opt = {}) {
  const sub = ($('#cfg-subject') || {}).value || 'Toán', gr = ($('#cfg-grade') || {}).value || '9';
  const sel = 'padding:8px;border:1px solid #cbd5e1;border-radius:8px;font-size:13px;width:100%;margin-top:3px';
  const m = modal(`<h2>⬆ Import đề mới</h2>
    <p style="font-size:12px;color:#475467;margin:0 0 10px">Chọn khối rồi tải file lên. Hệ thống <b>tự cắt từng câu, tự phân dạng</b> (trắc nghiệm · đúng/sai · trả lời ngắn · tự luận), <b>tự đọc đáp án và lời giải</b> trong file. Đọc được cả PDF scan (ảnh).</p>
    <div class="lb-row" style="gap:10px"><label style="flex:1;font-size:11px;color:#475467">KHỐI LỚP<select id="si-g" style="${sel}">${GRADES.map(g => `<option value="${g}" ${g === gr ? 'selected' : ''}>Khối ${g}</option>`).join('')}</select></label>
      <label style="flex:1;font-size:11px;color:#475467">MÔN<select id="si-s" style="${sel}">${SUBJECTS.map(s => `<option ${s === sub ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label></div>
    <label style="display:block;margin-top:10px;font-size:11px;color:#475467">LOẠI ĐỀ<select id="si-type" style="${sel}"><option value="auto">Tự động nhận diện</option><option value="new">Trắc nghiệm theo cấu trúc mới (Phần I/II/III)</option><option value="essay">Tự luận</option><option value="mixed">Trắc nghiệm + Tự luận</option></select></label>
    <label style="display:block;margin-top:10px;font-size:11px;color:#475467">CHUYÊN ĐỀ<input id="si-tp" list="si-tpl" placeholder="Chọn gợi ý hoặc tự nhập — để trống thì hệ thống tự đoán theo nội dung câu" style="${sel}"><datalist id="si-tpl"></datalist></label>
    <label style="display:flex;gap:8px;align-items:center;font-size:12px;margin:12px 0 4px;cursor:pointer"><input type="checkbox" id="si-exam"> <b>📑 Đây là các đề thi</b> <span style="color:#667085">(mỗi file là một đề — lưu riêng từng đề để giao nguyên đề; câu vẫn được xếp vào chuyên đề)</span></label>
    <label id="si-multirow" style="display:flex;gap:8px;align-items:center;font-size:12px;margin:4px 0;cursor:pointer"><input type="checkbox" id="si-multi"> <b>📚 File có nhiều chuyên đề / bài học</b> <span style="color:#667085">(tự tách theo tiêu đề “§1 …”, “CHUYÊN ĐỀ 2: …”, “BÀI 3: …” — mỗi tiêu đề là một chuyên đề, cùng tên thì gộp)</span></label>
    <div id="si-exbox" hidden style="border:1px solid #c9cdf5;background:#f7f8ff;border-radius:10px;padding:10px;margin-bottom:6px">
      <label style="display:block;font-size:11px;color:#475467">NHÓM ĐỀ (chọn hoặc tự nhập)<input id="si-cat" list="si-catl" placeholder="VD: Đề giữa kì 1" style="${sel}"><datalist id="si-catl">${['Đề giữa kì 1', 'Đề cuối kì 1', 'Đề giữa kì 2', 'Đề cuối kì 2', 'Đề kiểm tra 15 phút', 'Đề kiểm tra 1 tiết', 'Đề thi vào 10', 'Đề ôn tập'].map(x => `<option value="${x}">`).join('')}</datalist></label>
      <div style="font-size:11px;color:#475467;margin:8px 0 4px">Số và tên từng đề (số đề dùng khi nhập đáp án dạng <b>De1.I.01.A</b>):</div><div id="si-exrows" style="font-size:12px;color:#94a3b8">Chọn file ở bên dưới để đặt tên từng đề.</div></div>
    <div id="si-drop" style="margin-top:12px;border:2px dashed #a5aaf0;border-radius:12px;padding:22px;text-align:center;background:#f7f8ff;cursor:pointer"><div style="font-size:30px">📄</div><b style="font-size:13px">Bấm để chọn file hoặc kéo thả vào đây</b><div style="font-size:11px;color:#667085;margin-top:4px">PDF, ảnh (PNG/JPG) hoặc TXT · chọn được nhiều file</div><div id="si-names" style="font-size:12px;color:#2a2b86;margin-top:8px"></div></div>
    <input type="file" id="si-f" accept=".pdf,.txt,.png,.jpg,.jpeg,application/pdf,text/plain,image/png,image/jpeg" multiple hidden>
    <div id="si-web" style="margin-top:10px;border:1px solid #c9cdf5;border-radius:12px;padding:10px 12px;background:#fbfbff">
      <label style="display:block;font-size:11px;color:#475467"><b>🌐 HOẶC LẤY ĐỀ TỪ TRANG WEB</b> — dán link (mỗi link một dòng), ví dụ trang đề của VietJack, VnDoc, Tuyensinh247<textarea id="si-urls" rows="3" placeholder="https://vietjack.com/de-kiem-tra-lop-9/...&#10;https://..." style="${sel};font-family:inherit;resize:vertical"></textarea></label>
      <div class="lb-row" style="margin-top:6px;align-items:center"><button class="btn btn-outline" id="si-fetch" type="button">⤓ Lấy nội dung từ link</button><small style="color:#667085">Máy chủ tải trang, bỏ menu/quảng cáo, rồi đưa vào danh sách file bên trên.</small></div>
      <div id="si-wlog" class="crawl-console" style="display:none;max-height:150px;overflow:auto;margin-top:6px"></div>
      <small style="display:block;color:#98a2b3;margin-top:4px">Chỉ lấy đề bạn được phép sử dụng cho lớp học của mình (nội dung thuộc bản quyền của trang nguồn). Trang cần đăng nhập hoặc tải nội dung bằng JavaScript thì không lấy được — hãy tải file về rồi import.</small>
    </div>
    <p style="font-size:11px;color:#667085;margin:8px 0">Đáp án và <b>lời giải chi tiết từng câu</b> có thể nằm ngay sau mỗi câu (“Lời giải: …”), ở <b>cuối file đề</b> (“HƯỚNG DẪN GIẢI · Câu 1. Chọn A. …”), hoặc trong <b>file lời giải riêng</b> tải lên cùng lúc (đặt tên có chữ “đáp án” hoặc “lời giải”).</p>
    <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;margin:6px 0;padding:8px 10px;border:1px solid #bbf7d0;background:#f0fdf4;border-radius:8px"><input type="checkbox" id="si-sol" style="margin-top:2px"> <span><b>📘 File đề có kèm lời giải</b> (đề ở các trang đầu, lời giải ở các trang sau)<br><small style="color:#475467">Tick nếu trong file, phần lời giải bắt đầu lại bằng chữ “PHẦN I” lần thứ hai, mỗi câu có dòng “Lời giải” và đáp án ngay sau đó (Chọn A / a) Đúng / Đáp án: …). Hệ thống đọc đáp án và cắt ảnh lời giải của từng câu gắn vào đúng câu trong đề. Không tick vẫn tự nhận ra khi file có dấu hiệu rõ.</small></span></label>
    <label style="display:flex;gap:8px;font-size:12px;margin:6px 0"><input type="checkbox" id="si-img" checked> Giữ nguyên định dạng: lưu ảnh cắt từng câu và lời giải (công thức, hình vẽ hiện đúng như đề gốc)</label>
    <label id="si-ai-row" hidden style="gap:8px;font-size:12px;margin:6px 0;padding:8px 10px;border:1px solid #c7d2fe;background:#eef2ff;border-radius:8px"><input type="checkbox" id="si-ai"> <span>🤖 <b>Nhờ AI giải đáp án</b> cho các câu chưa đọc được đáp án trong file (đề chụp ảnh, đề không có đáp án). Ảnh câu hỏi được gửi tới <b id="si-ai-prov">dịch vụ AI</b>; đáp án AI có thể sai nên được đánh dấu để bạn xem lại.</span></label>
    <div id="si-ai-off" hidden style="font-size:11px;color:#94a3b8;margin:4px 0">🤖 Giải đáp án bằng AI chưa bật — quản trị viên cần đặt khóa ANTHROPIC_API_KEY trên máy chủ.</div>
    <button class="btn btn-blue" id="si-go" disabled>Bắt đầu import</button>`);
  aiStatus().then(st => { const row = $('#si-ai-row', m.b); if (!row) return; if (st.ready) { row.hidden = false; row.style.display = 'flex'; $('#si-ai-prov', m.b).textContent = st.free ? 'Google Gemini (gói miễn phí — Google có thể dùng nội dung để cải thiện sản phẩm của họ)' : 'Claude (Anthropic)'; } else { const off = $('#si-ai-off', m.b); off.textContent = '🤖 ' + aiOffMsg(st); off.hidden = false; } });
  let files = [];
  const examFiles = () => { const keys = files.filter(f => KEY_NAME.test(f.name)); return keys.length === files.length ? files.slice() : files.filter(f => !keys.includes(f)); };
  const drawEx = () => {
    const on = $('#si-exam', m.b).checked; $('#si-exbox', m.b).hidden = !on; if (!on) return;
    const ef = examFiles();
    $('#si-exrows', m.b).innerHTML = ef.length ? ef.map((f, i) => `<div style="display:flex;gap:6px;align-items:center;margin-bottom:4px"><input type="number" min="1" max="99" value="${i + 1}" data-exno="${i}" title="Số đề" style="width:56px;padding:6px;border:1px solid #cbd5e1;border-radius:6px"><input data-exnm="${i}" maxlength="60" value="${esc(f.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim().slice(0, 60))}" style="flex:1;padding:6px;border:1px solid #cbd5e1;border-radius:6px"></div>`).join('') : '<span style="color:#94a3b8">Chọn file ở bên dưới để đặt tên từng đề.</span>';
  };
  const set = fl => { files = [...fl].filter(f => /\.(pdf|txt|png|jpe?g)$/i.test(f.name) || /^(application\/pdf|text\/plain|image\/)/.test(f.type)); $('#si-names', m.b).innerHTML = files.map(f => '• ' + esc(f.name)).join('<br>'); $('#si-go', m.b).disabled = !files.length; drawEx(); };
  $('#si-exam', m.b).onchange = () => { drawEx(); const on = $('#si-exam', m.b).checked; $('#si-multi', m.b).disabled = on; if (on) $('#si-multi', m.b).checked = false; $('#si-multirow', m.b).style.opacity = on ? .5 : 1; };
  const drop = $('#si-drop', m.b), inp = $('#si-f', m.b);
  const webFiles = () => files.filter(f => f.name.startsWith('web · '));   // trang web đã lấy: giữ lại khi chọn lại file
  drop.onclick = () => inp.click(); inp.onchange = () => set([...webFiles(), ...inp.files]);
  // Lấy đề từ trang web: máy chủ tải trang (POST /api/web/fetch) → văn bản thuần → thêm vào danh sách như một file .txt, rồi import như mọi file
  const wlog = $('#si-wlog', m.b), wl = (t, c = '') => { wlog.style.display = 'block'; const d = document.createElement('div'); if (c) d.className = c; d.textContent = t; wlog.append(d); wlog.scrollTop = wlog.scrollHeight; };
  $('#si-fetch', m.b).onclick = async () => {
    const urls = [...new Set($('#si-urls', m.b).value.split(/\s+/).map(x => x.trim()).filter(Boolean))];
    if (!urls.length) return toast('Hãy dán ít nhất một link trang web');
    if (urls.length > 20) return toast('Mỗi lần lấy tối đa 20 link');
    const btn = $('#si-fetch', m.b); btn.disabled = true; const got = [];
    for (const [i, u] of urls.entries()) {
      if (!/^https?:\/\//i.test(u)) { wl(`✗ ${u}: link phải bắt đầu bằng http:// hoặc https://`, 'err'); continue; }
      wl(`[${i + 1}/${urls.length}] Đang tải ${u}...`);
      try {
        const r = await LB.api.post('/api/web/fetch', {url: u});
        const n = (r.text.match(/^\s*(Câu|Bài)\s*\d+/gim) || []).length;
        const name = 'web · ' + (r.title || new URL(r.url).hostname).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) + '.txt';
        got.push(new File(['Nguồn: ' + r.url + '\n\n' + r.text], name, {type: 'text/plain'}));
        wl(`✓ ${r.title}: ${r.text.length.toLocaleString('vi-VN')} ký tự, thấy khoảng ${n} câu`, n ? 'ok' : 'warn');
        if (!n) wl('   ⚠ Không thấy dòng “Câu 1…” — trang có thể chỉ là danh sách link hoặc bản xem trước. Hãy mở trang con chứa đề.', 'warn');
        if (r.missing_images) wl(`   ⚠ Trang có ${r.missing_images} hình/công thức dạng ảnh không đọc được thành chữ — chỗ đó ghi “[hình]”, hãy xem lại các câu này sau khi import.`, 'warn');
      } catch (e) { wl(`✗ ${u}: ${e.message}`, 'err'); }
    }
    btn.disabled = false;
    if (got.length) { set([...files, ...got]); toast(`Đã thêm ${got.length} trang vào danh sách — bấm “Bắt đầu import”`); }
  };
  if (opt.web) setTimeout(() => { const w = $('#si-web', m.b); w.scrollIntoView({block: 'center'}); $('#si-urls', m.b).focus(); }, 50);
  drop.ondragover = e => { e.preventDefault(); drop.style.background = '#e0f2fe'; }; drop.ondragleave = () => { drop.style.background = '#f7f8ff'; };
  drop.ondrop = e => { e.preventDefault(); drop.style.background = '#f7f8ff'; set([...webFiles(), ...e.dataTransfer.files]); };
  const fillTp = () => { $('#si-tpl', m.b).innerHTML = topicsFor($('#si-s', m.b).value, $('#si-g', m.b).value).map(t => `<option value="${esc(t)}">`).join(''); };
  $('#si-s', m.b).onchange = fillTp; $('#si-g', m.b).onchange = fillTp; fillTp();
  $('#si-go', m.b).onclick = () => { const labels = {subject: $('#si-s', m.b).value, grade: $('#si-g', m.b).value, topic: $('#si-tp', m.b).value.trim()}, wi = $('#si-img', m.b).checked;
    PARSE_PAIRED = $('#si-sol', m.b).checked ? 'on' : 'auto';
    PARSE_TYPE = $('#si-type', m.b).value;
    let examOpt = null;
    if ($('#si-exam', m.b).checked) {
      const cat = $('#si-cat', m.b).value.trim(), ef = examFiles(), byName = new Map(), used = new Set();
      if (!cat) return toast('Hãy nhập nhóm đề (ví dụ “Đề giữa kì 1”)');
      for (let i = 0; i < ef.length; i++) {
        const no = Math.max(1, Math.floor(+$(`[data-exno="${i}"]`, m.b).value) || 0), nm = $(`[data-exnm="${i}"]`, m.b).value.trim() || `Đề ${no}`;
        if (used.has(no)) return toast(`Hai đề cùng số ${no} — hãy đánh số khác nhau`);
        used.add(no); byName.set(ef[i].name, {no, name: nm});
      }
      examOpt = {cat, byName};
    }
    const aiOn = !!($('#si-ai', m.b) && $('#si-ai', m.b).checked && !$('#si-ai-row', m.b).hidden);
    if (aiOn && !confirm(aiConsent(AI_ST))) return;
    m.close(); importSmart(files, labels, wi, onChange, examOpt, aiOn, !!($('#si-multi', m.b) && $('#si-multi', m.b).checked)); };
}

/* ---- Cắt câu hỏi thủ công từ PDF / ảnh (dùng được cả với PDF scan không có lớp chữ) ----
   Giáo viên kéo chuột chọn vùng từng câu trên trang → chọn dạng + đáp án + nhãn → lưu thành câu hỏi dạng ảnh. */
async function openCropTool(file, defaults, onChange) {
  const SC = 2;   // render ở độ phân giải gấp đôi để ảnh cắt nét
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  let pdf = null, nPages = 1, page = 1, cv = null, pieces = [], added = [], busy = false;
  const cropBatch = 'i' + Date.now().toString(36), cropAt = Math.floor(Date.now() / 1000);
  const loading = modal('<h2>✂ Cắt câu hỏi từ file</h2><p>Đang mở file...</p>', 1);
  try {
    if (isPdf) { const lib = await getPdfLib(); pdf = await lib.getDocument({data: new Uint8Array(await file.arrayBuffer())}).promise; nPages = pdf.numPages; }
  } catch (e) { loading.close(); return toast('Không mở được PDF: ' + (e && e.message || e)); }
  const imgBmp = isPdf ? null : await new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('Không đọc được ảnh')); im.src = URL.createObjectURL(file); }).catch(e => { toast(e.message); return null; });
  if (!isPdf && !imgBmp) { loading.close(); return; }
  const b = loading.b;
  const sel = 'padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px';
  b.innerHTML = `<h2 style="margin:0 0 6px">✂ Cắt câu hỏi · ${esc(file.name)}</h2>
    <div class="lb-note" style="margin-bottom:8px"><b>Cách dùng:</b> kéo chuột (hoặc ngón tay) quanh một câu hỏi trên trang để chọn vùng — câu dài qua trang thì chọn thêm vùng ở trang kế. Chọn dạng câu và đáp án bên phải, rồi bấm <b>Thêm câu vào ngân hàng</b>.</div>
    <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-start">
      <div style="flex:2;min-width:300px">
        <div class="lb-row" style="margin-bottom:6px;align-items:center"><button class="btn btn-outline sm" id="cp-prev">← Trang trước</button><span id="cp-pg" style="font-size:12px"></span><button class="btn btn-outline sm" id="cp-next">Trang sau →</button></div>
        <div id="cp-wrap" style="max-height:68vh;overflow:auto;border:1px solid #cbd5e1;border-radius:8px;background:#f8fafc"><div id="cp-box" style="position:relative;touch-action:none;cursor:crosshair;line-height:0"></div></div></div>
      <div style="flex:1;min-width:260px">
        <div style="font-size:12px;font-weight:700;margin-bottom:4px">Vùng đã chọn cho câu này (<span id="cp-n">0</span>)</div>
        <div id="cp-pieces" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;min-height:24px"></div>
        <label style="font-size:11px;color:#475467">Dạng câu<select id="cp-t" style="${sel};width:100%;margin-top:2px"><option value="mcq">Trắc nghiệm (A–D)</option><option value="tf">Đúng/Sai (4 ý a–d)</option><option value="short">Trả lời ngắn</option><option value="essay">Tự luận</option></select></label>
        <div id="cp-ans" style="margin:8px 0"></div>
        <div style="font-size:11px;color:#475467;margin-bottom:2px">Nhãn của câu</div>${labelForm(defaults, 'cp-lf', true)}
        <label style="font-size:11px;color:#475467;display:block;margin-top:8px">Lời giải (không bắt buộc)<textarea id="cp-sol" rows="2" style="${sel};width:100%;margin-top:2px;font:inherit"></textarea></label>
        <div class="lb-row" style="margin-top:10px"><button class="btn btn-blue" id="cp-add">＋ Thêm câu vào ngân hàng</button><button class="btn btn-outline" id="cp-clear">Bỏ vùng chọn</button></div>
        <div id="cp-log" style="font-size:12px;margin-top:10px;color:#166534"></div>
        <div class="lb-row" style="margin-top:8px"><button class="btn btn-outline sm" id="cp-undo" disabled>↶ Hoàn tác câu vừa thêm</button><button class="btn btn-outline sm" id="cp-done">Xong</button></div></div></div>`;
  const box = $('#cp-box', b), lf = $('#cp-lf', b); bindLabelForm(lf);
  const ansUI = () => {
    const t = $('#cp-t', b).value, a = $('#cp-ans', b);
    a.innerHTML = t === 'mcq' ? `<div style="font-size:11px;color:#475467;margin-bottom:3px">Đáp án đúng</div><div class="lb-row">${'ABCD'.split('').map((l, i) => `<label style="font-size:13px"><input type="radio" name="cp-mc" value="${i}"> <b>${l}</b></label>`).join('')}</div>`
      : t === 'tf' ? `<div style="font-size:11px;color:#475467;margin-bottom:3px">Đáp án từng ý</div><div class="lb-row">${[0, 1, 2, 3].map(i => `<label style="font-size:12px"><b>${'abcd'[i]})</b> <select data-k="${i}" style="${sel}"><option value="-1">?</option><option value="0">Đúng</option><option value="1">Sai</option></select></label>`).join('')}</div>`
      : t === 'short' ? `<label style="font-size:11px;color:#475467">Đáp án (số hoặc chữ ngắn)<input id="cp-sv" style="${sel};width:100%;margin-top:2px" placeholder="ví dụ 22,5"></label>`
      : '<div style="font-size:11px;color:#667085">Tự luận do giáo viên chấm, không cần đáp án.</div>';
  };
  $('#cp-t', b).onchange = ansUI; ansUI();
  const drawPieces = () => {
    $('#cp-n', b).textContent = pieces.length;
    $('#cp-pieces', b).innerHTML = pieces.length ? pieces.map((p, i) => `<span style="font-size:11px;background:#eef0ff;border:1px solid #c9cdf5;border-radius:12px;padding:2px 8px">Tr.${p.page} <a href="#" data-x="${i}" style="color:#b91c1c;text-decoration:none" title="Bỏ vùng này">✕</a></span>`).join('') : '<span style="font-size:11px;color:#98a2b3">Chưa chọn vùng nào — hãy kéo chuột trên trang.</span>';
    $$('[data-x]', b).forEach(a => a.onclick = e => { e.preventDefault(); pieces.splice(+a.dataset.x, 1); drawPieces(); drawBoxes(); });
  };
  const drawBoxes = () => {
    $$('.cp-sel', box).forEach(x => x.remove());
    pieces.forEach((p, i) => { if (p.page !== page) return; const d = document.createElement('div'); d.className = 'cp-sel';
      d.style.cssText = `position:absolute;left:${p.fx * 100}%;top:${p.fy * 100}%;width:${p.fw * 100}%;height:${p.fh * 100}%;border:2px solid #2a2b86;background:rgba(37,99,235,.12);pointer-events:none;line-height:1;font:700 11px sans-serif;color:#2a2b86`;
      d.textContent = ' ' + (i + 1); box.append(d); });
  };
  const show = async n => {
    if (busy) return; busy = true; page = n;
    $('#cp-pg', b).textContent = `Trang ${page}/${nPages}`; $('#cp-prev', b).disabled = page <= 1; $('#cp-next', b).disabled = page >= nPages;
    box.innerHTML = '<div style="padding:30px;font-size:12px;color:#667085;line-height:1.4">Đang vẽ trang...</div>';
    try {
      const c = document.createElement('canvas');
      if (pdf) { const pg = await pdf.getPage(page), vp = pg.getViewport({scale: SC}); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); await pg.render({canvasContext: g, viewport: vp}).promise; }
      else { c.width = imgBmp.naturalWidth; c.height = imgBmp.naturalHeight; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(imgBmp, 0, 0); }
      cv = c; c.style.cssText = 'width:100%;display:block;user-select:none;pointer-events:none'; box.innerHTML = ''; box.append(c); drawBoxes();
    } catch (e) { box.innerHTML = '<div style="padding:30px;color:#b91c1c">Không vẽ được trang: ' + esc(e && e.message || e) + '</div>'; }
    busy = false;
  };
  $('#cp-prev', b).onclick = () => show(page - 1); $('#cp-next', b).onclick = () => show(page + 1);
  // kéo chọn vùng
  let drag = null;
  box.onpointerdown = e => { if (!cv || e.button > 0) return; const r = box.getBoundingClientRect(); drag = {x: e.clientX - r.left, y: e.clientY - r.top, el: document.createElement('div')};
    drag.el.style.cssText = 'position:absolute;border:2px dashed #dc2626;background:rgba(220,38,38,.1);pointer-events:none'; box.append(drag.el); box.setPointerCapture(e.pointerId); };
  box.onpointermove = e => { if (!drag) return; const r = box.getBoundingClientRect(), x = Math.max(0, Math.min(r.width, e.clientX - r.left)), y = Math.max(0, Math.min(r.height, e.clientY - r.top));
    Object.assign(drag.el.style, {left: Math.min(x, drag.x) + 'px', top: Math.min(y, drag.y) + 'px', width: Math.abs(x - drag.x) + 'px', height: Math.abs(y - drag.y) + 'px'}); };
  box.onpointerup = e => { if (!drag) return; const r = box.getBoundingClientRect(), x = Math.max(0, Math.min(r.width, e.clientX - r.left)), y = Math.max(0, Math.min(r.height, e.clientY - r.top));
    drag.el.remove(); const x0 = Math.min(x, drag.x), y0 = Math.min(y, drag.y), w = Math.abs(x - drag.x), h = Math.abs(y - drag.y); drag = null;
    if (w < 14 || h < 10) return;   // bấm nhầm
    const k = cv.width / r.width, c2 = document.createElement('canvas'); c2.width = Math.round(w * k); c2.height = Math.round(h * k);
    const g = c2.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c2.width, c2.height); g.drawImage(cv, Math.round(x0 * k), Math.round(y0 * k), c2.width, c2.height, 0, 0, c2.width, c2.height);
    pieces.push({page, fx: x0 / r.width, fy: y0 / r.height, fw: w / r.width, fh: h / r.height, canvas: c2}); drawPieces(); drawBoxes(); };
  $('#cp-clear', b).onclick = () => { pieces = []; drawPieces(); drawBoxes(); };
  const logAdded = () => { const c = t => added.filter(x => x.t === t).length; $('#cp-log', b).textContent = added.length ? `Đã thêm ${added.length} câu: ${c('mcq')} TN · ${c('tf')} Đ/S · ${c('short')} TLN · ${c('essay')} TL` : ''; $('#cp-undo', b).disabled = !added.length; };
  $('#cp-add', b).onclick = async () => {
    if (!pieces.length) return toast('Hãy kéo chuột chọn vùng của câu hỏi trên trang');
    const t = $('#cp-t', b).value; let ans = null;
    if (t === 'mcq') { const r = b.querySelector('input[name=cp-mc]:checked'); ans = r ? +r.value : null; }
    else if (t === 'tf') { const v = $$('select[data-k]', b).map(s => +s.value); ans = v.every(x => x >= 0) ? v : null; }
    else if (t === 'short') { const v = ($('#cp-sv', b).value || '').trim(); ans = v || null; }
    const W = Math.max(...pieces.map(p => p.canvas.width)), H = pieces.reduce((s, p) => s + p.canvas.height, 0) + 6 * (pieces.length - 1);
    const out = document.createElement('canvas'); out.width = W; out.height = H; const g = out.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    let y = 0; pieces.forEach(p => { g.drawImage(p.canvas, 0, y); y += p.canvas.height + 6; });
    const btn = $('#cp-add', b); btn.disabled = true;
    try {
      const imgId = (await LB.api.post('/api/img', {data: out.toDataURL('image/jpeg', 0.85)})).id;
      const id = 'b' + Date.now().toString(36) + (BID++), sol = ($('#cp-sol', b).value || '').trim();
      const q = {id, src: file.name, lv: 2, batch: cropBatch, at: cropAt, ...readLabelForm(lf), t, img: imgId, q: `Câu hỏi dạng ảnh (${file.name} · #${id.slice(-4)})`, ...(sol ? {sol: esc(sol)} : {})};
      if (t === 'mcq') { q.opts = ['A', 'B', 'C', 'D']; q.ans = ans; }
      else if (t === 'tf') { q.sts = ['Ý a', 'Ý b', 'Ý c', 'Ý d']; q.ans = ans || [null, null, null, null]; }
      else if (t === 'short') q.ans = ans;
      S.bank = S.bank || []; S.bank.push(q); save(); added.push(q);
      pieces = []; drawPieces(); drawBoxes(); logAdded();
      b.querySelectorAll('input[name=cp-mc]').forEach(r => { r.checked = false; }); $$('select[data-k]', b).forEach(s => { s.value = '-1'; }); if ($('#cp-sv', b)) $('#cp-sv', b).value = ''; $('#cp-sol', b).value = '';
      if (t !== 'essay' && ans == null) toast('Đã thêm — câu này chưa có đáp án, hãy nhập sau ở “Quản lý & sửa đáp án”');
    } catch (e) { toast('Không lưu được ảnh: ' + (e && e.message || e)); }
    btn.disabled = false;
  };
  $('#cp-undo', b).onclick = () => { const q = added.pop(); if (!q) return; S.bank = S.bank.filter(x => x.id !== q.id); save(); dropImgs([q]); logAdded(); };
  $('#cp-done', b).onclick = async () => { loading.close(); onChange && onChange(); if (added.length) { await flushBank(); toast(`Đã thêm và lưu ${added.length} câu vào ngân hàng`); openBankManager(onChange, {batch: cropBatch}); } };
  drawPieces(); await show(1);
}

/* ---- Nhãn Môn · Khối · Chuyên đề cho câu hỏi trong ngân hàng ---- */
const SUBJECTS = ['Toán'];
const GRADES = ['6', '7', '8', '9', '10', '11', '12'];
const topicsFor = (s, g) => (TOPICS_CATALOG[s] && TOPICS_CATALOG[s][g]) || [];
// Câu khớp môn/khối đang chọn (câu chưa gắn nhãn cũ vẫn được dùng); nếu chọn chuyên đề thì chỉ lấy các chuyên đề đó (chọn được nhiều)
// Tick đề thi đã import (chế độ trộn): chỉ lấy câu của các đề đó làm ngân hàng, bỏ qua bộ lọc chuyên đề
const bankPool = c => c.examIds && c.examIds.length && !c.examWhole ? (S.bank || []).filter(q => c.examIds.includes(q.examId)) : (S.bank || []).filter(q => (!q.subject || q.subject === c.subject) && (!q.grade || q.grade === c.grade) && (!c.bankTopics || !c.bankTopics.length || c.bankTopics.includes(q.topic || '')));
const TOPIC_NONE = '— Không gắn chuyên đề —', TOPIC_CUSTOM = '➕ Khác (nhập tay)';
function labelForm(v, id, compact) {
  const tps = topicsFor(v.subject, v.grade), list = (!v.topic || tps.includes(v.topic)) ? tps : [v.topic, ...tps];
  const sel = 'padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-size:11px;width:100%;margin-top:2px';
  return `<div class="lbl-form" id="${id}" style="${compact ? 'display:flex;gap:6px;flex-wrap:wrap;align-items:flex-end' : 'display:grid;grid-template-columns:1fr 1fr;gap:8px'}">
    <label style="font-size:10px;color:#475467;${compact ? 'flex:1;min-width:110px' : ''}">Môn<select data-l="subject" style="${sel}">${SUBJECTS.map(s => `<option ${s === v.subject ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
    <label style="font-size:10px;color:#475467;${compact ? 'width:90px' : ''}">Khối<select data-l="grade" style="${sel}">${GRADES.map(g => `<option value="${g}" ${g === v.grade ? 'selected' : ''}>Khối ${g}</option>`).join('')}</select></label>
    <label style="font-size:10px;color:#475467;${compact ? 'flex:2;min-width:160px' : 'grid-column:1/3'}">Chuyên đề<input data-l="topicinput" list="${id}-tpl" value="${esc(v.topic || '')}" placeholder="Chọn hoặc nhập chuyên đề" style="${sel}">
      <datalist id="${id}-tpl">${list.map(t => `<option value="${esc(t)}">`).join('')}</datalist></label></div>`;
}
const lblEl = (root, k) => root.querySelector(`[data-l="${k}"]`);
function readLabelForm(root) {
  let topic = lblEl(root, 'topicinput').value.trim();
  return {subject: lblEl(root, 'subject').value, grade: lblEl(root, 'grade').value, topic};
}
function bindLabelForm(root) {
  if (!root) return;
  const refill = () => {
    const tps = topicsFor(lblEl(root, 'subject').value, lblEl(root, 'grade').value);
    const dl = root.querySelector('datalist');
    if (dl) dl.innerHTML = tps.map(t => `<option value="${esc(t)}">`).join('');
  };
  lblEl(root, 'subject').onchange = refill; lblEl(root, 'grade').onchange = refill;
}
const labelTxt = q => [q.subject, q.grade ? 'Khối ' + q.grade : '', q.topic].filter(Boolean).join(' · ') || 'Chưa gắn nhãn';
function askLabels(files, defaults, onChange) {
  const m = modal(`<h2>🏷 Gắn nhãn cho ${files.length} file</h2>
    <p style="font-size:11px;color:#475467;margin:4px 0">${files.map(f => esc(f.name)).join(', ')}</p>
    <p style="font-size:11px;color:#64748b;margin:6px 0 10px">Toàn bộ câu hỏi trong các file này sẽ được gắn Môn · Khối · Chuyên đề dưới đây. Bạn có thể sửa nhãn từng câu hoặc hàng loạt sau trong “Quản lý & sửa đáp án”.</p>
    ${labelForm(defaults, 'lf-imp')}
    <div class="lb-row" style="margin-top:14px"><button class="btn btn-blue" id="lf-go">Bắt đầu import</button><button class="btn btn-outline" id="lf-cancel">Hủy</button></div>`);
  const root = $('#lf-imp', m.b); bindLabelForm(root);
  $('#lf-cancel', m.b).onclick = m.close;
  $('#lf-go', m.b).onclick = () => { const lab = readLabelForm(root); m.close(); importBankFiles(files, lab, onChange); };
}

async function importBankFiles(files, labels, onChange) {
  const withImg = !$('#cfg-img') || $('#cfg-img').checked;
  const m = modal(`<h2>📄 Import ngân hàng câu hỏi</h2><div class="lb-prog"><span id="ip" style="width:0%"></span></div><div id="il" class="crawl-console" style="display:block;max-height:220px;overflow:auto"></div><div id="idone"></div>`, 1);
  const b = m.b, logBox = $('#il', b), bar = $('#ip', b);
  const log = (t, c = '') => { const d = document.createElement('div'); if (c) d.className = c; d.textContent = t; logBox.append(d); logBox.scrollTop = logBox.scrollHeight; };
  let added = 0, noAns = 0, imgs = 0, warn = 0;
  for (let fi = 0; fi < files.length; fi++) {
    const f = files[fi], seg = v => { bar.style.width = ((fi + v) / files.length * 100) + '%'; };
    log(`[${fi + 1}/${files.length}] Đang đọc ${f.name}...`);
    try {
      const isPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
      let text, ext = null;
      if (isPdf) { ext = await extractPdfText(f, (p, n) => seg(p / n * 0.5)); text = ext.text; } else text = await f.text();
      if (text.replace(/\s/g, '').length < 40) { log('✗ Không đọc được chữ — có thể là PDF dạng ảnh scan (cần OCR) hoặc file rỗng.', 'err'); continue; }
      PARSE_TYPE = 'auto';
      const res = parseQuestionBank(text, f.name, !!(ext && withImg), ext && ext.lines);
      if (!res.questions.length) { log('✗ Không nhận diện được câu hỏi nào (cần dạng "Câu 1. ... A. ... B. ...").', 'err'); continue; }
      res.questions.forEach(q => Object.assign(q, labels));
      let nImg = 0;
      if (ext && withImg) {
        log(`Đang cắt ảnh ${res.questions.length} câu hỏi từ PDF...`);
        try { nImg = await attachImages(ext, res.questions, (i, n) => seg(0.5 + i / n * 0.5)); }
        catch (e) { log('⚠ Không cắt được ảnh (' + (e && e.message || e) + ') — dùng văn bản thuần.', 'warn'); res.questions.forEach(q => { delete q._rs; delete q._ss; }); }
      }
      essayDone(res.questions);
      const before = new Set((S.bank || []).map(x => x.id)), n = addToBank(res.questions), d = res.questions.length - n;
      const kept = new Set((S.bank || []).map(x => x.id));
      dropImgs(res.questions.filter(q => !kept.has(q.id)));   // dọn ảnh của câu trùng
      added += n; noAns += res.questions.filter(q => !hasAns(q)).length; imgs += nImg; warn += res.questions.filter(q => q.warn).length;
      log(`✓ ${f.name}: nhận diện ${res.stats.total} câu (${res.stats.mcq} TN · ${res.stats.tf} Đ/S · ${res.stats.short} TLN · ${res.stats.essay} TL), thêm mới ${n}${d ? `, bỏ ${d} câu trùng` : ''}${nImg ? `, đã cắt ảnh ${nImg} câu` : ''}.`, 'ok');
    } catch (e) { log('✗ Lỗi: ' + (e && e.message || e), 'err'); }
    seg(1);
  }
  onChange && onChange();
  $('#idone', b).innerHTML = `<p style="margin:10px 0 6px"><b>Đã thêm ${added} câu vào ngân hàng</b> (tổng ${(S.bank || []).length} câu${imgs ? `, ${imgs} câu có ảnh cắt từ PDF` : ''}).</p>`
    + (noAns ? `<div class="lb-note">⚠ ${noAns} câu chưa nhận diện được đáp án (file không có bảng đáp án hoặc có định dạng lạ). Hãy mở “Quản lý ngân hàng” để chọn đáp án đúng — nếu không, hệ thống chỉ dùng các câu này khi thiếu câu có đáp án và sẽ không chấm tự động.</div>` : '')
    + (imgs ? `<div class="lb-note">Câu có ảnh sẽ hiện đúng công thức/hình vẽ như đề gốc. Phương án trắc nghiệm nằm trong ảnh nên giữ nguyên thứ tự A-B-C-D (không đảo phương án).</div>` : '')
    + (warn ? `<div class="lb-note">⚠ ${warn} câu có công thức nhưng không có ảnh — chữ có thể bị lỗi, hãy kiểm tra trong màn hình quản lý.</div>` : '')
    + `<div class="lb-row"><button class="btn btn-blue" id="ib-mg">🗂 Xem & sửa ngân hàng</button><button class="btn btn-outline" id="ib-cl">Đóng</button></div>`;
  $('#ib-cl', b).onclick = m.close;
  $('#ib-mg', b).onclick = () => { m.close(); openBankManager(onChange); };
}

// Đọc chuỗi đáp án nhập nhanh → Map(số thứ tự → đáp án). Mục sai định dạng được trả về trong bad.
//   tf:    1ĐĐSS;2SĐĐS;3SSSS      mcq:   1A;2B;3C   (hoặc 1A 2B 3C)      short: 1.0,4;2.123;3.-5
// Hộp thoại phụ: khác modal(), không đóng các hộp thoại đang mở (dùng trong cửa sổ Quản lý ngân hàng để không mất thay đổi chưa lưu)
function subModal(html) {
  const o = document.createElement('div'); o.className = 'lb-overlay'; o.dataset.locked = '1'; o.style.zIndex = '1200';
  o.innerHTML = `<div class="lb-modal"><div class="lb-body">${html}</div></div>`; document.body.append(o);
  return {b: o.querySelector('.lb-body'), close: () => o.remove()};
}
/* Nhập đáp án nhiều đề cùng lúc: "De1.I.01.A;De1.II.01.ĐĐSS;De1.III.01.0,5" = đề 1 · phần I (TN) câu 1 = A · phần II (Đ/S) câu 1 = Đ Đ S S · phần III (TLN) câu 1 = 0,5.
   pool = các câu đang lọc; "De1" là đề có examNo = 1; số câu tính theo thứ tự trong đề, trong từng phần. */
function applyExamKey(raw, pool) {
  const exams = new Map(), PART = {I: 'mcq', II: 'tf', III: 'short'}, res = {ok: 0, over: 0, bad: [], touched: []};
  pool.forEach(q => { const s = exams.get(q.examNo) || exams.set(q.examNo, new Set()).get(q.examNo); s.add(q.examId); });
  String(raw || '').split(/[;\n]+/).map(s => s.trim()).filter(Boolean).forEach(it => {
    const m = /^(?:de|đề)\s*(\d+)\s*[.:\-\/]\s*(III|II|I)\s*[.:\-\/]\s*(\d+)\s*[.:\-\/=]\s*(.+)$/i.exec(it);
    if (!m) return res.bad.push(`${it} — sai định dạng`);
    const no = +m[1], part = m[2].toUpperCase(), idx = +m[3], val = m[4].trim(), ids = exams.get(no);
    if (!ids) return res.bad.push(`${it} — không có đề số ${no}`);
    if (ids.size > 1) return res.bad.push(`${it} — có nhiều đề cùng số ${no}, hãy lọc theo Nguồn trước`);
    const id = [...ids][0], qs = pool.filter(x => x.examId === id && x.t === PART[part]), q = qs[idx - 1];
    if (!q) return res.bad.push(`${it} — đề ${no} phần ${part} chỉ có ${qs.length} câu`);
    let ans;
    if (part === 'I') { const L = val.toUpperCase().replace(/\s+/g, ''); if (!/^[A-D]$/.test(L)) return res.bad.push(`${it} — đáp án trắc nghiệm phải là A, B, C hoặc D`); ans = 'ABCD'.indexOf(L); }
    else if (part === 'II') {
      const cs = val.toUpperCase().replace(/ĐÚNG/g, 'Đ').replace(/SAI/g, 'S').replace(/D/g, 'Đ').replace(/[^ĐS]/g, '').split('').map(c => c === 'Đ' ? 0 : 1), need = isTfg(q) ? 4 : 1;
      if (cs.length !== need) return res.bad.push(`${it} — cần ${need} ý Đ/S`);
      ans = need === 1 ? cs[0] : cs;
    } else { ans = val.replace(/\s+/g, '').replace(/^(-?\d+)\.(\d+)$/, '$1,$2'); if (!ans) return res.bad.push(`${it} — thiếu đáp án`); }
    if (hasAns(q)) res.over++;
    q.ans = ans; res.ok++; res.touched.push(q);
  });
  return res;
}

function parseQuickKey(kind, raw) {
  const map = new Map(), bad = [];
  if (kind === 'short') {
    raw.split(/[;\n]+/).map(s => s.trim()).filter(Boolean).forEach(it => {
      const m = /^(\d+)\s*[.:)=]\s*(.+)$/.exec(it);
      if (!m) return bad.push(it);
      if (/^[?？\s]*$/.test(m[2])) return;   // “20.?” = chưa biết đáp án câu này → bỏ qua, không ghi
      map.set(+m[1], m[2].trim());
    });
    return {map, bad};
  }
  const txt = raw.toUpperCase().replace(/ĐÚNG/g, 'Đ').replace(/SAI/g, 'S');
  if (kind === 'mcq') {
    for (const m of txt.matchAll(/(\d+)\s*[.:)\-]?\s*([A-D])(?![A-ZÀ-Ỵ])/g)) map.set(+m[1], m[2]);
    if (!map.size) {   // không có số thứ tự: gán lần lượt A B C D...
      const ls = (txt.replace(/\d+/g, ' ').match(/(?:^|[^A-ZÀ-Ỵ])([A-D])(?![A-ZÀ-Ỵ])/g) || []).map(x => x.trim().slice(-1));
      ls.forEach((l, i) => map.set(i + 1, l));
    }
    return {map, bad};
  }
  let items = txt.split(/[;\n]+/).map(s => s.trim()).filter(Boolean);
  if (items.length === 1) items = [...txt.replace(/\s+/g, '').matchAll(/\d+[.:)\-]?[ĐS?]{4}/g)].map(m => m[0]);
  items.forEach(it => {
    const m = /^(\d+)\s*[.:)\-]?\s*(.*)$/.exec(it);
    if (!m) return bad.push(it);
    const cs = m[2].replace(/(^|[^A-ZÀ-Ỵ])[A-D]\s*[)\-:.]/g, '$1').match(/[ĐS?]/g) || [];   // ? = chưa biết ý đó (giữ nguyên đáp án cũ nếu có)
    if (cs.length !== 4) return bad.push(it);
    if (cs.every(c => c === '?')) return;
    map.set(+m[1], cs.map(c => c === 'Đ' ? 0 : c === 'S' ? 1 : null));
  });
  return {map, bad};
}

// Đổi dạng câu hỏi: trắc nghiệm = 4 phương án A–D · đúng/sai = 4 ý a–d · trả lời ngắn = chỉ có câu hỏi + đáp án · tự luận
function setQType(q, t) {
  if (q.t === t && (t !== 'mcq' || (q.opts && q.opts.length >= 3)) && (t !== 'tf' || isTfg(q))) return;
  const img = !!q.img;
  q.t = t;
  if (t === 'mcq') { delete q.sts; if (!q.opts || q.opts.length < 3 || (q.opts.length === 2)) q.opts = img ? ['A', 'B', 'C', 'D'] : ['Phương án A', 'Phương án B', 'Phương án C', 'Phương án D']; q.ans = null; }
  else if (t === 'tf') { delete q.opts; if (!Array.isArray(q.sts) || q.sts.length !== 4) q.sts = ['Ý a', 'Ý b', 'Ý c', 'Ý d']; q.ans = [null, null, null, null]; }
  else { delete q.opts; delete q.sts; q.ans = t === 'short' ? '' : null; }
  delete q.warn;
}
// opts.batch: chỉ hiện các câu của một lần import (để xử lý riêng, không lẫn câu cũ)
const latestBatch = () => { let best = null; (S.bank || []).forEach(q => { if (q.batch && (!best || (q.at || 0) >= best.at)) best = {id: q.batch, at: q.at || 0}; }); return best && best.id; };
function openBankManager(onChange, opts) {
  opts = opts || {};
  const TYL = {mcq: 'Trắc nghiệm', tf: 'Đúng/Sai', short: 'Trả lời ngắn', essay: 'Tự luận'}, LVL = [[1, 'Nhận biết'], [2, 'Thông hiểu'], [3, 'Vận dụng'], [4, 'Vận dụng cao']];
  const st = {f: 'all', q: '', p: 0, s: 'all', g: 'all', tp: 'all', b: opts.batch || 'all', x: opts.exam || 'all', ids: opts.ids ? new Set(opts.ids) : null, title: opts.title || ''}, PER = 15;   // ids + title: chỉ xem một nhóm câu (vd. một chuyên đề)   // x: chỉ xem một đề thi đã import (theo mã đề)
  const sel = new Set(), pinned = new Set(), solOpen = new Set(), bar = {t: '', lv: '', subject: '', grade: '', topic: ''};
  let lastSel = null;
  const m = modal('', 1, true), b = m.b;   // khóa: chỉ đóng bằng nút “Đóng” để không mất thay đổi chưa lưu
  HOLD_SYNC = true; PENDING_DROP = [];     // chế độ lưu thủ công: mọi chỉnh sửa chỉ ghi lên máy chủ khi bấm “Lưu thay đổi”
  const eqf = (v, val) => val === 'all' || (val === 'none' ? !v : v === val);
  const matches = q => (st.f === 'all' || (st.f === 'noans' ? !hasAns(q) : st.f === 'ai' ? !!q.aiAns : q.t === st.f))
    && (st.b === 'all' || (st.b === 'none' ? !q.batch : q.batch === st.b))
    && (st.x === 'all' || q.examId === st.x)
    && (!st.ids || st.ids.has(q.id))
    && eqf(q.subject, st.s) && eqf(q.grade, st.g) && eqf(q.topic, st.tp)
    && (!st.q || (q.q + ' ' + (q.opts || []).join(' ')).toLowerCase().includes(st.q.toLowerCase()));
  // câu vừa chỉnh sửa được “ghim” lại trong danh sách đến khi đổi bộ lọc → không biến mất / nhảy chỗ khi đổi dạng
  const list = () => { const r = (S.bank || []).filter(q => matches(q) || pinned.has(q.id)); return st.x === 'all' ? r : r.sort((a, c) => (a.examIdx || 0) - (c.examIdx || 0)); };   // xem một đề: đúng thứ tự câu trong đề
  const dirtyN = () => { const cur = bankJson(); let n = 0; cur.forEach((js, id) => { if (bankSnap.get(id) !== js) n++; }); bankSnap.forEach((_, id) => { if (!cur.has(id)) n++; }); return n; };
  const warnUnload = e => { if (dirtyN()) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', warnUnload);
  const dropLater = qs => { const w = qs.filter(q => q.img || q.solImg); if (HOLD_SYNC) PENDING_DROP.push(...w); else dropImgs(w); };
  const finish = () => { HOLD_SYNC = false; window.removeEventListener('beforeunload', warnUnload); m.close(); onChange && onChange(); };
  const revert = () => { S.bank = [...bankSnap.values()].map(js => JSON.parse(js)); PENDING_DROP = []; sel.clear(); pinned.clear(); save(); onChange && onChange(); };
  const doSave = async () => {
    const n = dirtyN(); if (!n) { toast('Không có thay đổi nào cần lưu'); return true; }
    const btn = $('#bk-save', b); if (btn) { btn.disabled = true; btn.textContent = 'Đang lưu...'; }
    await flushBank();
    if (dirtyN()) { toast('Chưa lưu được hết — kiểm tra kết nối rồi bấm Lưu lại'); drawHead(); return false; }
    if (PENDING_DROP.length) { dropImgs(PENDING_DROP); PENDING_DROP = []; }
    toast(`✓ Đã lưu ${n} thay đổi lên máy chủ`); drawHead(); return true;
  };
  const optsOf = (arr, cur, allLabel, fmtF) => `<option value="all" ${cur === 'all' ? 'selected' : ''}>${allLabel}</option><option value="none" ${cur === 'none' ? 'selected' : ''}>(Chưa gắn nhãn)</option>${arr.map(x => `<option value="${esc(x)}" ${cur === x ? 'selected' : ''}>${esc(fmtF ? fmtF(x) : x)}</option>`).join('')}`;
  const SELS = 'padding:4px;border:1px solid #cbd5e1;border-radius:6px;font-size:10px';
  const INP = 'padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:10px';
  const ctl = q => {
    if (q.t === 'essay') return `<label title="Điểm của câu theo thang điểm của đề (để trống = 1 phần như các câu khác)">Điểm <input data-f="pts" inputmode="decimal" value="${q.pts ? String(q.pts).replace('.', ',') : ''}" placeholder="—" style="width:58px;${INP}"></label>`;
    if (isTfg(q)) return q.sts.map((_, i) => `<select data-f="ans4" data-k="${i}" title="Ý ${'abcd'[i]}" style="${SELS}"><option value="-1">${'abcd'[i]}: ?</option><option value="0" ${q.ans && q.ans[i] === 0 ? 'selected' : ''}>${'abcd'[i]}: Đúng</option><option value="1" ${q.ans && q.ans[i] === 1 ? 'selected' : ''}>${'abcd'[i]}: Sai</option></select>`).join('');
    if (q.t === 'short') return `<input data-f="ans" value="${esc(q.ans == null ? '' : q.ans)}" placeholder="Đáp án đúng" style="width:130px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:10px">`;
    const labels = q.t === 'tf' ? ['Đúng', 'Sai'] : (q.opts || []).map((_, j) => 'ABCD'[j]);
    return `<select data-f="ans" style="${SELS}"><option value="-1">— Đáp án? —</option>${labels.map((l, j) => `<option value="${j}" ${q.ans === j ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  };
  const drawHead = () => {
    const h = $('#bk-head', b); if (!h) return; const n = dirtyN();
    h.innerHTML = `<h2 style="margin:0;font-size:18px;flex:1;min-width:200px">🗂 Quản lý ngân hàng câu hỏi (${(S.bank || []).length} câu)</h2>
      ${n ? `<span class="pill warn">● ${n} thay đổi chưa lưu</span>` : '<span class="pill ok">✓ Đã lưu</span>'}
      <button class="btn btn-blue sm" id="bk-save" data-bk="save" ${n ? '' : 'disabled'}>💾 Lưu thay đổi</button>
      <button class="btn btn-outline sm" data-bk="revert" ${n ? '' : 'disabled'}>↶ Hủy thay đổi</button>
      <button class="btn btn-outline sm" data-bk="close">Đóng</button>`;
  };
  const draw = reset => {
    const old = $('#bk-list', b), keep = old && !reset ? old.scrollTop : 0;
    const all = S.bank || [], L = list(), pages = Math.max(1, Math.ceil(L.length / PER));
    st.p = Math.max(0, Math.min(st.p, pages - 1));
    const aiN = all.filter(q => q.aiAns).length, noans = all.filter(q => !hasAns(q)).length, off = st.p * PER, nSel = all.filter(q => sel.has(q.id)).length;
    const rows = L.slice(off, off + PER).map((q, ri) => {
      const on = sel.has(q.id);
      return `<div class="bk-row" data-id="${esc(q.id)}" style="border:1px solid ${on ? '#60a5fa' : hasAns(q) ? '#e2e8f0' : '#fca5a5'};border-radius:8px;padding:8px;margin-bottom:6px;background:${on ? '#eef0ff' : hasAns(q) ? '#fff' : '#fff7f7'}">
        <label style="display:flex;gap:6px;align-items:center;font-size:11px;margin-bottom:4px;cursor:pointer"><input type="checkbox" data-sel="${esc(q.id)}" ${on ? 'checked' : ''}> <b>#${off + ri + 1}</b> <span style="color:#667085">${TYL[q.t]}${q.lv ? ' · ' + (LVL.find(x => x[0] === q.lv) || [0, ''])[1] : ''}</span></label>
        ${imgq(q) ? `<img src="${imgSrc(q.img)}" style="max-width:100%;display:block;border:1px solid #e2e8f0;border-radius:4px"><div style="font-size:9px;color:#98a2b3;margin-top:2px">🖼 Ảnh cắt từ PDF — phương án A/B/C/D nằm trong ảnh</div>` : `<div data-f="stem" contenteditable="true" title="Bấm vào để sửa nội dung" style="font-size:11px;line-height:1.5;outline:none;border-bottom:1px dashed #e2e8f0">${q.q}</div>
        ${isTfg(q) ? `<div style="font-size:11px;margin:3px 0">${q.sts.map((s, i) => `<div><b>${'abcd'[i]})</b> <span data-f="st" data-k="${i}" contenteditable="true" style="outline:none;border-bottom:1px dashed #e2e8f0">${esc(s)}</span></div>`).join('')}</div>` : ''}
        ${q.t === 'mcq' ? `<div style="font-size:10px;color:#475467;margin:3px 0">${q.opts.map((o, j) => `<span style="margin-right:12px">${'ABCD'[j]}. <span data-f="opt" data-k="${j}" contenteditable="true" style="outline:none;border-bottom:1px dashed #e2e8f0">${esc(o)}</span></span>`).join('')}</div>` : ''}`}
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:5px;font-size:10px">
          <select data-f="t" style="${SELS}">${ORD.map(t => `<option value="${t}" ${q.t === t ? 'selected' : ''}>${TYL[t]}</option>`).join('')}</select>
          ${ctl(q)}
          <select data-f="subject" title="Môn" style="${SELS}"><option value="">— Môn —</option>${SUBJECTS.map(s => `<option ${q.subject === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select>
          <select data-f="grade" title="Khối" style="${SELS}"><option value="">— Khối —</option>${GRADES.map(g => `<option value="${g}" ${q.grade === g ? 'selected' : ''}>Khối ${g}</option>`).join('')}</select>
          <input data-f="topic" list="bk-tpl" value="${esc(q.topic || '')}" placeholder="Chuyên đề" title="Chuyên đề (chọn gợi ý hoặc gõ tay)" style="width:170px;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;font-size:10px">
          <select data-f="lv" title="Mức độ (dùng để xếp bài cá nhân hóa)" style="${SELS}">${LVL.map(([v, l]) => `<option value="${v}" ${(q.lv || 2) === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <button class="btn btn-outline" data-bk="del" style="font-size:9px;padding:3px 8px">✕ Xóa</button>
          ${q.aiAns ? `<span class="pill warn" title="${esc(q.aiAns.n || 'Đáp án do AI giải — cần giáo viên xem lại')}">🤖 AI · tin cậy ${AI_CONF[q.aiAns.c] || '?'} · cần xem lại</span><button class="btn btn-outline" data-bk="ai-ok" style="font-size:9px;padding:3px 8px">✓ Đã kiểm tra</button>` : ''}
          ${q.warn ? '<span style="color:#b45309;font-weight:700" title="Có thể thiếu/sai phương án hoặc công thức — hãy đối chiếu đề gốc và sửa lại.">⚠ Kiểm tra lại</span>' : ''}
          ${q.examId ? `<span class="pill" style="background:#e0e7ff;color:#3730a3" title="Câu thuộc đề thi — dùng khi nhập đáp án theo đề">${esc(q.examName || 'Đề')} · De${q.examNo}.${q.examPart}.${String(q.examIdx || 0).padStart(2, '0')}</span>` : ''}
          <span style="color:#98a2b3">${esc(q.src || '')}</span>
        </div>
        ${q.t === 'essay' ? `<div class="bk-parts" style="margin-top:5px;padding:6px 8px;border:1px dashed #cbd5e1;border-radius:6px;font-size:10px">
          <div style="color:#475467;margin-bottom:3px"><b>Đáp số từng ý</b> — ý có đáp số được máy tự chấm khi học sinh nhập đúng; để trống đáp số = giáo viên chấm tay. Nhiều giá trị ngăn bằng “;”, số thập phân dùng dấu phẩy.</div>
          ${(q.parts || []).map((p, i) => `<div style="display:flex;gap:4px;align-items:center;margin:2px 0;flex-wrap:wrap">
            <input data-f="pk" data-k="${i}" value="${esc(p.k || '')}" placeholder="Ý" title="Nhãn ý (vd. a, 1b)" style="width:44px;${INP}">
            <input data-f="pa" data-k="${i}" value="${esc(p.ans || '')}" placeholder="Đáp số (trống = chấm tay)" style="width:170px;${INP}">
            <input data-f="pp" data-k="${i}" inputmode="decimal" value="${p.pts == null ? '' : String(p.pts).replace('.', ',')}" placeholder="điểm" title="Điểm của ý (để trống = chia đều phần còn lại)" style="width:58px;${INP}">
            <button class="btn btn-outline" data-bk="part-del" data-k="${i}" style="font-size:9px;padding:2px 7px">✕</button></div>`).join('')}
          <button class="btn btn-outline" data-bk="part-add" style="font-size:9px;padding:2px 8px;margin-top:2px">+ Thêm ý</button></div>` : ''}
        <details data-solbox="${esc(q.id)}" ${solOpen.has(q.id) ? 'open' : ''} style="margin-top:5px;font-size:10px"><summary style="cursor:pointer;font-weight:700;color:${!q.solImg && solGarbled(q) ? '#b45309' : hasSol(q) ? '#166534' : '#98a2b3'}">📘 Lời giải chi tiết${q.solImg ? ' · có ảnh' : solGarbled(q) ? ' · ⚠ chữ bị vỡ công thức, học sinh không thấy' : q.sol ? '' : ' · chưa có (bấm để thêm)'}</summary>
          ${!q.solImg && solGarbled(q) ? `<div style="margin-top:4px;padding:6px 8px;border-radius:6px;background:#fff7ed;color:#9a3412;font-size:11px">⚠ Lời giải này có công thức; khi đọc chữ từ PDF, phân số, tích phân, π… bị tách thành ký hiệu rời nên không đọc được và <b>không hiện cho học sinh</b>. Cách sửa: <b>import lại file ${esc(q.src || 'gốc')}</b> (để tick “Giữ nguyên định dạng”) — hệ thống tự bổ sung <b>ảnh lời giải</b> vào câu này, không tạo câu trùng; hoặc gõ lại lời giải ở ô dưới.</div>` : ''}
          ${q.solImg ? `<img src="${imgSrc(q.solImg)}" alt="Ảnh lời giải" style="max-width:100%;display:block;border:1px solid #bbf7d0;border-radius:4px;margin-top:4px"><button class="btn btn-outline" data-bk="del-solimg" style="font-size:9px;padding:2px 8px;margin-top:3px">✕ Bỏ ảnh lời giải</button>` : ''}
          <div data-f="sol" contenteditable="true" data-ph="Gõ lời giải chi tiết cho câu này (học sinh xem khi xem lại bài)..." title="Bấm vào để sửa lời giải" style="min-height:22px;border:1px dashed #cbd5e1;border-radius:6px;padding:4px 6px;margin-top:4px;font-size:11px;line-height:1.5;outline:none">${q.sol || ''}</div>
        </details></div>`;
    }).join('');
    const KEEP = '<option value="">— giữ nguyên —</option>';
    // nguồn = từng lần import (mới nhất lên đầu); câu cũ chưa có mã lần import gom vào “Câu cũ”
    const groups = new Map(); all.forEach(q => { const k = q.batch || 'none'; const g = groups.get(k) || {n: 0, at: q.at || 0, src: q.src || ''}; g.n++; groups.set(k, g); });
    const srcOpts = [...groups.entries()].filter(([k]) => k !== 'none').sort((x, y) => y[1].at - x[1].at)
      .map(([k, g]) => `<option value="${esc(k)}" ${st.b === k ? 'selected' : ''}>${g.at ? LB.fmtDate(g.at) + ' · ' : ''}${esc(g.src || 'import')} (${g.n} câu)</option>`).join('')
      + (groups.has('none') ? `<option value="none" ${st.b === 'none' ? 'selected' : ''}>Câu cũ / thêm tay (${groups.get('none').n})</option>` : '');
    const scoped = st.b !== 'all';
    b.innerHTML = `<div id="bk-head" style="position:sticky;top:0;z-index:3;background:#fff;padding:6px 0 8px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;border-bottom:1px solid #e2e8f0"></div>
      ${st.ids ? `<div class="lb-note" style="margin:8px 0 0;background:#eef0ff;border-color:#c9cdf5;color:#2a2b86">📚 Đang xem <b>${esc(st.title)}</b> (${all.filter(q => st.ids.has(q.id)).length} câu). Bấm vào từng câu để xem chi tiết, sửa đáp án, dạng câu, chuyên đề, lời giải rồi bấm <b>Lưu thay đổi</b>. <a href="#" data-bk="show-all">Xem toàn bộ ngân hàng</a></div>` : ''}
      ${st.x !== 'all' ? `<div class="lb-note" style="margin:8px 0 0;background:#eef0ff;border-color:#c9cdf5;color:#2a2b86">📑 Đang xem <b>${esc(((all.find(q => q.examId === st.x) || {}).examCat || 'Đề thi') + ' · ' + ((all.find(q => q.examId === st.x) || {}).examName || ''))}</b> (${all.filter(q => q.examId === st.x).length} câu, đúng thứ tự trong đề). Bấm vào từng câu để xem chi tiết, sửa đáp án, dạng câu, lời giải rồi bấm <b>Lưu thay đổi</b>. <a href="#" data-bk="show-all">Xem toàn bộ ngân hàng</a></div>` : ''}
      ${scoped ? `<div class="lb-note" style="margin:8px 0 0">📌 Đang chỉ hiện <b>${L.length}</b> câu của một lần import để bạn xử lý riêng — các câu import trước đó đã được lưu trong ngân hàng và đang được ẩn. <a href="#" data-bk="show-all">Xem toàn bộ ngân hàng (${all.length} câu)</a></div>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0">
        <select id="bk-b" title="Lọc theo lần import / file nguồn" style="padding:6px;border:1px solid #a5aaf0;border-radius:6px;font-size:11px;max-width:260px;background:#eef0ff"><option value="all" ${st.b === 'all' ? 'selected' : ''}>Nguồn: tất cả (${all.length})</option>${srcOpts}</select>
        ${scoped ? `<button class="btn btn-outline" data-bk="del-batch" style="font-size:10px;padding:5px 10px;color:#b91c1c;border-color:#fca5a5" title="Xóa mọi câu thuộc lần import / file đang chọn ở ô Nguồn">🗑 Xóa cả file import này (${all.filter(q => st.b === 'none' ? !q.batch : q.batch === st.b).length} câu)</button>` : ''}
        <select id="bk-f" style="padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-size:11px">
          <option value="all" ${st.f === 'all' ? 'selected' : ''}>Tất cả (${all.length})</option>
          ${ORD.map(t => `<option value="${t}" ${st.f === t ? 'selected' : ''}>${TYL[t]} (${all.filter(q => q.t === t).length})</option>`).join('')}
          <option value="noans" ${st.f === 'noans' ? 'selected' : ''}>Chưa có đáp án (${noans})</option>
          ${aiN || st.f === 'ai' ? `<option value="ai" ${st.f === 'ai' ? 'selected' : ''}>🤖 Đáp án AI chưa xác nhận (${aiN})</option>` : ''}
        </select>
        <select id="bk-s" style="padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-size:11px">${optsOf(SUBJECTS, st.s, 'Mọi môn')}</select>
        <select id="bk-g" style="padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-size:11px">${optsOf(GRADES, st.g, 'Mọi khối', g => 'Khối ' + g)}</select>
        <select id="bk-tp" style="padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-size:11px;max-width:200px">${optsOf([...new Set(all.map(q => q.topic).filter(Boolean))], st.tp, 'Mọi chuyên đề')}</select>
        <input id="bk-q" value="${esc(st.q)}" placeholder="Tìm trong câu hỏi... (Enter)" style="flex:1;min-width:160px;padding:6px;border:1px solid #cbd5e1;border-radius:6px;font-size:11px">
        <button class="btn btn-blue" data-bk="quick-mcq" style="font-size:10px;padding:5px 10px" title="Dán chuỗi đáp án, ví dụ: 1A 2B 3C 4D...">✎ Nhập nhanh đáp án TN</button>
        <button class="btn btn-blue" data-bk="quick-tf" style="font-size:10px;padding:5px 10px" title="Ví dụ: 1ĐĐSS;2SĐĐS;3SSSS">✎ Nhập nhanh đáp án Đ/S</button>
        <button class="btn btn-blue" data-bk="quick-short" style="font-size:10px;padding:5px 10px" title="Ví dụ: 1.0,4;2.123;3.-5">✎ Nhập nhanh đáp án TLN</button>
        <button class="btn btn-blue" data-bk="auto-lv" style="font-size:10px;padding:5px 10px" title="Tự gán Nhận biết / Thông hiểu / Vận dụng / Vận dụng cao cho các câu đang chọn (hoặc đang lọc) dựa vào vị trí trong đề và nội dung câu">🎯 Tự phân mức độ</button>
        <button class="btn btn-blue" data-bk="ai-solve" style="font-size:10px;padding:5px 10px;background:#4f46e5" title="Nhờ AI (Claude) giải đáp án cho các câu đang chọn (hoặc đang lọc) mà chưa có đáp án">🤖 AI giải câu chưa có đáp án</button>
        ${aiN ? `<button class="btn btn-outline" data-bk="ai-ok-all" style="font-size:10px;padding:5px 10px;color:#3730a3;border-color:#a5b4fc">✓ Xác nhận đáp án AI đang lọc/chọn</button>` : ''}
        <button class="btn btn-blue" data-bk="quick-exam" style="font-size:10px;padding:5px 10px" title="Dán đáp án nhiều đề cùng lúc, ví dụ: De1.I.01.A;De1.II.01.ĐĐSS;De1.III.01.0,5">✎ Nhập đáp án theo đề</button>
        <button class="btn btn-outline" data-bk="del-noans" style="font-size:10px;padding:5px 10px">Xóa câu chưa có đáp án</button>
        <button class="btn btn-outline" data-bk="del-all" style="font-size:10px;padding:5px 10px;color:#b91c1c">Xóa toàn bộ</button>
      </div>
      <div style="background:#eef0ff;border:1px solid #c9cdf5;border-radius:8px;padding:8px;margin-bottom:8px">
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;font-size:11px;margin-bottom:6px"><b style="color:#2a2b86">☑ Chọn nhiều câu:</b>
          <button class="btn btn-outline" data-bk="sel-all" style="font-size:10px;padding:4px 9px">Tất cả ${L.length} câu đang lọc</button>
          <button class="btn btn-outline" data-bk="sel-page" style="font-size:10px;padding:4px 9px">Chỉ trang này</button>
          <button class="btn btn-outline" data-bk="sel-none" style="font-size:10px;padding:4px 9px">Bỏ chọn</button>
          <span style="color:#475467">Đã chọn <b>${nSel}</b> câu · giữ <b>Shift</b> khi tick để chọn một dải liên tiếp</span></div>
        <div style="display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap">
          <label style="font-size:10px;color:#475467">Dạng<select id="bulk-t" style="${SELS};display:block">${KEEP}${ORD.map(t => `<option value="${t}" ${bar.t === t ? 'selected' : ''}>${TYL[t]}</option>`).join('')}</select></label>
          <label style="font-size:10px;color:#475467">Mức độ<select id="bulk-lv" style="${SELS};display:block">${KEEP}${LVL.map(([v, l]) => `<option value="${v}" ${bar.lv == v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
          <label style="font-size:10px;color:#475467">Môn<select id="bulk-s" style="${SELS};display:block">${KEEP}${SUBJECTS.map(s => `<option ${bar.subject === s ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
          <label style="font-size:10px;color:#475467">Khối<select id="bulk-g" style="${SELS};display:block">${KEEP}${GRADES.map(g => `<option value="${g}" ${bar.grade === g ? 'selected' : ''}>Khối ${g}</option>`).join('')}</select></label>
          <label style="font-size:10px;color:#475467">Chuyên đề<input id="bulk-tp" list="bk-tpl" value="${esc(bar.topic)}" placeholder="giữ nguyên" style="${SELS};display:block;width:170px"></label>
          <button class="btn btn-blue" data-bk="bulk-apply" style="font-size:11px;padding:7px 14px" ${nSel ? '' : 'disabled'}>Áp dụng cho ${nSel} câu đã chọn</button>
          <button class="btn btn-outline" data-bk="bulk-del" style="font-size:11px;padding:7px 14px;color:#b91c1c;border-color:#fca5a5" ${nSel ? '' : 'disabled'}>🗑 Xóa ${nSel} câu đã chọn</button></div>
        <div style="font-size:10px;color:#64748b;margin-top:4px">Chỉ thuộc tính nào bạn chọn mới được đổi, mục “giữ nguyên” thì để nguyên. Đổi dạng sẽ xóa đáp án cũ của câu đó. Sau khi áp dụng nhớ bấm <b>💾 Lưu thay đổi</b>.</div>
      </div>
      <datalist id="bk-tpl">${[...new Set([...Object.values(TOPICS_CATALOG).flatMap(o => Object.values(o).flat()), ...all.map(q => q.topic).filter(Boolean)])].map(t => `<option value="${esc(t)}">`).join('')}</datalist>
      <div id="bk-list" style="max-height:48vh;overflow:auto;padding-right:4px">${rows || '<div class="lb-empty">Không có câu hỏi phù hợp.</div>'}</div>
      <div style="display:flex;justify-content:center;gap:10px;align-items:center;margin-top:8px;font-size:11px">
        <button class="btn btn-outline" data-bk="prev" style="padding:4px 10px" ${st.p === 0 ? 'disabled' : ''}>←</button>
        <span>Trang ${st.p + 1}/${pages} · ${L.length} câu</span>
        <button class="btn btn-outline" data-bk="next" style="padding:4px 10px" ${st.p >= pages - 1 ? 'disabled' : ''}>→</button>
      </div>`;
    const nl = $('#bk-list', b); if (nl) nl.scrollTop = keep;   // giữ nguyên vị trí cuộn khi chỉnh sửa → không nhảy lên đầu
    drawHead();
  };
  const touched = q => { pinned.add(q.id); save(); onChange && onChange(); };
  b.addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.sel) return;
    if (t.id === 'bk-b') { st.b = t.value; st.f = 'all'; st.p = 0; pinned.clear(); return draw(true); }
    if (t.id === 'bk-f') { st.f = t.value; st.p = 0; pinned.clear(); return draw(true); }
    if (t.id === 'bk-s' || t.id === 'bk-g' || t.id === 'bk-tp') { st[{'bk-s': 's', 'bk-g': 'g', 'bk-tp': 'tp'}[t.id]] = t.value; st.p = 0; pinned.clear(); return draw(true); }
    const bf = {'bulk-t': 't', 'bulk-lv': 'lv', 'bulk-s': 'subject', 'bulk-g': 'grade', 'bulk-tp': 'topic'}[t.id];
    if (bf) { bar[bf] = t.value.trim(); return; }
    const row = t.closest('.bk-row'); if (!row) return;
    const q = (S.bank || []).find(x => x.id === row.dataset.id); if (!q) return;
    if (t.dataset.f === 't') setQType(q, t.value);
    else if (t.dataset.f === 'ans') { q.ans = q.t === 'short' ? t.value.trim() : (+t.value < 0 ? null : +t.value); delete q.aiAns; }
    else if (t.dataset.f === 'ans4') { q.ans = Array.isArray(q.ans) ? q.ans.slice() : q.sts.map(() => null); q.ans[+t.dataset.k] = +t.value < 0 ? null : +t.value; delete q.aiAns; }
    else if (t.dataset.f === 'subject' || t.dataset.f === 'grade') q[t.dataset.f] = t.value;
    else if (t.dataset.f === 'topic') q.topic = t.value.trim();
    else if (t.dataset.f === 'lv') { q.lv = +t.value; delete q.lvAuto; }
    else if (t.dataset.f === 'pts') { const v = +String(t.value).trim().replace(',', '.'); if (t.value.trim() && v > 0 && v <= 100) q.pts = v; else { if (t.value.trim()) toast('Điểm của câu phải lớn hơn 0 và tối đa 100'); delete q.pts; } }
    else if (/^p[kap]$/.test(t.dataset.f || '')) {
      const i = +t.dataset.k; q.parts = (q.parts || []).map(p => ({...p})); const p = q.parts[i]; if (!p) return;
      if (t.dataset.f === 'pk') { const k = t.value.trim().slice(0, 12); if (q.parts.some((x, j) => j !== i && (x.k || '') === k)) { toast('Hai ý trong cùng một câu không được trùng nhãn'); t.value = p.k || ''; return; } p.k = k; }
      else if (t.dataset.f === 'pa') { const v = t.value.trim().slice(0, 60); if (v) p.ans = v; else delete p.ans; delete q.aiAns; }
      else { const v = +String(t.value).trim().replace(',', '.'); if (t.value.trim() && v >= 0 && v <= 100) p.pts = v; else { if (t.value.trim()) toast('Điểm của ý phải từ 0 đến 100'); delete p.pts; } }
    }
    else return;
    touched(q); draw();
  });
  // giữ trạng thái mở/đóng khung lời giải khi vẽ lại danh sách (sự kiện toggle không nổi bọt → bắt ở pha capture)
  b.addEventListener('toggle', e => { const d = e.target; if (d.dataset && d.dataset.solbox) { if (d.open) solOpen.add(d.dataset.solbox); else solOpen.delete(d.dataset.solbox); } }, true);
  b.addEventListener('focusin', e => { const t = e.target; if (t.dataset && t.dataset.f === 'sol') t.dataset.orig = t.innerText; });
  b.addEventListener('focusout', e => {
    const t = e.target, f = t.dataset && t.dataset.f;
    if (f === 'sol') {
      const row = t.closest('.bk-row'), q = row && (S.bank || []).find(x => x.id === row.dataset.id); if (!q || t.innerText === t.dataset.orig) return;
      const sol = esc(t.innerText.replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()).replace(/\n/g, '<br>');
      if (sol) q.sol = sol; else delete q.sol;
      delete q.solBad;   // giáo viên đã gõ lại → kiểm tra lại bằng nội dung mới
      touched(q); drawHead(); return;
    }
    if (f !== 'stem' && f !== 'opt' && f !== 'st') return;
    const row = t.closest('.bk-row'), q = row && (S.bank || []).find(x => x.id === row.dataset.id); if (!q) return;
    const txt = t.innerText.replace(/\s+/g, ' ').trim();
    if (f === 'stem') { if (esc(txt) === q.q.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()) return; q.q = esc(txt); }
    else if (f === 'st') { if (txt === q.sts[+t.dataset.k]) return; q.sts[+t.dataset.k] = txt; }
    else { if (txt === q.opts[+t.dataset.k]) return; q.opts[+t.dataset.k] = txt; }
    delete q.warn; save(); drawHead();
  });
  b.addEventListener('keydown', e => { if (e.target.id === 'bk-q' && e.key === 'Enter') { st.q = e.target.value.trim(); st.p = 0; pinned.clear(); draw(true); } });
  b.addEventListener('click', async e => {
    const cb = e.target.closest('[data-sel]');
    if (cb) {   // tick chọn câu (Shift = chọn cả dải)
      const id = cb.dataset.sel, ids = list().map(q => q.id);
      if (e.shiftKey && lastSel && ids.includes(lastSel)) { const a = ids.indexOf(lastSel), z = ids.indexOf(id); ids.slice(Math.min(a, z), Math.max(a, z) + 1).forEach(x => cb.checked ? sel.add(x) : sel.delete(x)); }
      else cb.checked ? sel.add(id) : sel.delete(id);
      lastSel = id; return draw();
    }
    const btn = e.target.closest('[data-bk]'); if (!btn) return;
    const a = btn.dataset.bk;
    if (a === 'save') return void await doSave();
    if (a === 'revert') { if (dirtyN() && confirm('Hủy toàn bộ thay đổi chưa lưu và quay về dữ liệu đã lưu lần trước?')) { revert(); draw(true); } return; }
    if (a === 'close') {
      const n = dirtyN();
      if (n) {
        if (confirm(`Còn ${n} thay đổi chưa lưu.\n\nOK = Lưu rồi đóng\nCancel = chọn tiếp: bỏ thay đổi hoặc ở lại`)) { if (await doSave()) finish(); return; }
        if (confirm('Bỏ các thay đổi chưa lưu và đóng?\n\nOK = bỏ thay đổi và đóng\nCancel = ở lại màn quản lý')) { revert(); finish(); }
        return;
      }
      return finish();
    }
    if (a === 'show-all') { e.preventDefault(); st.b = 'all'; st.x = 'all'; st.ids = null; st.p = 0; pinned.clear(); return draw(true); }
    if (a === 'prev') { st.p--; return draw(true); }
    if (a === 'next') { st.p++; return draw(true); }
    if (a === 'sel-all') list().forEach(q => sel.add(q.id));
    else if (a === 'sel-page') list().slice(st.p * PER, st.p * PER + PER).forEach(q => sel.add(q.id));
    else if (a === 'sel-none') sel.clear();
    else if (a === 'del') { const id = btn.closest('.bk-row').dataset.id; dropLater(S.bank.filter(x => x.id === id)); S.bank = S.bank.filter(x => x.id !== id); sel.delete(id); save(); onChange && onChange(); }
    else if (a === 'del-solimg') {
      const q = (S.bank || []).find(x => x.id === btn.closest('.bk-row').dataset.id); if (!q || !q.solImg) return;
      if (!confirm('Bỏ ảnh lời giải của câu này? (lời giải dạng chữ vẫn giữ nguyên)')) return;
      dropLater([{solImg: q.solImg}]); delete q.solImg; touched(q);
    }
    else if (a === 'bulk-del') {
      const qs = (S.bank || []).filter(q => sel.has(q.id));
      if (!qs.length) return toast('Chưa chọn câu nào — hãy tick ô vuông ở đầu mỗi câu');
      if (!confirm(`Xóa ${qs.length} câu đã chọn khỏi ngân hàng?\n\nViệc xóa chỉ được ghi vào cơ sở dữ liệu khi bạn bấm “💾 Lưu thay đổi” (có thể bấm “Hủy thay đổi” để khôi phục).`)) return;
      dropLater(qs); S.bank = S.bank.filter(q => !sel.has(q.id)); sel.clear(); save(); onChange && onChange();
      toast(`Đã xóa ${qs.length} câu — nhớ bấm 💾 Lưu thay đổi để ghi lại`);
    }
    else if (a === 'bulk-apply') {
      const qs = (S.bank || []).filter(q => sel.has(q.id));
      if (!qs.length) return toast('Chưa chọn câu nào — hãy tick ô vuông ở đầu mỗi câu');
      if (!bar.t && !bar.lv && !bar.subject && !bar.grade && !bar.topic) return toast('Hãy chọn ít nhất một thuộc tính cần đổi (dạng, mức độ, môn, khối hoặc chuyên đề)');
      const lose = bar.t ? qs.filter(q => q.t !== bar.t && q.t !== 'essay' && hasAns(q)).length : 0;
      if (lose && !confirm(`Đổi dạng sẽ xóa đáp án đã nhập của ${lose} câu. Tiếp tục?`)) return;
      qs.forEach(q => { if (bar.t) setQType(q, bar.t); if (bar.lv) { q.lv = +bar.lv; delete q.lvAuto; } if (bar.subject) q.subject = bar.subject; if (bar.grade) q.grade = bar.grade; if (bar.topic) q.topic = bar.topic; pinned.add(q.id); });
      save(); onChange && onChange(); toast(`Đã áp dụng cho ${qs.length} câu — nhớ bấm 💾 Lưu thay đổi để ghi lại`);
    }
    else if (a === 'quick-tf' || a === 'quick-mcq' || a === 'quick-short') {
      const kind = a.slice(6), NAME = {tf: 'đúng/sai', mcq: 'trắc nghiệm', short: 'trả lời ngắn'}[kind];
      const pool = list().filter(q => kind === 'tf' ? isTfg(q) : kind === 'mcq' ? q.t === 'mcq' : q.t === 'short');
      if (!pool.length) return toast(`Không có câu ${NAME} nào trong bộ lọc hiện tại`);
      const eg = {tf: '1ĐĐSS;2SĐĐS;3SSSS', mcq: '1A;2B;3C;4D', short: '1.0,4;2.123;3.-5'}[kind];
      // số câu in trong đề (Câu N) của từng câu; trùng số (nhiều file cùng lọc) thì không dùng để ánh xạ
      const numOf = new Map(), dup = new Set();
      pool.forEach(q => { if (q.num != null) { if (numOf.has(q.num)) dup.add(q.num); else numOf.set(q.num, q); } });
      dup.forEach(n => numOf.delete(n));
      const rng = numOf.size ? `${Math.min(...numOf.keys())}–${Math.max(...numOf.keys())}` : `1–${pool.length}`;
      const txt = prompt(`Nhập nhanh đáp án cho ${pool.length} câu ${NAME} đang lọc.\n${numOf.size ? `Số thứ tự là SỐ CÂU in trong đề (Câu ${rng}).` : `Số thứ tự 1–${pool.length} tính theo danh sách đang lọc (hãy lọc theo file / chuyên đề / dạng câu trước).`}\nĐịnh dạng, các câu cách nhau bằng dấu ; (dấu ? = chưa biết):\n${eg}`);
      if (!txt) return;
      const {map, bad} = parseQuickKey(kind, txt);
      const byPrinted = numOf.size > 0 && [...map.keys()].filter(n => numOf.has(n)).length >= Math.max(1, map.size * 0.5);
      const find = n => byPrinted ? numOf.get(n) : (n >= 1 && n <= pool.length ? pool[n - 1] : null);
      const todo = [];
      map.forEach((v, n) => {
        const q = find(n);
        if (q) todo.push([q, v]);
        else bad.push(byPrinted ? `câu ${n} (không có trong các câu ${NAME} đang lọc — có thể đề nhận sai dạng câu này, hãy kiểm tra)` : `câu ${n} (ngoài 1–${pool.length}${numOf.size ? '' : '; các câu này được import trước khi hệ thống lưu số câu in trong đề — hãy nhập theo thứ tự trong danh sách hoặc import lại'})`);
      });
      if (!todo.length) return toast('Không đọc được đáp án nào. Ví dụ đúng: ' + eg + (bad.length ? ' · ' + bad.slice(0, 2).join(' | ') : ''));
      const over = todo.filter(([q]) => hasAns(q)).length;
      if (over && !confirm(`${over} câu đã có đáp án sẽ bị ghi đè. Tiếp tục?`)) return;
      todo.forEach(([q, v]) => {
        if (kind === 'mcq') q.ans = 'ABCD'.indexOf(v);
        else if (Array.isArray(v)) q.ans = v.map((x, i) => x == null ? (Array.isArray(q.ans) && q.ans[i] != null ? q.ans[i] : null) : x);   // ý ghi ? giữ đáp án cũ
        else q.ans = v;
        delete q.aiAns; pinned.add(q.id);
      });
      save(); onChange && onChange();
      toast(`Đã gán đáp án cho ${todo.length}/${pool.length} câu ${NAME} (theo ${byPrinted ? 'số câu in trong đề' : 'thứ tự trong danh sách lọc'})` + (bad.length ? `; bỏ qua ${bad.length} mục: ${bad.slice(0, 3).join(' | ')}` : ''));
    }
    else if (a === 'del-batch') {
      const inB = q => st.b === 'none' ? !q.batch : q.batch === st.b, qs = (S.bank || []).filter(inB);
      if (!qs.length) return toast('Nguồn này không còn câu nào');
      const name = qs[0].src || 'import';
      if (!confirm(`Xóa CẢ FILE import “${name}”: ${qs.length} câu (kể cả câu đang bị ẩn bởi bộ lọc)?\n\nViệc xóa chỉ được ghi vào cơ sở dữ liệu khi bạn bấm “💾 Lưu thay đổi” (có thể bấm “Hủy thay đổi” để khôi phục).`)) return;
      dropLater(qs); S.bank = S.bank.filter(q => !inB(q)); sel.clear(); pinned.clear(); st.b = 'all'; st.p = 0; save(); onChange && onChange();
      toast(`Đã xóa ${qs.length} câu của “${name}” — nhớ bấm 💾 Lưu thay đổi để ghi lại`);
    }
    else if (a === 'part-add' || a === 'part-del') {
      const q = (S.bank || []).find(x => x.id === btn.closest('.bk-row').dataset.id); if (!q) return;
      const ps = (q.parts || []).map(p => ({...p}));
      if (a === 'part-add') { const used = new Set(ps.map(p => p.k || '')); ps.push({k: [...'abcdefghijklmnopqrstuvwxyz'].find(c => !used.has(c)) || String(ps.length + 1)}); } else ps.splice(+btn.dataset.k, 1);
      if (ps.length) q.parts = ps; else delete q.parts;
      touched(q); draw();
    }
    else if (a === 'ai-ok') { const q = (S.bank || []).find(x => x.id === btn.closest('.bk-row').dataset.id); if (q) { delete q.aiAns; touched(q); } }
    else if (a === 'ai-ok-all') {
      const ids = sel.size ? sel : new Set(list().map(q => q.id)), qs = (S.bank || []).filter(q => q.aiAns && ids.has(q.id));
      if (!qs.length) return toast('Không có câu AI nào cần xác nhận trong phạm vi này');
      if (!confirm(`Xác nhận ${qs.length} đáp án do AI giải là ĐÚNG (bạn đã xem lại)? Nhãn 🤖 sẽ được bỏ.`)) return;
      qs.forEach(q => { delete q.aiAns; pinned.add(q.id); }); save(); onChange && onChange();
      toast(`Đã xác nhận ${qs.length} đáp án — nhớ bấm 💾 Lưu thay đổi`);
    }
    else if (a === 'ai-solve') {
      const ids = sel.size ? sel : new Set(list().map(q => q.id)), qs = aiCandidates((S.bank || []).filter(q => ids.has(q.id)));
      if (!qs.length) return toast('Không có câu nào cần AI giải (câu phải chưa có đáp án, và có ảnh đã lưu hoặc có nội dung chữ)');
      (async () => {
        const st0 = await aiStatus();
        if (!st0.ready) return toast(aiOffMsg(st0));
        if (!confirm(`Nhờ AI giải ${qs.length} câu ${sel.size ? 'đã chọn' : 'đang lọc'} chưa có đáp án (mỗi câu vài chục giây)?

` + aiConsent(st0))) return;
        btn.disabled = true;
        const r = await aiFill(qs, (d, t) => { btn.textContent = `🤖 Đang giải ${d}/${t}...`; });
        qs.forEach(q => pinned.add(q.id)); save(); onChange && onChange(); draw();
        toast(`🤖 AI giải được ${r.ok}/${r.total} câu${r.fail ? `; ${r.fail} câu không giải được (${[...new Set(r.errors)].slice(0, 2).join('; ')})` : ''} — hãy xem lại rồi bấm 💾 Lưu thay đổi`);
      })();
      return;
    }
    else if (a === 'quick-exam') {
      const pool = list().filter(q => q.examId);
      if (!pool.length) return toast('Không có câu thuộc đề thi nào trong bộ lọc — hãy chọn đúng Nguồn (lần import đề thi)');
      const nExam = new Set(pool.map(q => q.examId)).size;
      const mm = subModal(`<h2>✎ Nhập đáp án theo đề</h2>
        <p style="font-size:12px;color:#475467;margin:4px 0 8px">Áp dụng cho <b>${nExam}</b> đề (${pool.length} câu) trong bộ lọc hiện tại. Mỗi mục cách nhau bằng dấu <b>;</b> hoặc xuống dòng, dạng <b>De[số đề].[phần].[số câu].[đáp án]</b>:<br>
        • Phần <b>I</b> trắc nghiệm: <code>De1.I.01.A</code><br>• Phần <b>II</b> đúng/sai (4 ý a b c d): <code>De1.II.01.ĐĐSS</code><br>• Phần <b>III</b> trả lời ngắn (số, dấu phẩy thập phân): <code>De1.III.01.0,5</code></p>
        <textarea id="qe-t" rows="9" placeholder="De1.I.01.A;De1.I.02.C;De1.II.01.ĐĐSS;De1.III.01.0,5&#10;De2.I.01.B;..." style="width:100%;font-family:monospace;font-size:12px;padding:8px;border:1px solid #cbd5e1;border-radius:8px"></textarea>
        <div class="lb-row" style="margin-top:10px"><button class="btn btn-blue" id="qe-go">Áp dụng đáp án</button><button class="btn btn-outline" id="qe-x">Hủy</button></div>`);
      $('#qe-x', mm.b).onclick = mm.close;
      $('#qe-go', mm.b).onclick = () => {
        const r = applyExamKey($('#qe-t', mm.b).value, pool);
        if (!r.ok) return toast('Không đọc được mục nào. Ví dụ đúng: De1.I.01.A;De1.II.01.ĐĐSS;De1.III.01.0,5');
        mm.close(); r.touched.forEach(q => pinned.add(q.id)); save(); onChange && onChange(); draw();
        const rm = subModal(`<h2>${r.bad.length ? 'Đã áp dụng một phần' : '✓ Đã gán đáp án'}</h2><p style="font-size:13px">Gán được <b>${r.ok}</b> đáp án${r.over ? ` (ghi đè ${r.over} đáp án cũ)` : ''}. Nhớ bấm <b>💾 Lưu thay đổi</b>.</p>${r.bad.length ? `<div class="lb-note" style="background:#fff7ed;border-color:#fed7aa;color:#9a3412;max-height:200px;overflow:auto"><b>${r.bad.length} mục bị bỏ qua:</b><br>${r.bad.slice(0, 40).map(esc).join('<br>')}${r.bad.length > 40 ? '<br>…' : ''}</div>` : ''}<div class="lb-row" style="margin-top:10px"><button class="btn btn-blue" id="qe-ok">OK</button></div>`);
        $('#qe-ok', rm.b).onclick = rm.close;
      };
      return;
    }
    else if (a === 'auto-lv') {
      const ids = sel.size ? sel : new Set(list().map(q => q.id)), qs = (S.bank || []).filter(q => ids.has(q.id) && q.t !== 'essay');
      if (!qs.length) return toast('Không có câu nào để phân mức');
      const hand = qs.filter(q => q.lv != null && !q.lvAuto).length;
      if (!confirm(`Tự phân mức độ cho ${qs.length} câu ${sel.size ? 'đã chọn' : 'đang lọc'}?\n\nDựa vào vị trí trong từng file (dễ → khó) và nội dung câu. ${hand ? `${hand} câu đã được đặt mức tay sẽ được giữ nguyên.` : ''}\nNên lọc theo từng file/lần import trước để thứ tự câu đúng như trong đề.`)) return;
      const force = hand && confirm(`${hand} câu đã đặt mức tay. Bấm OK để ghi đè luôn, Hủy để giữ nguyên.`);
      const before = new Map(qs.map(q => [q.id, q.lv]));
      const t = autoLevels(qs, force);
      qs.forEach(q => pinned.add(q.id));
      save(); onChange && onChange();
      toast(`Đã phân mức: ${t[1]} nhận biết · ${t[2]} thông hiểu · ${t[3]} vận dụng · ${t[4]} vận dụng cao — nhớ bấm 💾 Lưu thay đổi`);
    }
    else if (a === 'del-noans') { const n = S.bank.filter(q => !hasAns(q)).length; if (!n) return toast('Không có câu nào thiếu đáp án'); if (!confirm(`Xóa ${n} câu chưa có đáp án?`)) return; dropLater(S.bank.filter(q => !hasAns(q))); S.bank = S.bank.filter(hasAns); save(); onChange && onChange(); }
    else if (a === 'del-all') { if (!confirm(`Xóa toàn bộ ${S.bank.length} câu trong ngân hàng?`)) return; dropLater(S.bank); S.bank = []; sel.clear(); save(); onChange && onChange(); }
    draw();
  });
  draw(true);
  clearTimeout(syncTimer); flushBank().then(drawHead);   // đẩy nốt dữ liệu vừa import (nếu còn) để nhãn “Đã lưu” chính xác
}

/* ---------- DEMO PRESET LINKS CHO THỰC HÀNH CÀO WEB ---------- */
// Chọn ngẫu nhiên n phần tử (không lặp); repeat=true thì lặp vòng khi thiếu (chỉ dùng cho ngân hàng mẫu nhỏ)
function sampleN(arr, n, r, repeat) {
  const a = shuffleArr(arr, r);
  if (a.length >= n || !repeat || !a.length) return a.slice(0, n);
  const out = []; for (let i = 0; i < n; i++) out.push({...a[i % a.length]}); return out;
}

// Mức độ câu hỏi 1–4 (nhận biết · thông hiểu · vận dụng · vận dụng cao); chưa gắn mức = thông hiểu; mức cao hơn gộp vào vận dụng cao
const LV4 = [[1, 'Nhận biết'], [2, 'Thông hiểu'], [3, 'Vận dụng'], [4, 'Vận dụng cao']], MTYPES = ['mcq', 'tf', 'short'];
const lvOf = q => Math.min(4, Math.max(1, Math.floor(+q.lv) || 2));
const matTotal = m => m ? MTYPES.reduce((n, t) => n + LV4.reduce((x, [lv]) => x + (+(m[t] || {})[lv] || 0), 0), 0) : 0;
const matSummary = m => LV4.map(([lv, nm]) => [nm, MTYPES.reduce((n, t) => n + (+(m[t] || {})[lv] || 0), 0)]).filter(x => x[1]).map(([nm, n]) => `${n} ${nm.toLowerCase()}`).join(' · ') || 'không giao';
/* Tự phân mức độ cho câu hỏi vừa import (không cần AI):
   1) Đề có ghi sẵn mức trong câu — (NB) (TH) (VD) (VDC), [NB]…, “Mức độ: vận dụng”… — thì lấy đúng nhãn đó.
   2) Còn lại dựa vào vị trí trong file: đề/chuyên đề thường xếp từ dễ đến khó trong từng phần (TN → Đ/S → TLN) nên chia theo tỉ lệ vị trí;
      Đ/S và TLN được đẩy lên mức cao hơn vì khó hơn TN cùng vị trí.
   3) Tinh chỉnh ±1 mức theo nội dung: câu dài, có tham số, “lớn nhất/nhỏ nhất”, bài toán thực tế… → nâng; câu ngắn dạng “khẳng định nào đúng”, định nghĩa… → hạ.
   Câu do tự phân mức được gắn lvAuto để lần sau chỉ ghi đè các câu này, không đè mức giáo viên đã chỉnh tay. */
const LV_TAG = [[/\(\s*VDC\s*\)|\[\s*VDC\s*\]|vận\s*dụng\s*cao/i, 4], [/\(\s*VD\s*\)|\[\s*VD\s*\]|mức\s*độ\s*[:\-–]?\s*vận\s*dụng|\bvận\s*dụng\b\s*[:)\]]/i, 3], [/\(\s*TH\s*\)|\[\s*TH\s*\]|mức\s*độ\s*[:\-–]?\s*thông\s*hiểu/i, 2], [/\(\s*NB\s*\)|\[\s*NB\s*\]|mức\s*độ\s*[:\-–]?\s*nhận\s*biết/i, 1]];
const LV_CUTS = {mcq: [0.40, 0.75, 0.93], tf: [0.15, 0.55, 0.85], short: [0, 0.40, 0.80], essay: [0, 0.30, 0.75]};   // cận trên (tỉ lệ vị trí) của NB, TH, VD
const LV_UP = /tham\s*số|giá\s*trị\s*(?:lớn|nhỏ)\s*nhất|(?:lớn|nhỏ)\s*nhất|tất\s*cả\s*các\s*giá\s*trị|bao\s*nhiêu\s*giá\s*trị|thực\s*tế|người\s*ta|biết\s*rằng|chứng\s*minh|nghiệm\s*nguyên|đồng\s*thời|với\s*mọi|làm\s*tròn/i;
const LV_DOWN = /khẳng\s*định\s*nào|mệnh\s*đề\s*nào|phát\s*biểu\s*nào|định\s*nghĩa|công\s*thức|tính\s*chất|nhận\s*biết|điều\s*kiện\s*xác\s*định|là\s*:?\s*$/i;
function guessLevel(q, rank, n) {
  const raw = String(q.q || '').replace(/<[^>]*>/g, ' ');
  for (const [re, lv] of LV_TAG) if (re.test(raw)) return lv;
  const cuts = LV_CUTS[q.t] || LV_CUTS.mcq, p = (rank + 0.5) / Math.max(1, n);
  let lv = p <= cuts[0] ? 1 : p <= cuts[1] ? 2 : p <= cuts[2] ? 3 : 4;
  if (q.t === 'short' && lv === 1) lv = 2;
  if (!q.img || raw.replace(/\s/g, '').length > 60) {     // câu dạng ảnh thuần không có chữ để phân tích → chỉ dùng vị trí
    const len = raw.replace(/\s+/g, ' ').trim().length, up = (raw.match(new RegExp(LV_UP.source, 'gi')) || []).length;
    const sc = (len > 320 ? 1 : 0) + (up >= 2 ? 1 : 0) - (len < 80 && !up && LV_DOWN.test(raw) ? 1 : 0);
    lv += Math.max(-1, Math.min(1, sc));
  }
  return Math.min(4, Math.max(1, lv));
}
// qs: danh sách theo đúng thứ tự trong đề. Nhóm theo (lần import, file, dạng câu). force=true: ghi đè cả mức đã đặt tay. Trả về số câu theo từng mức.
function autoLevels(qs, force) {
  const groups = new Map(), tally = [0, 0, 0, 0, 0];
  qs.forEach(q => { if (q.t === 'essay') return; const k = [q.batch || '', q.src || '', q.t].join('|'); (groups.get(k) || groups.set(k, []).get(k)).push(q); });
  groups.forEach(g => g.forEach((q, i) => {
    if (!force && q.lv != null && !q.lvAuto) return;
    q.lv = guessLevel(q, i, g.length); q.lvAuto = 1; tally[q.lv]++;
  }));
  return tally;
}
// Lấy đúng số câu theo ma trận {dạng: {mức: số câu}} từ ngân hàng (ưu tiên câu đã có đáp án); thiếu câu thì ghi cảnh báo vào warn
function pickLeveled(bank, matrix, r, warn) {
  const out = [];
  MTYPES.forEach(t => LV4.forEach(([lv, nm]) => {
    const n = Math.max(0, Math.floor(+(matrix[t] || {})[lv]) || 0); if (!n) return;
    const pool = bank.filter(q => q.t === t && lvOf(q) === lv);
    let pick = sampleN(pool.filter(hasAns), n, r);
    if (pick.length < n) pick = pick.concat(sampleN(pool.filter(q => !hasAns(q)), n - pick.length, r));
    if (pick.length < n) warn.push(`Ngân hàng chỉ có ${pick.length}/${n} câu ${TYN[t]} · ${nm.toLowerCase()}`);
    out.push(...pick.map(q => ({...q})));
  }));
  return out;
}

// Bộ sinh đề: lấy đúng số câu của từng dạng (c.counts) từ ngân hàng import PDF, hoặc ngân hàng mẫu/sinh tham số
function buildSmartOfflineExam(c, seed) {
  const r = rng(seed), s = c.subject, g = c.grade, out = [], warn = [];
  const counts = c.counts || {mcq: c.n || 10};
  const want = ORD.filter(t => counts[t] > 0);
  const bank = c.useBank ? bankPool(c) : [];

  if (c.useBank) {
    if (!bank.length && c.examIds && c.examIds.length && !c.examWhole) warn.push('Các đề đã tick chưa có câu hỏi nào');
    else if (!bank.length) warn.push(`Ngân hàng chưa có câu nào cho ${s} khối ${g}${c.bankTopics && c.bankTopics.length ? ' · ' + c.bankTopics.join(', ') : ''} — hãy import đề đúng môn/khối hoặc sửa nhãn trong “Quản lý & sửa đáp án”`);
    const lvMode = !!(c.matrix && matTotal(c.matrix));
    if (lvMode) out.push(...pickLeveled(bank, c.matrix, r, warn));
    want.filter(t => !(lvMode && MTYPES.includes(t))).forEach(t => {
      const pool = bank.filter(q => q.t === t), ok = pool.filter(hasAns), bad = pool.filter(q => !hasAns(q));
      let pick = sampleN(ok, counts[t], r);
      if (pick.length < counts[t]) pick = pick.concat(sampleN(bad, counts[t] - pick.length, r));
      if (pick.length < counts[t]) warn.push(`${c.examIds && c.examIds.length && !c.examWhole ? 'Các đề đã tick' : 'Ngân hàng'} chỉ có ${pick.length}/${counts[t]} câu ${TYN[t]}`);
      out.push(...pick.map(q => ({...q})));
    });
  } else if (s === 'Toán' && g === '9' && (c.topic || '').includes('Hệ')) {
    want.forEach(t => { for (let i = 0; i < counts[t]; i++) out.push(GEN[t](r, pickLv(r, c.sl))); });
  } else {
    let pool = [];
    if (OFFLINE_QUESTION_BANK[s]) pool = OFFLINE_QUESTION_BANK[s][g] || Object.values(OFFLINE_QUESTION_BANK[s])[0] || [];
    want.forEach(t => {
      const p = pool.filter(q => q.t === t);
      if (!p.length) { if (pool.length) warn.push(`Ngân hàng mẫu chưa có câu ${TYN[t]} cho ${s} ${g} — hãy import PDF`); return; }
      out.push(...sampleN(p, counts[t], r, true).map(q => ({...q})));
    });
    if (!out.length) {
      warn.push('Chưa có ngân hàng cho môn/lớp này — đang dùng câu mẫu. Hãy import PDF để có đề thật.');
      out.push(
        { t:'mcq', lv:1, q:`[${s} ${g} · ${c.topic}] Câu hỏi trắc nghiệm nhận biết kiến thức cốt lõi:`, opts:['Khẳng định A đúng chuẩn SGK', 'Khẳng định B không chính xác', 'Phương án C không phù hợp', 'Phương án D'], ans:0, sol:`Căn cứ theo lý thuyết chuyên đề "${c.topic}" môn ${s} lớp ${g}.` },
        { t:'tf', lv:1, q:`[${s} ${g}] Định nghĩa và định lý cơ bản của chuyên đề ${c.topic} được áp dụng trong mọi trường hợp xác định.`, opts:['Đúng', 'Sai'], ans:0, sol:'Khẳng định đúng theo định nghĩa SGK.' },
        { t:'short', lv:2, q:`[${s} ${g}] Điền đáp số trong bài học ${c.topic}:`, ans:100, sol:`Đáp số theo yêu cầu bài toán ${c.topic}.` },
        { t:'essay', lv:3, q:`[${s} ${g}] Trình bày phương pháp giải bài toán thuộc chuyên đề "${c.topic}".`, sol:`Nêu các bước lý thuyết và áp dụng giải chi tiết.` }
      );
    }
  }
  out.sort((a, b) => ORD.indexOf(a.t) - ORD.indexOf(b.t));
  out.warn = warn;
  return out;
}

const FIXED_OPT = /tất\s*cả|cả\s+[A-D]\b|các\s+đáp\s+án|không\s+có\s+đáp\s+án|đều\s+(?:đúng|sai)/i;
function shuffleOpts(q, r) {
  if (q.img || q.t !== 'mcq' || !q.opts || q.opts.length < 3 || q.opts.some(o => FIXED_OPT.test(o))) return {...q};
  const idx = shuffleArr(q.opts.map((_, k) => k), r);
  return {...q, opts: idx.map(k => q.opts[k]), ans: Number.isInteger(q.ans) ? idx.indexOf(q.ans) : q.ans};
}
// Fisher-Yates trong từng nhóm dạng câu (giữ thứ tự TN → Đ/S → TLN → TL) + đảo phương án
function shuffleExam(list, r) {
  const out = [];
  ORD.forEach(t => shuffleArr(list.filter(q => q.t === t), r).forEach(q => out.push(shuffleOpts(q, r))));
  return out;
}

// Sinh nhiều mã đề (Rule-Based, chạy local)
function generateSmartOfflineVariations(c, seed) {
  const count = c.examCount || 3, codes = ['101', '102', '103', '104'], variations = [], warns = [];
  const usingBank = !!(c.useBank && (S.bank || []).length);
  const mode = c.examMode === 'random' ? 'random' : (usingBank ? 'shuffle' : c.examMode);
  const base = mode === 'random' ? null : buildSmartOfflineExam(c, seed);
  if (base) warns.push(...(base.warn || []));

  for (let i = 0; i < count; i++) {
    const rSub = rng(seed + i * 83 + 17);
    let questions;
    if (mode === 'random') {
      const b = buildSmartOfflineExam(c, seed + i * 977 + 13);
      if (!i) warns.push(...(b.warn || []));
      questions = shuffleExam(b, rSub);
    } else if (mode === 'differentiated') {
      const targetLv = i === 0 ? 1 : i === 1 ? 2 : 3;
      questions = base.map(q => ({ ...q, lv: targetLv }));
    } else if (mode === 'equivalent') {
      questions = base.map(q => ({ ...q, q: q.q.replace(/(\d+)/, num => String(+num + (i + 1) * 2)) }));
    } else {
      questions = shuffleExam(base, rSub);
    }
    variations.push({
      code: `Mã đề ${codes[i] || (101 + i)}`,
      name: `Đề số ${i + 1}`,
      desc: mode === 'random' ? 'Đề ngẫu nhiên (mỗi mã đề một bộ câu riêng)' : mode === 'differentiated' ? (i === 0 ? 'Mức Củng cố nền tảng' : i === 1 ? 'Mức Vận dụng tiêu chuẩn' : 'Mức Vận dụng cao') : mode === 'equivalent' ? 'Đề tương đương số liệu' : 'Đề song song (Trộn câu & đảo phương án)',
      questions
    });
  }
  variations.warn = [...new Set(warns)];
  return variations;
}

// Lấy nguyên các đề thi đã import: mỗi đề = một mã đề, giữ đúng thứ tự phần I (TN) → II (Đ/S) → III (TLN) và thứ tự câu như đề gốc
function buildExamVariations(c) {
  const bank = S.bank || [], out = [];
  [...new Set(c.examIds)].forEach((id, i) => {
    const qs = bank.filter(q => q.examId === id);
    if (!qs.length) return;
    qs.sort((a, b) => ORD.indexOf(a.t) - ORD.indexOf(b.t) || (a.examIdx || 0) - (b.examIdx || 0));
    out.push({code: `Mã đề ${101 + i}`, name: String(qs[0].examName || `Đề ${i + 1}`).slice(0, 60), desc: `${qs[0].examCat || 'Đề thi'} · ${qs[0].examName || ''}`.slice(0, 120), questions: qs.map(q => ({...q}))});
  });
  out.warn = [];
  return out;
}

// Bài tập cá nhân hóa: 3 mức (Củng cố / Tiêu chuẩn / Nâng cao), mỗi mức một bộ câu riêng chọn theo mức độ câu hỏi (lv 1–3).
// Máy chủ sẽ xếp từng học sinh vào mức phù hợp theo điểm trung bình (dist_mode = 'adaptive').
const TIERS = [{code: 'Mức Củng cố', desc: 'Củng cố nền tảng (ưu tiên câu nhận biết)', lv: 1}, {code: 'Mức Tiêu chuẩn', desc: 'Vận dụng tiêu chuẩn (ưu tiên câu thông hiểu)', lv: 2}, {code: 'Mức Nâng cao', desc: 'Vận dụng cao (ưu tiên câu vận dụng)', lv: 3}];
function buildTierVariations(c, seed) {
  const warns = [], counts = c.counts || {};
  let pool;
  if (c.useBank) pool = bankPool(c);
  else { const ob = OFFLINE_QUESTION_BANK[c.subject]; pool = ob ? (ob[c.grade] || Object.values(ob)[0] || []) : []; if (pool.length) warns.push('Đang dùng ngân hàng mẫu — hãy import đề của bạn để bài cá nhân hóa sát chương trình.'); }
  if (!pool.length) { const v = []; v.warn = ['Chưa có câu hỏi cho môn/khối này — hãy import đề vào ngân hàng trước']; return v; }
  const lvs = new Set(pool.map(q => q.lv || 2));
  if (lvs.size < 2) warns.push('Các câu trong ngân hàng chưa được phân mức độ nên 3 mức chỉ khác nhau về bộ câu. Hãy đặt “Mức độ” cho câu hỏi trong “Quản lý & sửa đáp án” để phân hóa đúng.');
  const used = new Set(), out = [];
  TIERS.forEach((tr, i) => {
    const r = rng(seed + i * 131 + 7), qs = [];
    ORD.filter(t => counts[t] > 0).forEach(t => {
      const cand = pool.filter(q => q.t === t).map(q => ({q, k: Math.abs((q.lv || 2) - tr.lv) * 2 + (used.has(q.id || q.q) ? 1 : 0) + r() * 0.5 + (hasAns(q) ? 0 : 50)})).sort((a, b) => a.k - b.k);
      if (cand.length < counts[t]) warns.push(`Ngân hàng chỉ có ${cand.length}/${counts[t]} câu ${TYN[t]}`);
      cand.slice(0, counts[t]).forEach(({q}) => { used.add(q.id || q.q); qs.push(shuffleOpts(q, r)); });
    });
    out.push({code: tr.code, name: `Đề số ${i + 1}`, desc: tr.desc, questions: qs});
  });
  out.warn = [...new Set(warns)];
  return out;
}

// Tùy chọn gọi Gemini AI để viết lại văn phong (chỉ chạy khi người dùng bật)
async function fetchGeminiOptionalRewrite(variations, c, key) {
  const prompt = `Bạn là trợ lý giáo viên. Hãy viết lại văn phong câu hỏi cho tự nhiên và làm giàu lời giải chi tiết cho các mã đề kiểm tra môn ${c.subject} lớp ${c.grade}, chủ đề "${c.topic}".
Dưới đây là danh sách các mã đề hiện có:
${JSON.stringify(variations)}

YÊU CẦU: Trả về DUY NHẤT một mảng JSON có cấu trúc y hệt mảng trên, giữ nguyên "code" và số câu, chỉ trau chuốt câu từ và lời giải. Không kèm markdown hay giải thích ngoài JSON.`;

  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { response_mime_type: "application/json", temperature: 0.7 }
      })
    });
    if (!res.ok) throw new Error('API error');
    const data = await res.json();
    let text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    text = text.replace(/^```json/i, '').replace(/^```/, '').replace(/```$/, '').trim();
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].questions) {
      return parsed;
    }
    return null;
  } catch (e) {
    console.warn('AI Optional Rewrite:', e);
    return null;
  }
}

function initBuilder() {
  // Ba chế độ tạo: mỗi chế độ đổi cấu hình hiển thị, nút tạo và cách giao
  const KINDS = {
    exam: {title: 'Cấu hình đề', gen: '✦ Generate & giao bài', hint: '<b>Đề kiểm tra:</b> tạo nhiều mã đề song song từ ngân hàng (trộn câu, đảo phương án), in kèm phiếu trả lời hoặc giao online cho lớp.'},
    topic: {title: 'Cấu hình chuyên đề', gen: '✦ Tạo chuyên đề (worksheet / bài mẫu)', hint: '<b>Chuyên đề:</b> tạo 1 phiếu bài tập (worksheet) cho chuyên đề đã chọn — in không đáp án, hoặc in <b>bài mẫu</b> có đáp án và lời giải; có thể giao làm online hoặc bấm <b>“Mở luyện tập tự do”</b> để học sinh tự luyện chuyên đề này. Hãy tick chuyên đề ở khung ngân hàng bên dưới.'},
    personal: {title: 'Cấu hình bài cá nhân hóa', gen: '✦ Tạo & giao bài cá nhân hóa', hint: '<b>Bài tập cá nhân hóa:</b> hệ thống tạo 3 mức (Củng cố · Tiêu chuẩn · Nâng cao) và <b>tự xếp từng học sinh vào mức phù hợp</b> theo điểm trung bình các bài đã nộp và tự luyện tập (học sinh chưa có điểm → mức Tiêu chuẩn). Cần đặt “Mức độ” cho câu hỏi trong ngân hàng để phân hóa tốt.'}
  };
  const applyKind = () => {
    const k = ($('.option.active') || {dataset: {}}).dataset.kind || 'exam', K = KINDS[k];
    $('#kind-hint').innerHTML = K.hint; $('#cfg-title').textContent = K.title; $('#btn-gen').textContent = K.gen;
    $('#wrap-exam-count').style.display = k === 'exam' ? '' : 'none';
    $('#wrap-exam-mode').style.display = k === 'exam' ? '' : 'none';
  };
  $$('.option').forEach(o => o.onclick = () => { $$('.option').forEach(x => x.classList.remove('active')); o.classList.add('active'); applyKind(); });
  applyKind();

  const getApiKey = () => S.gemini_key || localStorage.getItem('lbai_gemini_key') || '';

  // Tự động cập nhật danh mục chuyên đề khi đổi Môn hoặc Lớp
  function updateTopicDropdown() {
    const sEl = $('#cfg-subject'), gEl = $('#cfg-grade'), tEl = $('#cfg-topic'), dlEl = $('#cfg-topic-list');
    if (!sEl || !gEl || !tEl || !dlEl) return;
    const s = sEl.value, g = gEl.value;
    const list = (TOPICS_CATALOG[s] && TOPICS_CATALOG[s][g]) || ['Tổng hợp kiến thức theo chuẩn SGK', 'Luyện tập các dạng bài trọng tâm', 'Đề kiểm tra định kỳ'];
    dlEl.innerHTML = list.map(t => `<option value="${esc(t)}">`).join('');
    if (!tEl.value || !list.includes(tEl.value)) tEl.value = list[0] || '';
  }

  if ($('#cfg-subject')) $('#cfg-subject').onchange = updateTopicDropdown;
  if ($('#cfg-grade')) $('#cfg-grade').onchange = updateTopicDropdown;
  updateTopicDropdown();

  const updateBadges = () => {
    const key = getApiKey();
    const bKey = $('#api-status-badge'), dKey = $('#api-status-desc');
    if (bKey && dKey) {
      bKey.textContent = key ? 'Đã kết nối' : 'Chưa có Key';
      bKey.style.background = key ? '#dcfce7' : '#fee2e2';
      bKey.style.color = key ? '#15803d' : '#b91c1c';
      dKey.textContent = key ? 'Gemini API sẵn sàng' : 'Chỉ dùng khi tích chọn Bật AI';
    }
    const bWeb = $('#web-status-badge'), dWeb = $('#web-status-desc');
    const webN = (S.bank || []).filter(q => String(q.src || '').startsWith('web · ')).length;   // câu lấy từ trang web (tên nguồn “web · <tiêu đề trang>.txt”)
    if (bWeb && dWeb) {
      bWeb.textContent = webN ? `Đã lấy ${webN} câu` : 'Chưa có link';
      bWeb.style.background = webN ? '#dcfce7' : '#f1f5f9'; bWeb.style.color = webN ? '#15803d' : '#64748b';
      dWeb.textContent = webN ? 'Câu từ trang web đã ở trong ngân hàng' : 'Máy chủ tải trang, tự nhận câu hỏi, đáp án, lời giải';
    }
  };

  const getActiveTopic = () => {
    const t = $('#cfg-topic');
    return t && t.value.trim() ? t.value.trim() : 'Tổng hợp';
  };

  const lvOn = () => !!($('#cfg-by-level') && $('#cfg-by-level').checked);
  const getMatrix = () => {
    if (!lvOn()) return null;
    const m = {mcq: {}, tf: {}, short: {}};
    $$('[data-lm]').forEach(i => { const [t, lv] = i.dataset.lm.split(':'); m[t][lv] = Math.max(0, Math.min(50, Math.floor(+i.value || 0))); });
    return m;
  };
  const getCounts = () => {
    const o = {mcq: 0, tf: 0, short: 0, essay: 0}; $$('[data-count]').forEach(i => { o[i.dataset.count] = Math.max(0, Math.min(100, Math.floor(+i.value || 0))); });
    const m = getMatrix(); if (m) MTYPES.forEach(t => { o[t] = Object.values(m[t]).reduce((a, b) => a + b, 0); });
    return o;
  };
  const LV_DEF = {mcq: [3, 2, 1, 0], tf: [1, 1, 0, 0], short: [0, 1, 1, 0]};
  const drawLvGrid = () => {
    const g = $('#lv-grid'); if (!g) return;
    g.innerHTML = `<table class="tbl" style="font-size:11px;width:auto"><tr><th>Dạng câu</th>${LV4.map(([, n]) => `<th>${n}</th>`).join('')}</tr>
      ${MTYPES.map(t => `<tr><td><b>${TYN[t]}</b></td>${LV4.map(([lv], j) => `<td><input type="number" min="0" max="50" value="${LV_DEF[t][j]}" data-lm="${t}:${lv}" style="width:52px;padding:5px;border:1px solid var(--line);border-radius:6px"><div data-lav="${t}:${lv}" style="font-size:9px;color:#2a2b86;margin-top:2px"></div></td>`).join('')}</tr>`).join('')}</table>
      <div class="muted" style="font-size:10px;margin-top:4px">Số câu mỗi dạng sẽ bằng tổng các mức. Câu chưa gắn mức độ được tính là “Thông hiểu” — vào “Quản lý & sửa đáp án” để gắn mức cho câu hỏi.</div>`;
    $$('[data-lm]', g).forEach(i => i.oninput = renderBank);
  };
  const syncLv = () => {
    const on = lvOn(), g = $('#lv-grid'); if (g) g.hidden = !on;
    $$('[data-count]').forEach(i => { if (MTYPES.includes(i.dataset.count)) { i.disabled = on; if (on) i.value = Object.values(getMatrix()[i.dataset.count]).reduce((a, b) => a + b, 0); } });
    if (on) { const bank = bankPool(cfg()); $$('[data-lav]').forEach(el => { const [t, lv] = el.dataset.lav.split(':'); el.textContent = 'có ' + bank.filter(q => q.t === t && lvOf(q) === +lv).length; }); }
  };
  const selTopics = new Set(), selExams = new Set();
  let exWhole = false;   // false: trộn câu các đề đã tick thành ngân hàng; true: giữ nguyên từng đề (mỗi đề một mã đề)
  const renderBank = () => {
    const bank = S.bank || [], cnt = t => bank.filter(q => q.t === t).length, noans = bank.filter(q => !hasAns(q)).length;
    const sum = $('#bank-summary');
    const st = $('#bank-stats');
    if (st) st.innerHTML = `<div class="cfg-stat main"><b>${bank.length.toLocaleString('vi-VN')} câu</b><span>tổng số trong ngân hàng</span></div>` + [['mcq', 'Trắc nghiệm'], ['tf', 'Đúng / sai'], ['short', 'Trả lời ngắn'], ['essay', 'Tự luận']].map(([t, n]) => `<div class="cfg-stat"><b>${cnt(t).toLocaleString('vi-VN')}</b><span>${n}</span></div>`).join('');
    if (sum) sum.innerHTML = bank.length ? (noans ? `<span style="color:#b91c1c">${noans} câu chưa có đáp án</span>` : 'Ngân hàng đã có đáp án đầy đủ') : 'Chưa có câu hỏi nào. Bấm “Import đề mới” để nạp đề (nhiều file, hàng trăm câu đều được).';
    const cc = cfg(), pool = bankPool(cc), pcnt = t => pool.filter(q => q.t === t).length;
    const mix = !!(cc.examIds.length && !cc.examWhole), whole = !!(cc.examIds.length && cc.examWhole);
    const use = mix || ($('#cfg-use-bank') && $('#cfg-use-bank').checked && bank.length);
    const pmiss = pool.filter(q => !hasAns(q)).length;
    if (sum && mix) sum.innerHTML = `✓ Đang trộn câu từ <b>${cc.examIds.length} đề đã tick</b> · ${pool.length.toLocaleString('vi-VN')} câu` + (pmiss ? ` <span class="cfg-warn">· ${pmiss} câu chưa có đáp án</span>` : '');
    else if (sum && whole) sum.innerHTML = `✓ Giữ nguyên <b>${cc.examIds.length} đề đã tick</b> — mỗi đề một mã đề`;
    else if (sum && bank.length) sum.innerHTML = `✓ Phù hợp <b>${esc(cc.subject)} khối ${esc(cc.grade)}${cc.bankTopics.length ? ' · ' + cc.bankTopics.length + ' chuyên đề' : ''}</b> · ${pool.length.toLocaleString('vi-VN')} câu` + (noans ? ` <span class="cfg-warn">· ${noans} câu chưa có đáp án</span>` : '');
    $$('[data-avail]').forEach(el => { el.textContent = whole ? '' : mix ? 'Có trong đề đã tick: ' + pcnt(el.dataset.avail) : use ? 'Phù hợp: ' + pcnt(el.dataset.avail) : ''; });
    const sc = $('#struct-card'); if (sc) sc.classList.toggle('cfg-off', whole);
    // danh sách chuyên đề có trong ngân hàng (theo Môn + Khối đang chọn) để tick chọn nhiều
    const tc = new Map(); bankPool({...cc, bankTopics: [], examIds: []}).forEach(q => { const k = q.topic || ''; tc.set(k, (tc.get(k) || 0) + 1); });
    [...selTopics].forEach(t => { if (!tc.has(t)) selTopics.delete(t); });
    const tp = $('#topic-picks');
    if (tp) {
      const tcard = $('#topic-card'); if (tcard) tcard.hidden = !(use && tc.size) || mix || whole;
      tp.innerHTML = use && tc.size ? `<div class="cfg-head"><span class="cfg-ico">☑</span><div><h3>Chọn chuyên đề lấy câu hỏi</h3><p>Tick nhiều chuyên đề cùng lúc; bỏ trống nghĩa là lấy tất cả câu hỏi trong ngân hàng</p></div></div><div class="pick-grid">${[...tc].sort((a, b) => a[0].localeCompare(b[0], 'vi')).map(([t, n]) => `<label class="pick${selTopics.has(t) ? ' on' : ''}"><input type="checkbox" data-tp="${esc(t)}" ${selTopics.has(t) ? 'checked' : ''}><span class="pick-name">${esc(t || '(Chưa gắn chuyên đề)')}</span><span class="pick-n">${n}</span><button type="button" class="pick-link" data-tpview="${esc(t)}" title="Xem chi tiết từng câu của chuyên đề này và sửa đáp án, dạng câu, lời giải">Xem / sửa</button></label>`).join('')}</div>` : '';
      $$('[data-tpview]', tp).forEach(btn => btn.onclick = e => {   // xem / sửa chi tiết các câu của chuyên đề (theo Môn + Khối đang chọn) ngay trong màn quản lý ngân hàng
        e.preventDefault(); e.stopPropagation();
        const t = btn.dataset.tpview, ids = bankPool({...cfg(), bankTopics: [], examIds: []}).filter(q => (q.topic || '') === t).map(q => q.id);
        openBankManager(renderBank, {ids, title: `chuyên đề “${t || 'Chưa gắn chuyên đề'}” · ${cfg().subject} khối ${cfg().grade}`});
      });
      $$('[data-tp]', tp).forEach(cb => cb.onchange = () => { if (cb.checked) selTopics.add(cb.dataset.tp); else selTopics.delete(cb.dataset.tp); renderBank(); });
    }
    // đề thi đã import (mỗi file = một đề): tick để lấy nguyên đề, đúng thứ tự câu và đúng số câu như đề gốc
    const ex = new Map();
    (S.bank || []).forEach(q => { if (!q.examId || (q.subject && q.subject !== cc.subject) || (q.grade && q.grade !== cc.grade)) return; const e = ex.get(q.examId) || {id: q.examId, cat: q.examCat || 'Đề thi', name: q.examName || q.examId, no: q.examNo || 0, n: 0, miss: 0}; e.n++; if (!hasAns(q)) e.miss++; ex.set(q.examId, e); });
    [...selExams].forEach(id => { if (!ex.has(id)) selExams.delete(id); });
    const xp = $('#exam-picks');
    if (xp) {
      const cats = new Map(); ex.forEach(e => (cats.get(e.cat) || cats.set(e.cat, []).get(e.cat)).push(e));
      const xcard = $('#exam-card'); if (xcard) xcard.hidden = !ex.size;
      xp.innerHTML = ex.size ? `<div class="cfg-head"><span class="cfg-ico folder">📁</span><div><h3>Đề thi đã import</h3><p>Tick một hoặc nhiều đề để dùng làm nguồn câu hỏi</p></div></div><div class="ex-mode" role="radiogroup" aria-label="Cách dùng đề đã tick"><label class="${exWhole ? '' : 'on'}"><input type="radio" name="ex-mode" value="mix" ${exWhole ? '' : 'checked'}><span><b>Trộn câu các đề đã tick</b><small>Gộp câu của các đề thành ngân hàng; số câu, mức độ và số mã đề theo phần “Cấu trúc câu hỏi” bên dưới</small></span></label><label class="${exWhole ? 'on' : ''}"><input type="radio" name="ex-mode" value="whole" ${exWhole ? 'checked' : ''}><span><b>Giữ nguyên từng đề</b><small>Mỗi đề thành một mã đề, đúng thứ tự và số câu như đề gốc</small></span></label></div>${[...cats].sort((a, b) => a[0].localeCompare(b[0], 'vi')).map(([cat, es]) => `<div class="pick-cat">${esc(cat)} <button type="button" class="pick-all" data-excat="${esc(cat)}">${es.every(e => selExams.has(e.id)) ? 'Bỏ chọn nhóm' : `Chọn cả ${es.length} đề`}</button></div><div class="pick-grid">${es.sort((a, b) => a.no - b.no).map(e => `<label class="pick${selExams.has(e.id) ? ' on' : ''}"><input type="checkbox" data-ex="${esc(e.id)}" ${selExams.has(e.id) ? 'checked' : ''}><span class="pick-name">${esc(e.name)}</span><span class="pick-n">${e.n} câu</span>${e.miss ? `<span class="pick-miss" title="Số câu chưa có đáp án">${e.miss} thiếu ĐA</span>` : ''}<button type="button" class="pick-link" data-exview="${esc(e.id)}" title="Xem chi tiết từng câu của đề này và sửa đáp án, dạng câu, lời giải">Xem / sửa</button></label>`).join('')}</div>`).join('')}${selExams.size ? `<div class="ex-acts"><span>Đã tick <b>${selExams.size}</b> đề</span><button type="button" class="btn btn-blue sm" data-exact="assign">📤 Giao ${selExams.size} đề cho lớp</button><button type="button" class="btn btn-outline sm" data-exact="lib">📚 Đưa ${selExams.size} đề vào kho đề</button><button type="button" class="btn btn-outline sm" data-exact="none">Bỏ chọn hết</button><small>Mỗi đề thành một bài riêng, giữ nguyên câu hỏi và thứ tự như đề gốc.</small></div>` : ''}` : '';
      $$('[data-exview]', xp).forEach(btn => btn.onclick = e => { e.preventDefault(); e.stopPropagation(); openBankManager(renderBank, {exam: btn.dataset.exview}); });   // xem / sửa chi tiết ngay trong màn quản lý ngân hàng
      $$('input[name=ex-mode]', xp).forEach(r => r.onchange = () => { if (r.checked) exWhole = r.value === 'whole'; renderBank(); });
      $$('[data-ex]', xp).forEach(cb => cb.onchange = () => { if (cb.checked) selExams.add(cb.dataset.ex); else selExams.delete(cb.dataset.ex); renderBank(); });
      $$('[data-excat]', xp).forEach(btn => btn.onclick = () => { const es = cats.get(btn.dataset.excat) || [], all = es.every(e => selExams.has(e.id)); es.forEach(e => { if (all) selExams.delete(e.id); else selExams.add(e.id); }); renderBank(); });
      $$('[data-exact]', xp).forEach(btn => btn.onclick = () => {   // giao / đưa vào kho ngay các đề đã tick: mỗi đề một bài, không qua bước xem trước
        const a = btn.dataset.exact; if (a === 'none') { selExams.clear(); return renderBank(); }
        const c = {...cfg(), kindKey: 'exam', examIds: [...selExams], examWhole: true, useBank: false};
        const vars = buildExamVariations(c), noKey = vars.reduce((n, v) => n + v.questions.filter(q => !hasAns(q)).length, 0);
        if (!vars.length) return toast('Các đề đã tick chưa có câu hỏi nào');
        if (noKey && !confirm(`${noKey} câu trong các đề đã tick chưa có đáp án nên sẽ không được chấm tự động. Vẫn tiếp tục?`)) return;
        const cs = [...new Set(vars.map(v => v.questions[0] && v.questions[0].examCat).filter(Boolean))], title = cs.length === 1 ? cs[0] : 'Đề thi';
        if (a === 'lib') openLibraryForm(title, vars, c).catch(e => toast(e.message)); else openAssign(title, vars, c);
      });
    }
    if (sum && legacyCount()) {
      sum.innerHTML += `<br><button class="cfg-btn" id="legacy-go" style="margin-top:6px">⬆ Chuyển ${legacyCount()} câu cũ trên trình duyệt này lên máy chủ</button>`;
      $('#legacy-go').onclick = async () => { toast('Đang chuyển ngân hàng cũ lên máy chủ...'); try { const n = await migrateLegacy(); toast(`Đã chuyển ${n} câu lên máy chủ`); renderBank(); } catch (e) { toast(e.message); } };
    }
    syncLv();
    const tot = $('#cfg-total'); if (tot) tot.textContent = Object.values(getCounts()).reduce((a, b) => a + b, 0);
  };
  drawLvGrid(); if ($('#cfg-by-level')) $('#cfg-by-level').onchange = renderBank;
  $$('[data-count]').forEach(i => i.oninput = renderBank);
  if ($('#cfg-use-bank')) $('#cfg-use-bank').onchange = renderBank;
  if ($('#bank-file')) $('#bank-file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) askLabels(f, {subject: $('#cfg-subject').value, grade: $('#cfg-grade').value, topic: getActiveTopic()}, renderBank); };
  if ($('#crop-file')) $('#crop-file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openCropTool(f, {subject: $('#cfg-subject').value, grade: $('#cfg-grade').value, topic: getActiveTopic()}, renderBank); };
  ['#cfg-subject', '#cfg-grade', '#cfg-topic'].forEach(sel => { if ($(sel)) $(sel).addEventListener('change', renderBank); });
  if ($('#cfg-topic')) $('#cfg-topic').addEventListener('input', renderBank);

  const cfg = () => ({
    kind: $('.option.active b').textContent.replace(/^\S+\s*/, ''),
    kindKey: ($('.option.active') || {dataset: {}}).dataset.kind || 'exam',
    subject: $('#cfg-subject') ? $('#cfg-subject').value : 'Toán',
    grade: $('#cfg-grade') ? $('#cfg-grade').value : '9',
    topic: getActiveTopic(),
    examCount: ($('.option.active') || {dataset: {}}).dataset.kind === 'topic' ? 1 : Math.max(1, Math.min(30, Math.floor(+($('#cfg-exam-count') ? $('#cfg-exam-count').value : 3) || 3))),
    examMode: ($('.option.active') || {dataset: {}}).dataset.kind === 'exam' && $('#cfg-exam-mode') ? $('#cfg-exam-mode').value : 'shuffle',
    counts: getCounts(),
    matrix: getMatrix(),
    n: Object.values(getCounts()).reduce((a, b) => a + b, 0),
    useBank: selExams.size && !exWhole ? true : $('#cfg-use-bank') ? ($('#cfg-use-bank').checked && !!(S.bank || []).length) : false,
    bankTopics: [...selTopics],
    examIds: [...selExams],
    examWhole: exWhole && selExams.size > 0,
    sl: +($('.range') ? $('.range').value : 35),
    types: ORD.filter(t => getCounts()[t] > 0),
    useAi: $('#cfg-use-ai') ? $('#cfg-use-ai').checked : false
  });

  const tplNote = () => S.tpl ? ` · phong cách theo đề mẫu "${S.tpl}"` : '';

  // Xem trước, duyệt và phân phối nhiều mã đề (Rule-Based mặc định siêu tốc)
  async function preview(c, autoprint) {
    const examMode = !!(c.examIds && c.examIds.length && c.examWhole);
    if (!c.types.length && !examMode) return toast('Hãy nhập số câu cho ít nhất một dạng câu hỏi');
    const seed = Date.now() % 1e6;

    // 1. Luôn sinh trước bộ đề Rule-Based đảm bảo 100% mượt mà tức thì
    let variations = examMode ? buildExamVariations(c) : c.kindKey === 'personal' ? buildTierVariations(c, seed) : generateSmartOfflineVariations(c, seed);
    const warns = variations.warn || [];
    if (!variations.length || !variations[0].questions.length) return toast(warns[0] || 'Không tạo được câu hỏi — kiểm tra ngân hàng và số câu');
    let isAiActive = false;

    // 2. Chỉ khi người dùng tích chọn Bật AI mới gọi Gemini
    if (c.useAi && !examMode) {
      const key = getApiKey();
      if (!key) {
        toast('Chưa nhập API Key — Đang tạo đề bằng Thuật toán Rule-Based tiêu chuẩn...');
      } else {
        toast('✨ Đang sử dụng Gemini AI để trau chuốt văn phong & câu hỏi...');
        const aiResult = await fetchGeminiOptionalRewrite(variations, c, key);
        if (aiResult && aiResult.length > 0) {
          variations = aiResult;
          isAiActive = true;
          toast('✓ AI đã hoàn thiện văn phong cho các mã đề!');
        } else {
          toast('AI đang bận, đã tự động chuyển sang bộ đề Thuật toán chuẩn (đầy đủ 100%).');
        }
      }
    } else {
      toast('⚡ Đã tạo đề bằng Thuật toán Rule-Based siêu tốc (100% Local)!');
    }

    const title = `${c.kind} ${c.subject} ${c.grade} · ${c.topic}`;
    let curIdx = 0, sheetOn = true;
    let ans = false;

    const m = modal('', 1), b = m.b;

    const draw = () => {
      const curExam = variations[curIdx];
      const sourceDesc = c.examIds && c.examIds.length
        ? (c.examWhole ? `Giữ nguyên ${c.examIds.length} đề thi đã import` : `Trộn câu từ ${c.examIds.length} đề thi đã import (${bankPool(c).length} câu)`)
        : c.useBank
        ? `Ngân hàng của bạn (${bankPool(c).length}/${(S.bank || []).length} câu phù hợp ${esc(c.subject)} khối ${esc(c.grade)}${c.bankTopics && c.bankTopics.length ? ' · ' + c.bankTopics.length + ' chuyên đề' : ''})`
        : `Ngân hàng chuẩn GDPT (${esc(c.subject)} Lớp ${esc(c.grade)})`;

      b.innerHTML = `<h2>Xem trước & Phân phối đề · ${esc(title)}</h2>
        <div class="lb-note" style="background:#f0fdf4;border-color:#bbf7d0;color:#166534">
          ${isAiActive ? '✨ <b>Chế độ AI Gemini</b>: Đã viết lại câu hỏi & làm giàu lời giải chi tiết.' : '⚡ <b>Chế độ Thuật toán Rule-Based (Mặc định)</b>: Chạy mượt 100% Local & Offline, không phụ thuộc API.'}
          <br><span style="font-size:10px;color:#15803d">Nguồn câu hỏi: <b>${sourceDesc}</b> · Đã tạo thành công <b>${variations.length} mã đề</b> khác nhau${esc(tplNote())}.</span>${warns.length ? `<br><span style="font-size:10px;color:#b45309">⚠ ${warns.map(esc).join(' · ')}</span>` : ''}
        </div>

        <!-- Thanh chọn mã đề -->
        <div class="lb-tabs" style="margin-bottom:12px">
          ${variations.map((v, idx) => `<button class="${idx === curIdx ? 'on' : ''}" data-idx="${idx}">📄 ${esc(v.code)} · ${esc(v.name)}</button>`).join('')}
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin:6px 0">
          <small style="color:#64748b"><b>Đang xem:</b> ${esc(curExam.code)} (${esc(curExam.desc)})</small>
          <label style="font-size:11px"><input type="checkbox" id="sa" ${ans ? 'checked' : ''}> Hiện đáp án & lời giải chi tiết</label>
        </div>

        <!-- Nội dung đề đang chọn -->
        <div class="lb-exam" style="margin-top:6px;max-height:42vh">${examHTML(curExam.questions, ans, true)}</div>

        <div class="lb-row" style="margin-top:8px">
          <button class="btn btn-outline" id="pr">🖨 In mã đề này (${esc(curExam.code)})</button>
          <button class="btn btn-outline" id="pr-all">🖨 In tất cả ${variations.length} mã đề</button>
          <button class="btn btn-outline" id="scan">📷 Chấm bài bằng ảnh phiếu</button>
          <label style="font-size:11px;display:flex;gap:5px;align-items:center"><input type="checkbox" id="pr-sheet" ${sheetOn ? 'checked' : ''}> Kèm phiếu trả lời</label>
          <button class="btn btn-outline" id="dl">⬇ Tải .doc (${esc(curExam.code)})</button>
          <button class="btn btn-outline" id="on">💻 Làm thử online (${esc(curExam.code)})</button>
        </div>

        <div class="dist-matrix-box lb-sticky-foot" style="text-align:center;background:#f7f8ff">
          <b style="font-size:12px;color:#2a2b86">${c.kindKey === 'personal' ? '🎯 Giao bài cá nhân hóa cho lớp' : '🎯 Giao đề này cho lớp học'}</b>
          <p style="font-size:11px;color:#64748b;margin:4px 0 10px">${c.kindKey === 'personal' ? 'Mỗi học sinh sẽ nhận đúng một trong ' + variations.length + ' mức, hệ thống tự xếp theo điểm trung bình của em. Bạn xem lại câu hỏi từng mức ở các thẻ phía trên trước khi giao.' : 'Học sinh đăng nhập bằng tài khoản được cấp để làm online (có đồng hồ, tự chấm điểm). Bạn vẫn có thể in đề cho học sinh làm trên giấy.'}</p>
          <button class="btn btn-blue" id="btn-confirm-distribute">📤 Giao bài cho lớp…</button>
          <button class="btn btn-outline" id="btn-to-library" style="margin-left:6px">📚 Đưa vào kho đề…</button>
          ${c.kindKey === 'topic' ? '<button class="btn btn-outline" id="btn-open-practice" style="margin-left:6px">🎯 Mở luyện tập tự do cho lớp…</button>' : ''}
        </div>`;

      // Bắt sự kiện chuyển tab mã đề
      $$('.lb-tabs button', b).forEach(btn => {
        btn.onclick = () => { curIdx = +btn.dataset.idx; draw(); };
      });
      $('#sa', b).onchange = e => { ans = e.target.checked; draw(); };

      // Các nút in, tải doc, làm thử
      $('#pr-sheet', b).onchange = e => { sheetOn = e.target.checked; };
      $('#pr', b).onclick = () => printExams([{title, code: curExam.code, questions: curExam.questions}], {ans, sheet: sheetOn});
      $('#pr-all', b).onclick = () => printExams(variations.map(v => ({title, code: v.code, questions: v.questions})), {ans, sheet: sheetOn});
      $('#scan', b).onclick = () => openScan(variations, title);
      $('#dl', b).onclick = () => downloadExam(`${title} — ${curExam.code}`, curExam.questions, ans);
      $('#on', b).onclick = () => runQuiz(curExam.questions, { title: `${title} — ${curExam.code}` });

      // Đổi câu hỏi
      $$('.redo', b).forEach(x => {
        x.onclick = () => {
          const i = +x.dataset.i, q = curExam.questions[i];
          if (q.src) {
            const used = new Set(curExam.questions.map(z => z.id));
            const cand = bankPool(c).filter(z => z.t === q.t && !used.has(z.id));
            if (!cand.length) return toast('Ngân hàng đã hết câu cùng dạng để đổi');
            curExam.questions[i] = shuffleOpts(cand[Math.floor(Math.random() * cand.length)], rng(Date.now() % 1e6));
          } else curExam.questions[i] = GEN[q.t] ? GEN[q.t](rng(Date.now() % 1e6), q.lv) : q;
          draw();
        };
      });

      // Giao bài thật cho lớp (lưu trên máy chủ)
      $('#btn-confirm-distribute', b).onclick = () => openAssign(title, variations, c);
      $('#btn-to-library', b).onclick = () => openLibraryForm(title, variations, c).catch(e => toast(e.message));
      const bp = $('#btn-open-practice', b); if (bp) bp.onclick = () => openPracticeFor(c);
    };
    draw();
    if (autoprint) setTimeout(() => $('#pr', b).click(), 200);
  }

  // Đăng ký các action cho nút bấm
  const A = {
    print: () => preview(cfg()),
    online: () => {
      const c = cfg();
      if (!c.types.length) return toast('Hãy nhập số câu cho ít nhất một dạng câu hỏi');
      const qs = buildSmartOfflineExam(c, Date.now() % 1e6);
      if (!qs.length) return toast((qs.warn && qs.warn[0]) || 'Không tạo được câu hỏi');
      runQuiz(shuffleExam(qs, rng(Date.now() % 1e6)), { title: `${c.subject} ${c.grade} · ${c.topic}` });
    },
    gen: () => preview(cfg()),
    'set-apikey': () => {
      const curKey = getApiKey();
      const m = modal(`<h2>🔑 Cấu hình Google Gemini API (Tùy chọn nâng cao)</h2>
        <p style="font-size:11px;color:#64748b;margin:6px 0 12px">Hệ thống mặc định dùng <b>Thuật toán Rule-Based (100% Offline)</b>. Bạn chỉ cần cài API Key khi muốn bật tùy chọn "🤖 Sử dụng AI viết lại văn phong":</p>
        <input id="key-input" type="password" value="${esc(curKey)}" placeholder="Dán Gemini API Key (AIzaSy...)" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px;margin-bottom:12px">
        <div style="display:flex;gap:8px">
          <button class="btn btn-blue" id="save-key">Lưu API Key</button>
          <button class="btn btn-outline" id="del-key">Xóa Key</button>
        </div>`);
      $('#save-key', m.b).onclick = () => {
        const val = $('#key-input', m.b).value.trim();
        S.gemini_key = val;
        localStorage.setItem('lbai_gemini_key', val);
        save();
        updateBadges();
        toast(val ? '✓ Đã lưu API Key thành công!' : 'Đã xóa Key');
        m.close();
      };
      $('#del-key', m.b).onclick = () => {
        S.gemini_key = '';
        localStorage.removeItem('lbai_gemini_key');
        save();
        updateBadges();
        toast('Đã xóa API Key');
        m.close();
      };
    },
    'import-web': () => openSmartImport(renderBank, {web: true}),
    'import-pdf': () => openSmartImport(renderBank),
    'import-sample': () => importSample(renderBank),
    'crop-import': () => $('#crop-file').click(),
    'bank-manage': () => openBankManager(renderBank),
    'bank-latest': () => { const id = latestBatch(); if (!id) return toast('Chưa có lần import nào — hãy import đề trước'); openBankManager(renderBank, {batch: id}); },
    kho: () => { S.kho = !S.kho; save(); toast(S.kho ? 'Đã chọn Kho cá nhân' : 'Đã bỏ chọn'); },
    tpl: () => {
      const f = document.createElement('input'); f.type = 'file';
      f.onchange = () => { if (f.files[0]) toast('Đã nhận đề mẫu: ' + f.files[0].name); };
      f.click();
    }
  };

  $$('[data-act]').forEach(el => { if (A[el.dataset.act]) el.onclick = A[el.dataset.act]; });
  updateBadges();
  renderBank();
}

/* ---------- Giao bài cho lớp (lưu trên máy chủ) ---------- */
/* Mở luyện tập tự do cho lớp từ các chuyên đề của môn/khối đang chọn (gộp thêm vào các chuyên đề lớp đã mở trước đó) */
async function openPracticeFor(c) {
  let classes;
  try { await flushBank(); classes = (await LB.api.get('/api/classes')).classes; } catch (e) { return toast(e.message); }
  if (!classes.length) return modal('<h2>Chưa có lớp học</h2><p style="font-size:13px">Hãy tạo lớp và tài khoản học sinh trước.</p><a class="btn btn-blue" href="manage.html">Đến trang Lớp & học sinh</a>');
  const m = modal(`<h2>🎯 Mở luyện tập tự do</h2>
    <p style="font-size:12px;color:#475467;margin:0 0 8px">Chuyên đề: <b>${esc(c.subject)} · Khối ${esc(c.grade)}${c.bankTopics && c.bankTopics.length ? ' · ' + c.bankTopics.map(esc).join(', ') : ' · tất cả chuyên đề có đáp án'}</b>. Chỉ tính câu đã có đáp án; chuyên đề lớp đã mở trước đó vẫn được giữ.</p>
    <div style="max-height:40vh;overflow:auto;margin-bottom:10px">${classes.map(k => `<label style="display:flex;gap:8px;align-items:center;padding:6px 0;font-size:13px;border-bottom:1px solid var(--line)"><input type="checkbox" data-c="${k.id}" ${!k.grade || k.grade === c.grade ? 'checked' : ''}> <b>${esc(k.name)}</b> <small style="color:#667085">${k.grade ? 'Khối ' + esc(k.grade) + ' · ' : ''}${k.students} HS</small></label>`).join('')}</div>
    <button class="btn btn-blue" id="op-go">✓ Mở cho các lớp đã chọn</button>`);
  $('#op-go', m.b).onclick = async () => {
    const ids = $$('[data-c]:checked', m.b).map(i => +i.dataset.c); if (!ids.length) return toast('Hãy chọn ít nhất một lớp');
    $('#op-go', m.b).disabled = true; let opened = 0, topics = 0;
    try {
      for (const id of ids) {
        const gs = (await LB.api.get(`/api/classes/${id}/practice`)).groups;
        const want = gs.filter(g => g.subject === c.subject && g.grade === c.grade && (!c.bankTopics || !c.bankTopics.length || c.bankTopics.includes(g.topic)));
        if (!want.length) { toast('Ngân hàng chưa có câu có đáp án cho lựa chọn này'); $('#op-go', m.b).disabled = false; return; }
        const keep = gs.filter(g => g.open), seen = new Set(keep.map(g => [g.subject, g.grade, g.topic].join('|||')));
        const open = keep.concat(want.filter(g => !seen.has([g.subject, g.grade, g.topic].join('|||')))).map(g => ({subject: g.subject, grade: g.grade, topic: g.topic}));
        await LB.api.post(`/api/classes/${id}/practice`, {open}); opened++; topics = want.length;
      }
      m.close();
      modal(`<h2>✓ Đã mở luyện tập tự do</h2><p style="font-size:13px">${topics} chuyên đề đã mở cho <b>${opened}</b> lớp. Học sinh vào <b>Bài của tôi → 🎯 Tự luyện tập</b> để làm.</p><div class="lb-row"><a class="btn btn-blue" href="manage.html#practice">Quản lý các chuyên đề đang mở</a></div>`);
    } catch (e) { $('#op-go', m.b).disabled = false; toast(e.message); }
  };
}

async function openAssign(title, variations, c) {
  let classes;
  try { classes = (await LB.api.get('/api/classes')).classes; } catch (e) { return toast(e.message); }
  if (!classes.length) return modal('<h2>Chưa có lớp học</h2><p style="font-size:13px">Bạn cần tạo lớp và cấp tài khoản cho học sinh trước khi giao bài.</p><a class="btn btn-blue" href="manage.html">Đến trang Lớp & học sinh</a>');
  const manyOk = !!c.examWhole && variations.length > 1;   // nhiều đề nguyên: cho giao mỗi đề thành một bài riêng
  const m = modal(`<h2>📤 Giao bài cho lớp</h2>
    ${manyOk ? `<label class="lf-split"><input type="checkbox" id="as-many" checked><span><b>Giao mỗi đề thành một bài riêng (${variations.length} bài)</b><small>Học sinh làm đủ cả ${variations.length} đề. Tên bài = “Tên bài” + tên đề, ví dụ “${esc(title)} · ${esc(variations[0].name || variations[0].code)}”. Bỏ chọn để gộp thành một bài, mỗi học sinh làm một đề.</small></span></label>` : ''}
    <label class="lb-field"><span id="as-tl">TÊN BÀI</span><input id="as-t" maxlength="150" value="${esc(title)}"></label>
    <label class="lb-field"><span>LỚP NHẬN BÀI</span><select id="as-c">${classes.map(k => `<option value="${k.id}">${esc(k.name)} · ${k.students} học sinh</option>`).join('')}</select></label>
    <label class="lb-field"><span>CÁCH PHÂN MÃ ĐỀ (${variations.length} mã đề)</span><select id="as-d">
      ${c.kindKey === 'personal' ? '<option value="adaptive">Cá nhân hóa — tự xếp mức theo điểm trung bình của từng học sinh</option>' : ''}
      ${variations.length > 1 ? `<option value="alt">Xen kẽ — học sinh liền kề làm mã đề khác nhau (chống nhìn bài)</option>
      <option value="random">Ngẫu nhiên — chia đều số học sinh cho các mã đề</option><option value="free">Học sinh tự chọn mã đề</option>` : '<option value="alt">Giao cho cả lớp</option>'}
      <option value="manual">Chỉ định — chọn mã đề (hoặc không giao) cho từng học sinh</option>
      ${c.useBank ? '<option value="levels">Theo mức độ — đặt mặc định cho lớp, chỉnh riêng từng học sinh (mỗi em một đề)</option>' : ''}</select></label>
    <div id="as-man" hidden></div>
    <div id="as-lv" hidden></div>
    <div class="lb-row" style="align-items:flex-end">
      <label class="lb-field" style="flex:1;min-width:190px"><span>HẠN NỘP (TUỲ CHỌN)</span><input id="as-due" type="datetime-local"></label>
      <label class="lb-field" style="width:150px"><span>PHÚT LÀM BÀI (0 = TỰ DO)</span><input id="as-min" type="number" min="0" max="300" value="45"></label>
      <label class="lb-field" style="width:110px"><span>SỐ LẦN LÀM</span><input id="as-try" type="number" min="1" max="10" value="1"></label></div>
    <label class="lb-field"><span>HỌC SINH XEM ĐÁP ÁN & LỜI GIẢI CHI TIẾT</span><select id="as-show">
      <option value="1">Ngay sau khi nộp bài</option>
      <option value="2">Sau khi hết hạn nộp (hoặc khi giáo viên đóng bài) — tránh lộ đáp án cho bạn chưa làm</option>
      <option value="0">Không cho xem (chỉ xem điểm và câu đúng/sai)</option></select></label>
    <div style="font-size:13px;margin:4px 0 10px"><b>Điểm của bài này</b>
      <label style="display:flex;gap:8px;align-items:flex-start;margin-top:4px"><input type="checkbox" id="as-cb" checked style="margin-top:3px"><span>Được <b>cộng điểm</b> khi đạt mức thưởng</span></label>
      <label style="display:flex;gap:8px;align-items:flex-start;margin-top:2px"><input type="checkbox" id="as-cn" checked style="margin-top:3px"><span>Bị <b>trừ điểm</b> khi quá hạn mà chưa nộp</span></label>
      <small style="color:#667085">Bỏ tick ô nào thì bài này không áp dụng phần đó. Đổi lại được ở tab “Bài đã giao”.</small></div>
    <div style="font-size:13px;margin:4px 0 10px;padding:10px 12px;border:1px solid #fde68a;background:#fffbeb;border-radius:10px"><b>🛡 Chống gian lận khi làm online</b>
      <label style="display:flex;gap:8px;align-items:flex-start;margin-top:4px"><input type="checkbox" id="as-pr" checked style="margin-top:3px"><span>Giám sát: ghi lại khi học sinh <b>rời trang bài làm</b> (chuyển tab, mở ứng dụng khác), chuyển cửa sổ, bấm phím chụp màn hình, sao chép / dán, mở bài ở tab hay máy khác. Đề bị làm mờ khi rời trang; không cho sao chép đề.</span></label>
      <label style="display:flex;gap:8px;align-items:center;margin-top:6px">Tự nộp bài khi vi phạm <input type="number" id="as-prm" min="0" max="50" value="0" style="width:64px;padding:6px;border:1px solid var(--line);border-radius:6px"> lần <small style="color:#667085">(0 = chỉ ghi lại, không tự nộp)</small></label>
      <small style="display:block;color:#667085;margin-top:4px">Trang web không phát hiện được chụp màn hình bằng nút cứng của điện thoại hay chụp bằng máy khác — đây là dấu hiệu để thầy cô xem xét, không phải bằng chứng chắc chắn.</small></div>
    <div class="lb-note">Học sinh chỉ nhận được đề (không có đáp án). Hệ thống tự chấm câu trắc nghiệm, đúng/sai, trả lời ngắn; câu tự luận giáo viên chấm riêng. Sau khi nộp, học sinh vào <b>Bài của tôi → 📖 Xem lại bài</b> để xem lại bài làm.</div>
    <button class="btn btn-blue" id="as-go">✓ Giao bài</button>`);
  if (variations.length < 2 && c.kindKey !== 'personal') $('#as-d', m.b).value = 'alt';
  const many = () => !!($('#as-many', m.b) && $('#as-many', m.b).checked);
  const syncMany = () => { const on = many(); $('#as-d', m.b).closest('.lb-field').hidden = on; $('#as-tl', m.b).textContent = on ? 'TÊN BÀI (ĐỨNG TRƯỚC TÊN TỪNG ĐỀ)' : 'TÊN BÀI'; if (on) { $('#as-d', m.b).value = 'alt'; $('#as-d', m.b).dispatchEvent(new Event('change')); } };
  if ($('#as-many', m.b)) { $('#as-many', m.b).onchange = syncMany; syncMany(); }
  const postedMany = new Set();
  const man = $('#as-man', m.b);
  let roster = [], pick = {};   // pick[student_id] = số thứ tự mã đề | 'free' | 'none'
  const drawMan = () => {
    const cnt = variations.map((_, i) => roster.filter(s => pick[s.id] === i).length), none = roster.filter(s => pick[s.id] === 'none').length;
    man.innerHTML = roster.length ? `<div class="dist-matrix-box" style="margin:0 0 10px">
      ${varPickerHTML(variations, roster, pick, 'mp')}
      <div style="font-size:11px;color:#475467;margin-top:6px">${variations.map((v, i) => `<b>${esc(v.code)}</b>: ${cnt[i]} HS`).join(' · ')}${none ? ` · <b>Không giao</b>: ${none} HS` : ''}</div></div>`
      : '<div class="lb-note" style="margin:0 0 10px">Lớp này chưa có học sinh đang hoạt động.</div>';
    bindVarPicker(man, variations, roster, pick, 'mp', drawMan);
  };
  // --- Giao theo mức độ: ma trận mặc định của lớp + ma trận riêng từng học sinh (mỗi học sinh một đề riêng lấy từ ngân hàng) ---
  const lvBox = $('#as-lv', m.b), MIN_PER = {mcq: 2, tf: 7, short: 8};
  let lvDef = null, lvStu = {}, lvRoster = [];     // lvStu[id] = ma trận riêng | undefined (dùng mặc định lớp)
  const lvOpen = new Set();
  const lvEff = s => lvStu[s.id] || lvDef;
  const lvGrid = (ns, get) => `<table class="tbl" style="font-size:11px;width:auto"><tr><th></th>${LV4.map(([, n]) => `<th>${n}</th>`).join('')}</tr>${MTYPES.map(t => `<tr><td>${TYN[t]}</td>${LV4.map(([lv]) => `<td><input type="number" min="0" max="50" value="${get(t, lv)}" data-${ns}="${t}:${lv}" style="width:46px;padding:4px;border:1px solid var(--line);border-radius:6px"></td>`).join('')}</tr>`).join('')}</table>`;
  const readGrid = root => { const o = {mcq: {}, tf: {}, short: {}}; $$('input', root).forEach(i => { const k = Object.keys(i.dataset)[0], [t, lv] = i.dataset[k].split(':'); o[t][lv] = Math.max(0, Math.min(50, Math.floor(+i.value || 0))); }); return o; };
  const drawLv = () => {
    const pool = bankPool(c), have = (t, lv) => pool.filter(q => q.t === t && lvOf(q) === lv).length;
    const mins = Math.max(0, ...lvRoster.map(s => { const e = lvEff(s); return e ? MTYPES.reduce((n, t) => n + MIN_PER[t] * LV4.reduce((x, [lv]) => x + (+e[t][lv] || 0), 0), 0) : 0; }));
    lvBox.innerHTML = `<div class="dist-matrix-box" style="margin:0 0 10px">
      <div style="font-size:12px;font-weight:700;color:#2a2b86;margin-bottom:4px">1. Mặc định cho cả lớp (số câu mỗi em)</div>
      <div id="lv-def">${lvGrid('ld', (t, lv) => lvDef[t][lv])}</div>
      <div style="font-size:10px;color:#2a2b86;margin:4px 0">Ngân hàng đang có (đúng môn/khối/chuyên đề đã chọn): ${LV4.map(([lv, n]) => `${n} <b>${MTYPES.reduce((x, t) => x + have(t, lv), 0)}</b>`).join(' · ')}</div>
      <div style="margin-bottom:8px"><button type="button" class="btn btn-outline sm" id="lv-reset">↺ Cho mọi học sinh dùng mặc định lớp</button></div>
      <div style="font-size:12px;font-weight:700;color:#2a2b86;margin-bottom:4px">2. Chỉnh riêng từng học sinh <span style="font-weight:400;color:#475467">(bấm tên để sửa; để tất cả = 0 thì không giao cho em đó)</span></div>
      <div style="max-height:260px;overflow:auto">${lvRoster.map(s => { const e = lvEff(s); return `<details data-sid="${s.id}" ${lvOpen.has(s.id) ? 'open' : ''} style="border:1px solid #e2e8f0;border-radius:8px;padding:6px 8px;margin-bottom:4px;background:${lvStu[s.id] ? '#fffbeb' : '#fff'}"><summary style="cursor:pointer;font-size:12px"><b>${esc(s.name)}</b> — <span data-sum>${matTotal(e)} câu · ${esc(matSummary(e))}</span> <span data-tag></span></summary>
        <div data-grid="${s.id}" style="margin-top:6px">${lvGrid('ls', (t, lv) => e[t][lv])}</div>
        <button type="button" class="btn btn-outline sm" data-back="${s.id}" style="margin-top:4px" ${lvStu[s.id] ? '' : 'hidden'}>↺ Dùng mặc định lớp</button></details>`; }).join('')}</div>
      <div style="font-size:11px;color:#475467;margin-top:6px">Mỗi học sinh nhận một đề riêng (câu chọn ngẫu nhiên đúng số lượng theo mức). Em có đề dài nhất cần khoảng <b id="lv-mins">${mins}</b> phút (trắc nghiệm 2' · đúng/sai 7' · trả lời ngắn 8' mỗi câu) — hãy đặt “Phút làm bài” phù hợp hoặc để 0 (tự do).</div>
      <label style="display:flex;gap:6px;align-items:center;font-size:11px;margin-top:6px;cursor:pointer"><input type="checkbox" id="lv-save" ${lvBox.dataset.nosave ? '' : 'checked'}> Tự lưu thiết lập này làm mặc định (cho lần giao sau và gợi ý sẵn khi học sinh tự luyện) <span id="lv-st" style="color:#16a34a;font-weight:700"></span></label></div>`;
    // Mọi chỉnh sửa chỉ cập nhật tại chỗ (không vẽ lại cả danh sách) nên ô đang nhập và vị trí cuộn được giữ nguyên
    const scrollBox = lvBox.querySelector('[style*="max-height:260px"]');
    const sIds = lvRoster.map(s => s.id);
    const setGrid = (g, mat) => $$('input', g).forEach(i => { const [t, lv] = i.dataset[Object.keys(i.dataset)[0]].split(':'); i.value = mat[t][lv]; });
    const stat = () => {
      const mins = Math.max(0, ...lvRoster.map(s => { const e = lvEff(s); return MTYPES.reduce((n, t) => n + MIN_PER[t] * LV4.reduce((x, [lv]) => x + (+e[t][lv] || 0), 0), 0); }));
      const el = $('#lv-mins', lvBox); if (el) el.textContent = mins;
    };
    const refreshStu = id => {
      const d = lvBox.querySelector(`details[data-sid="${id}"]`); if (!d) return;
      const e = lvEff({id});
      $('[data-sum]', d).textContent = `${matTotal(e)} câu · ${matSummary(e)}`;
      $('[data-tag]', d).innerHTML = lvStu[id] ? '<span class="pill warn">riêng</span>' : '<span style="color:#98a2b3">(mặc định lớp)</span>';
      d.style.background = lvStu[id] ? '#fffbeb' : '#fff';
      $('[data-back]', d).hidden = !lvStu[id];
    };
    let saveT = null;
    const saveNow = async () => {
      clearTimeout(saveT); const st = $('#lv-st', lvBox);
      if (!$('#lv-save', lvBox) || !$('#lv-save', lvBox).checked) return;
      try { await LB.api.post(`/api/classes/${$('#as-c', m.b).value}/matrix`, {default: lvDef, students: Object.fromEntries(lvRoster.map(s => [s.id, lvStu[s.id] || null]))}); if (st) st.textContent = '✓ Đã lưu'; }
      catch (er) { if (st) st.textContent = ''; toast('Không lưu được thiết lập: ' + er.message); }
    };
    const later = () => { const st = $('#lv-st', lvBox); if (st) st.textContent = ''; clearTimeout(saveT); saveT = setTimeout(saveNow, 900); };
    lvBox.flushSave = saveNow;
    sIds.forEach(refreshStu); stat();
    $$('details', lvBox).forEach(d => d.ontoggle = () => {      // chỉ mở một học sinh một lúc: mở em khác thì em đang mở tự thu lại
      if (!d.open) return;
      $$('details[open]', lvBox).forEach(o => { if (o !== d) o.open = false; });
    });
    $('#lv-save', lvBox).onchange = e => { lvBox.dataset.nosave = e.target.checked ? '' : '1'; if (e.target.checked) later(); };
    $$('[data-ld]', lvBox).forEach(i => i.oninput = () => {
      lvDef = readGrid($('#lv-def', lvBox));
      sIds.forEach(id => { if (!lvStu[id]) { setGrid(lvBox.querySelector(`[data-grid="${id}"]`), lvDef); refreshStu(id); } });
      stat(); later();
    });
    $$('[data-grid]', lvBox).forEach(g => $$('[data-ls]', g).forEach(i => i.oninput = () => { const id = +g.dataset.grid; lvStu[id] = readGrid(g); refreshStu(id); stat(); later(); }));
    $$('[data-back]', lvBox).forEach(b => b.onclick = () => { const id = +b.dataset.back; delete lvStu[id]; setGrid(lvBox.querySelector(`[data-grid="${id}"]`), lvDef); refreshStu(id); stat(); later(); });
    $('#lv-reset', lvBox).onclick = () => { lvStu = {}; sIds.forEach(id => { setGrid(lvBox.querySelector(`[data-grid="${id}"]`), lvDef); refreshStu(id); }); stat(); later(); };
    if (scrollBox && lvBox._scroll) scrollBox.scrollTop = lvBox._scroll;
  };
  const loadLevels = async () => {
    lvBox.hidden = false; lvBox.innerHTML = '<div class="lb-note" style="margin:0 0 10px">Đang tải danh sách học sinh...</div>';
    try {
      const r = await LB.api.get(`/api/classes/${$('#as-c', m.b).value}/matrix`);
      lvRoster = r.students; lvStu = {}; lvRoster.forEach(s => { if (s.matrix) lvStu[s.id] = s.matrix; });
      lvDef = r.default || {mcq: {1: 4, 2: 4, 3: 2, 4: 0}, tf: {1: 0, 2: 1, 3: 1, 4: 0}, short: {1: 0, 2: 1, 3: 1, 4: 0}};
    } catch (e) { lvBox.innerHTML = ''; return toast(e.message); }
    if (!lvRoster.length) { lvBox.innerHTML = '<div class="lb-note" style="margin:0 0 10px">Lớp này chưa có học sinh đang hoạt động.</div>'; return; }
    drawLv();
  };
  const loadRoster = async () => {
    const dv = $('#as-d', m.b).value;
    if (dv === 'levels') { man.hidden = true; return loadLevels(); }
    lvBox.hidden = true;
    if (dv !== 'manual') { man.hidden = true; return; }
    man.hidden = false; man.innerHTML = '<div class="lb-note" style="margin:0 0 10px">Đang tải danh sách học sinh...</div>';
    try { roster = (await LB.api.get('/api/students?class_id=' + $('#as-c', m.b).value)).students.filter(s => s.active); }
    catch (e) { man.innerHTML = ''; return toast(e.message); }
    pick = {}; balancedPick(variations.length, roster, pick); drawMan();
  };
  $('#as-d', m.b).onchange = loadRoster; $('#as-c', m.b).onchange = loadRoster;
  $('#as-go', m.b).onclick = async () => {
    const t = $('#as-t', m.b).value.trim(); if (!t) return toast('Hãy nhập tên bài');
    const mode = $('#as-d', m.b).value;
    if (mode === 'manual' && !roster.some(s => pick[s.id] !== 'none')) return toast('Hãy chọn mã đề cho ít nhất một học sinh');
    let sendVars = variations, sendMode = mode, sendMap = mode === 'manual' ? Object.fromEntries(roster.map(s => [s.id, pick[s.id]])) : null;
    if (mode === 'levels') {   // mỗi học sinh một đề riêng theo ma trận của em đó
      if (!lvRoster.length || !lvDef) return toast('Chưa tải được danh sách học sinh');
      const seed = Date.now() % 1e6, warns = [], vs = [], map = {}, pool = bankPool(c);
      lvRoster.forEach((s, i) => {
        const e = lvEff(s), r = rng(seed + i * 131 + 7);
        if (!matTotal(e)) { map[s.id] = 'none'; return; }
        const w = [], qs = pickLeveled(pool, e, r, w).map(q => shuffleOpts(q, r));
        warns.push(...w.map(x => `${s.name}: ${x}`));
        if (!qs.length) { map[s.id] = 'none'; return; }
        map[s.id] = vs.length; vs.push({code: `Đề riêng ${vs.length + 1}`, name: s.name.slice(0, 60), desc: matSummary(e), questions: qs});
      });
      if (!vs.length) return toast(warns[0] || 'Không tạo được đề nào — kiểm tra ma trận và ngân hàng câu hỏi');
      if (warns.length && !confirm(`Ngân hàng không đủ câu cho ${warns.length} mục:\n${warns.slice(0, 6).join('\n')}${warns.length > 6 ? '\n…' : ''}\n\nVẫn giao với số câu hiện có?`)) return;
      sendVars = vs; sendMode = 'manual'; sendMap = map;
      if ($('#lv-save', m.b) && $('#lv-save', m.b).checked) {
        try { await LB.api.post(`/api/classes/${$('#as-c', m.b).value}/matrix`, {default: lvDef, students: Object.fromEntries(lvRoster.map(s => [s.id, lvStu[s.id] || null]))}); }
        catch (er) { toast('Không lưu được thiết lập mặc định: ' + er.message); }
      }
    }
    const dv = $('#as-due', m.b).value, btn = $('#as-go', m.b), show = +$('#as-show', m.b).value;
    if (show === 2 && !dv && !confirm('Chưa đặt hạn nộp: học sinh chỉ xem được đáp án khi bạn bấm “Đóng” bài ở trang quản lý. Tiếp tục?')) return;
    const unverified = sendVars.reduce((n, v) => n + v.questions.filter(q => q.aiAns).length, 0);
    if (unverified && !confirm(`${unverified} câu trong bài này có đáp án do AI giải mà bạn CHƯA xác nhận. AI có thể sai và học sinh sẽ bị chấm theo đáp án đó.\\n\\nVẫn giao bài? (Hủy để vào “Quản lý & sửa đáp án” xem lại trước.)`)) return;
    btn.disabled = true;
    if (many()) {   // mỗi đề một bài; thêm theo thứ tự ngược để “Bài đã giao” (mới nhất lên đầu) hiện đề số nhỏ trước
      const common = {class_id: +$('#as-c', m.b).value, dist_mode: 'alt', due_at: dv ? Math.floor(new Date(dv).getTime() / 1000) : null, duration_min: +$('#as-min', m.b).value || 0,
        max_attempts: +$('#as-try', m.b).value || 1, show_result: show, count_bonus: $('#as-cb', m.b).checked, count_penalty: $('#as-cn', m.b).checked, proctor: $('#as-pr', m.b).checked, proctor_max: Math.max(0, Math.min(50, Math.floor(+$('#as-prm', m.b).value) || 0))};
      const list = [...variations].sort((a, b) => String(a.name).localeCompare(String(b.name), 'vi', {numeric: true})).reverse();
      let students = 0;
      for (const v of list) {
        if (postedMany.has(v)) continue;   // bấm lại sau lỗi giữa chừng: không giao trùng
        const name = `${t} · ${v.name || v.code}`.slice(0, 150);
        toast(`Đang giao bài ${postedMany.size + 1}/${list.length}...`);
        try { const r = await LB.api.post('/api/assignments', {...common, title: name, exam: {title: name, subject: c.subject, grade: c.grade, topic: c.topic, variations: [{code: v.code, name: v.name, desc: v.desc, questions: v.questions}]}}); postedMany.add(v); students = r.students; }
        catch (e) { btn.disabled = false; return toast(`Đã giao ${postedMany.size}/${list.length} bài; dừng ở “${name}”: ${e.message}. Bấm “Giao bài” lần nữa để giao tiếp các đề còn lại.`); }
      }
      m.close();
      return modal(`<h2>✓ Đã giao ${postedMany.size} bài</h2><p style="font-size:13px">Mỗi đề là một bài riêng, đã giao cho <b>${students}</b> học sinh của lớp. Học sinh đăng nhập sẽ thấy các bài ở mục <b>Bài của tôi</b>.</p><div class="lb-row"><a class="btn btn-blue" href="manage.html">Xem kết quả & quản lý</a></div>`);
    }
    try {
      const r = await LB.api.post('/api/assignments', {
        title: t, class_id: +$('#as-c', m.b).value, dist_mode: sendMode,
        ...(sendMap ? {variation_map: sendMap} : {}),
        due_at: dv ? Math.floor(new Date(dv).getTime() / 1000) : null, duration_min: +$('#as-min', m.b).value || 0,
        max_attempts: +$('#as-try', m.b).value || 1, show_result: show, count_bonus: $('#as-cb', m.b).checked, count_penalty: $('#as-cn', m.b).checked, proctor: $('#as-pr', m.b).checked, proctor_max: Math.max(0, Math.min(50, Math.floor(+$('#as-prm', m.b).value) || 0)),
        exam: {title: t, subject: c.subject, grade: c.grade, topic: c.topic, variations: sendVars.map(v => ({code: v.code, name: v.name, desc: v.desc, questions: v.questions}))}
      });
      const tiers = r.tiers ? `<p style="font-size:12px;color:#475467">Phân mức: ${r.tiers.map((n, i) => `<b>${esc(variations[i] ? variations[i].code : 'Mức ' + (i + 1))}</b> ${n} HS`).join(' · ')}</p>` : '';
      modal(`<h2>✓ Đã giao bài</h2><p style="font-size:13px">“${esc(t)}” đã được giao cho <b>${r.students}</b> học sinh. Học sinh đăng nhập sẽ thấy bài ở mục <b>Bài của tôi</b>.</p>${tiers}<p style="font-size:12px;color:#475467">Muốn đổi mã đề cho học sinh nào: vào <b>Lớp & học sinh → Bài đã giao → 🔀 Mã đề</b>.</p><div class="lb-row"><a class="btn btn-blue" href="manage.html">Xem kết quả & quản lý</a></div>`);
    } catch (e) { btn.disabled = false; toast(e.message); }
  };
}

/* ---------- Kho đề: form dùng chung (trang tạo đề và tab Kho đề ở manage.html) ---------- */
const libLocal = ts => { if (!ts) return ''; const d = new Date(ts * 1000), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
// opts: {heading, item (khi sửa), title, section, sections: [..], save: async payload => {...}, submitLabel,
//        split: {n, on, names} — có nhiều mã đề: cho chọn đưa mỗi mã đề thành một mục riêng (payload.split)}
async function libForm(opts) {
  const it = opts.item || {};
  let classes;
  try { classes = (await LB.api.get('/api/classes')).classes; } catch (e) { return toast(e.message); }
  if (!classes.length) return modal('<h2>Chưa có lớp học</h2><p style="font-size:13px">Bạn cần tạo lớp trước khi đưa đề vào kho.</p><a class="btn btn-blue" href="manage.html">Đến trang Lớp & học sinh</a>');
  const secs = [...new Set(['Kiểm tra định kỳ', 'Đề luyện tập', ...(opts.sections || [])].filter(Boolean))];
  const sel = new Set(it.class_ids || (classes.length === 1 ? [classes[0].id] : []));   // chỉ có một lớp: chọn sẵn
  const grade = String(it.grade || (it.id ? '' : opts.grade || ''));
  const m = modal(`<h2>${esc(opts.heading || '📚 Đưa vào kho đề')}</h2>
    <label class="lb-field"><span>TÊN ĐỀ</span><input id="lf-t" maxlength="150" value="${esc(it.title || opts.title || '')}"></label>
    <div class="lb-row" style="align-items:flex-end">
      <label class="lb-field" style="width:110px"><span>KHỐI</span><select id="lf-g"><option value="">—</option>${[6, 7, 8, 9, 10, 11, 12].map(g => `<option value="${g}" ${grade === String(g) ? 'selected' : ''}>Khối ${g}</option>`).join('')}</select></label>
      <label class="lb-field" style="flex:1;min-width:180px"><span>NHÓM HIỂN THỊ</span><input id="lf-s" list="lf-sl" maxlength="60" value="${esc(it.section != null ? it.section : opts.section || 'Kiểm tra định kỳ')}"><datalist id="lf-sl">${secs.map(s => `<option value="${esc(s)}"></option>`).join('')}</datalist></label>
      <label class="lb-field" style="width:150px"><span>PHÚT (0 = KHÔNG GIỚI HẠN)</span><input id="lf-d" type="number" min="0" max="300" value="${it.duration_min != null ? it.duration_min : 45}"></label></div>
    <div class="lb-row" style="align-items:flex-end">
      <label class="lb-field" style="flex:1;min-width:190px"><span>MỞ LÚC (TRỐNG = MỞ NGAY)</span><input id="lf-o" type="datetime-local" value="${libLocal(it.open_at)}"></label>
      <label class="lb-field" style="flex:1;min-width:190px"><span>ĐÓNG LÚC (TRỐNG = KHÔNG ĐÓNG)</span><input id="lf-c" type="datetime-local" value="${libLocal(it.close_at)}"></label></div>
    ${opts.split ? `<label class="lf-split"><input type="checkbox" id="lf-sp" ${opts.split.on ? 'checked' : ''}><span><b>Đưa mỗi đề thành một mục riêng trong kho (${opts.split.n} mục)</b><small>${opts.split.names ? 'Tên mỗi mục lấy theo tên từng đề; ô “Tên đề” ở trên không dùng.' : 'Tên mỗi mục = “Tên đề” + mã đề.'} Bỏ chọn để gộp thành một mục, mỗi học sinh nhận ngẫu nhiên một mã đề.</small></span></label>` : ''}
    <label style="display:flex;gap:8px;align-items:flex-start;font-size:13px;margin:4px 0 10px"><input type="checkbox" id="lf-a" ${it.show_answers === 0 || it.show_answers === false ? '' : 'checked'} style="margin-top:3px"><span>Cho xem đáp án & lời giải sau khi nộp</span></label>
    <label style="display:flex;gap:8px;align-items:flex-start;font-size:13px;margin:4px 0 10px"><input type="checkbox" id="lf-lb" ${it.leaderboard === 0 || it.leaderboard === false ? '' : 'checked'} style="margin-top:3px"><span>Hiện bảng xếp hạng cho học sinh (họ tên, lớp, điểm)</span></label>
    <div style="font-size:12px;font-weight:700;margin-bottom:4px">LỚP ĐƯỢC XEM ĐỀ NÀY</div>
    <div style="max-height:180px;overflow:auto;border:1px solid var(--line);border-radius:8px;padding:6px 10px;margin-bottom:10px">${classes.map(k => `<label style="display:flex;gap:8px;align-items:center;font-size:13px;padding:3px 0"><input type="checkbox" data-lc="${k.id}" ${sel.has(k.id) ? 'checked' : ''}> ${esc(k.name)} <small style="color:#667085">· ${k.students} học sinh</small></label>`).join('')}</div>
    <div class="lb-note">Học sinh của các lớp đã chọn thấy đề ở tab <b>Kho đề</b>, làm bao nhiêu lần cũng được; lượt làm không được cộng điểm thưởng.</div>
    <button class="btn btn-blue" id="lf-go">${esc(opts.submitLabel || '✓ Lưu')}</button>`);
  const spOn = () => !!($('#lf-sp', m.b) && $('#lf-sp', m.b).checked);
  const syncSp = () => { const t = $('#lf-t', m.b); if (t && opts.split && opts.split.names) t.closest('.lb-field').style.display = spOn() ? 'none' : ''; };
  if ($('#lf-sp', m.b)) { $('#lf-sp', m.b).onchange = syncSp; syncSp(); }
  $('#lf-go', m.b).onclick = async () => {
    const title = $('#lf-t', m.b).value.trim(); if (!title && !(spOn() && opts.split.names)) return toast('Hãy nhập tên đề');
    const class_ids = $$('[data-lc]:checked', m.b).map(x => +x.dataset.lc);
    if (!class_ids.length) return toast('Hãy chọn ít nhất một lớp');
    const ep = id => { const v = $(id, m.b).value; return v ? Math.floor(new Date(v).getTime() / 1000) : null; };
    const open_at = ep('#lf-o'), close_at = ep('#lf-c');
    if (open_at && close_at && close_at <= open_at) return toast('Giờ đóng phải sau giờ mở');
    const payload = {title, grade: $('#lf-g', m.b).value, section: $('#lf-s', m.b).value.trim(), duration_min: Math.max(0, Math.min(300, Math.floor(+$('#lf-d', m.b).value) || 0)), open_at, close_at, show_answers: $('#lf-a', m.b).checked, leaderboard: $('#lf-lb', m.b).checked, class_ids, split: spOn()};
    const btn = $('#lf-go', m.b); btn.disabled = true;
    try { await opts.save(payload); m.close(); } catch (e) { btn.disabled = false; toast(e.message); }
  };
}
// Từ trang tạo đề: đưa các mã đề đang soạn vào kho
async function openLibraryForm(title, variations, c) {
  let sections = [];
  try { sections = (await LB.api.get('/api/library')).items.map(x => x.section); } catch (e) { /* không có gợi ý nhóm */ }
  // lấy nguyên nhiều đề đã import: mặc định mỗi đề một mục trong kho, tên theo đề; nhóm hiển thị theo loại đề nếu các đề cùng loại
  const whole = !!c.examWhole, cats = whole ? [...new Set(variations.map(v => v.questions[0] && v.questions[0].examCat).filter(Boolean))] : [];
  const split = variations.length > 1 ? {n: variations.length, on: whole, names: whole} : null;
  const pack = v => ({code: v.code, name: v.name, desc: v.desc, questions: v.questions});
  const posted = new Set();
  return libForm({title, sections, section: cats.length === 1 ? cats[0] : '', split, grade: /^(6|7|8|9|10|11|12)$/.test(String(c.grade || '')) ? String(c.grade) : '', submitLabel: '📚 Đưa vào kho đề', save: async p => {
    const unverified = variations.reduce((n, v) => n + v.questions.filter(q => q.aiAns).length, 0);
    if (unverified && !confirm(`${unverified} câu trong đề này có đáp án do AI giải mà bạn CHƯA xác nhận. Học sinh sẽ bị chấm theo đáp án đó.\n\nVẫn đưa vào kho?`)) throw new Error('Đã hủy');
    const {split: sp, ...base} = p;
    if (!sp) {
      await LB.api.post('/api/library', {...base, exam: {title: p.title, subject: c.subject, grade: c.grade, topic: c.topic, variations: variations.map(pack)}});
      return toast('Đã đưa vào kho đề. Xem và quản lý tại manage.html#library (trang Quản lý, tab Kho đề)');
    }
    // mỗi mã đề một mục; kho xếp mục mới lên trên nên thêm theo thứ tự ngược để đề số nhỏ đứng đầu
    const nameOf = v => (whole ? String(v.name || v.code) : `${p.title} · ${v.code}`).slice(0, 150);
    const list = whole ? [...variations].sort((a, b) => String(a.name).localeCompare(String(b.name), 'vi', {numeric: true})) : [...variations];
    for (const v of list.reverse()) {
      if (posted.has(v)) continue;   // bấm lại sau lỗi giữa chừng: không thêm trùng các đề đã vào kho
      toast(`Đang đưa vào kho đề ${posted.size + 1}/${list.length}...`);
      try { await LB.api.post('/api/library', {...base, title: nameOf(v), exam: {title: nameOf(v), subject: c.subject, grade: c.grade, topic: c.topic, variations: [pack(v)]}}); posted.add(v); }
      catch (e) { throw new Error(`Đã đưa ${posted.size}/${list.length} đề vào kho; dừng ở “${nameOf(v)}”: ${e.message}. Bấm lại để đưa tiếp các đề còn lại.`); }
    }
    toast(`Đã đưa ${posted.size} đề vào kho, mỗi đề một mục. Xem tại manage.html#library (trang Quản lý, tab Kho đề)`);
  }});
}

/* ---------- Chỉ định mã đề cho từng học sinh (dùng khi giao bài và khi đổi mã đề của bài đã giao) ---------- */
// Chia ngẫu nhiên nhưng đều: số học sinh mỗi mã đề chênh nhau tối đa 1. only = các học sinh được chia lại (mặc định: tất cả)
function balancedPick(n, roster, pick, only) {
  const ids = (only || roster).map(s => s.id), seq = shuffleArr(ids.map((_, i) => i % n), Math.random);
  ids.forEach((id, i) => { pick[id] = seq[i]; });
}
function varPickerHTML(vs, roster, pick, ns, lock) {
  const opt = (v, cur, label) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${label}</option>`;
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:8px;font-size:11px"><b style="color:#2a2b86">Chia nhanh:</b>
      <button type="button" class="btn btn-outline sm" data-${ns}="rand">🎲 Ngẫu nhiên đều</button>
      <button type="button" class="btn btn-outline sm" data-${ns}="alt">↹ Xen kẽ theo danh sách</button>
      ${vs.map((v, i) => `<button type="button" class="btn btn-outline sm" data-${ns}="all" data-v="${i}">Cả lớp ${esc(v.code)}</button>`).join('')}
      <button type="button" class="btn btn-outline sm" data-${ns}="none">Bỏ chọn hết</button></div>
    <div class="vp-list" style="max-height:34vh;overflow:auto;border:1px solid #e2e8f0;border-radius:8px;background:#fff"><table class="tbl" style="margin:0"><tr><th>Học sinh</th><th style="width:230px">Mã đề</th></tr>
    ${roster.map(s => `<tr><td><b>${esc(s.name)}</b> <small style="color:#667085">${esc(s.username || '')}</small>${lock && lock(s) ? ` <span class="pill warn" title="${esc(lock(s))}">${s.doing ? 'đang làm' : 'đã làm'}</span>` : ''}</td>
      <td><select data-${ns}-s="${s.id}" style="padding:5px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;width:100%">${vs.map((v, i) => opt(i, pick[s.id], '📄 ' + esc(v.code) + (v.name ? ' · ' + esc(v.name) : ''))).join('')}${opt('free', pick[s.id], '✋ Học sinh tự chọn')}${opt('none', pick[s.id], '— Không giao —')}</select></td></tr>`).join('')}</table></div>`;
}
// canChange(s): học sinh nào được các nút “chia nhanh” đổi (vd. bỏ qua em đã làm bài); chọn tay từng em thì luôn được
function bindVarPicker(root, vs, roster, pick, ns, redraw, canChange) {
  const keep = () => { const el = root.querySelector('.vp-list'), top = el ? el.scrollTop : 0; redraw(); const n = root.querySelector('.vp-list'); if (n) n.scrollTop = top; };
  const pool = () => roster.filter(s => !canChange || canChange(s));
  $$(`[data-${ns}-s]`, root).forEach(sel => sel.onchange = () => { const v = sel.value; pick[sel.getAttribute(`data-${ns}-s`)] = /^\d+$/.test(v) ? +v : v; keep(); });
  $$(`[data-${ns}]`, root).forEach(b => b.onclick = () => {
    const a = b.getAttribute(`data-${ns}`), P = pool();
    if (a === 'rand') balancedPick(vs.length, roster, pick, P);
    else if (a === 'alt') P.forEach((s, i) => { pick[s.id] = i % vs.length; });
    else if (a === 'all') P.forEach(s => { pick[s.id] = +b.dataset.v; });
    else P.forEach(s => { pick[s.id] = 'none'; });
    keep();
  });
}

/* ---------- Câu tự luận: bài làm là chuỗi (kiểu cũ) hoặc {text, photos, parts} ---------- */
const ES_MAX_PHOTOS = 8, ES_PICK_MS = 180000;
function esVal(a) {
  const o = a && typeof a === 'object' && !Array.isArray(a) ? a : {text: typeof a === 'string' ? a : ''};
  return {text: String(o.text || ''), photos: Array.isArray(o.photos) ? o.photos.map(String) : [], parts: {...(o.parts || {})}};
}
const esFilled = a => { const v = esVal(a); return !!(v.text.trim() || v.photos.length || Object.values(v.parts).some(x => String(x).trim())); };
const esNum = x => String(Math.round(Number(x || 0) * 100) / 100).replace('.', ',');
const esLabel = k => 'Đáp số' + (k ? ' ý ' + k : '');
const esThumb = (id, k) => `<img class="es-img lbp-zoomable" data-zoom="1" loading="lazy" src="/api/img/${encodeURIComponent(id)}" alt="Ảnh bài làm ${k + 1}">`;
// Ô làm bài của một câu tự luận (dùng chung cho đề thường và đề ảnh)
function esControlHTML(q, i, a) {
  const v = esVal(a), auto = (q.parts || []).filter(p => p.auto);
  return `<div class="es-box" data-es-box="${i}">
    <div class="es-btns"><label class="btn btn-blue es-pick">📷 Chụp ảnh bài làm<input type="file" accept="image/*" capture="environment" multiple data-es="file" data-es-cam="1" data-i="${i}"></label>
      <label class="btn btn-outline es-pick">🖼 Tải ảnh có sẵn<input type="file" accept="image/*" multiple data-es="file" data-i="${i}"></label></div>
    <div class="es-photos">${esPhotosHTML(v.photos, i)}</div>
    <div class="es-status" role="status"></div>
    ${auto.length ? `<div class="es-parts">${auto.map(p => `<label class="es-part"><span>${esc(esLabel(p.k))}</span><input class="xm-short" data-es="part" data-i="${i}" data-k="${esc(p.k)}" value="${esc(v.parts[p.k] || '')}" inputmode="decimal" maxlength="60" autocomplete="off"></label>`).join('')}<small>Số thập phân dùng dấu phẩy (ví dụ 34,1). Nhiều giá trị ngăn cách bằng dấu chấm phẩy (;).</small></div>` : ''}
    <label class="es-note">Ghi chú / lời giải gõ tay (không bắt buộc)<textarea class="xm-essay" data-es="text" data-i="${i}" placeholder="Trình bày bài làm của bạn (giáo viên sẽ chấm)">${esc(v.text)}</textarea></label>
  </div>`;
}
const esPhotosHTML = (photos, i) => photos.map((id, k) => `<span class="es-ph">${esThumb(id, k)}<button type="button" class="es-del" data-es="del" data-i="${i}" data-n="${k}" aria-label="Xóa ảnh ${k + 1}">✕</button></span>`).join('') + (photos.length ? `<small>${photos.length}/${ES_MAX_PHOTOS} ảnh</small>` : '');
// Bài làm tự luận khi xem lại / chấm: ảnh, chữ, đáp số từng ý (đúng/sai) và đáp án nếu được xem
function essayAnswerHTML(q, d, given, o) {
  o = o || {};
  const v = esVal(given), who = o.who || 'Bạn chọn', keys = o.keys || d.parts_key || {}, right = (d.auto && d.auto.parts) || {};
  const has = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);
  const rows = (q.parts || []).filter(p => has(right, p.k) || has(keys, p.k) || v.parts[p.k]).map(p => {
    const r = has(right, p.k) ? !!right[p.k] : null;
    return `<tr class="${r == null ? '' : r ? 'rv-ok' : 'rv-bad'}"><td><b>${esc(esLabel(p.k))}</b></td><td>${who}: <b>${v.parts[p.k] ? esc(v.parts[p.k]) : '—'}</b> ${r == null ? '' : r ? '✓' : '✗'}</td>${has(keys, p.k) ? `<td>Đáp án: <b class="rv-key">${esc(keys[p.k])}</b></td>` : ''}</tr>`;
  }).join('');
  return `<div class="es-ans">${v.photos.length ? `<div class="es-cap">Ảnh bài làm (${v.photos.length}) — bấm để phóng to</div><div class="es-photos">${v.photos.map(esThumb).join('')}</div>` : ''}${v.text.trim() ? `<div class="es-text">Bài làm gõ tay: <b>${esc(v.text)}</b></div>` : ''}${rows ? `<table class="rv-tf">${rows}</table>` : ''}${!v.photos.length && !v.text.trim() && !rows ? `<div class="rv-line">${who}: <b>—</b></div>` : ''}</div>`;
}

/* Xem lại từng câu: đáp án đã chọn, đáp án đúng, lời giải. who = “Bạn chọn” (học sinh) hoặc “Học sinh chọn” (giáo viên). */
// rep (tùy chọn, dùng cho học sinh): {map: {số câu: báo cáo đã gửi}} → mỗi câu chấm tự động có nút “🚩 Báo đáp án sai” hoặc trạng thái báo cáo
function reviewHTML(qs, details, who, rep, tools, pages) {
  who = who || 'Bạn chọn';
  const has = v => v !== undefined;
  const nOk = details.filter(d => d && d.score === 1).length, nBad = details.filter(d => d && d.score === 0).length;
  const head = `<div class="rv-sum"><span class="pill ok">✓ ${nOk} câu đúng</span> <span class="pill bad">✗ ${nBad} câu sai</span>${details.some(d => d && d.score > 0 && d.score < 1) ? ' <span class="pill warn">½ đúng một phần</span>' : ''}${details.some(d => d && d.score == null) ? ' <span class="pill">✎ tự luận</span>' : ''}</div>`;
  const pg = Array.isArray(pages) && pages.length ? `<details class="rv-pages"><summary>📄 Xem đề (ảnh) · ${pages.length} trang</summary><div class="rv-pgs">${pages.map((id, k) => `<figure class="xm-pg"><figcaption>Trang ${k + 1}/${pages.length}</figcaption><img class="lbp-zoomable" data-zoom="1" loading="lazy" src="/api/img/${encodeURIComponent(id)}" alt="Trang ${k + 1} của đề"></figure>`).join('')}</div></details>` : '';
  return head + pg + qs.map((q, i) => {
    const d = details[i] || {}, sc = d.score, g = d.given, key = d.key, reveal = has(key) || has(d.sol);
    const blank = g == null || g === '' || (Array.isArray(g) && g.every(v => v == null));
    const au = d.auto, pm = d.max_pts != null ? [d.pts, d.max_pts] : d.w != null && sc != null ? [sc * d.w, d.w] : null;   // [điểm đạt, điểm tối đa] của câu
    const pill = sc == null ? (d.manual != null ? `<span class="pill ok">GV chấm ${esNum(d.manual * (d.w || 1))}${d.w ? '/' + esNum(d.w) : ''} điểm</span>`
        : au && au.all ? `<span class="pill ${au.pts >= au.max ? 'ok' : au.pts > 0 ? 'warn' : 'bad'}">Chấm tự động ${esNum(au.pts)}/${esNum(au.max)} điểm</span>`
        : au ? `<span class="pill warn">Đáp số ${esNum(au.pts)}/${esNum(au.max)} điểm · phần còn lại chờ giáo viên chấm</span>`
        : `<span class="pill">Tự luận · chờ giáo viên chấm${d.w ? ` · ${esNum(d.w)} điểm` : ''}</span>`)
      : pm ? (sc === 1 ? `<span class="pill ok">✓ Đúng · +${esNum(pm[0])} điểm</span>` : sc > 0 ? `<span class="pill warn">Đúng một phần · ${esNum(pm[0])}/${esNum(pm[1])} điểm</span>` : `<span class="pill bad">✗ ${blank ? 'Bỏ trống' : 'Sai'} · 0/${esNum(pm[1])} điểm</span>`)
      : sc === 1 ? '<span class="pill ok">✓ Đúng</span>' : sc > 0 ? `<span class="pill warn">Đúng một phần · ${String(sc).replace('.', ',')} điểm</span>` : `<span class="pill bad">✗ ${blank ? 'Bỏ trống' : 'Sai'}</span>`;
    let body;
    if (q.t === 'essay') body = essayAnswerHTML(q, d, g, {who});
    else if (isTfg(q)) {   // đúng/sai 4 ý: từng ý bạn chọn gì, đáp án là gì
      body = `<table class="rv-tf">${q.sts.map((st, k) => {
        const gv = Array.isArray(g) ? g[k] : null, kv = Array.isArray(key) ? key[k] : undefined, ok = kv !== undefined && gv === kv;
        return `<tr class="${kv === undefined ? '' : ok ? 'rv-ok' : 'rv-bad'}"><td><b>${'abcd'[k]})</b> ${imgq(q) || q.photo ? '' : esc(st)}</td><td>${who}: <b>${gv === 0 ? 'Đúng' : gv === 1 ? 'Sai' : '—'}</b></td>${kv === undefined ? '' : `<td>Đáp án: <b>${kv === 0 ? 'Đúng' : 'Sai'}</b> ${ok ? '✓' : '✗'}</td>`}</tr>`;
      }).join('')}</table>`;
    } else if (q.opts && !q.photo && !(imgq(q) && q.t === 'mcq')) {   // phương án dạng chữ: tô xanh đáp án đúng, tô đỏ lựa chọn sai
      body = `<div class="rv-opts">${q.opts.map((o, j) => {
        const mine = g === j, right = Number.isInteger(key) && key === j;
        return `<div class="rv-opt ${right ? 'rv-ok' : mine ? 'rv-bad' : ''}"><b>${q.opts.length === 2 ? '' : 'ABCD'[j] + '.'}</b> ${esc(o)}${mine ? ` <span class="rv-tag">${who}</span>` : ''}${right ? ' <span class="rv-tag ok">Đáp án đúng</span>' : ''}</div>`;
      }).join('')}</div>`;
    } else {
      const show = q.opts ? (Number.isInteger(g) ? 'ABCD'[g] : '—') : (blank ? '—' : esc(g));
      const ks = !has(key) || sc == null ? '' : q.opts ? (Number.isInteger(key) ? 'ABCD'[key] : '') : esc(key);
      body = `<div class="rv-line"><span class="${sc == null ? '' : sc === 1 ? 'rv-ok' : 'rv-bad'}">${who}: <b>${show}</b></span>${ks !== '' ? ` · Đáp án đúng: <b class="rv-key">${ks}</b>` : ''}</div>`;
    }
    const sq = {sol: d.sol, solImg: d.solImg, solBad: d.solBad};
    const sol = hasSol(sq) ? `<div class="sol rv-sol"><b>📘 Lời giải chi tiết:</b> ${solBody(sq)}</div>` : (reveal ? '<div class="rv-nosol">Câu này chưa có lời giải chi tiết.</div>' : '');
    let rp = '';
    if (rep && reveal && sc != null) {
      const x = rep.map && rep.map[i], ST = {pending: ['⏳ Đã báo đáp án sai — đang chờ giáo viên duyệt', '#b45309'], approved: ['✅ Giáo viên đã duyệt và sửa đáp án — điểm đã được tính lại', '#166534'], rejected: ['❌ Giáo viên giữ nguyên đáp án', '#b91c1c']};
      rp = x ? `<div class="rv-report" style="margin-top:8px;font-size:12px;color:${ST[x.status][1]}"><b>${ST[x.status][0]}</b>${x.resolution && x.status !== 'pending' ? `<div style="color:#475467">Giáo viên: ${esc(x.resolution)}</div>` : ''}${x.status === 'rejected' ? ` <button class="btn btn-outline sm" data-rep="${i}" style="margin-left:6px">Báo lại</button>` : ''}</div>`
        : `<div class="rv-report" style="margin-top:8px"><button class="btn btn-outline sm" data-rep="${i}" title="Nếu bạn thấy đáp án của câu này bị sai, hãy báo để giáo viên kiểm tra">🚩 Báo đáp án sai</button></div>`;
    }
    const canFix = tools && tools.fix && sc != null && (q.t === 'mcq' || q.t === 'tf' || q.t === 'short');
    const tl = tools ? `<div class="rv-tools">${canFix ? `<button class="btn btn-outline sm" data-fix="${i}" title="Đáp án sai? Sửa luôn tại đây — hệ thống chấm lại các bài đã nộp">✎ Sửa đáp án</button>` : ''}${tools.src ? srcLink(q) : ''}</div>${canFix ? `<div data-fixbox="${i}" hidden></div>` : ''}` : '';
    return `<div class="q-item rv-item ${sc == null ? '' : sc === 1 ? 'is-ok' : 'is-bad'}"><div class="qn">Câu ${i + 1}. ${pill}${q.photo ? (q.img ? `<div style="margin-top:4px"><img class="q-img xm-qimg lbp-zoomable" data-zoom="1" loading="lazy" src="${imgSrc(q.img)}" alt="Nội dung câu ${i + 1}"></div>` : '') : `<div style="margin-top:4px">${qBody(q)}</div>`}</div>${body}${sol}${rp}${tl}</div>`;
  }).join('');
}

/* ---------- Học sinh làm bài (chấm điểm phía máy chủ) ---------- */
// Khung điểm cộng sau khi nộp bài tự luyện tập
function bonusHTML(bo) {
  const n = bo.counts || {}, vi = x => Number(x || 0).toLocaleString('vi-VN'), m = String(bo.month || '');
  const parts = [['mcq', 'trắc nghiệm'], ['tf', 'đúng/sai'], ['short', 'trả lời ngắn']].filter(([t]) => n[t]).map(([t, l]) => `${n[t]} câu ${l} × ${vi(bo.config[t])}`);
  return `<div style="border:1px solid #fcd34d;background:#fffbeb;border-radius:12px;padding:10px 14px;margin:0 0 12px;font-size:13px;display:flex;gap:12px;align-items:center;flex-wrap:wrap">
    <div style="font-size:26px;font-weight:800;color:#b45309">⭐ +${vi(bo.points)}</div>
    <div style="flex:1;min-width:200px">${bo.points ? `Điểm cộng: ${parts.join(' + ')}.` : 'Bài này chưa có câu mới làm đúng để được cộng điểm.'}
      ${bo.repeat ? `<br><small style="color:#667085">${bo.repeat} câu đã làm đúng trước đó trong tháng nên không cộng thêm.</small>` : ''}
      <br>Tổng tháng ${m.slice(5)}/${m.slice(0, 4)}: <b style="color:#b45309">${vi(bo.month_total)}</b> điểm</div></div>`;
}
function runExam(data, o) {
  o = o || {};
  const qs = data.questions, KEYS = 'exam_' + (data.submission_id || 'p' + data.id);
  let ans = qs.map(q => isTfg(q) ? q.sts.map(() => null) : null);
  try { const sv = JSON.parse(localStorage.getItem(KEYS) || 'null'); if (sv && sv.length === qs.length) ans = sv; } catch (e) { /* bỏ qua */ }
  const m = modal('', 1, true), b = m.b;
  let left = data.remaining, tick = null, sent = false;
  // Giám sát chống gian lận (bài được giao có bật): ghi nhận rời trang / chuyển ứng dụng, chuyển cửa sổ, phím chụp màn hình, sao chép / dán, mở 2 tab
  const P = o.assignmentId && data.proctor && data.proctor.on ? {n: data.proctor.n || 0, max: data.proctor.max || 0, q: [], t: null, dialog: false} : null;
  const stopP = new AbortController();
  const answered = () => qs.filter((_, i) => done(i)).length;
  const persist = () => { try { localStorage.setItem(KEYS, JSON.stringify(ans)); } catch (e) { /* bỏ qua */ } };
  // Giao diện thi toàn màn hình: thanh trên (học sinh · đề · vi phạm · đồng hồ), đề chia Phần I/II/III/IV, phiếu trả lời tô ô bên phải, chữ chìm tên học sinh
  b.closest('.lb-overlay').classList.add('xm-ov'); b.parentElement.classList.add('xm-modal');
  const kindOf = q => isTfg(q) ? 'tf' : q.opts ? 'mcq' : q.t === 'short' ? 'short' : 'essay';
  const PARTS = [['mcq', 'Phần I', 'Trắc nghiệm nhiều phương án lựa chọn', 'Mỗi câu chọn một phương án.'], ['tf', 'Phần II', 'Trắc nghiệm đúng sai', 'Mỗi ý a), b), c), d) chọn Đúng hoặc Sai.'],
    ['short', 'Phần III', 'Trắc nghiệm trả lời ngắn', 'Ghi đáp án là một số (dùng dấu phẩy cho số thập phân).'], ['essay', 'Phần IV', 'Tự luận', 'Làm ra giấy rồi chụp ảnh bài làm (hoặc gõ lời giải); ghi thêm đáp số nếu câu hỏi yêu cầu.']];
  const phPages = (Array.isArray(data.pages) && data.pages.length ? data.pages : data.variation && Array.isArray(data.variation.pages) ? data.variation.pages : []).map(String);
  // chế độ đề ảnh nguyên trang: chỉ khi còn câu ảnh chưa được cắt; mọi câu ảnh đã có ảnh riêng → làm bài như đề thường (thẻ từng câu)
  const PH = qs.some(q => q.photo && !q.img) && (phPages.length > 0 || qs.every(q => q.photo));
  const idx = {mcq: [], tf: [], short: [], essay: []}, num = [];
  qs.forEach((q, i) => { const k = kindOf(q); idx[k].push(i); num[i] = idx[k].length; });
  const done = i => { const a = ans[i]; if (kindOf(qs[i]) === 'essay') return esFilled(a); return a != null && a !== '' && !(Array.isArray(a) && a.every(x => x == null)); };
  const qHTML = (q, i) => {
    const k = kindOf(q); let ctl;
    if (k === 'tf') ctl = `<div class="xm-tf">${q.sts.map((st, kk) => `<div class="xm-tfrow"><b>${'abcd'[kk]})</b><span>${imgq(q) ? '' : esc(st)}</span><span class="xm-tfbtn">${[0, 1].map(v => `<button type="button" class="${ans[i] && ans[i][kk] === v ? 'sel' : ''}" data-i="${i}" data-k="${kk}" data-v="${v}">${v ? 'Sai' : 'Đúng'}</button>`).join('')}</span></div>`).join('')}</div>`;
    else if (k === 'mcq') ctl = `<div class="xm-opts${q.photo && q.img ? ' xm-abcd' : ''}">${q.opts.map((t, j) => `<div class="ans-opt xm-opt ${ans[i] === j ? 'sel' : ''}" data-i="${i}" data-v="${j}"><span class="xm-l">${'ABCD'[j]}</span><span class="xm-ot">${optText(q, t) || ''}</span></div>`).join('')}</div>`;
    else if (k === 'short') ctl = `<input class="xm-short" data-i="${i}" data-txt="1" value="${esc(ans[i] || '')}" placeholder="Nhập đáp án" autocomplete="off">`;
    else ctl = esControlHTML(q, i, ans[i]);
    const pts = k === 'essay' && q.pts ? ` <span class="es-pts">(${esNum(q.pts)} điểm)</span>` : '';
    if (q.photo && q.img) return `<div class="q-item xm-q xm-pq" id="xq${i}"><div class="qn"><b class="xm-num">Câu ${num[i]}.</b>${pts}</div><img class="q-img xm-qimg lbp-zoomable" data-zoom="1" loading="lazy" src="${imgSrc(q.img)}" alt="Nội dung câu ${num[i]}">${ctl}</div>`;
    return `<div class="q-item xm-q" id="xq${i}"><div class="qn"><b class="xm-num">Câu ${num[i]}.</b>${pts} ${qBody(q)}</div>${ctl}</div>`;
  };
  const photoItem = i => {   // phiếu của đề ảnh: Đ/S từng ý, ô nhập ngắn, nút mở ô tự luận
    const k = kindOf(qs[i]), a = ans[i];
    if (k === 'tf') return `<div class="xs-it xs-phtf" data-go="${i}"><span class="xs-n">${num[i]}</span><div class="xs-tfq">${qs[i].sts.map((_, kk) => `<div class="xs-tr"><b>${'abcd'[kk]})</b>${[0, 1].map(v => `<button type="button" class="xs-ds ${a && a[kk] === v ? 'on' : ''}" data-i="${i}" data-k="${kk}" data-v="${v}" title="${v ? 'Sai' : 'Đúng'}">${v ? 'S' : 'Đ'}</button>`).join('')}</div>`).join('')}</div></div>`;
    if (k === 'short') return `<div class="xs-it xs-phsh ${done(i) ? 'done' : ''}" data-go="${i}"><span class="xs-n">${num[i]}</span><input class="xs-short" data-i="${i}" data-txt="1" value="${esc(a || '')}" placeholder="Đáp án" autocomplete="off" inputmode="text"></div>`;
    return `<div class="xs-it xs-phes ${done(i) ? 'done' : ''}" data-go="${i}"><span class="xs-n">${num[i]}</span><button type="button" class="xs-essay" data-essay="${i}">${done(i) ? '✓ Đã viết · sửa' : '✎ Viết bài'}</button></div>`;
  };
  const sheetItem = i => PH && kindOf(qs[i]) !== 'mcq' ? photoItem(i) : sheetItem0(i);
  const sheetItem0 = i => {
    const q = qs[i], k = kindOf(q), a = ans[i];
    const bub = k === 'mcq' ? q.opts.map((_, j) => `<span class="xs-b ${a === j ? 'on' : ''}" data-i="${i}" data-v="${j}" title="Chọn ${'ABCD'[j]}">${'ABCD'[j]}</span>`).join('')
      : k === 'tf' ? q.sts.map((_, kk) => { const v = a && a[kk]; return `<span class="xs-b sm ${v != null ? 'on' : ''}">${v == null ? 'abcd'[kk] : v ? 'S' : 'Đ'}</span>`; }).join('')
      : `<span class="xs-b ${done(i) ? 'on' : ''}">✓</span>`;
    return `<div class="xs-it" data-go="${i}"><span class="xs-n" title="Đến câu này">${num[i]}</span>${bub}</div>`;
  };
  const me = LB.me || {}, who = me.name ? `${esc(me.name)}${me.class_name ? ', lớp ' + esc(me.class_name) : ''}` : '';
  const fmtT = s => { s = Math.max(0, s); const h = Math.floor(s / 3600), mm = Math.floor(s % 3600 / 60), ss = s % 60; return (h ? h + ':' + String(mm).padStart(2, '0') : String(mm).padStart(2, '0')) + ':' + String(ss).padStart(2, '0'); };
  b.innerHTML = `<div class="xm">
    <div class="xm-top"><div class="xm-ti">${who ? `<b>${who}</b> — ` : ''}${esc(data.title)}${data.code ? ` · ${esc(data.code)}` : ''}</div>
      <div class="xm-tr">${P ? '<span class="xm-vio" id="pvio"></span>' : ''}<span class="xm-clock" id="tm"><span id="tl">${left == null ? 'Không giới hạn' : '⏱ ' + fmtT(left)}</span></span></div></div>
    <div class="xm-body">
      <main class="xm-main${P ? ' proc-ql' : ''}${PH ? ' xm-ph' : ''}" id="ql">${P ? `<div class="proc-note" id="pnote">🛡 <b>Bài có giám sát.</b> Hệ thống ghi lại khi bạn rời trang bài làm (chuyển tab, mở ứng dụng khác), chuyển sang cửa sổ khác, bấm phím chụp màn hình, sao chép đề hoặc mở bài ở tab khác. Giáo viên sẽ thấy số lần${P.max ? ` — đủ <b>${P.max} lần</b> bài sẽ <b>tự nộp</b>` : ''}. <span id="pcnt"></span>${document.fullscreenEnabled ? ' <button type="button" class="btn btn-outline sm" id="pfs">⛶ Làm bài toàn màn hình</button>' : ''}</div>` : ''}
        ${!PH && phPages.length ? '<div class="xm-origbar"><button type="button" class="btn btn-outline sm xm-orig" id="xm-orig">📄 Xem đề gốc</button></div>' : ''}
        ${PH ? `<div class="xm-photo">${phPages.map((id, k) => `<figure class="xm-pg"><figcaption>Trang ${k + 1}/${phPages.length}</figcaption><img class="lbp-zoomable" data-zoom="1" loading="lazy" src="/api/img/${encodeURIComponent(id)}" alt="Trang ${k + 1} của đề"></figure>`).join('')}<p class="xm-phhint">Bấm vào ảnh để phóng to. Trả lời ở <b>Phiếu trả lời</b>.</p></div>`
        : PARTS.filter(([k]) => idx[k].length).map(([k, ph, name, hint]) => `<section class="xm-part"><h3><span>${ph}.</span> ${name}</h3><p>${hint}</p>${idx[k].map(i => qHTML(qs[i], i)).join('')}</section>`).join('')}
        <div class="xm-wm" aria-hidden="true"></div></main>
      <aside class="xm-sheet"><div class="xs-title">Phiếu trả lời <button type="button" class="xs-close" aria-label="Đóng phiếu">×</button></div>
        <div id="xs-in">${PARTS.filter(([k]) => idx[k].length).map(([k, ph]) => `<div class="xs-part"><div class="xs-h">${ph}</div><div class="xs-grid xs-${k}${PH ? ' xs-ph' : ''}">${idx[k].map(sheetItem).join('')}</div></div>`).join('')}</div>
        <div class="xs-cnt" id="tp"></div>
        <button class="xm-submit" id="sb" type="button">Nộp bài</button>
        <small class="xs-note">Bài làm được lưu tạm trên máy này; đóng trình duyệt vẫn mở lại làm tiếp được.</small></aside>
    </div>
    <button type="button" class="xm-sheetbtn" id="xsb">📋 Phiếu trả lời · <span id="tp2"></span></button>
  </div>`;
  const xm = $('.xm', b);
  if (who) {   // chữ chìm tên học sinh phủ lên đề: ảnh chụp / ảnh quay đề bị lộ ra ngoài vẫn biết của ai
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="190"><text x="150" y="100" text-anchor="middle" transform="rotate(-25 150 100)" font-family="Arial,sans-serif" font-size="14" fill="rgba(42,43,134,0.075)">${esc((me.name || '') + (me.class_name ? ' · ' + me.class_name : '') + (me.username ? ' · @' + me.username : ''))}</text></svg>`;
    $('.xm-wm', b).style.backgroundImage = `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}")`;
  }
  const progress = () => { $('#tp', b).textContent = `Đã trả lời ${answered()}/${qs.length} câu`; $('#tp2', b).textContent = `${answered()}/${qs.length}`; };
  progress();
  const refresh = i => {
    $$(`.xm-opt[data-i="${i}"]`, b).forEach(x => x.classList.toggle('sel', ans[i] === +x.dataset.v));
    $$(`.xm-tfbtn button[data-i="${i}"]`, b).forEach(x => x.classList.toggle('sel', !!ans[i] && ans[i][+x.dataset.k] === +x.dataset.v));
    const it = $(`.xs-it[data-go="${i}"]`, b); if (it) it.outerHTML = sheetItem(i);
    progress();
  };
  const origBtn = $('#xm-orig', b);
  if (origBtn) origBtn.onclick = () => {   // lớp phủ cuộn dọc các trang đề gốc
    const ov = document.createElement('div'); ov.className = 'lbp-zoom xm-origov';
    ov.innerHTML = `<div class="lbp-zbar"><span>Đề gốc · ${phPages.length} trang</span><button type="button" data-z="x" aria-label="Đóng">✕</button></div><div class="lbp-zbox xm-origbox">${phPages.map((id, k) => `<figure class="xm-pg"><figcaption>Trang ${k + 1}/${phPages.length}</figcaption><img loading="lazy" src="/api/img/${encodeURIComponent(id)}" alt="Trang ${k + 1} của đề"></figure>`).join('')}</div>`;
    document.body.append(ov);
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const close = () => { ov.remove(); document.removeEventListener('keydown', key, true); };
    document.addEventListener('keydown', key, true);
    ov.onclick = e => { if (e.target.closest('[data-z]') || e.target === ov) close(); };
  };
  /* Tự luận: ảnh bài làm được nén rồi tải lên ngay, bài làm chỉ giữ mã ảnh */
  const esUp = {};   // số câu → {left: số ảnh đang tải, chain, err}
  let closed = false;   // đã nộp xong → không ghi vào bài làm nữa
  const uploading = () => Object.values(esUp).some(u => u.left);
  const esSet = (i, patch) => { ans[i] = {...esVal(ans[i]), ...patch}; persist(); };
  const esMark = i => {   // cập nhật phiếu trả lời và bộ đếm
    const it = $(`.xs-it[data-go="${i}"]`, b);
    if (it && PH) { it.classList.toggle('done', done(i)); const btn = $('.xs-essay', it); if (btn) btn.textContent = done(i) ? '✓ Đã viết · sửa' : '✎ Viết bài'; }
    else if (it) it.outerHTML = sheetItem(i);
    progress();
  };
  const esPaint = i => $$(`[data-es-box="${i}"]`, b).forEach(box => {
    const v = esVal(ans[i]), u = esUp[i] || {};
    $('.es-photos', box).innerHTML = esPhotosHTML(v.photos, i);
    $('.es-status', box).textContent = u.left ? `⏳ Đang tải ảnh lên (còn ${u.left} ảnh)…` : u.err || '';
    $$('input[type=file]', box).forEach(f => { f.disabled = v.photos.length + (u.left || 0) >= ES_MAX_PHOTOS; f.parentElement.classList.toggle('off', f.disabled); });
  });
  const esUpload = (i, files) => {
    const u = esUp[i] || (esUp[i] = {left: 0, err: '', chain: Promise.resolve()});
    const room = Math.max(0, ES_MAX_PHOTOS - esVal(ans[i]).photos.length - u.left), list = files.slice(0, room);
    if (files.length > room) toast(`Mỗi câu tối đa ${ES_MAX_PHOTOS} ảnh`);
    if (!list.length) return;
    u.left += list.length; u.err = ''; esPaint(i);
    list.forEach(f => { u.chain = u.chain.then(async () => {
      try {
        const data = await LBPhoto.compress(f, 1600);
        const r = await LB.api.post('/api/answer-photos', {data});
        if (!closed) esSet(i, {photos: [...esVal(ans[i]).photos, String(r.id)]});
      } catch (e) { u.err = `Không tải được ảnh: ${e.message}`; toast(u.err); }
      u.left--; if (!closed) { esPaint(i); esMark(i); }
    }); });
  };
  // Mở máy ảnh / hộp chọn tệp làm trang mất focus hoặc bị ẩn: không tính là vi phạm giám sát (tối đa 3 phút)
  let pickAt = 0, pickT = null;
  const picking = () => !!pickAt && Date.now() - pickAt < ES_PICK_MS;
  const pickEnd = () => { clearTimeout(pickT); pickT = setTimeout(() => { pickAt = 0; }, 1500); };
  b.addEventListener('change', e => { const t = e.target; if (t.dataset.es !== 'file') return; pickEnd(); const files = [...t.files]; t.value = ''; if (!sent && files.length) esUpload(+t.dataset.i, files); });
  b.addEventListener('cancel', e => { if (e.target.dataset.es === 'file') pickEnd(); }, true);
  const sheetOpen = on => xm.classList.toggle('sheet-open', on);
  $('#xsb', b).onclick = () => sheetOpen(true); $('.xs-close', b).onclick = () => sheetOpen(false);
  b.addEventListener('click', e => {
    if (sent) return;
    if (e.target.dataset.es === 'file') { clearTimeout(pickT); pickAt = Date.now(); return; }
    const del = e.target.closest('[data-es="del"]');
    if (del) { const i = +del.dataset.i; esSet(i, {photos: esVal(ans[i]).photos.filter((_, k) => k !== +del.dataset.n)}); esPaint(i); esMark(i); return; }
    const es = PH && e.target.closest('[data-essay]');
    if (es) {   // đề ảnh: tự luận mở khung làm bài phủ trên đề (không dùng modal() vì sẽ đóng mất màn hình thi)
      const i = +es.dataset.essay, ov = document.createElement('div'); ov.className = 'es-ov';
      ov.innerHTML = `<div class="es-dlg"><h2>Câu ${num[i]} · Tự luận${qs[i].pts ? ` (${esNum(qs[i].pts)} điểm)` : ''}</h2>${esControlHTML(qs[i], i, ans[i])}<div class="lb-row" style="margin-top:10px"><button class="btn btn-blue" id="ph-esok" type="button">Xong</button></div></div>`;
      xm.append(ov); esPaint(i);
      $('#ph-esok', ov).onclick = () => ov.remove();
      return;
    }
    const go = e.target.closest('.xs-n');
    if (go) {
      const el = $('#xq' + go.parentElement.dataset.go, b); sheetOpen(false);
      if (el) { el.scrollIntoView({behavior: 'smooth', block: 'center'}); el.classList.toggle('flash', false); void el.offsetWidth; el.classList.toggle('flash', true); }
      return;
    }
    const t = e.target.closest('[data-v][data-i]'); if (!t) return;
    const i = +t.dataset.i, v = +t.dataset.v;
    if (t.dataset.k !== undefined) { ans[i] = (ans[i] || qs[i].sts.map(() => null)).slice(); ans[i][+t.dataset.k] = v; } else ans[i] = v;
    persist(); refresh(i);
  });
  b.addEventListener('input', e => {
    const t = e.target, k = t.dataset.es; if (sent || (k !== 'text' && k !== 'part')) return;
    const i = +t.dataset.i;
    esSet(i, k === 'text' ? {text: t.value} : {parts: {...esVal(ans[i]).parts, [t.dataset.k]: t.value}}); esMark(i);
  });
  b.addEventListener('input', e => { const t = e.target; if (t.dataset.txt) { const i = +t.dataset.i; ans[i] = t.value; persist(); const it = $(`.xs-it[data-go="${i}"]`, b); if (it && PH) it.classList.toggle('done', done(i)); else if (it) it.outerHTML = sheetItem(i); progress(); } });
  const submit = async auto => {
    if (sent) return;
    if (!auto && uploading()) return toast('Ảnh bài làm đang tải lên — chờ một chút rồi bấm Nộp bài');
    if (!auto) {
      const miss = qs.length - answered();
      if (P) P.dialog = true;   // hộp xác nhận làm cửa sổ mất focus: không tính là vi phạm
      const ok = !miss || confirm(`Bạn còn ${miss} câu chưa làm. Vẫn nộp bài?`);
      if (P) setTimeout(() => { P.dialog = false; }, 400);
      if (!ok) return;
    }
    sent = true; clearInterval(tick); $('#sb', b).disabled = true;
    if (uploading()) await Promise.race([Promise.all(Object.values(esUp).map(u => u.chain)), new Promise(r => setTimeout(r, 15000))]);   // tự nộp: chờ ảnh đang tải
    let res;
    try { res = await LB.api.post(o.submitUrl || `/api/assignments/${o.assignmentId}/submit`, {answers: ans, ...(auto === 'proctor' ? {proctor_auto: true} : {})}); }
    catch (e) { sent = false; $('#sb', b).disabled = false; return toast(e.message); }
    closed = true; stopP.abort(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    try { localStorage.removeItem(KEYS); } catch (e) { /* bỏ qua */ }
    showResult(res, auto);
  };
  const showResult = (res, auto) => {
    const rv = res.details ? reviewHTML(res.questions, res.details, undefined, undefined, undefined, res.pages || phPages) + ((o.assignmentId || o.submitUrl) ? '<div class="lb-note" style="margin-top:8px">🚩 Thấy đáp án nào sai? Bấm <b>Đóng</b>, rồi vào <b>📖 Xem lại bài</b> (hoặc <b>Xem lại</b> ở lịch sử luyện tập) và bấm <b>Báo đáp án sai</b> ở câu đó — có thể đính kèm ảnh để giáo viên kiểm tra.</div>' : '') : `<div class="lb-note">${esc(res.reveal_note || 'Giáo viên chưa cho xem đáp án chi tiết. Kết quả sẽ được thông báo sau.')} Bạn có thể xem lại bài làm bất cứ lúc nào ở mục <b>Bài của tôi → 📖 Xem lại bài</b>.</div>`;
    b.innerHTML = `<div class="xm-res"><h2>Kết quả · ${esc(data.title)}</h2>${auto === 'proctor' ? `<div class="lb-note" style="background:#fef2f2;border-color:#fecaca;color:#991b1b">⛔ Bài đã tự nộp vì rời khỏi bài làm / vi phạm quy chế ${P ? P.n : ''} lần (giáo viên đặt tối đa ${P ? P.max : ''} lần).</div>` : auto ? '<div class="lb-note">⏰ Hết giờ — bài của bạn đã được nộp tự động.</div>' : ''}
      <div style="text-align:center;margin:8px 0 14px">${res.points ? `<div class="res-big">${res.essay_pending && !res.max ? '—' : `${esNum(res.score)}<small style="font-size:16px;color:#667085"> / ${esNum(res.max)} điểm</small>`}</div>
      <div style="font-size:13px;color:#475467">Quy ra thang 10${res.essay_pending ? ' (tạm tính)' : ''}: <b>${res.score10 == null ? '—' : String(res.score10).replace('.', ',')}</b>${res.spent_sec != null ? ` · thời gian làm bài <b>${fmtT(res.spent_sec)}</b>${res.duration_min ? ` / ${res.duration_min} phút` : ''}` : ''}${res.overtime ? ' · <b style="color:#b91c1c">quá giờ</b>' : ''}${res.late ? ' · <b style="color:#b91c1c">nộp trễ</b>' : ''}</div>${res.essay_pending ? '<div class="es-pend">✎ Phần tự luận đang chờ giáo viên chấm</div>' : ''}`
      : `<div class="res-big">${res.score10 == null ? '—' : String(res.score10).replace('.', ',')}<small style="font-size:16px;color:#667085"> / 10</small></div>
      <div style="font-size:13px;color:#475467">Đúng ${String(res.score).replace('.', ',')}/${res.max} câu chấm tự động${res.late ? ' · <b style="color:#b91c1c">nộp trễ</b>' : ''}</div>${res.essay_pending || res.essay ? '<div class="es-pend">✎ Phần tự luận đang chờ giáo viên chấm</div>' : ''}`}</div>
      ${res.bonus ? bonusHTML(res.bonus) : ''}
      <div>${rv}</div><div class="lb-row" style="margin-top:12px"><button class="btn btn-blue" id="cl">Đóng</button></div></div>`;
    b.closest('.lb-overlay').scrollTop = 0;
    $('#cl', b).onclick = () => { m.close(); o.after && o.after(); };
  };
  $('#sb', b).onclick = () => submit(false);
  if (P) {
    const sig = {signal: stopP.signal}, url = `/api/assignments/${o.assignmentId}/proctor`;
    const LBL = {hidden: 'rời khỏi trang bài làm', blur: 'chuyển sang cửa sổ khác', print: 'bấm phím chụp màn hình', copy: 'sao chép nội dung đề', paste: 'dán nội dung vào bài làm', fullscreen: 'thoát toàn màn hình', multitab: 'mở bài làm ở tab khác'};
    const upd = () => { const c = $('#pcnt', b); if (c) c.innerHTML = P.n ? `<b style="color:#b91c1c">Đã ghi nhận ${P.n}${P.max ? '/' + P.max : ''} lần.</b>` : ''; const v = $('#pvio', b); if (v) { v.textContent = `Vi phạm: ${P.n}${P.max ? '/' + P.max : ''}`; v.classList.toggle('bad', P.n > 0); } };
    const flush = async () => {
      clearTimeout(P.t); if (!P.q.length) return;
      const events = P.q.splice(0, 20);
      try {   // keepalive: vẫn gửi được khi học sinh đóng tab / chuyển ứng dụng ngay sau đó
        const r = await fetch(url, {method: 'POST', keepalive: true, credentials: 'same-origin', headers: {'Content-Type': 'application/json', 'X-Requested-With': 'fetch'}, body: JSON.stringify({events})});
        const j = r.ok ? await r.json() : null;
        if (j && j.on) { P.n = j.n; upd(); if (j.auto && !sent) submit('proctor'); }
      } catch (e) { /* mất mạng: bỏ qua */ }
    };
    const report = (k, sec, now) => {
      if (sent) return;
      P.q.push(sec == null ? {k} : {k, sec});
      if (k !== 'return') { P.n++; upd(); toast(`⚠ Đã ghi nhận: ${LBL[k]}${P.max ? ` (lần ${P.n}/${P.max})` : ''}. Giáo viên sẽ thấy điều này.`); }
      if (now) flush(); else { clearTimeout(P.t); P.t = setTimeout(flush, 400); }
    };
    const away = on => b.classList.toggle('proc-away', on);   // làm mờ đề khi rời trang (ảnh chụp / ảnh xem trước ứng dụng không thấy rõ đề)
    let leftAt = 0, blurAt = 0, blurT = null;
    let pickHidden = false;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && picking()) { pickHidden = true; return; }
      if (!document.hidden && pickHidden) { pickHidden = false; if (!picking()) report('hidden', null, true); pickEnd(); return; }
      if (document.hidden) { clearTimeout(blurT); if (blurAt) { blurAt = 0; } leftAt = Date.now(); away(true); report('hidden', null, true); }
      else if (leftAt) { report('return', Math.round((Date.now() - leftAt) / 1000)); leftAt = 0; away(false); }
    }, sig);
    window.addEventListener('blur', () => {
      if (document.hidden || P.dialog || picking()) return;
      away(true);
      blurT = setTimeout(() => { if (!document.hidden && !P.dialog && !document.hasFocus()) { blurAt = Date.now(); report('blur'); } }, 700);
    }, sig);
    window.addEventListener('focus', () => { if (pickAt) pickEnd(); clearTimeout(blurT); away(false); if (blurAt) { report('return', Math.round((Date.now() - blurAt) / 1000)); blurAt = 0; } }, sig);
    document.addEventListener('keyup', e => { if (e.key === 'PrintScreen') { report('print'); try { navigator.clipboard.writeText(''); } catch (er) { /* bỏ qua */ } } }, sig);
    document.addEventListener('keydown', e => { if (e.metaKey && e.shiftKey && ['3', '4', '5', 's', 'S'].includes(e.key)) report('print'); }, sig);
    b.addEventListener('copy', e => { e.preventDefault(); report('copy'); }, sig);
    b.addEventListener('cut', e => { e.preventDefault(); report('copy'); }, sig);
    b.addEventListener('paste', e => { e.preventDefault(); report('paste'); }, sig);
    b.addEventListener('contextmenu', e => { if (!e.target.closest('input,textarea')) e.preventDefault(); }, sig);
    if ('BroadcastChannel' in window) {   // cùng bài mở ở tab khác của trình duyệt này
      const ch = new BroadcastChannel('lbna-exam-' + data.submission_id);
      ch.onmessage = ev => { if (ev.data === 'hello') { report('multitab', null, true); ch.postMessage('here'); } else if (ev.data === 'here') toast('⚠ Bài này đang mở ở một tab khác — hãy đóng tab kia.'); };
      ch.postMessage('hello'); stopP.signal.addEventListener('abort', () => ch.close());
    }
    const fs = $('#pfs', b);
    if (fs) {
      fs.onclick = () => document.documentElement.requestFullscreen().then(() => { fs.hidden = true; }).catch(() => toast('Trình duyệt không cho bật toàn màn hình'));
      document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && !sent) { fs.hidden = false; if (!document.hidden && document.hasFocus() && !picking()) report('fullscreen'); } }, sig);
    }
    upd();
  }
  if (left != null) {
    const upd = () => { $('#tl', b).textContent = '⏱ ' + fmtT(Math.max(0, left)); $('#tm', b).classList.toggle('low', left <= 60); };
    tick = setInterval(() => { left--; upd(); if (left <= 0) submit(true); }, 1000);
  }
}

/* Đầu trang / cuối trang của đề in: đầu = mã QR vào hệ thống + địa chỉ web; cuối = dòng “Made by …”. */
const PRINT_FOOT = 'Made by Nguyệt Anh : 0966092547';
const IS_LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(location.hostname);
let PRINT_URL = null;   // chạy trên máy cá nhân: địa chỉ mạng nội bộ của máy chủ (lấy từ /api/server-info) để học sinh quét QR vào được
if (IS_LOCAL && window.LB && LB.api) LB.api.get('/api/server-info').then(r => { if (r && r.urls && r.urls[0]) PRINT_URL = r.urls[0]; }).catch(() => { /* chưa đăng nhập: bỏ qua */ });
const printUrl = () => PRINT_URL || (IS_LOCAL ? '' : location.origin + '/login.html');
function printHeadHTML() {
  const u = printUrl(), qr = u && window.QR ? QR.svg(u, {px: 64}) : '';
  return `<div class="print-run-head">${qr}<div><b>Learning with NA</b> — làm bài online và xem điểm tại:<br><span class="print-run-url">${u ? esc(u.replace(/^https?:\/\//, '')) : '(địa chỉ do giáo viên cung cấp)'}</span>${qr ? '<br><small>Quét mã QR bằng camera điện thoại để vào hệ thống</small>' : ''}</div></div>`;
}
const printFootHTML = () => `<div class="print-run-foot">${esc(PRINT_FOOT)}</div>`;
// run = true: đầu/cuối trang lặp lại trên MỌI trang in (bảng có thead/tfoot: trình duyệt tự lặp lại và chừa chỗ cho chúng ở từng trang);
// run = false (in kèm phiếu trả lời chấm ảnh, cần giữ nguyên lề phiếu): đầu ở đầu mỗi đề, cuối ở cuối mỗi đề
const printWrap = (inner, run) => run
  ? `<div class="print-exam"><table class="print-run-table"><thead><tr><td>${printHeadHTML()}</td></tr></thead><tfoot><tr><td>${printFootHTML()}</td></tr></tfoot><tbody><tr><td>${inner}</td></tr></tbody></table></div>`
  : `<div class="print-exam">${printHeadHTML().replace('print-run-head', 'print-flow-head')}${inner}${printFootHTML().replace('print-run-foot', 'print-flow-foot')}</div>`;

function printPage(html, run) {
  let p = $('#lb-print');
  if (!p) { p = document.createElement('div'); p.id = 'lb-print'; document.body.append(p); }
  p.innerHTML = html;
  const go = () => window.print();
  // đợi ảnh câu hỏi tải xong rồi mới mở hộp thoại in
  const imgs = [...p.querySelectorAll('img')].filter(i => !i.complete);
  if (!imgs.length) return go();
  let left = imgs.length; const done = () => { if (--left <= 0) go(); };
  imgs.forEach(i => { i.onload = i.onerror = done; });
  setTimeout(go, 6000);
}
function printExam(title, qs, ans) { printPage(printWrap(examPrintHTML(title, qs, ans), true), true); }
/* In nhiều mã đề một lúc; mỗi mã đề kết thúc bằng PHIẾU TRẢ LỜI (có 4 mốc góc để chấm bằng ảnh) */
function printExams(items, o) {
  o = o || {};
  const run = !(o.sheet && !o.ans);   // có phiếu trả lời chấm ảnh thì giữ nguyên lề của phiếu (đầu/cuối chỉ in ở mỗi đề)
  printPage(items.map(it => {
    const t = `${it.title} — ${it.code}`, sheet = o.sheet && !o.ans ? `<div class="print-sheet">${OMR.sheetSVG(OMR.layout(it.questions), {title: t, code: it.code})}</div>` : '';
    return run ? printWrap(examPrintHTML(t, it.questions, !!o.ans) + sheet, true)
      : `<div class="print-exam">${printHeadHTML().replace('print-run-head', 'print-flow-head')}${examPrintHTML(t, it.questions, !!o.ans)}${printFootHTML().replace('print-run-foot', 'print-flow-foot')}${sheet}</div>`;   // phiếu trả lời nằm cùng khối nhưng sang trang riêng (không có đầu/cuối, giữ nguyên lề phiếu)
  }).join(''), run);
}

/* ---------- Chấm bài bằng ảnh phiếu trả lời ---------- */
function openScan(vars, title) {
  const Ls = vars.map(v => OMR.layout(v.questions)), codes = vars.map(v => v.code);
  const m = modal(`<h2>📷 Chấm bài bằng ảnh phiếu trả lời</h2>
    <div class="lb-note">Chụp hoặc scan phiếu trả lời đã in từ hệ thống (trang cuối mỗi mã đề). Ảnh cần thấy đủ <b>4 ô vuông đen ở góc</b>, đủ sáng, không bị gấp nhăn. Chọn được nhiều ảnh cùng lúc; máy tự nhận mã đề, đọc các ô được tô và chấm điểm.</div>
    <div class="lb-row" style="margin:10px 0"><input type="file" id="sc-f" accept="image/*" multiple><span style="font-size:11px;color:#667085">${vars.length} mã đề · ${esc(title || '')}</span></div>
    <div id="sc-out"></div>`, true);
  const out = $('#sc-out', m.b), rows = [];
  const loadImg = f => new Promise((ok, no) => { const u = URL.createObjectURL(f), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => no(new Error('Không mở được ảnh')); im.src = u; });
  const draw = () => {
    out.innerHTML = rows.length ? `<div style="max-height:52vh;overflow:auto"><table class="tbl"><tr><th>Ảnh</th><th>Học sinh</th><th>Mã đề</th><th>Điểm (10)</th><th>Đúng/Tổng</th><th>Ghi chú</th></tr>
      ${rows.map((r, i) => r.err ? `<tr><td>${esc(r.name)}</td><td colspan="4"><span class="pill bad">Không đọc được</span> ${esc(r.err)}</td><td></td></tr>` :
      `<tr><td>${esc(r.name)}</td><td><input data-n="${i}" value="${esc(r.student)}" placeholder="Họ tên" style="padding:5px;border:1px solid #cbd5e1;border-radius:6px;width:150px"></td><td>${esc(codes[r.vi])}</td>
        <td><b style="font-size:15px">${String(r.g.score10).replace('.', ',')}</b></td><td>${String(r.g.score).replace('.', ',')}/${r.g.max}</td>
        <td style="font-size:11px">${r.issues.length ? `<span class="pill warn">${r.issues.length} lưu ý</span> ` : ''}<button class="btn btn-outline sm" data-d="${i}">Chi tiết</button></td></tr>`).join('')}</table></div>
      <div class="lb-row" style="margin-top:10px"><button class="btn btn-blue" id="sc-csv">⬇ Xuất CSV</button></div>` : '';
    $$('[data-n]', out).forEach(inp => inp.oninput = () => { rows[+inp.dataset.n].student = inp.value; });
    $$('[data-d]', out).forEach(b => b.onclick = () => detail(rows[+b.dataset.d]));
    const csv = $('#sc-csv', out); if (csv) csv.onclick = () => LB.download('ket-qua-cham-anh.csv', 'Ảnh,Học sinh,Mã đề,Điểm (thang 10),Số câu đúng,Số câu chấm,Lưu ý\n' +
      rows.filter(r => !r.err).map(r => [r.name, r.student, codes[r.vi], r.g.score10, r.g.score, r.g.max, r.issues.join('; ')].map(LB.csvCell).join(',')).join('\n'));
  };
  const detail = r => {
    const qs = vars[r.vi].questions, show = (q, a) => a == null ? '<i>(trống)</i>' : Array.isArray(a) ? a.map((v, k) => 'abcd'[k] + ':' + (v === 0 ? 'Đ' : v === 1 ? 'S' : '?')).join(' ') : q.opts ? (q.opts.length === 2 ? q.opts[a] : 'ABCDEF'[a]) : esc(a);
    const d = modal(`<h2>Chi tiết · ${esc(r.name)} · ${esc(codes[r.vi])}</h2>${r.issues.length ? `<div class="lb-note">⚠ ${r.issues.map(esc).join(' · ')}</div>` : ''}
      <div style="max-height:56vh;overflow:auto"><table class="tbl"><tr><th>Câu</th><th>HS chọn</th><th>Đáp án</th><th>Kết quả</th></tr>${qs.map((q, i) => r.g.per[i] == null ? '' :
      `<tr><td>${i + 1}</td><td>${show(q, r.answers[i])}</td><td>${esc(ansText(q))}</td><td>${r.g.per[i] === 1 ? '<span class="pill ok">Đúng</span>' : r.g.per[i] > 0 ? `<span class="pill warn">${r.g.per[i]}</span>` : '<span class="pill bad">Sai</span>'}</td></tr>`).join('')}</table></div>`, true);
    void d;
  };
  $('#sc-f', m.b).onchange = async e => {
    const files = [...e.target.files]; e.target.value = '';
    for (const f of files) {
      out.insertAdjacentHTML('afterbegin', `<div class="lb-note" id="sc-wait">Đang đọc ${esc(f.name)}...</div>`);
      await new Promise(r => setTimeout(r, 30));
      try {
        const im = await loadImg(f), cv = document.createElement('canvas'); cv.width = im.naturalWidth; cv.height = im.naturalHeight;
        cv.getContext('2d').drawImage(im, 0, 0);
        const res = OMR.decode(cv, Ls, codes);
        if (!res.ok) rows.push({name: f.name, err: res.error});
        else rows.push({name: f.name, student: '', vi: res.vi, answers: res.answers, issues: res.issues, g: OMR.grade(vars[res.vi].questions, res.answers)});
      } catch (err) { rows.push({name: f.name, err: err.message}); }
      const w = $('#sc-wait', out); if (w) w.remove();
      draw();
    }
  };
}

/* ---------- Đề từ ảnh: chọn / chụp ảnh, nén, tải lên, sửa danh sách trang, phóng to ảnh ---------- */
const LBPhoto = (() => {
  const MAXB = 2.8 * 1024 * 1024;
  const loadImg = f => new Promise((ok, no) => { const u = URL.createObjectURL(f), im = new Image(); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = () => { URL.revokeObjectURL(u); no(new Error('Không mở được ảnh')); }; im.src = u; });
  const shrink = (im, side, q) => {
    const w0 = im.naturalWidth, h0 = im.naturalHeight, k = Math.min(1, side / Math.max(w0, h0)), cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w0 * k)); cv.height = Math.max(1, Math.round(h0 * k));
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(im, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', q);
  };
  const compress = async (f, max) => {
    const im = await loadImg(f); let side = max || 1800, q = 0.82, d = shrink(im, side, q);
    for (let n = 0; n < 6 && d.length > MAXB; n++) { q = Math.max(0.5, q - 0.08); side = Math.round(side * 0.85); d = shrink(im, side, q); }
    return d;
  };
  const pick = (o = {}) => new Promise(ok => {
    const max = o.max || 30, inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = !o.capture; if (o.capture) inp.setAttribute('capture', 'environment');
    inp.style.display = 'none'; document.body.append(inp);
    const fin = v => { inp.remove(); ok(v); };
    inp.addEventListener('cancel', () => fin([]));
    inp.onchange = async () => {
      const files = [...inp.files].slice(0, max), out = [];
      for (const f of files) { try { out.push(await compress(f)); } catch (e) { toast(`${f.name}: ${e.message}`); } }
      fin(out);
    };
    inp.click();
  });
  const upload = async dataUrl => { const r = await LB.api.post('/api/photo-exams/img', {data: dataUrl}); return String(r.id); };
  const src = id => '/api/img/' + encodeURIComponent(id);
  const touch = () => (window.matchMedia && matchMedia('(pointer:coarse)').matches) || 'ontouchstart' in window;
  function editor(el, o = {}) {
    let P = (o.pages || []).map(String), busy = '';
    const max = o.max || 30;
    const render = () => {
      el.classList.add('lbp-ed');
      el.innerHTML = `<div class="lbp-grid">${P.map((id, i) => `<div class="lbp-cell"><img src="${src(id)}" alt="Trang ${i + 1}" loading="lazy" data-zoom="1" class="lbp-zoomable"><span class="lbp-no">${i + 1}</span>
        <div class="lbp-tools"><button type="button" data-a="l" data-i="${i}" ${i ? '' : 'disabled'} title="Đưa lên trước">◀</button><button type="button" data-a="r" data-i="${i}" ${i < P.length - 1 ? '' : 'disabled'} title="Đưa ra sau">▶</button><button type="button" data-a="x" data-i="${i}" title="Xóa trang" class="lbp-del">✕</button></div></div>`).join('')}</div>
      <div class="lbp-bar"><button type="button" class="btn btn-outline sm" data-a="add" ${busy || P.length >= max ? 'disabled' : ''}>＋ Thêm ảnh</button>${touch() ? `<button type="button" class="btn btn-outline sm" data-a="cam" ${busy || P.length >= max ? 'disabled' : ''}>📷 Chụp</button>` : ''}<span class="lbp-st">${busy ? esc(busy) : P.length ? `${P.length} trang` : 'Chưa có ảnh nào'}</span></div>`;
    };
    const change = () => { render(); o.onChange && o.onChange(P.slice()); };
    const add = async capture => {
      const room = max - P.length; if (room <= 0) return toast(`Tối đa ${max} trang`);
      const urls = await pick({max: room, capture}); if (!urls.length) return;
      let n = 0;
      for (const u of urls) {
        busy = `Đang tải ${n + 1}/${urls.length}…`; render();
        try { P.push(await upload(u)); } catch (e) { toast(e.message); }
        n++;
      }
      busy = ''; change();
    };
    el.onclick = e => {
      const t = e.target.closest('[data-a]'); if (!t || t.disabled || busy) return;
      const a = t.dataset.a, i = +t.dataset.i;
      if (a === 'add' || a === 'cam') return add(a === 'cam');
      if (a === 'x') P.splice(i, 1); else { const j = a === 'l' ? i - 1 : i + 1; if (j < 0 || j >= P.length) return; [P[i], P[j]] = [P[j], P[i]]; }
      change();
    };
    render();
    return {get pages() { return P.slice(); }};
  }
  // lớp phủ phóng to ảnh: nút +/−/✕, cuộn / kéo được, cảm ứng dùng pinch-zoom của trình duyệt
  function zoom(url) {
    const ov = document.createElement('div'); ov.className = 'lbp-zoom';
    ov.innerHTML = `<div class="lbp-zbar"><button type="button" data-z="out" aria-label="Thu nhỏ">−</button><span class="lbp-zv">100%</span><button type="button" data-z="in" aria-label="Phóng to">+</button><button type="button" data-z="x" aria-label="Đóng">✕</button></div><div class="lbp-zbox"><img src="${esc(url)}" alt="" draggable="false"></div>`;
    document.body.append(ov);
    const box = $('.lbp-zbox', ov), im = $('img', ov), lab = $('.lbp-zv', ov); let sc = 1;
    const set = v => { sc = Math.min(5, Math.max(0.5, v)); im.style.width = sc * 100 + '%'; lab.textContent = Math.round(sc * 100) + '%'; };
    const close = () => { ov.remove(); document.removeEventListener('keydown', key, true); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('keydown', key, true);
    ov.onclick = e => { const z = e.target.closest('[data-z]'); if (z) { const a = z.dataset.z; if (a === 'x') close(); else set(sc + (a === 'in' ? 0.25 : -0.25)); } else if (e.target === ov || e.target === box) close(); };
    let drag = null;
    box.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') { drag = [e.clientX, e.clientY, box.scrollLeft, box.scrollTop]; box.setPointerCapture(e.pointerId); box.classList.add('grab'); } });
    box.addEventListener('pointermove', e => { if (drag) { box.scrollLeft = drag[2] - (e.clientX - drag[0]); box.scrollTop = drag[3] - (e.clientY - drag[1]); } });
    box.addEventListener('pointerup', () => { drag = null; box.classList.remove('grab'); });
    set(1);
  }
  document.addEventListener('click', e => { const im = e.target.closest && e.target.closest('img[data-zoom]'); if (im) zoom(im.currentSrc || im.src); });
  // OCR từng dòng trên canvas (Tesseract chạy ngay trên máy): [{text, x0, y0, x1, y1}] theo pixel của canvas
  const ocrLines = async (cv, o = {}) => {
    const ms = o.timeout || 60000; let to;
    try {
      const w = await getOcr();
      const data = await Promise.race([w.recognize(cv, {}, {blocks: true}).then(r => r.data), new Promise((_, no) => { to = setTimeout(() => no(new Error('Nhận dạng chữ quá lâu (quá ' + Math.round(ms / 1000) + ' giây)')), ms); })]);
      let ls = data.lines;
      if (!ls && data.blocks) ls = data.blocks.flatMap(b => (b.paragraphs || []).flatMap(p => p.lines || []));
      return (ls || []).map(l => ({text: fixOcr((l.text || '').replace(/\s+/g, ' ').trim()), x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1})).filter(l => l.text);
    } catch (e) {
      throw new Error(/[ăâêôơưđàáạảãèéẹẻẽìíịỉĩòóọỏõùúụủũỳýỵỷỹ]/i.test(e.message) ? e.message : 'Không nhận dạng được chữ trên trang ảnh: ' + (e.message || 'lỗi không rõ'));
    } finally { clearTimeout(to); }
  };
  return {pick, upload, editor, zoom, src, ocrLines, compress};
})();
window.LBPhoto = LBPhoto;

/* ---------- Xuất cho các trang khác (manage.js, student.js) ---------- */
window.LBX = {srcLink, printExam, printExams, openScan, downloadExam, examHTML, qBody, ansText, esc, isTfg, imgq, runExam, reviewHTML, solBody,
  varPickerHTML, bindVarPicker, balancedPick, essayAnswerHTML};
window.LBLib = {form: libForm, toLocal: libLocal};

/* ---------- Xuất API import cho trang khác (tab “Cào đề” ở manage.html) ---------- */
const examPartRank = q => ORD.indexOf(q.t);
window.LBImport = {
  ready: async () => { if (!BANK_READY) await loadBank(); },
  // files: File[]; meta: {subject, grade, topic, cat, names: {tênFile: tênĐề}}; opt: {ai}. Trả về mảng theo file {name, ok, examIds, n, noAns, error}
  async run(files, meta, opt = {}) {
    if (!BANK_READY) await loadBank();
    const cat = String(meta.cat || '').trim(), names = meta.names || {};
    const labels = {subject: meta.subject || 'Toán', grade: String(meta.grade || ''), topic: String(meta.topic || '').trim()};
    const used = new Set((S.bank || []).filter(q => q.examId && q.examCat === cat && q.subject === labels.subject && q.grade === labels.grade).map(q => q.examNo));
    const byName = new Map();
    files.forEach(f => { let no = 1; while (used.has(no)) no++; used.add(no); byName.set(f.name, {no, name: String(names[f.name] || f.name.replace(/\.[^.]+$/, '')).slice(0, 60)}); });
    PARSE_PAIRED = 'auto'; PARSE_TYPE = 'auto';
    const res = await importSmart(files, labels, true, null, {cat, byName}, !!opt.ai, false, {quiet: true});
    await flushBank();
    return res;
  },
  // Các câu của một đề trong ngân hàng, đã xếp theo phần (I TN, II Đ/S, III TLN, IV tự luận) rồi số câu
  examQuestions: examId => (S.bank || []).filter(q => q.examId === examId).sort((a, b) => examPartRank(a) - examPartRank(b) || (a.examIdx || 0) - (b.examIdx || 0)),
  examStats: examId => { const qs = (S.bank || []).filter(q => q.examId === examId); return {n: qs.length, noAns: qs.filter(q => !hasAns(q)).length, ai: qs.filter(q => q.aiAns).length}; },
  // Dựng danh sách mã đề (một mã đề = một đề) để đưa vào Kho đề
  examVariations: examId => buildExamVariations({examIds: [examId]}),
  async dropExam(examId) {
    const qs = (S.bank || []).filter(q => q.examId === examId);
    if (!qs.length) return 0;
    dropImgs(qs); S.bank = S.bank.filter(q => q.examId !== examId);
    await flushBank();
    return qs.length;
  },
  // Nhờ AI giải các câu thiếu đáp án của một đề. Trả {ok, fail, total}; ném lỗi nếu AI chưa bật hoặc giáo viên không đồng ý gửi
  async aiFillExam(examId) {
    const st = await aiStatus();
    if (!st.ready) throw new Error(aiOffMsg(st));
    if (!confirm(aiConsent(st))) throw new Error('Đã hủy');
    const qs = window.LBImport.examQuestions(examId);
    await flushBank();   // ảnh câu hỏi phải nằm trên máy chủ trước khi nhờ AI
    const r = await aiFill(aiCandidates(qs));
    await flushBank();
    return {ok: r.ok, fail: r.fail, total: r.total};
  }
};

/* ---------- Khởi động ---------- */
LB.ready.then(async () => {
  if (PAGE === 'teacher-builder.html') { await loadBank(); initBuilder(); }
});
})();
