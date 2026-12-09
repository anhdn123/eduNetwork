/* feed.js — bảng tin dùng dữ liệu thật từ máy chủ: đăng bài (kèm file), thích, bình luận, lưu, theo dõi. */
(() => {
'use strict';
const {$, $$, esc, toast, modal, api} = LB;

const timeAgo = ts => { const m = Math.max(0, Math.round((Date.now() / 1000 - ts) / 60)); return m < 1 ? 'Vừa xong' : m < 60 ? m + ' phút trước' : m < 1440 ? Math.round(m / 60) + ' giờ trước' : Math.round(m / 1440) + ' ngày trước'; };
const AV = {admin: 'teacher-av', teacher: 'teacher-av', student: 'student-av', parent: 'parent-av'};
const fsize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const isImg = n => /\.(png|jpe?g|gif|webp)$/i.test(n);

/* Chọn nơi chia sẻ cho bài RIÊNG TƯ: cả lớp (tick lớp) hoặc từng người (học sinh, phụ huynh, giáo viên). get() → {share_classes, share_users} */
async function sharePicker(host, init) {
  init = init || {classes: [], users: []};
  let T;
  try { T = await api.get('/api/share-targets'); } catch (e) { host.innerHTML = `<div class="lb-note">${esc(e.message)}</div>`; return {get: () => ({share_classes: [], share_users: []}), count: () => 0}; }
  const selC = new Set(init.classes.map(x => x.id)), selU = new Set(init.users.map(x => x.id));
  const people = [...T.students.map(x => ({id: x.id, name: x.name, tag: 'Học sinh · ' + x.class_name})), ...T.parents.map(x => ({id: x.id, name: x.name, tag: 'Phụ huynh'})), ...T.teachers.map(x => ({id: x.id, name: x.name, tag: 'Giáo viên'}))];
  const known = new Set(people.map(x => x.id)); init.users.forEach(x => { if (!known.has(x.id)) people.unshift({id: x.id, name: x.name, tag: LB.ROLE_VN[x.role] || ''}); });
  host.innerHTML = `<div class="sp"><div class="sp-t">Chia sẻ cho cả lớp</div><div class="sp-classes">${T.classes.map(k => `<label class="sp-chip"><input type="checkbox" data-c="${k.id}" ${selC.has(k.id) ? 'checked' : ''}> ${esc(k.name)} <small>${k.students} HS</small></label>`).join('') || '<small>Bạn chưa có lớp nào</small>'}</div>
    <div class="sp-t">Chia sẻ cho người cụ thể</div><input class="sp-q" placeholder="Tìm học sinh, phụ huynh, giáo viên..." autocomplete="off"><div class="sp-list"></div><div class="sp-sum"></div></div>`;
  const list = $('.sp-list', host), sum = $('.sp-sum', host);
  const draw = () => {
    const q = $('.sp-q', host).value.trim().toLowerCase();
    const rows = people.filter(x => !q || x.name.toLowerCase().includes(q));
    list.innerHTML = rows.slice(0, 300).map(x => `<label class="sp-row"><input type="checkbox" data-u="${x.id}" ${selU.has(x.id) ? 'checked' : ''}> <span>${esc(x.name)}</span><small>${esc(x.tag)}</small></label>`).join('') || '<small>Không có kết quả</small>';
    sum.textContent = `Đã chọn ${selC.size} lớp · ${selU.size} người`;
  };
  host.addEventListener('change', e => { const t = e.target; if (t.dataset.c) { t.checked ? selC.add(+t.dataset.c) : selC.delete(+t.dataset.c); } else if (t.dataset.u) { t.checked ? selU.add(+t.dataset.u) : selU.delete(+t.dataset.u); } sum.textContent = `Đã chọn ${selC.size} lớp · ${selU.size} người`; });
  $('.sp-q', host).oninput = draw; draw();
  return {get: () => ({share_classes: [...selC], share_users: [...selU]}), count: () => selC.size + selU.size};
}
const VIS_ICON = {'Công khai': '🌐', 'Người theo dõi': '👥', 'Riêng tư': '🔒'};
function visBadge(p) {
  const sh = p.shares, who = sh ? [...sh.classes.map(k => 'Lớp ' + k.name), ...sh.users.map(u => u.name)] : [];
  return `<span class="vis-badge ${p.visibility === 'Riêng tư' ? 'is-private' : ''}" title="${esc(p.visibility === 'Riêng tư' && who.length ? 'Chia sẻ cho: ' + who.join(', ') : p.visibility)}">${VIS_ICON[p.visibility] || ''} ${esc(p.visibility)}${who.length ? ` · ${esc(who.slice(0, 2).join(', '))}${who.length > 2 ? ' +' + (who.length - 2) : ''}` : ''}</span>`;
}
/* Hộp “Quyền xem” của một bài (tác giả / quản trị): công khai hay riêng tư + chia sẻ cho ai */
function visibilityDialog(p, done) {
  const m = modal(`<h2>Quyền xem bài đăng</h2>
    <label class="vis-opt"><input type="radio" name="vv" value="Công khai" ${p.visibility !== 'Riêng tư' ? 'checked' : ''}> <span><b>🌐 Công khai (publish)</b><small>Mọi người dùng hệ thống đều xem được trên bảng tin.</small></span></label>
    <label class="vis-opt"><input type="radio" name="vv" value="Riêng tư" ${p.visibility === 'Riêng tư' ? 'checked' : ''}> <span><b>🔒 Riêng tư</b><small>Chỉ những lớp / người bạn chọn bên dưới (và quản trị) xem được.</small></span></label>
    <div id="vv-share" ${p.visibility === 'Riêng tư' ? '' : 'hidden'}></div>
    <div class="lb-row" style="margin-top:12px"><button class="btn btn-blue" id="vv-ok">Lưu</button><button class="btn btn-outline" id="vv-x">Hủy</button></div>`, true);
  let picker = null;
  const ensure = async () => { if (!picker) picker = await sharePicker($('#vv-share', m.b), p.shares || {classes: [], users: []}); };
  const sync = async () => { const priv = $('input[name=vv]:checked', m.b).value === 'Riêng tư'; $('#vv-share', m.b).hidden = !priv; if (priv) await ensure(); };
  $$('input[name=vv]', m.b).forEach(r => r.onchange = sync); sync();
  $('#vv-x', m.b).onclick = m.close;
  $('#vv-ok', m.b).onclick = async () => {
    const vis = $('input[name=vv]:checked', m.b).value;
    try { await api.patch('/api/posts/' + p.id, vis === 'Riêng tư' ? {visibility: vis, ...picker.get()} : {visibility: vis}); m.close(); toast(vis === 'Riêng tư' ? 'Đã chuyển sang riêng tư' : 'Đã công khai bài đăng'); done(); } catch (e) { toast(e.message); }
  };
}

const URL_RE = /https?:\/\/[^\s<>"']+/g;
// Chỉ nhận liên kết http(s); bỏ dấu câu dính ở cuối
function urlsOf(t) { return [...new Set((String(t).match(URL_RE) || []).map(u => u.replace(/[.,;:!?)\]]+$/, '')))].slice(0, 3); }
function linkify(t) {
  return esc(t).replace(/https?:\/\/[^\s<>"']+/g, m => { const u = m.replace(/(&amp;)/g, '&'), tail = (u.match(/[.,;:!?)\]]+$/) || [''])[0], core = tail ? m.slice(0, m.length - tail.length) : m; return `<a href="${core}" target="_blank" rel="noopener noreferrer">${core}</a>${tail}`; }).replace(/\n/g, '<br>');
}
function ytId(u) {
  try {
    const x = new URL(u), h = x.hostname.replace(/^www\.|^m\./, '');
    let id = '';
    if (h === 'youtu.be') id = x.pathname.slice(1).split('/')[0];
    else if (h === 'youtube.com' || h === 'youtube-nocookie.com') id = x.pathname === '/watch' ? x.searchParams.get('v') : (x.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]{11})/) || [])[1];
    return /^[\w-]{11}$/.test(id || '') ? id : '';
  } catch (e) { return ''; }
}
// Xem trước liên kết: YouTube hiện ảnh bìa, bấm vào mới tải video (không tải gì từ bên ngoài khi chưa bấm); liên kết khác hiện thẻ tên miền
function previews(t) {
  const seen = new Set();
  return urlsOf(t).map(u => {
    const id = ytId(u);
    if (id && seen.has(id)) return '';
    if (id) seen.add(id);
    if (id) return `<div class="yt-prev" data-yt="${id}" title="Bấm để xem video"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="Video YouTube" loading="lazy"><span class="yt-play">▶</span></div>`;
    let host = ''; try { host = new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
    return `<a class="link-prev" href="${esc(u)}" target="_blank" rel="noopener noreferrer"><span class="link-ico">🔗</span><span><b>${esc(host)}</b><small>${esc(u.length > 70 ? u.slice(0, 70) + '…' : u)}</small></span></a>`;
  }).join('');
}

// Chọn nhiều ảnh / tệp cho bài đăng: xem trước, bỏ từng tệp; ảnh lớn được thu nhỏ ngay trên trình duyệt (cạnh dài tối đa 1600px) cho nhẹ
const ACCEPT = '.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.png,.jpg,.jpeg,.gif,.webp,.mp4,.txt,.zip', MAX_FILES = 10, MAX_MB = 15;
const readB64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(blob); });
async function shrinkImage(f) {
  if (!/^image\/(png|jpeg|webp)$/.test(f.type) || f.size < 400 * 1024) return f;
  try {
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = URL.createObjectURL(f); });
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight)), cv = document.createElement('canvas');
    cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(img.src);
    const png = f.type === 'image/png' && f.size < 1.5 * 1048576;   // ảnh chụp màn hình / sơ đồ nhỏ giữ PNG cho nét
    const out = await new Promise(ok => cv.toBlob(ok, png ? 'image/png' : 'image/jpeg', 0.86));
    if (!out || out.size >= f.size) return f;
    return new File([out], png ? f.name : f.name.replace(/\.\w+$/, '') + '.jpg', {type: out.type});
  } catch (e) { return f; }
}
function filePicker(host, existing) {
  let keep = (existing || []).slice(), added = [];
  host.innerHTML = `<div class="pf-grid"></div><label class="pf-add">＋ Thêm ảnh / tệp<input type="file" multiple accept="${ACCEPT}" hidden></label><div class="pf-hint">Tối đa ${MAX_FILES} tệp · mỗi tệp ${MAX_MB} MB · ảnh hiện thành album; link YouTube trong nội dung vẫn hiện video cùng ảnh</div>`;
  const grid = $('.pf-grid', host), inp = $('input', host);
  const tile = (src, name, i, kind) => `<div class="pf-tile">${src ? `<img src="${src}" alt="">` : `<div class="pf-doc">${esc((name.split('.').pop() || 'FILE').toUpperCase().slice(0, 4))}</div>`}<span class="pf-name">${esc(name)}</span><button type="button" data-rm="${kind}:${i}" title="Bỏ tệp này">✕</button></div>`;
  const draw = () => {
    grid.innerHTML = keep.map((f, i) => tile(isImg(f.name) ? '/api/files/' + f.id : '', f.name, i, 'k')).join('') + added.map((a, i) => tile(a.url, a.file.name, i, 'a')).join('');
    $$('[data-rm]', grid).forEach(b => b.onclick = () => { const [k, i] = b.dataset.rm.split(':'); if (k === 'k') keep.splice(+i, 1); else { const x = added.splice(+i, 1)[0]; if (x.url) URL.revokeObjectURL(x.url); } draw(); });
  };
  inp.onchange = async () => {
    const fs = [...inp.files]; inp.value = '';
    for (const f0 of fs) {
      if (keep.length + added.length >= MAX_FILES) { toast(`Mỗi bài tối đa ${MAX_FILES} tệp`); break; }
      const f = isImg(f0.name) ? await shrinkImage(f0) : f0;
      if (f.size > MAX_MB * 1048576) { toast(`“${f0.name}” lớn hơn ${MAX_MB} MB`); continue; }
      added.push({file: f, url: isImg(f.name) ? URL.createObjectURL(f) : ''});
    }
    draw();
  };
  draw();
  return {
    count: () => keep.length + added.length,
    async get() { return {keep_files: keep.map(f => f.id), files: await Promise.all(added.map(async a => ({name: a.file.name, data: await readB64(a.file)})))}; },
  };
}

