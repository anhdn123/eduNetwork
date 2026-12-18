/* crawl.js — tab “Cào đề” ở manage.html: tự quét trang nguồn, tải đề, tách câu bằng bộ import có sẵn (LBImport) rồi để giáo viên duyệt.
   Đề đã import nằm ở “Hàng chờ duyệt”; Chấp nhận → Kho đề (học sinh làm online), Bỏ → xóa câu khỏi ngân hàng.
   Dùng: LBCrawl.draw(el). Phụ thuộc api.js (LB), app.js (LBImport, LBX, LBLib). */
(() => {
'use strict';
const {esc, toast, modal, api} = LB;
const GRADES = [6, 7, 8, 9, 10, 11, 12];
const ST_KEY = 'lb.crawl';
const KIND_VN = {pdf: 'PDF', docx: 'Word', drive: 'Google Drive', html: 'Trang web'};

const loadSel = () => { try { return JSON.parse(localStorage.getItem(ST_KEY) || '{}') || {}; } catch (e) { return {}; } };
const saveSel = () => { try { localStorage.setItem(ST_KEY, JSON.stringify(sel)); } catch (e) { /* bỏ qua */ } };
const safeUrl = u => { try { const x = new URL(String(u || '')); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : ''; } catch (e) { return ''; } };
const errMsg = e => (e && e.message) || 'Có lỗi xảy ra';

let root = null, meta = {cats: [], subjects: ['Toán'], sources: [], can_manage: false}, items = [];
let sel = Object.assign({subject: 'Toán', grade: '9', cat: '', limit: 5, all: false}, loadSel());
let busy = false, stopFlag = false;

const catsFor = g => (meta.cats || []).filter(c => !c.grades || c.grades.map(String).includes(String(g)));
const catName = id => { const c = (meta.cats || []).find(x => x.id === id); return c ? c.name : id; };
const opts = (arr, cur) => arr.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(t)}</option>`).join('');

/* ---------- gọi API ---------- */
async function loadMeta() {
  meta = await api.get(`/api/crawl/meta?subject=${encodeURIComponent(sel.subject)}&grade=${encodeURIComponent(sel.grade)}`);
  if (!(meta.subjects || []).includes(sel.subject)) sel.subject = (meta.subjects || ['Toán'])[0];
  const cs = catsFor(sel.grade);
  if (!cs.some(c => c.id === sel.cat)) sel.cat = cs.length ? cs[0].id : '';
}
async function loadItems() { items = (await api.get('/api/crawl/items')).items || []; }
const patch = (id, body) => api.patch('/api/crawl/items/' + id, body);

// Tải file đề qua máy chủ (cần blob nên không dùng LB.api); 409 = trùng đề đã có
async function fetchFile(it) {
  let r;
  try { r = await fetch('/api/crawl/items/' + it.id + '/file', {credentials: 'same-origin', headers: {'X-Requested-With': 'fetch'}}); }
  catch (e) { throw new Error('Không kết nối được máy chủ'); }
  if (!r.ok) {
    let d = null; try { d = await r.json(); } catch (e) { /* không phải JSON */ }
    const er = new Error((d && d.error) || 'Lỗi ' + r.status); er.status = r.status; throw er;
  }
  let name = '';
  try { name = decodeURIComponent(r.headers.get('X-File-Name') || ''); } catch (e) { /* bỏ qua */ }
  const blob = await r.blob();
  if (!name) name = `de-${it.id}.${/pdf/i.test(blob.type) ? 'pdf' : 'txt'}`;
  name = name.replace(/[\\/:*?"<>|]+/g, ' ').trim();
  return new File([blob], name, {type: /\.pdf$/i.test(name) ? 'application/pdf' : 'text/plain'});
}

/* ---------- pipeline một đề: tải → import → báo trạng thái ---------- */
async function pipeline(it, log) {
  log(`⏳ ${it.title} — đang tải file ${KIND_VN[it.kind] || ''}...`);
  let file;
  try { file = await fetchFile(it); }
  catch (e) {
    if (e.status === 409) { log(`⚠ ${it.title}: ${e.message}`, 'warn'); return 'dup'; }
    log(`✗ ${it.title}: ${e.message}`, 'err'); return 'fail';
  }
  const cat = catName(it.cat);
  let res;
  try { res = (await LBImport.run([file], {subject: it.subject, grade: it.grade, topic: cat, cat, names: {[file.name]: it.title}}))[0]; }
  catch (e) { res = {ok: false, error: errMsg(e), examIds: [], n: 0}; }
  try {
    if (!res || !res.ok || !res.n || !res.examIds.length) {
      const er = ((res && res.error) || 'Không tách được câu hỏi nào').slice(0, 300);
      await patch(it.id, {status: 'failed', error: er});
      log(`✗ ${it.title}: ${er}`, 'err'); return 'fail';
    }
    const key = res.examIds[0], st = LBImport.examStats(key);
    await patch(it.id, {status: 'imported', exam_key: key, n_questions: st.n, n_noans: st.noAns});
    log(`✓ ${it.title}: ${st.n} câu${st.noAns ? `, ${st.noAns} câu chưa có đáp án` : ''} — chờ bạn duyệt`, 'ok');
    if (res.examIds.length > 1) log(`   ℹ File có ${res.examIds.length} đề; chỉ đề đầu được đưa vào hàng chờ, các đề còn lại nằm trong ngân hàng (nhóm “${cat}”).`, 'warn');
    return 'ok';
  } catch (e) { log(`✗ ${it.title}: không cập nhật được trạng thái (${errMsg(e)})`, 'err'); return 'fail'; }
}

/* ---------- giao diện ---------- */
function shell() {
  root.innerHTML = `<div class="cw">
    <div class="card cw-bar">
      <h3 class="cw-h">🕸 Cào đề tự động</h3>
      <p class="cw-sub">Chọn môn, khối, danh mục rồi bấm cào. Hệ thống quét các trang nguồn, tải đề mới, tách câu và đưa vào <b>hàng chờ duyệt</b>. Chỉ khi bạn <b>Chấp nhận</b>, đề mới vào Kho đề cho học sinh làm.</p>
      <div class="cw-ctl">
        <label class="lb-field"><span>MÔN</span><select id="cw-subject"></select></label>
        <label class="lb-field"><span>KHỐI</span><select id="cw-grade"></select></label>
        <label class="lb-field cw-wide"><span>DANH MỤC</span><select id="cw-cat"></select></label>
        <label class="lb-field"><span>SỐ ĐỀ MỖI LƯỢT</span><select id="cw-limit"></select></label>
      </div>
      <div class="cw-act"><button class="btn btn-blue" id="cw-go">🕸 Cào đề mới</button><button class="btn btn-outline" id="cw-stop" hidden>⏹ Dừng sau đề đang chạy</button><span id="cw-state" class="cw-state"></span></div>
      <details class="cw-links" id="cw-linkbox"><summary>🔗 Tự dán link bài đề</summary>
        <textarea id="cw-links" rows="3" placeholder="Dán link bài đề hoặc link file PDF / Google Drive — mỗi dòng một link, tối đa 10"></textarea>
        <div class="cw-act"><button class="btn btn-blue sm" id="cw-add">➕ Thêm vào danh sách &amp; tách đề</button><span class="cw-fine">Đề sẽ được xếp vào môn, khối, danh mục đang chọn ở trên.</span></div>
      </details>
      <div id="cw-log" class="crawl-console cw-log" hidden></div>
    </div>
    <details class="card cw-src" id="cw-srcbox"><summary>🌐 Nguồn đề <span id="cw-srcn" class="pill"></span></summary><div id="cw-srcbody"></div></details>
    <div id="cw-lists"></div>
  </div>`;
  const $ = s => root.querySelector(s);
  $('#cw-subject').innerHTML = opts((meta.subjects || ['Toán']).map(s => [s, s]), sel.subject);
  $('#cw-grade').innerHTML = opts(GRADES.map(g => [g, 'Khối ' + g]), sel.grade);
  $('#cw-limit').innerHTML = opts([[5, '5 đề'], [10, '10 đề']], sel.limit);
  fillCats();
  $('#cw-subject').onchange = e => { sel.subject = e.target.value; saveSel(); refreshAll(); };
  $('#cw-grade').onchange = e => { sel.grade = e.target.value; saveSel(); refreshAll(); };
  $('#cw-cat').onchange = e => { sel.cat = e.target.value; saveSel(); drawSources(); drawLists(); };
  $('#cw-limit').onchange = e => { sel.limit = +e.target.value || 5; saveSel(); };
  $('#cw-go').onclick = runAll;
  $('#cw-add').onclick = runLinks;
  root.onchange = onUpload;
  root.ondragover = root.ondragleave = root.ondrop = onDrag;   // gán thuộc tính (không cộng dồn khi vẽ lại tab)
  $('#cw-stop').onclick = () => { stopFlag = true; $('#cw-state').textContent = 'Sẽ dừng sau đề đang chạy...'; };
  root.onclick = onClick;
}
function fillCats() {
  const cs = catsFor(sel.grade), el = root.querySelector('#cw-cat');
  el.innerHTML = cs.length ? opts(cs.map(c => [c.id, c.name]), sel.cat) : '<option value="">Khối này chưa có danh mục</option>';
}
async function refreshAll() {
  try { await loadMeta(); fillCats(); drawSources(); await loadItems(); drawLists(); }
  catch (e) { toast(errMsg(e)); }
}

function drawSources() {
  const box = root.querySelector('#cw-srcbody'); if (!box) return;
  const list = (meta.sources || []).filter(s => s.cat === sel.cat && String(s.grade) === String(sel.grade) && s.subject === sel.subject);
  root.querySelector('#cw-srcn').textContent = list.length + ' trang';
  box.innerHTML = (list.length ? `<ul class="cw-srcl">${list.map(s => `<li><a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.url)}</a>${meta.can_manage ? ` <button class="btn btn-outline sm" data-act="src-del" data-id="${s.id}">Xóa</button>` : ''}</li>`).join('')}</ul>`
    : '<p class="cw-empty">Chưa có trang nguồn cho môn, khối, danh mục này.</p>')
    + (meta.can_manage
      ? `<div class="cw-srcadd"><input id="cw-url" type="url" maxlength="500" placeholder="https://... (trang danh mục đề của một website)"><button class="btn btn-blue sm" data-act="src-add">+ Thêm nguồn</button></div>`
      : '<p class="cw-empty">Nhờ quản trị viên thêm trang danh mục đề của web bạn hay dùng.</p>')
    + '<p class="cw-fine">Hệ thống tôn trọng robots.txt của từng trang, chỉ tải đề để dùng trong lớp học của bạn và luôn giữ link nguồn của đề.</p>';
}

// Nút cho đề “cần tải tay”: tải file trên web gốc (người dùng tự bấm) → chọn file vừa tải để tách câu
function manualBtns(it) {
  const link = safeUrl(it.page_url), f = safeUrl(it.file_url), dl = f || link;
  return (dl ? `<a class="btn btn-blue sm" href="${esc(dl)}" target="_blank" rel="noopener noreferrer" title="Mở file đề trên web gốc rồi lưu về máy">⬇ Tải file</a>` : '')
    + (link && link !== dl ? `<a class="btn btn-outline sm" href="${esc(link)}" target="_blank" rel="noopener noreferrer">↗ Mở bài</a>` : '')
    + `<label class="btn btn-outline sm cw-up">📄 Chọn file đã tải<input type="file" accept=".pdf,application/pdf,image/png,image/jpeg" data-up="${it.id}" hidden></label>`;
}
function itemCard(it, kind) {
  const link = safeUrl(it.page_url);
  const head = `<div class="cw-it-t">${esc(it.title || '(không tên)')}</div>
    <div class="cw-it-m"><span class="pill blue">${esc(it.cat_name || catName(it.cat))}</span> <span class="pill">${esc(KIND_VN[it.kind] || it.kind)}</span>${link ? ` <a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Link nguồn ↗</a>` : ''}</div>`;
  let body = '', btn = '';
  if (kind === 'queue') {
    body = `<div class="cw-it-n">${it.n_questions || 0} câu${it.n_noans ? ` · <b class="cw-warn">${it.n_noans} chưa có đáp án</b>` : ' · đã có đáp án đủ'}</div>`;
    btn = `<button class="btn btn-outline sm" data-act="view" data-id="${it.id}">👁 Xem đề</button>`
      + (it.n_noans > 0 ? `<button class="btn btn-outline sm" data-act="ai" data-id="${it.id}">🤖 AI giải câu thiếu đáp án</button>` : '')
      + `<a class="btn btn-outline sm" href="teacher-builder.html" target="_blank" rel="noopener">✎ Sửa trong ngân hàng</a>`
      + `<button class="btn btn-blue sm" data-act="accept" data-id="${it.id}">✓ Chấp nhận</button><button class="btn btn-outline sm cw-del" data-act="reject" data-id="${it.id}">✗ Bỏ</button>`;
  } else if (kind === 'manual') {
    body = `<div class="cw-it-n">Web không cho máy tải file tự động. Bấm <b>⬇ Tải file</b> (lưu file PDF về máy), rồi bấm <b>📄 Chọn file đã tải</b> — hoặc kéo thả file vào ô này.</div>`;
    btn = manualBtns(it) + `<button class="btn btn-outline sm cw-del" data-act="del" data-id="${it.id}">Xóa</button>`;
  } else if (kind === 'failed') {
    body = `<div class="cw-it-n cw-err">${esc(it.error || 'Lỗi không rõ')}</div>`;
    btn = `<button class="btn btn-outline sm" data-act="retry" data-id="${it.id}">↻ Thử lại</button><button class="btn btn-outline sm cw-del" data-act="del" data-id="${it.id}">Xóa</button>`;
  } else if (kind === 'accepted') {
    body = `<div class="cw-it-n">${it.n_questions || 0} câu · <a href="manage.html#library">đã vào Kho đề</a></div>`;
  } else {
    body = it.error ? `<div class="cw-it-n">${esc(it.error)}</div>` : '';
    btn = `<button class="btn btn-outline sm cw-del" data-act="del" data-id="${it.id}">Xóa (để cào lại)</button>`;
  }
  return `<div class="cw-it" data-row="${it.id}"${kind === 'manual' ? ` data-drop="${it.id}"` : ''}>${head}${body}${btn ? `<div class="cw-it-b">${btn}</div>` : ''}</div>`;
}
function drawLists() {
  const box = root.querySelector('#cw-lists'); if (!box) return;
  const mine = items.filter(x => x.subject === sel.subject && String(x.grade) === String(sel.grade));
  const inCat = x => sel.all || x.cat === sel.cat;
  const by = st => mine.filter(x => x.status === st && (st === 'imported' ? inCat(x) : x.cat === sel.cat));
  const q = by('imported'), f = by('failed'), a = by('accepted'), r = by('rejected'), mn = by('manual');
  const sec = (title, list, kind, open) => list.length ? `<details class="card cw-sec"${open ? ' open' : ''}><summary>${title} <span class="pill">${list.length}</span></summary><div class="cw-grid">${list.map(x => itemCard(x, kind)).join('')}</div></details>` : '';
  box.innerHTML = `<div class="card cw-sec"><div class="cw-qh"><h3 class="cw-h">📥 Hàng chờ duyệt <span class="pill ${q.length ? 'warn' : ''}">${q.length}</span></h3>
      <label class="cw-chk"><input type="checkbox" id="cw-all" ${sel.all ? 'checked' : ''}> Tất cả danh mục</label></div>
      ${q.length ? `<div class="cw-grid">${q.map(x => itemCard(x, 'queue')).join('')}</div>` : '<p class="cw-empty">Chưa có đề nào chờ duyệt. Bấm “Cào đề mới” để tìm đề.</p>'}</div>`
    + sec('📎 Cần tải tay', mn, 'manual', true) + sec('⚠ Lỗi', f, 'failed', true) + sec('✅ Đã vào Kho đề', a, 'accepted', false) + sec('🗑 Đã bỏ', r, 'rejected', false);
  const all = box.querySelector('#cw-all'); if (all) all.onchange = e => { sel.all = e.target.checked; saveSel(); drawLists(); };
}

/* ---------- chạy cào ---------- */
function setBusy(on) {
  busy = on; stopFlag = false;
  const g = root.querySelector('#cw-go'), s = root.querySelector('#cw-stop');
  if (g) g.disabled = on; if (s) s.hidden = !on;
  const a = root.querySelector('#cw-add'); if (a) a.disabled = on;
  root.querySelectorAll('#cw-subject,#cw-grade,#cw-cat,#cw-limit').forEach(x => { x.disabled = on; });
  const st = root.querySelector('#cw-state'); if (st) st.textContent = on ? 'Đang chạy...' : '';
}
async function runAll() {
  if (busy) return;
  if (!sel.cat) return toast('Hãy chọn danh mục');
  const logBox = root.querySelector('#cw-log'); logBox.hidden = false; logBox.innerHTML = '';
  const log = (t, c = '') => { const d = document.createElement('div'); if (c) d.className = c; d.textContent = t; logBox.append(d); logBox.scrollTop = logBox.scrollHeight; };
  setBusy(true);
  const stats = {ok: 0, fail: 0, dup: 0};
  try {
    log(`🕸 Đang quét nguồn: ${sel.subject} · khối ${sel.grade} · ${catName(sel.cat)}...`);
    const r = await api.post('/api/crawl/scan', {subject: sel.subject, grade: sel.grade, cat: sel.cat, limit: sel.limit});
    (r.notes || []).filter(n => !MANUAL_NOTE.test(n)).forEach(n => log('⚠ ' + n, 'warn'));
    log(`Đã quét ${r.scanned_pages || 0} trang, tìm thấy ${r.new || 0} đề mới.`, r.new ? 'ok' : '');
    await loadItems();
    const todo = items.filter(x => x.status === 'found' && x.subject === sel.subject && String(x.grade) === String(sel.grade) && x.cat === sel.cat);
    if (!todo.length) log('Không có đề mới để import tự động. Có thể các đề đã được cào trước đó, nguồn chưa có đề mới, hoặc đề nằm ở mục “Cần tải tay”.');
    await processAll(todo, log, stats);
    logManual(r.items, log, logBox);
    if (r.more) log('ℹ Còn trang nguồn chưa quét hết — bấm “Cào đề mới” lần nữa để lấy tiếp.', 'warn');
    log(`Xong: ${stats.ok} đề vào hàng chờ duyệt${stats.fail ? `, ${stats.fail} lỗi` : ''}${stats.dup ? `, ${stats.dup} trùng` : ''}.`, stats.ok ? 'ok' : 'warn');
  } catch (e) { log('✗ ' + errMsg(e), 'err'); toast(errMsg(e)); }
  finally {
    setBusy(false);
    try { await loadItems(); } catch (e) { /* giữ danh sách cũ */ }
    drawLists();
  }
}

async function processAll(todo, log, stats) {
  for (let i = 0; i < todo.length; i++) {
    if (stopFlag) { log('⏹ Đã dừng theo yêu cầu.', 'warn'); break; }
    root.querySelector('#cw-state').textContent = `Đang xử lý đề ${i + 1}/${todo.length}...`;
    const res = await pipeline(todo[i], log); stats[res]++;
  }
}
const MANUAL_NOTE = /không cho máy tải file đề tự động/;
function logManual(list, log, box) {
  const ms = (list || []).filter(x => x.status === 'manual');
  if (!ms.length) return;
  log(`📎 ${ms.length} đề web không cho máy tải tự động — bấm ⬇ Tải file, lưu về máy rồi bấm 📄 Chọn file đã tải:`, 'warn');
  ms.forEach(it => {
    const it2 = byId(it.id) || it, d = document.createElement('div');
    d.className = 'warn cw-mrow';
    d.innerHTML = `<span>• ${esc(it2.title || '(không tên)')}</span> ${manualBtns(it2)}`;
    box.append(d);
  });
  box.scrollTop = box.scrollHeight;
}
async function runLinks() {
  if (busy) return;
  if (!sel.cat) return toast('Hãy chọn danh mục');
  const ta = root.querySelector('#cw-links');
  const urls = [...new Set(ta.value.split(/\s+/).map(x => x.trim()).filter(Boolean))];
  if (!urls.length) return toast('Hãy dán ít nhất một link');
  if (urls.length > 10) return toast('Mỗi lần tối đa 10 link');
  const bad = urls.find(u => !/^https?:\/\//i.test(u));
  if (bad) return toast('Link phải bắt đầu bằng http:// hoặc https://: ' + bad);
  const logBox = root.querySelector('#cw-log'); logBox.hidden = false; logBox.innerHTML = '';
  const log = (t, c = '') => { const d = document.createElement('div'); if (c) d.className = c; d.textContent = t; logBox.append(d); logBox.scrollTop = logBox.scrollHeight; };
  setBusy(true);
  const stats = {ok: 0, fail: 0, dup: 0};
  try {
    log(`🔗 Đang đọc ${urls.length} link → ${sel.subject} · khối ${sel.grade} · ${catName(sel.cat)}...`);
    const r = await api.post('/api/crawl/add', {subject: sel.subject, grade: sel.grade, cat: sel.cat, urls});
    (r.notes || []).filter(n => !MANUAL_NOTE.test(n)).forEach(n => log('⚠ ' + n, 'warn'));
    log(`Tìm thấy ${r.new || 0} đề.`, r.new ? 'ok' : '');
    const ids = new Set((r.items || []).map(x => x.id));
    await loadItems();
    await processAll(items.filter(x => ids.has(x.id) && x.status === 'found'), log, stats);
    logManual(r.items, log, logBox);
    if (stats.ok) ta.value = '';
    log(`Xong: ${stats.ok} đề vào hàng chờ duyệt${stats.fail ? `, ${stats.fail} lỗi` : ''}${stats.dup ? `, ${stats.dup} trùng` : ''}.`, stats.ok ? 'ok' : 'warn');
  } catch (e) { log('✗ ' + errMsg(e), 'err'); toast(errMsg(e)); }
  finally { setBusy(false); try { await loadItems(); } catch (e) { /* giữ danh sách cũ */ } drawLists(); }
}
// Giáo viên tự tải file đề (web không cho máy tải) rồi chọn ở thẻ “Cần tải tay”
async function onUpload(ev) {
  const inp = ev.target; if (!inp || !inp.matches || !inp.matches('input[data-up]')) return;
  const it = byId(inp.dataset.up), file = inp.files && inp.files[0]; inp.value = '';
  return uploadFor(it, file);
}
function onDrag(ev) {
  const card = ev.target.closest && ev.target.closest('[data-drop]'); if (!card) return;
  ev.preventDefault();
  card.classList.toggle('cw-over', ev.type === 'dragover');
  if (ev.type === 'drop') { const f = ev.dataTransfer && ev.dataTransfer.files[0]; uploadFor(byId(card.dataset.drop), f); }
}
async function uploadFor(it, file) {
  if (!it || !file) return;
  if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) return toast('Hãy chọn file PDF (hoặc ảnh PNG/JPG). File Word: tải bản PDF trên trang đề.');
  if (busy) return toast('Đang có lượt cào chạy — hãy chờ xong');
  setBusy(true);
  try {
    const cat = catName(it.cat);
    const res = (await LBImport.run([file], {subject: it.subject, grade: it.grade, topic: cat, cat, names: {[file.name]: it.title}}))[0];
    if (!res || !res.ok || !res.n || !res.examIds.length) { toast('Không tách được câu hỏi nào từ file này: ' + ((res && res.error) || 'file không có chữ đọc được')); return; }
    const st = LBImport.examStats(res.examIds[0]);
    await patch(it.id, {status: 'imported', exam_key: res.examIds[0], n_questions: st.n, n_noans: st.noAns});
    toast(`Đã tách ${st.n} câu — đề vào hàng chờ duyệt`);
  } catch (e) { toast(errMsg(e)); }
  finally { setBusy(false); try { await loadItems(); } catch (e) { /* giữ danh sách cũ */ } drawLists(); }
}

/* ---------- thao tác trên từng đề ---------- */
const byId = id => items.find(x => x.id === +id);
async function onClick(ev) {
  const b = ev.target.closest('[data-act]'); if (!b || !root.contains(b)) return;
  const act = b.dataset.act, it = byId(b.dataset.id);
  try {
    if (act === 'src-add') {
      const u = root.querySelector('#cw-url').value.trim();
      if (!/^https?:\/\//i.test(u)) return toast('Link phải bắt đầu bằng http:// hoặc https://');
      await api.post('/api/crawl/sources', {subject: sel.subject, grade: String(sel.grade), cat: sel.cat, url: u});
      toast('Đã thêm nguồn'); await loadMeta(); drawSources(); return;
    }
    if (act === 'src-del') { if (!confirm('Xóa trang nguồn này?')) return; await api.del('/api/crawl/sources/' + b.dataset.id); await loadMeta(); drawSources(); return; }
    if (!it) return;
    b.disabled = true;
    try {
      if (act === 'view') await viewItem(it);
      else if (act === 'ai') await aiItem(it);
      else if (act === 'accept') await acceptItem(it);
      else if (act === 'reject') await rejectItem(it);
      else if (act === 'retry') await retryItem(it);
      else if (act === 'del') { if (confirm('Xóa dòng này? Lần cào sau có thể tìm lại đề này.')) { await api.del('/api/crawl/items/' + it.id); await loadItems(); drawLists(); } }
    } finally { b.disabled = false; }
  } catch (e) { toast(errMsg(e)); }
}
async function examOf(it) {
  await LBImport.ready();
  const qs = it.exam_key ? LBImport.examQuestions(it.exam_key) : [];
  if (!qs.length) throw new Error('Không thấy câu của đề này trong ngân hàng (có thể đã bị xóa). Hãy bỏ đề rồi cào lại.');
  return qs;
}
async function viewItem(it) {
  const qs = await examOf(it), link = safeUrl(it.page_url);
  const m = modal(`<h2>👁 ${esc(it.title)}</h2><p class="cw-sub">${esc(it.cat_name || catName(it.cat))} · ${qs.length} câu${link ? ` · <a href="${esc(link)}" target="_blank" rel="noopener noreferrer">Link nguồn ↗</a>` : ''}</p>
    <div class="cw-prev">${LBX.examHTML(qs, true)}</div>`, true);
  return m;
}
async function aiItem(it) {
  await examOf(it);
  toast('Đang nhờ AI giải — mỗi câu mất vài chục giây, vui lòng chờ...');
  const r = await LBImport.aiFillExam(it.exam_key), st = LBImport.examStats(it.exam_key);
  await patch(it.id, {status: 'imported', exam_key: it.exam_key, n_questions: st.n, n_noans: st.noAns});
  toast(`AI giải được ${r.ok}/${r.total} câu${r.fail ? `, ${r.fail} câu không giải được` : ''}. Đáp án AI có thể sai — hãy xem lại trước khi chấp nhận.`);
  await loadItems(); drawLists();
}
async function acceptItem(it) {
  const qs = await examOf(it), vars = LBImport.examVariations(it.exam_key);
  if (!vars.length) throw new Error('Đề chưa có câu hỏi');
  const ai = qs.filter(q => q.aiAns).length;
  if (ai && !confirm(`${ai} câu có đáp án do AI giải mà bạn CHƯA xác nhận. Học sinh sẽ bị chấm theo đáp án đó.\n\nVẫn chấp nhận?`)) return;
  if (it.n_noans > 0 && !confirm(`Đề còn ${it.n_noans} câu chưa có đáp án. Câu thiếu đáp án sẽ không chấm được tự động.\n\nVẫn chấp nhận?`)) return;
  let sections = [it.cat_name || catName(it.cat)];
  try { sections = sections.concat((await api.get('/api/library')).items.map(x => x.section)); } catch (e) { /* không có gợi ý nhóm */ }
  await LBLib.form({heading: '✓ Chấp nhận đề vào Kho đề', item: {title: it.title, section: it.cat_name || catName(it.cat), grade: it.grade}, sections, submitLabel: '✓ Đưa vào Kho đề', save: async p => {
    const r = await api.post('/api/library', {...p, exam: {title: p.title, subject: it.subject, grade: it.grade, topic: it.cat_name || catName(it.cat), variations: vars.map(v => ({code: v.code, name: v.name, desc: v.desc, questions: v.questions}))}});
    try { await patch(it.id, {status: 'accepted', lib_id: r.id}); }
    catch (e) { try { await patch(it.id, {status: 'accepted', lib_id: r.id}); } catch (e2) { toast('Đề đã vào Kho đề nhưng chưa đánh dấu được trong hàng chờ: ' + errMsg(e2)); } }
    toast('Đã đưa vào Kho đề — xem ở tab “Kho đề”');
    await loadItems(); drawLists();
  }});
}
async function rejectItem(it) {
  if (!confirm(`Bỏ đề “${it.title}”? Các câu của đề sẽ bị xóa khỏi ngân hàng.`)) return;
  if (it.exam_key) { await LBImport.ready(); await LBImport.dropExam(it.exam_key); }
  await patch(it.id, {status: 'rejected'});
  toast('Đã bỏ đề'); await loadItems(); drawLists();
}
async function retryItem(it) {
  if (busy) return toast('Đang có lượt cào chạy — hãy chờ xong');
  await patch(it.id, {status: 'found'});
  setBusy(true);
  const logBox = root.querySelector('#cw-log'); logBox.hidden = false; logBox.innerHTML = '';
  const log = (t, c = '') => { const d = document.createElement('div'); if (c) d.className = c; d.textContent = t; logBox.append(d); };
  try { await pipeline({...it, status: 'found'}, log); } finally { setBusy(false); await loadItems(); drawLists(); }
}

window.LBCrawl = {
  async draw(el) {
    root = el; busy = false; stopFlag = false;
    sel = Object.assign({subject: 'Toán', grade: '9', cat: '', limit: 5, all: false}, loadSel());   // đọc lại lựa chọn đã lưu mỗi lần mở tab
    el.innerHTML = '<p class="cw-empty">Đang tải...</p>';
    try { await loadMeta(); await loadItems(); }
    catch (e) { el.innerHTML = `<div class="card"><p class="cw-err">${esc(errMsg(e))}</p></div>`; return; }
    shell(); drawSources(); drawLists();
  }
};
})();
