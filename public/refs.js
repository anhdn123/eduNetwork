/* refs.js — "Link tham khảo": giáo viên gắn link video / bài đăng hay (YouTube, TikTok, Facebook, web) theo môn, khối, chuyên đề;
   học sinh xem và đề xuất link để giáo viên duyệt. Máy chủ không tải link (chỉ lưu).
   Dùng: LBRefs.draw(el, {role: 'teacher' | 'student'}). Phụ thuộc api.js (LB). */
(() => {
'use strict';
const {esc, toast, modal, api} = LB;
const SUBJECTS = ['Toán', 'Vật lý', 'Hóa học', 'Sinh học', 'Ngữ văn', 'Tiếng Anh', 'Lịch sử', 'Địa lý', 'Tin học', 'Khác'];
const GRADES = [6, 7, 8, 9, 10, 11, 12];
const PF = {youtube: ['YouTube', '▶'], tiktok: ['TikTok', '♪'], facebook: ['Facebook', 'f'], web: ['Web', '🔗']};
const ST_VN = {suggested: 'Chờ duyệt', pinned: 'Đã duyệt', rejected: 'Không duyệt'};

/* ---------- tiện ích ---------- */
const pad = n => String(n).padStart(2, '0');
function fmtDay(v) {
  if (!v) return '';
  const d = typeof v === 'number' ? new Date(v * 1000) : new Date(v);
  return isNaN(d) ? '' : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
}
function safeUrl(u) {
  try { const x = new URL(String(u || '')); return x.protocol === 'http:' || x.protocol === 'https:' ? x.href : ''; } catch (e) { return ''; }
}
function ytId(x) {
  if (x.yt_id && /^[\w-]{6,20}$/.test(x.yt_id)) return x.yt_id;
  try {
    const u = new URL(x.url), h = u.hostname.replace(/^www\.|^m\./, '');
    let id = '';
    if (h === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com') id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/) || [])[1] || '';
    return /^[\w-]{6,20}$/.test(id) ? id : '';
  } catch (e) { return ''; }
}
const errMsg = e => (e && e.message) || 'Có lỗi xảy ra';
const store = {
  get: k => { try { return localStorage.getItem('lbrefs.' + k) || ''; } catch (e) { return ''; } },
  set: (k, v) => { try { localStorage.setItem('lbrefs.' + k, v); } catch (e) { /* bỏ qua */ } }
};
const opts = (arr, sel, empty) => (empty ? `<option value="">${empty}</option>` : '') + arr.map(x => `<option value="${esc(x)}"${String(x) === String(sel) ? ' selected' : ''}>${esc(x)}</option>`).join('');
const pk = p => PF[p] ? p : 'web';
const platBadge = p => { const [n, ic] = PF[pk(p)]; return `<span class="rf-badge rf-${pk(p)}"><i>${ic}</i>${n}</span>`; };
const icon = p => `<div class="rf-th"><span class="rf-ic rf-${pk(p)}">${PF[pk(p)][1]}</span></div>`;

/* Xem video YouTube ngay trong trang (youtube-nocookie, chỉ tải khi người dùng bấm) */
function play(x) {
  const id = ytId(x); if (!id) return;
  modal(`<h2 style="padding-right:28px">${esc(x.title || 'Video YouTube')}</h2>
    <div class="rf-player"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?rel=0" title="${esc(x.title || 'Video')}" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`, true);
}

/* ---------- vẽ ---------- */
function draw(el, o) {
  const T = !(o && o.role === 'student');
  const S = {links: [], topics: []};
  const lf = {subject: '', grade: '', topic: ''};
  el.innerHTML = `<div class="card rf-box" id="rf-lib"><div class="rf-empty">Đang tải…</div></div>`;
  loadLib();

  async function loadLib() {
    const box = el.querySelector('#rf-lib'); if (!box) return;
    try {
      const r = await api.get('/api/refs/links');
      S.links = r.items || []; S.topics = r.topics || [...new Set(S.links.map(x => x.topic).filter(Boolean))];
    } catch (e) { box.innerHTML = `<div class="rf-empty">${esc(e && e.status === 404 ? 'Tính năng chưa sẵn sàng.' : errMsg(e))}</div>`; return; }
    drawLib();
  }
  function linkCard(x) {
    const href = safeUrl(x.url), yt = ytId(x);
    const st = x.status !== 'pinned' ? `<span class="rf-st rf-st-${esc(x.status)}">${esc(ST_VN[x.status] || x.status)}</span>` : '';
    let acts = yt ? `<button class="btn btn-blue sm" data-play="${x.id}">▶ Xem</button>` : '';
    if (href) acts += `<a class="btn btn-outline sm" href="${esc(href)}" target="_blank" rel="noopener noreferrer">↗ Mở link</a>`;
    if (T && x.status === 'suggested') acts += `<button class="btn btn-blue sm" data-ok="${x.id}">Duyệt</button><button class="btn btn-outline sm" data-no="${x.id}">Từ chối</button>`;
    else if (T) acts += `<button class="btn btn-outline sm" data-edit="${x.id}">Sửa</button><button class="btn btn-outline sm" data-del="${x.id}">Xóa</button>`;
    else if (x.mine && x.status === 'suggested') acts += `<button class="btn btn-outline sm" data-del="${x.id}">Xóa</button>`;
    const title = esc(x.title || x.url);
    return `<div class="rf-link" data-id="${x.id}">
      ${icon(x.platform)}
      <div class="rf-bd">
        <div class="rf-top">${platBadge(x.platform)}${st}${x.subject ? `<span class="rf-tag">${esc(x.subject)}${x.grade ? ' ' + esc(x.grade) : ''}</span>` : ''}</div>
        ${href ? `<a class="rf-title" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${title}</a>` : `<span class="rf-title">${title}</span>`}
        <div class="rf-meta">${[x.suggested_by_name && 'Đề xuất: ' + esc(x.suggested_by_name) + (x.suggested_by_class ? ' · ' + esc(x.suggested_by_class) : ''), fmtDay(x.created_at)].filter(Boolean).join(' · ')}</div>
        ${x.note ? `<p class="rf-snip">${esc(x.note)}</p>` : ''}
        <div class="rf-act">${acts}</div>
      </div></div>`;
  }
  function drawLib() {
    const box = el.querySelector('#rf-lib'); if (!box) return;
    const all = S.links;
    const pinned = all.filter(x => x.status === 'pinned' && (!lf.subject || x.subject === lf.subject) && (!lf.grade || String(x.grade) === lf.grade) && (!lf.topic || x.topic === lf.topic));
    const sug = T ? all.filter(x => x.status === 'suggested') : [];
    const mine = T ? [] : all.filter(x => x.mine && x.status !== 'pinned');
    const groups = {};
    pinned.forEach(x => (groups[x.topic || 'Chưa phân chuyên đề'] = groups[x.topic || 'Chưa phân chuyên đề'] || []).push(x));
    const subs = [...new Set(all.map(x => x.subject).filter(Boolean))], grs = [...new Set(all.map(x => String(x.grade)).filter(Boolean))].sort((a, b) => a - b);
    box.innerHTML = `<div class="rf-lh"><div><h2 class="rf-h">🔗 Link tham khảo</h2>
        <p class="rf-sub">${T ? 'Gắn link video, bài đăng hay (YouTube, TikTok, Facebook…) theo môn, khối, chuyên đề để học sinh xem lại.' : 'Link video, bài đăng thầy cô chọn cho bạn. Thấy link hay thì đề xuất cho thầy cô.'}</p></div>
        <button class="btn btn-blue sm" id="rf-add">${T ? '＋ Gắn link' : '＋ Đề xuất link'}</button></div>
      <div class="rf-filt">
        <select id="rf-fs">${opts(subs, lf.subject, 'Mọi môn')}</select>
        <select id="rf-fg">${opts(grs, lf.grade, 'Mọi khối')}</select>
        <select id="rf-ft">${opts(S.topics, lf.topic, 'Mọi chuyên đề')}</select>
      </div>
      ${sug.length ? `<div class="rf-sec"><h3>💡 Học sinh đề xuất (${sug.length})</h3><div class="rf-grid">${sug.map(linkCard).join('')}</div></div>` : ''}
      ${mine.length ? `<div class="rf-sec"><h3>Đề xuất của bạn</h3><div class="rf-grid">${mine.map(linkCard).join('')}</div></div>` : ''}
      ${Object.keys(groups).length ? Object.keys(groups).map(t => `<div class="rf-sec"><h3>${esc(t)} <small>(${groups[t].length})</small></h3><div class="rf-grid">${groups[t].map(linkCard).join('')}</div></div>`).join('')
        : '<div class="rf-empty">Chưa có link nào' + (T ? '. Bấm “＋ Gắn link” và dán link video / bài đăng.' : ' — thầy cô sẽ gắn link hay vào đây.') + '</div>'}`;
    const bind = (id, k) => { box.querySelector(id).onchange = e => { lf[k] = e.target.value; drawLib(); }; };
    bind('#rf-fs', 'subject'); bind('#rf-fg', 'grade'); bind('#rf-ft', 'topic');
    box.querySelector('#rf-add').onclick = addDialog;
    const act = (attr, fn) => box.querySelectorAll(`[data-${attr}]`).forEach(b => b.onclick = () => fn(+b.dataset[attr]));
    act('play', id => play(S.links.find(l => l.id === id) || {}));
    act('ok', id => setStatus(id, 'pinned', 'Đã duyệt'));
    act('no', id => setStatus(id, 'rejected', 'Đã từ chối'));
    act('edit', editDialog);
    act('del', async id => {
      if (!confirm('Xóa link này?')) return;
      try { await api.del('/api/refs/links/' + id); toast('Đã xóa'); loadLib(); } catch (e) { toast(errMsg(e)); }
    });
  }
  async function setStatus(id, status, ok) {
    try { await api.patch('/api/refs/links/' + id, {status}); toast(ok); loadLib(); } catch (e) { toast(errMsg(e)); }
  }
  const topicField = (id, v) => `<label class="lb-field"><span>CHUYÊN ĐỀ</span><input id="${id}" list="rf-tl" maxlength="80" value="${esc(v || '')}" placeholder="Ví dụ: Hệ phương trình"><datalist id="rf-tl">${S.topics.map(t => `<option value="${esc(t)}">`).join('')}</datalist></label>`;
  function editDialog(id) {
    const x = S.links.find(l => l.id === id); if (!x) return;
    const m = modal(`<h2>Sửa link tham khảo</h2>
      <label class="lb-field"><span>TIÊU ĐỀ</span><input id="rf-et" maxlength="300" value="${esc(x.title)}"></label>
      <div class="rf-2"><label class="lb-field"><span>MÔN</span><select id="rf-es">${opts(SUBJECTS, x.subject, '—')}</select></label>
      <label class="lb-field"><span>KHỐI</span><select id="rf-eg">${opts(GRADES, x.grade, '—')}</select></label></div>
      ${topicField('rf-ep', x.topic)}
      <label class="lb-field"><span>GHI CHÚ</span><textarea id="rf-en" maxlength="500">${esc(x.note)}</textarea></label>
      <div class="lb-row"><button class="btn btn-blue" id="rf-ok">Lưu</button></div>`);
    const g = s => m.b.querySelector(s).value.trim();
    m.b.querySelector('#rf-ok').onclick = async () => {
      try { await api.patch('/api/refs/links/' + id, {title: g('#rf-et'), subject: g('#rf-es'), grade: g('#rf-eg'), topic: g('#rf-ep'), note: g('#rf-en')}); m.close(); toast('Đã lưu'); loadLib(); }
      catch (e) { toast(errMsg(e)); }
    };
  }
  function addDialog() {
    const m = modal(`<h2>${T ? '＋ Gắn link tham khảo' : '＋ Đề xuất link cho thầy cô'}</h2>
      <label class="lb-field"><span>LINK (https://…)</span><input id="rf-au" type="url" placeholder="https://www.tiktok.com/@…/video/…"></label>
      <label class="lb-field"><span>TIÊU ĐỀ</span><input id="rf-at" maxlength="300" placeholder="Ví dụ: Giải nhanh hệ phương trình bằng máy tính"></label>
      <div class="rf-2"><label class="lb-field"><span>MÔN</span><select id="rf-as">${opts(SUBJECTS, store.get('subj') || 'Toán')}</select></label>
      <label class="lb-field"><span>KHỐI</span><select id="rf-ag">${opts(GRADES, store.get('grade') || '', 'Khác')}</select></label></div>
      ${T ? topicField('rf-ap', '') : ''}
      <label class="lb-field"><span>GHI CHÚ</span><textarea id="rf-an" maxlength="500" placeholder="${T ? 'Vì sao link này hữu ích?' : 'Nhắn thầy cô vì sao link này hay'}"></textarea></label>
      <div class="lb-row"><button class="btn btn-blue" id="rf-ok">${T ? 'Gắn link' : 'Gửi đề xuất'}</button></div>`);
    const g = s => m.b.querySelector(s).value.trim();
    m.b.querySelector('#rf-ok').onclick = async ev => {
      const url = safeUrl(g('#rf-au'));
      if (!url) return toast('Hãy dán link bắt đầu bằng http:// hoặc https://');
      ev.target.disabled = true;
      store.set('subj', g('#rf-as')); store.set('grade', g('#rf-ag'));
      const body = {url, title: g('#rf-at'), subject: g('#rf-as'), grade: g('#rf-ag'), note: g('#rf-an')};
      if (T) body.topic = g('#rf-ap');
      try { await api.post('/api/refs/links', body); m.close(); toast(T ? 'Đã gắn link' : 'Đã gửi đề xuất cho thầy cô'); loadLib(); }
      catch (e) { ev.target.disabled = false; toast(errMsg(e)); }
    };
  }
}

window.LBRefs = {draw};
})();