// Ảnh của bài hiện thành album (1 ảnh to, nhiều ảnh xếp lưới, quá 4 ảnh hiện “+n”); tệp khác hiện thành thẻ tải về
function filesHtml(p) {
  const fs = p.files || (p.file ? [p.file] : []), imgs = fs.filter(f => isImg(f.name)), docs = fs.filter(f => !isImg(f.name));
  const shown = imgs.slice(0, 4), more = imgs.length - shown.length;
  const album = imgs.length ? `<div class="post-album n${Math.min(imgs.length, 4)}">${shown.map((f, i) => `<a href="/api/files/${f.id}" target="_blank" class="pa-cell" data-gal="${p.id}:${i}"><img src="/api/files/${f.id}" alt="${esc(f.name)}" loading="lazy">${i === 3 && more > 0 ? `<span class="pa-more">+${more}</span>` : ''}</a>`).join('')}</div>` : '';
  return album + docs.map(f => `<a class="post-file" href="/api/files/${f.id}" target="_blank" rel="noopener"><div class="resource-icon">${esc((f.name.split('.').pop() || 'FILE').toUpperCase().slice(0, 4))}</div><div><b>${esc(f.name)}</b><div style="font-size:10px;color:#667085">${fsize(f.size)} · bấm để mở / tải về</div></div></a>`).join('');
}

// Xem ảnh của bài: phóng to, chuyển ảnh trước / sau
function gallery(p, start) {
  const imgs = (p.files || []).filter(f => isImg(f.name)); if (!imgs.length) return;
  let i = start;
  const m = modal(`<div class="pg-wrap"><img id="pg-img" alt=""><div class="lb-row" style="justify-content:space-between;margin-top:10px"><button class="btn btn-outline" id="pg-prev">‹ Trước</button><span id="pg-n" style="font-size:12px;color:#667085"></span><button class="btn btn-outline" id="pg-next">Sau ›</button></div></div>`);
  const show = () => { $('#pg-img', m.b).src = '/api/files/' + imgs[i].id; $('#pg-n', m.b).textContent = `${i + 1} / ${imgs.length}`; $('#pg-prev', m.b).disabled = i === 0; $('#pg-next', m.b).disabled = i === imgs.length - 1; };
  $('#pg-prev', m.b).onclick = () => { if (i > 0) { i--; show(); } };
  $('#pg-next', m.b).onclick = () => { if (i < imgs.length - 1) { i++; show(); } };
  show();
}

function editDialog(p, reload) {
  const m = modal(`<h2>Sửa bài đăng</h2>
    <label class="lb-field"><span>TIÊU ĐỀ (TUỲ CHỌN)</span><input id="pe-title" maxlength="120" value="${esc(p.title || '')}"></label>
    <label class="lb-field"><span>NỘI DUNG (dán link YouTube để hiện video)</span><textarea id="pe-text" rows="6" maxlength="5000">${esc(p.text)}</textarea></label>
    <label class="lb-field"><span>THẺ (CÁCH NHAU BẰNG DẤU PHẨY)</span><input id="pe-tags" value="${esc((p.tags || []).join(', '))}"></label>
    <div class="lb-field"><span>ẢNH / TỆP ĐÍNH KÈM</span><div id="pe-files"></div></div>
    <div class="lb-row" style="margin-top:12px"><button class="btn btn-blue" id="pe-ok">Lưu</button><button class="btn btn-outline" id="pe-x">Hủy</button></div>`);
  const pick = filePicker($('#pe-files', m.b), p.files || (p.file ? [p.file] : []));
  $('#pe-x', m.b).onclick = () => m.close();
  $('#pe-ok', m.b).onclick = async () => {
    const text = $('#pe-text', m.b).value.trim(); if (!text) return toast('Nội dung không được để trống');
    const btn = $('#pe-ok', m.b); btn.disabled = true;
    try {
      await api.patch('/api/posts/' + p.id, {title: $('#pe-title', m.b).value.trim(), text, tags: $('#pe-tags', m.b).value.split(',').map(s => s.trim()).filter(Boolean), ...(await pick.get())});
      m.close(); toast('Đã cập nhật bài đăng'); reload();
    } catch (e) { btn.disabled = false; toast(e.message); }
  };
}

function card(p, me) {
  const mine = p.author.id === me.id, a = p.author;
  const file = filesHtml(p);
  return `<article class="feed-post card" data-id="${p.id}" id="post-${p.id}">
    <div class="post-head"><div class="mini-avatar ${AV[a.role] || ''}">${esc(LB.initials(a.name))}</div>
      <div class="post-author"><b><a href="teachers.html?id=${a.id}" style="color:inherit;text-decoration:none">${esc(a.name)}</a> · ${LB.ROLE_VN[a.role] || ''}</b><span>${timeAgo(p.created_at)} · ${esc(p.kind)} · ${visBadge(p)}</span></div>
      ${p.can_edit ? '<button class="small-action" data-a="edit" title="Sửa nội dung bài đăng" style="margin-left:auto">✎ Sửa</button>' : ''}
      ${p.can_edit && me.role !== 'student' && me.role !== 'parent' ? '<button class="small-action" data-a="vis" title="Chọn công khai hay riêng tư, chia sẻ cho lớp / người cụ thể" style="margin-left:6px">🔒 Quyền xem</button>' : ''}
      ${!mine ? `<button class="small-action" data-a="follow" style="margin-left:auto">${p.followed ? '✓ Đang theo dõi' : '+ Theo dõi'}</button>` : ''}
      ${mine || me.role === 'admin' ? `<button class="post-more" data-a="del" title="Xóa bài đăng" style="margin-left:6px">🗑</button>` : ''}</div>
    ${p.title ? `<p class="post-text"><b>${esc(p.title)}</b></p>` : ''}
    <p class="post-text">${linkify(p.text)}</p>${previews(p.text)}
    ${p.tags.length ? `<div class="post-tags">${p.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>` : ''}${file}
    <div class="post-stats"><span data-s="likes">♥ ${p.likes}</span><span data-s="cm">${p.comments} bình luận</span></div>
    <div class="post-actions"><button data-a="like" class="${p.liked ? 'lb-on' : ''}">${p.liked ? '♥ Đã thích' : '♡ Thích'}</button><button data-a="comment">◌ Bình luận</button><button data-a="share">↗ Chia sẻ</button><button data-a="save" class="${p.saved ? 'lb-on' : ''}">${p.saved ? '▣ Đã lưu' : '▢ Lưu'}</button></div>
    <div class="lb-comments" hidden></div></article>`;
}

async function commentsPanel(el, id) {
  const box = $('.lb-comments', el);
  const load = async () => {
    const list = (await api.get(`/api/posts/${id}/comments`)).comments;
    box.innerHTML = list.map(c => `<div class="c"><b>${esc(c.name)}</b>${esc(c.text)} <small>${timeAgo(c.at)}</small>${c.can_del ? ` <a href="#" data-cd="${c.id}" style="font-size:11px;color:#b91c1c;margin-left:6px">Xóa</a>` : ''}</div>`).join('') +
      '<form><input placeholder="Viết bình luận..." maxlength="600"><button class="btn btn-blue" style="margin:0;flex:0">Gửi</button></form>';
    $('[data-s=cm]', el).textContent = list.length + ' bình luận';
    $$('[data-cd]', box).forEach(a => a.onclick = async ev => { ev.preventDefault(); if (!confirm('Xóa bình luận này?')) return; try { await api.del('/api/comments/' + a.dataset.cd); await load(); } catch (er) { toast(er.message); } });
    $('form', box).onsubmit = async e => { e.preventDefault(); const v = $('input', box).value.trim(); if (!v) return; try { await api.post(`/api/posts/${id}/comments`, {text: v}); await load(); $('input', box).focus(); } catch (er) { toast(er.message); } };
  };
  box.hidden = !box.hidden;
  if (!box.hidden) await load();
}

function bind(host, me, reload) {
  host.onclick = async e => {
    const gal = e.target.closest('[data-gal]');
    if (gal) { e.preventDefault(); const [pid, gi] = gal.dataset.gal.split(':').map(Number), post = (host.__posts || []).find(x => x.id === pid); if (post) gallery(post, gi); return; }
    const yt = e.target.closest('[data-yt]');
    if (yt) { yt.outerHTML = `<div class="yt-prev yt-on"><iframe src="https://www.youtube-nocookie.com/embed/${yt.dataset.yt}?autoplay=1&rel=0" title="Video YouTube" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`; return; }
    const b = e.target.closest('[data-a]'); if (!b) return;
    const el = b.closest('.feed-post'), id = +el.dataset.id;
    try {
      if (b.dataset.a === 'like') { const r = await api.post(`/api/posts/${id}/like`); b.classList.toggle('lb-on', r.on); b.textContent = r.on ? '♥ Đã thích' : '♡ Thích'; $('[data-s=likes]', el).textContent = '♥ ' + r.count; }
      else if (b.dataset.a === 'save') { const r = await api.post(`/api/posts/${id}/save`); b.classList.toggle('lb-on', r.on); b.textContent = r.on ? '▣ Đã lưu' : '▢ Lưu'; toast(r.on ? 'Đã lưu bài viết' : 'Đã bỏ lưu'); }
      else if (b.dataset.a === 'comment') await commentsPanel(el, id);
      else if (b.dataset.a === 'share') { const url = location.origin + '/index.html#post-' + id; try { await navigator.clipboard.writeText(url); toast('Đã sao chép liên kết bài viết'); } catch (er) { prompt('Sao chép liên kết:', url); } }
      else if (b.dataset.a === 'follow') { const uid = +(el.querySelector('.post-author a').href.split('id=')[1]); const r = await api.post('/api/follow/' + uid); toast(r.on ? 'Đã theo dõi' : 'Đã bỏ theo dõi'); reload(); }
      else if (b.dataset.a === 'edit') { const post = (host.__posts || []).find(x => x.id === id); if (post) editDialog(post, reload); }
      else if (b.dataset.a === 'vis') { const post = (host.__posts || []).find(x => x.id === id); if (post) visibilityDialog(post, reload); }
      else if (b.dataset.a === 'del' && confirm('Xóa bài đăng này?')) { await api.del('/api/posts/' + id); el.remove(); toast('Đã xóa bài đăng'); }
    } catch (er) { toast(er.message); }
  };
}

function composer(me, done) {
  const kinds = me.role === 'student' || me.role === 'parent' ? ['Bài viết', 'Project học tập'] : ['Bài viết', 'Video bài giảng', 'Tài liệu', 'Project học tập'], teacher = me.role === 'teacher' || me.role === 'admin';
  const m = modal(`<h2>Tạo bài đăng</h2>
    <label class="lb-field"><span>LOẠI NỘI DUNG</span><select id="ck">${kinds.map(k => `<option>${k}</option>`).join('')}</select></label>
    <label class="lb-field"><span>TIÊU ĐỀ (TUỲ CHỌN)</span><input id="ct" maxlength="120"></label>
    <label class="lb-field"><span>NỘI DUNG</span><textarea id="cx" maxlength="5000" placeholder="Bạn muốn chia sẻ điều gì về giáo dục? Dán link YouTube để hiện video ngay trong bài."></textarea></label>
    <label class="lb-field"><span>THẺ (CÁCH NHAU BẰNG DẤU PHẨY)</span><input id="cg" placeholder="Toán 9, Worksheet"></label>
    <div class="lb-field"><span>ẢNH / TỆP ĐÍNH KÈM (chọn nhiều ảnh cùng lúc · PDF, Word, PowerPoint, Excel, video MP4)</span><div id="cf"></div></div>
    <label class="lb-field"><span>AI XEM ĐƯỢC</span><select id="cv"><option value="Công khai">🌐 Công khai (publish) — mọi người xem được</option>${teacher ? '<option value="Riêng tư">🔒 Riêng tư — chỉ lớp / người được chia sẻ</option>' : '<option value="Người theo dõi">👥 Người theo dõi</option>'}</select></label>
    <div id="cshare" hidden></div>
    <p class="lb-note">Không đăng thông tin cá nhân của học sinh (họ tên đầy đủ, điểm số, ảnh) lên bảng tin công khai. Bài cần giữ riêng cho lớp hoặc người cụ thể thì chọn “Riêng tư”.</p>
    <div class="lb-row"><button class="btn btn-blue" id="cs">Đăng</button></div>`);
  let picker = null;
  const files = filePicker($('#cf', m.b), []);
  $('#cv', m.b).onchange = async () => { const priv = $('#cv', m.b).value === 'Riêng tư'; $('#cshare', m.b).hidden = !priv; if (priv && !picker) picker = await sharePicker($('#cshare', m.b)); };
  $('#cs', m.b).onclick = async () => {
    const text = $('#cx', m.b).value.trim(); if (!text) return toast('Hãy nhập nội dung bài đăng');
    const priv = $('#cv', m.b).value === 'Riêng tư';
    if (priv && (!picker || !picker.count())) return toast('Bài riêng tư cần chọn ít nhất một lớp hoặc một người để chia sẻ');
    $('#cs', m.b).disabled = true;
    try {
      const up = (await files.get()).files;
      await api.post('/api/posts', {kind: $('#ck', m.b).value, title: $('#ct', m.b).value.trim(), text, files: up,
        tags: $('#cg', m.b).value.split(',').map(s => s.trim()).filter(Boolean).slice(0, 5), visibility: $('#cv', m.b).value, ...(priv ? picker.get() : {})});
      m.close(); toast('Đã đăng bài'); done();
    } catch (e) { $('#cs', m.b).disabled = false; toast(e.message); }
  };
}

/* mount(host, {mode, author, q}) → vẽ danh sách bài đăng vào host */
async function mount(host, params) {
  const me = LB.me;
  const load = async () => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
    let posts;
    try { posts = (await api.get('/api/posts?' + qs)).posts; } catch (e) { host.innerHTML = `<div class="card empty">${esc(e.message)}</div>`; return; }
    host.__posts = posts;
    host.innerHTML = posts.length ? posts.map(p => card(p, me)).join('') : `<div class="card empty feed-empty"><div class="feed-empty-ic">▤</div><h3>Chưa có bài đăng nào ở đây</h3><p>Hãy là người đầu tiên chia sẻ bài viết, video bài giảng hay tài liệu với cộng đồng giáo viên.</p><div class="lb-row" style="justify-content:center"><button class="btn btn-blue" data-empty="write">Viết bài đầu tiên</button><a class="btn btn-outline" href="teachers.html">Khám phá giáo viên</a></div></div>`;
    const w = $('[data-empty=write]', host); if (w) w.onclick = () => composer(me, load);
    if (location.hash.startsWith('#post-')) { const t = $(location.hash); if (t) t.scrollIntoView(); }
  };
  bind(host, me, load);
  await load();
  return load;
}
window.LBFeed = {mount, composer, card, sharePicker, visibilityDialog};
})();
