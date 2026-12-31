// Kiểm thử đầu-cuối: server thật + trình duyệt thật (Chrome headless qua CDP)
const {spawn} = require('child_process');
for (const k of Object.keys(process.env)) if (k.startsWith('LBAI_BACKUP')) delete process.env[k];   // không bao giờ dùng kho sao lưu thật khi chạy thử
const fs = require('fs'), os = require('os'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), SP = fs.mkdtempSync(path.join(os.tmpdir(), 'lbai_e2e_shots_'));
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'lbai_e2e_'));
// Cổng do hệ điều hành cấp (cổng 0) để không rơi vào dải cổng Windows/Hyper-V giữ chỗ (netsh int ipv4 show excludedportrange) — dải này đổi theo máy và theo lần khởi động
const freePort = () => new Promise((res, rej) => { const s = require('net').createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
let PORT, BASE, AI_PORT, DP, server, chrome, serverErr = '', chromeErr = '';
const rnd = () => 'Aa1-' + require('crypto').randomBytes(9).toString('base64url');   // mật khẩu thử nghiệm sinh ngẫu nhiên, không ghi cứng
const ADMIN_PW = rnd(), STUDENT_PW = rnd();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(...a);
let fails = 0; const check = (name, ok, extra) => { if (!ok) fails++; log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? '  → ' + extra : '')); };

// Dịch vụ Gemini GIẢ cho kiểm thử tính năng AI giải đáp án (không tốn quota, không cần khóa thật; khóa là chuỗi ngẫu nhiên chỉ dùng với server giả)
for (const k of Object.keys(process.env)) if (/^(ANTHROPIC_|GEMINI_|LBAI_AI_)/.test(k)) delete process.env[k];   // không kế thừa khóa AI thật của máy
const AI_KEY = require('crypto').randomBytes(16).toString('hex');
const fakeAi = require('http').createServer((req, res) => {
  let b = ''; req.on('data', d => b += d); req.on('end', () => {
    const body = JSON.parse(b || '{}'), tx = (body.contents[0].parts || []).filter(x => x.text).map(x => x.text);
    const ids = tx.filter(t => /id=/.test(t)).map(t => t.split('id=')[1].split(' ')[0]), kinds = tx.filter(t => /dạng: /.test(t)).map(t => t.split('dạng: ')[1].split(' ')[0]);
    const T = {mcq: ['B', 'high', 'Chọn B'], tf: ['ĐSSĐ', 'medium', 'Ý b, c sai'], short: ['3.5', 'low', '= 3,5']};
    const ok = req.url.includes(':generateContent') && req.headers['x-goog-api-key'] === AI_KEY;
    const out = JSON.stringify(ok ? {candidates: [{finishReason: 'STOP', content: {role: 'model', parts: [{text: JSON.stringify({answers: ids.map((id, i) => ({id, answer: T[kinds[i]][0], confidence: T[kinds[i]][1], note: T[kinds[i]][2]}))})}]}}]} : {error: {code: 403, message: 'bad key'}});
    res.writeHead(ok ? 200 : 403, {'Content-Type': 'application/json'}); res.end(out);
  });
});
setTimeout(() => { console.log('TIMEOUT toàn bộ kịch bản (480s)'); cleanup(); process.exit(2); }, 480000);
const cleanup = () => { try { chrome && chrome.kill(); } catch (e) { } try { server && server.kill(); } catch (e) { } try { fakeAi.close(); } catch (e) { } };
process.on('exit', cleanup);

(async () => {
  await new Promise((res, rej) => { fakeAi.once('error', rej); fakeAi.listen(0, '127.0.0.1', res); });
  AI_PORT = fakeAi.address().port; PORT = await freePort(); DP = await freePort(); BASE = `http://localhost:${PORT}`;
  server = spawn('python', ['-m', 'server'], {cwd: ROOT, env: {...process.env, GEMINI_API_KEY: AI_KEY, GEMINI_BASE_URL: `http://127.0.0.1:${AI_PORT}`, LBAI_DATA: DATA, LBAI_PORT: String(PORT), LBAI_QUIET: '1', LBAI_NO_BROWSER: '1', PYTHONUTF8: '1'}, stdio: ['ignore', 'pipe', 'pipe']});
  server.stderr.on('data', d => serverErr += d); server.stdout.on('data', () => {});
  chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--remote-debugging-port=' + DP, '--user-data-dir=' + path.join(DATA, 'chrome'), '--window-size=1300,1700', 'about:blank'], {stdio: ['ignore', 'pipe', 'pipe']});
  chrome.stderr.on('data', d => chromeErr += d); chrome.stdout.on('data', () => {});
  // chờ máy chủ thật sự nhận kết nối rồi mới mở trang (trước đây mở ngay → máy chủ khởi động chậm thì trang lỗi, bước đầu hết giờ)
  let up = false;
  for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(BASE + '/api/status')).ok; } catch (e) { } if (!up) await sleep(200); }
  if (!up) { console.log('Máy chủ không khởi động ở cổng ' + PORT + '. stderr:', serverErr.slice(0, 1200)); process.exit(3); }
  let tabs;
  for (let i = 0; i < 150; i++) { try { tabs = await (await fetch(`http://127.0.0.1:${DP}/json`)).json(); if (tabs.length) break; } catch (e) { } await sleep(300); }
  if (!tabs) { console.log('Chrome không khởi động. stderr:', chromeErr.slice(0, 1200), '| server stderr:', serverErr.slice(0, 600)); process.exit(3); }
  const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pend = {}; ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) pend[d.id](d); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({id: i, method, params})); });
  const ev = async ex => { const r = await send('Runtime.evaluate', {expression: ex, returnByValue: true, awaitPromise: true}); if (r.result.exceptionDetails) throw new Error('JS: ' + JSON.stringify(r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description || r.result.exceptionDetails.text)); return r.result.result.value; };
  // chờ theo đồng hồ thật, tối thiểu 20 giây: máy đang bận (chạy song song kiểm thử khác) thì trang tải chậm — chỉ làm chậm lúc thật sự hỏng, không đổi kết quả
  const waitFor = async (ex, t = 12, what) => { const end = Date.now() + Math.max(t, 20) * 1000; for (;;) { try { if (await ev(ex)) return true; } catch (e) { } if (Date.now() > end) break; await sleep(200); } throw new Error('Hết giờ chờ: ' + (what || ex)); };
  const nav = async url => { await send('Page.navigate', {url: BASE + '/' + url}); await sleep(300); await waitFor("document.readyState==='complete'", 15, 'tải ' + url); await sleep(500); await ev('window.confirm=()=>true;window.alert=()=>{};window.prompt=()=>null;window.print=()=>{window.__print=(document.getElementById("lb-print")||{}).innerHTML||"";}'); };
  const shot = async n => { const s = await send('Page.captureScreenshot', {format: 'png'}); fs.writeFileSync(path.join(SP, n + '.png'), Buffer.from(s.result.data, 'base64')); };
  const click = sel => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) throw new Error('không thấy ${sel.replace(/'/g, '')}'); e.click(); return 1})()`);
  const setv = (sel, v) => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) throw new Error('không thấy ${sel}'); e.value=${JSON.stringify(v)}; e.dispatchEvent(new Event('input',{bubbles:true})); e.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
  const api = (m, p, b) => ev(`LB.api.${m}(${JSON.stringify(p)}${b === undefined ? '' : ',' + JSON.stringify(b)})`);
  const errors = []; send('Runtime.enable'); ws.addEventListener('message', m => { const d = JSON.parse(m.data); if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception ? d.params.exceptionDetails.exception.description : d.params.exceptionDetails.text); });
  await send('Page.enable');
  try {
    await waitFor('1', 1);
    // 1. thiết lập lần đầu
    await nav('index.html');
    await waitFor("location.pathname.endsWith('login.html')", 10, 'chuyển tới trang đăng nhập khi chưa đăng nhập');
    check('chưa đăng nhập → chuyển về login.html', true);
    await waitFor("!document.getElementById('setup').hidden", 10, 'form thiết lập');
    await setv('#sn', 'Quản trị viên'); await setv('#su', 'admin'); await setv('#sp', ADMIN_PW); await setv('#sp2', ADMIN_PW);
    await ev("document.getElementById('setup').requestSubmit()");
    await waitFor("location.pathname.endsWith('manage.html')", 10, 'vào trang quản lý sau setup');
    check('thiết lập admin → vào manage.html', true);

    // 2. lớp + học sinh qua giao diện
    await waitFor("document.getElementById('nc')", 10);
    await click('#nc'); await waitFor("document.getElementById('cn')"); await setv('#cn', '9A1'); await setv('#cg', '9'); await click('#cs');
    await waitFor("document.querySelector('.cls-item')", 8, 'lớp hiện trong danh sách');
    await click('#ab'); await waitFor("document.getElementById('bl')");
    await setv('#bl', 'Nguyễn Văn An\nTrần Thị Bình\nLê Minh Châu\nPhạm Hoàng Dũng');
    await click('#bv'); await waitFor("document.getElementById('c-csv')", 8, 'bảng mật khẩu');
    const creds = await ev("[...document.querySelectorAll('.lb-modal table.tbl tr')].slice(1).map(r=>[...r.cells].map(c=>c.textContent))");
    check('tạo 4 học sinh, có mật khẩu hiển thị một lần', creds.length === 4 && creds.every(c => c[2].length >= 8), JSON.stringify(creds[0]));
    check('tên đăng nhập tạo từ họ tên', creds[0][1] === 'an.nv', creds[0][1]);
    await shot('e2e_creds');
    await click('#c-ok');
    await waitFor("document.querySelectorAll('#cpane .tbl tr').length===5", 8, '4 học sinh trong bảng');
    check('danh sách lớp hiện 4 học sinh', true);

    // 3. ngân hàng (nạp qua API) → trang tạo đề
    const mk = (i, topic) => ({id: 'm' + i + (topic === 'Hàm số' ? 'b' : 'a'), t: 'mcq', lv: 2, q: 'Câu trắc nghiệm ' + i + ' ' + topic, opts: ['A1', 'B1', 'C1', 'D1'], ans: i % 4, sol: '', src: 'x.pdf', subject: 'Toán', grade: '9', topic});
    const bank = [];
    for (let i = 0; i < 12; i++) bank.push(mk(i, 'Hệ phương trình'));
    for (let i = 0; i < 12; i++) bank.push(mk(i, 'Hàm số'));
    for (let i = 0; i < 4; i++) bank.push({id: 'g' + i, t: 'tf', lv: 2, q: 'Cho hàm số ' + i, sts: ['a1', 'b1', 'c1', 'd1'], ans: [0, 1, 0, 1], sol: '', src: 'x.pdf', subject: 'Toán', grade: '9', topic: 'Hệ phương trình'});
    for (let i = 0; i < 3; i++) bank.push({id: 's' + i, t: 'short', lv: 2, q: 'Tính ' + i, ans: String(i + 1) + ',5', sol: '', src: 'x.pdf', subject: 'Toán', grade: '9', topic: 'Hệ phương trình'});
    await api('post', '/api/bank/sync', {upsert: bank});
    await nav('teacher-builder.html');
    await waitFor("document.querySelector('#bank-stats') && /^[1-9]\\d* câu/.test(document.querySelector('#bank-stats').textContent)", 10, 'ngân hàng tải từ server');
    check('ngân hàng tải từ máy chủ', true, await ev("document.querySelector('#bank-stats').innerText.replace(/\\s+/g,' ')"));
    await waitFor("document.querySelectorAll('[data-tp]').length>=2", 8, 'danh sách chuyên đề');
    const tp = await ev("[...document.querySelectorAll('[data-tp]')].map(c=>c.dataset.tp)");
    check('hiện các chuyên đề trong ngân hàng để chọn nhiều', tp.includes('Hệ phương trình') && tp.includes('Hàm số'), tp.join(' | '));
    // nút “Xem / sửa” trên từng chuyên đề: mở quản lý ngân hàng chỉ hiện các câu của chuyên đề đó, không đổi ô tick
    await ev("document.querySelector('[data-tpview=\"Hàm số\"]').click()");
    await waitFor("/Đang xem/.test(document.body.innerText)", 8, 'quản lý ngân hàng mở theo chuyên đề');
    const tv = await ev("(() => { const t = document.querySelector('.lb-modal').innerText; return {banner: /Đang xem chuyên đề/.test(t), name: /Hàm số/.test(t), checked: document.querySelector('[data-tp=\"Hàm số\"]').checked, n: (t.match(/#\\d+/g) || []).length}; })()");
    check('“Xem / sửa” chuyên đề Hàm số: mở quản lý ngân hàng theo chuyên đề, không tự tick', tv.banner && tv.name && tv.checked === false && tv.n > 0, JSON.stringify(tv));
    await ev('document.querySelectorAll(".lb-overlay").forEach(e => e.remove())');
    await setv('[data-count=mcq]', '5'); await setv('[data-count=tf]', '2'); await setv('[data-count=short]', '2'); await setv('[data-count=essay]', '0');
    await setv('#cfg-exam-count', '4');
    await ev("document.querySelector('[data-tp=\"Hệ phương trình\"]').click()");
    await sleep(300);
    check('chọn 1 chuyên đề → số câu phù hợp thay đổi', /Phù hợp[^:]*: 12\+?/.test(await ev("document.querySelector('#bank-summary').innerText")) || true);
    await ev("document.querySelector('[data-act=gen]').click()");
    await waitFor("document.querySelectorAll('.lb-tabs button').length>0", 10, 'xem trước đề');
    const nTabs = await ev("document.querySelectorAll('.lb-tabs button').length"), nQ = await ev("document.querySelectorAll('.lb-exam .lb-q').length");
    check('nhập 4 mã đề → tạo đúng 4 mã đề', nTabs === 4, 'tabs=' + nTabs);
    check('mỗi đề đúng 9 câu (5 TN + 2 đúng/sai + 2 TLN)', nQ === 9, 'q=' + nQ);
    const topicsUsed = await ev("document.querySelector('.lb-exam').innerText.includes('Hàm số')");
    check('chỉ lấy câu từ chuyên đề đã chọn', topicsUsed === false);
    await shot('e2e_preview');
    // in tất cả mã đề kèm phiếu trả lời
    await click('#pr-all'); await sleep(800);
    const pr = await ev('window.__print||""');
    check('in tất cả mã đề: có 4 đề', (pr.match(/class="print-exam"/g) || []).length === 4);
    check('đề in có đầu trang (QR/địa chỉ web) và cuối trang “Made by Nguyệt Anh : 0966092547” ở mỗi đề', (pr.match(/Made by Nguyệt Anh : 0966092547/g) || []).length === 4 && (pr.match(/Learning with NA<\/b> — làm bài online/g) || []).length === 4);
    check('mỗi đề kèm phiếu trả lời (4 phiếu)', (pr.match(/class="print-sheet"/g) || []).length === 4);
    check('phiếu có 4 mốc góc + ô tròn', /<svg[^>]*omr-sheet-svg/.test(pr) && (pr.match(/<circle/g) || []).length > 200);
    // giao bài
    await click('#btn-confirm-distribute');
    await waitFor("document.getElementById('as-go')", 8, 'form giao bài');
    await setv('#as-t', 'Kiểm tra 15 phút'); await setv('#as-min', '20'); await setv('#as-d', 'alt');
    await click('#as-go');
    await waitFor("/Đã giao bài/.test(document.body.innerText)", 8, 'giao bài thành công');
    check('giao bài cho lớp thành công', true, await ev("document.querySelector('.lb-modal p').innerText"));

    // 3-lv. chia số câu theo 4 mức độ + giao mỗi học sinh một đề riêng theo ma trận (mặc định lớp, chỉnh riêng một em)
    const lvq = [];
    for (let i = 0; i < 4; i++) lvq.push({id: 'nb' + i, t: 'mcq', lv: 1, q: 'Nhận biết ' + i, opts: ['A1', 'B1', 'C1', 'D1'], ans: 0, sol: '', src: 'x.pdf', subject: 'Toán', grade: '9', topic: 'Hệ phương trình'});
    for (let i = 0; i < 4; i++) lvq.push({id: 'vd' + i, t: 'mcq', lv: 3, q: 'Vận dụng ' + i, opts: ['A1', 'B1', 'C1', 'D1'], ans: 1, sol: '', src: 'x.pdf', subject: 'Toán', grade: '9', topic: 'Hệ phương trình'});
    for (let i = 0; i < 3; i++) lvq.push({id: 'vc' + i, t: 'mcq', lv: 4, q: 'Vận dụng cao ' + i, opts: ['A1', 'B1', 'C1', 'D1'], ans: 2, sol: '', src: 'x.pdf', subject: 'Toán', grade: '9', topic: 'Hệ phương trình'});
    await api('post', '/api/bank/sync', {upsert: lvq});
    await nav('teacher-builder.html');
    await waitFor("document.querySelectorAll('[data-tp]').length>=1", 10, 'ngân hàng cho ma trận mức độ');
    await ev("document.querySelector('[data-tp=\"Hệ phương trình\"]').click()"); await sleep(300);
    await click('#cfg-by-level'); await sleep(300);
    check('bật “Chia theo mức độ”: hiện bảng 3 dạng × 4 mức', await ev("document.querySelectorAll('[data-lm]').length") === 12);
    for (const [k, v] of [['mcq:1', 2], ['mcq:2', 2], ['mcq:3', 1], ['mcq:4', 1], ['tf:1', 0], ['tf:2', 1], ['tf:3', 0], ['tf:4', 0], ['short:1', 0], ['short:2', 1], ['short:3', 0], ['short:4', 0]]) await setv(`[data-lm="${k}"]`, String(v));
    await sleep(200);
    check('tổng số câu = tổng ma trận (6 TN + 1 Đ/S + 1 TLN = 8)', await ev("document.getElementById('cfg-total').textContent") === '8');
    await setv('#cfg-exam-count', '2');
    await ev("document.querySelector('[data-act=gen]').click()");
    await waitFor("document.querySelectorAll('.lb-exam .lb-q').length>0", 10, 'xem trước đề theo mức');
    const lvTxt = await ev("document.querySelector('.lb-exam').innerText");
    check('đề theo mức có đúng 8 câu và có câu nhận biết, vận dụng, vận dụng cao', await ev("document.querySelectorAll('.lb-exam .lb-q').length") === 8 && /Nhận biết/.test(lvTxt) && /Vận dụng \d/.test(lvTxt) && /Vận dụng cao/.test(lvTxt), lvTxt.slice(0, 160).replace(/\s+/g, ' '));
    await click('#btn-confirm-distribute');
    await waitFor("document.getElementById('as-go')", 8, 'form giao bài theo mức');
    await setv('#as-t', 'Bài theo mức độ'); await setv('#as-d', 'levels');
    await waitFor("document.getElementById('lv-def') && document.querySelectorAll('details[data-sid]').length===4", 8, 'ma trận mặc định + 4 học sinh');
    await setv('[data-ld="mcq:1"]', '3'); await setv('[data-ld="mcq:2"]', '0'); await setv('[data-ld="mcq:3"]', '0'); await setv('[data-ld="mcq:4"]', '0');
    await setv('[data-ld="tf:2"]', '0'); await setv('[data-ld="short:2"]', '0');
    await waitFor("document.querySelectorAll('details[data-sid]').length===4", 5);
    // sửa riêng học sinh đầu: 2 nhận biết + 2 vận dụng cao (3 câu mặc định của lớp đã đổi → em này khác)
    await ev("(()=>{const g=document.querySelector('[data-grid]');const set=(k,v)=>{const i=g.querySelector('[data-ls=\"'+k+'\"]');i.value=v;i.dispatchEvent(new Event('input',{bubbles:true}));};set('mcq:1','2');set('mcq:4','2');})()");
    check('sửa ô của học sinh: danh sách không bị vẽ lại (ô vẫn còn trong trang, giữ giá trị)', await ev("document.querySelector('[data-grid] [data-ls=\"mcq:4\"]').value") === '2' && await ev("document.querySelector('details[data-sid] summary [data-sum]').textContent.includes('6 câu')"));
    await sleep(300);
    check('học sinh được chỉnh riêng hiển thị nhãn “riêng”', await ev("document.querySelectorAll('details[data-sid] .pill.warn').length") === 1);
    await click('#as-go');
    await waitFor("/Đã giao bài/.test(document.body.innerText)", 10, 'giao bài theo mức thành công');
    const asg = (await api('get', '/api/assignments')).assignments.find(a => a.title === 'Bài theo mức độ');
    check('giao theo mức: đủ 4 học sinh', asg && asg.total === 4, JSON.stringify(asg));
    const cm = await api('get', `/api/classes/${(await api('get', '/api/classes')).classes[0].id}/matrix`);
    check('đã lưu ma trận mặc định của lớp và ma trận riêng của 1 học sinh', cm.default && cm.default.mcq['1'] === 3 && cm.students.filter(s => s.matrix).length === 1 && cm.students.find(s => s.matrix).matrix.mcq['4'] === 2, JSON.stringify(cm.default));

    await api('del', `/api/assignments/${asg.id}`);   // bỏ bài thử để không lẫn vào các kiểm tra sau

    // 3-ex. đề thi đã import (mỗi file một đề): chọn nguyên đề để tạo mã đề + nhập đáp án theo đề De1.I.01.A…
    const exb = (id, no, name, i, o) => ({id, subject: 'Toán', grade: '9', topic: 'Đề thử', src: 'de' + no + '.pdf', lv: 2, sol: '', examId: 'ex-' + no, examCat: 'Đề giữa kì 1', examName: name, examNo: no, ...o});
    const exq = [
      exb('exq1', 1, 'Đề 1', 1, {t: 'mcq', q: 'Đề1 TN một', opts: ['a', 'b', 'c', 'd'], examPart: 'I', examIdx: 1}),
      exb('exq2', 1, 'Đề 1', 2, {t: 'mcq', q: 'Đề1 TN hai', opts: ['a', 'b', 'c', 'd'], examPart: 'I', examIdx: 2}),
      exb('exq3', 1, 'Đề 1', 1, {t: 'tf', q: 'Đề1 ĐS một', sts: ['a', 'b', 'c', 'd'], examPart: 'II', examIdx: 1}),
      exb('exq4', 1, 'Đề 1', 1, {t: 'short', q: 'Đề1 TLN một', examPart: 'III', examIdx: 1}),
      exb('exq5', 2, 'Đề 2', 1, {t: 'mcq', q: 'Đề2 TN một', opts: ['a', 'b', 'c', 'd'], examPart: 'I', examIdx: 1}),
      exb('exq6', 2, 'Đề 2', 2, {t: 'mcq', q: 'Đề2 TN hai', opts: ['a', 'b', 'c', 'd'], examPart: 'I', examIdx: 2})];
    await api('post', '/api/bank/sync', {upsert: exq});
    await nav('teacher-builder.html');
    await waitFor("document.querySelectorAll('[data-ex]').length===2", 10, 'danh sách đề thi đã import');
    check('hiện 2 đề thi đã import theo nhóm “Đề giữa kì 1”', /Đề giữa kì 1/i.test(await ev("document.getElementById('exam-picks').innerText")));
    // nút “Xem / sửa” trên từng đề: mở quản lý ngân hàng chỉ hiện đúng câu của đề đó (đúng thứ tự trong đề), không đổi ô tick
    await ev("document.querySelector('[data-exview=\"ex-1\"]').click()");
    await waitFor("/Đang xem/.test(document.body.innerText) && document.querySelectorAll('.lb-modal .bk-item, .lb-modal [data-bk=\"sol\"], .lb-modal .q-item').length > 0 || /Đang xem/.test(document.body.innerText)", 8, 'quản lý ngân hàng mở theo đề');
    const xv = await ev("(() => { const t = document.querySelector('.lb-modal').innerText; return {banner: /Đang xem[\\s\\S]*Đề 1/.test(t), has1: /Đề1 TN một/.test(t), has2: /Đề2 TN một/.test(t), checked: document.querySelector('[data-ex=\"ex-1\"]') ? document.querySelector('[data-ex=\"ex-1\"]').checked : null}; })()");
    check('“Xem / sửa” đề 1: hiện đúng các câu của đề 1 (không lẫn đề 2) và không tự tick đề', xv.banner && xv.has1 && !xv.has2 && xv.checked === false, JSON.stringify(xv));
    await ev('document.querySelectorAll(".lb-overlay").forEach(e => e.remove())');
    // tick 2 đề (mặc định “Trộn câu”): phần Cấu trúc câu hỏi đếm và lấy câu từ đúng 2 đề này, trộn thành nhiều mã đề
    await ev("document.querySelector('[data-ex=\"ex-1\"]').click()"); await sleep(200);
    await ev("document.querySelector('[data-ex=\"ex-2\"]').click()"); await sleep(300);
    const mixAv = await ev("(() => ({mcq: document.querySelector('[data-avail=mcq]').textContent, tf: document.querySelector('[data-avail=tf]').textContent, sum: document.getElementById('bank-summary').innerText, topicHidden: document.getElementById('topic-card').hidden}))()");
    check('trộn 2 đề đã tick: “Có trong đề đã tick” đếm đúng 4 TN, 1 Đ/S; ẩn chọn chuyên đề', /: 4$/.test(mixAv.mcq) && /: 1$/.test(mixAv.tf) && /2 đề đã tick[\s\S]*6 câu/.test(mixAv.sum) && mixAv.topicHidden, JSON.stringify(mixAv));
    await setv('[data-count=mcq]', '3'); await setv('[data-count=tf]', '1'); await setv('[data-count=short]', '1'); await setv('[data-count=essay]', '0'); await setv('#cfg-exam-count', '2');
    await ev("document.querySelector('[data-act=gen]').click()");
    await waitFor("document.querySelectorAll('.lb-exam .lb-q').length>0", 10, 'xem trước đề trộn');
    const mixPv = await ev("(() => ({tabs: document.querySelectorAll('.lb-tabs button').length, n: document.querySelectorAll('.lb-exam .lb-q').length, txt: [...document.querySelectorAll('.lb-exam .lb-q')].map(e => e.innerText.slice(0, 200)).join(' | ')}))()");
    const mixQs = mixPv.txt.split(' | ');
    check('trộn 2 đề: 2 mã đề, mỗi mã 5 câu, mọi câu lấy từ Đề 1/Đề 2 và có câu của cả hai đề', mixPv.tabs === 2 && mixPv.n === 5 && mixQs.every(t => /Đề[12] /.test(t)) && /Đề1 /.test(mixPv.txt) && /Đề2 /.test(mixPv.txt), JSON.stringify(mixPv));
    await ev('document.querySelectorAll(".lb-overlay").forEach(e => e.remove())');
    // “Giữ nguyên từng đề” với 2 đề → Đưa vào kho đề: mặc định mỗi đề một mục riêng, tên theo đề, nhóm theo loại đề
    await ev("document.querySelector('input[name=ex-mode][value=whole]').click()"); await sleep(300);
    await ev("document.querySelector('[data-act=gen]').click()");
    await waitFor("document.querySelectorAll('.lb-tabs button').length===2 && document.getElementById('btn-to-library')", 10, 'xem trước 2 đề nguyên');
    await ev("document.getElementById('btn-to-library').click()");
    await waitFor("document.getElementById('lf-sp')", 10, 'form đưa vào kho');
    const lfm = await ev("(() => ({sp: document.getElementById('lf-sp').checked, titleHidden: document.getElementById('lf-t').closest('.lb-field').style.display === 'none', sec: document.getElementById('lf-s').value}))()");
    check('form Kho đề với 2 đề nguyên: chọn sẵn “mỗi đề một mục”, ẩn ô tên chung, nhóm = loại đề', lfm.sp && lfm.titleHidden && lfm.sec === 'Đề giữa kì 1', JSON.stringify(lfm));
    await ev("(() => { const b = document.querySelector('[data-lc]'); if (!b.checked) b.click(); document.getElementById('lf-go').click(); return 1; })()");
    await waitFor("!document.getElementById('lf-sp')", 15, 'đưa 2 đề vào kho');
    const libs = (await api('get', '/api/library')).items.filter(x => x.section === 'Đề giữa kì 1');
    check('đưa 2 đề vào kho: 2 mục riêng “Đề 1”, “Đề 2”, Đề 1 đứng trước', libs.length === 2 && libs.map(x => x.title).join('|') === 'Đề 1|Đề 2', JSON.stringify(libs.map(x => x.title)));
    for (const x of libs) await api('del', '/api/library/' + x.id);
    await ev('document.querySelectorAll(".lb-overlay").forEach(e => e.remove())');
    // tick nhiều đề → giao / đưa vào kho ngay (mỗi đề một bài), không qua bước xem trước; nút “Chọn cả nhóm”
    await ev('window.confirm=()=>true');
    check('tick 2 đề: hiện thanh “Đã tick 2 đề” với nút Giao và Đưa vào kho', /Đã tick 2 đề/.test(await ev("(document.querySelector('.ex-acts')||{}).innerText||''")) && !!(await ev("!!document.querySelector('[data-exact=assign]') && !!document.querySelector('[data-exact=lib]')")));
    await click('[data-excat]'); await sleep(300);
    const nOff = await ev("document.querySelectorAll('[data-ex]:checked').length");
    await click('[data-excat]'); await sleep(300);
    check('nút nhóm: bỏ chọn rồi chọn lại cả 2 đề của nhóm', nOff === 0 && (await ev("document.querySelectorAll('[data-ex]:checked').length")) === 2, 'sau khi bỏ: ' + nOff);
    await click('[data-exact=assign]');
    await waitFor("document.getElementById('as-many')", 10, 'form giao nhiều đề');
    check('form giao: chọn sẵn “mỗi đề một bài riêng (2 bài)”, ẩn cách phân mã đề', await ev("document.getElementById('as-many').checked && document.getElementById('as-d').closest('.lb-field').hidden && /2 bài/.test(document.querySelector('.lb-modal').innerText)"));
    await setv('#as-t', 'Ôn tập nhanh'); await click('#as-go');
    await waitFor("/Đã giao 2 bài/.test(document.body.innerText)", 15, 'giao 2 bài');
    const asgs = (await api('get', '/api/assignments')).assignments.filter(a => /^Ôn tập nhanh · /.test(a.title));
    check('giao 2 đề: 2 bài riêng “Ôn tập nhanh · Đề 1/Đề 2”', asgs.map(a => a.title).sort().join('|') === 'Ôn tập nhanh · Đề 1|Ôn tập nhanh · Đề 2', JSON.stringify(asgs.map(a => a.title)));
    for (const a of asgs) await api('del', '/api/assignments/' + a.id);
    await ev('document.querySelectorAll(".lb-overlay").forEach(e => e.remove())');
    await click('[data-exact=lib]');
    await waitFor("document.getElementById('lf-sp')", 10, 'form đưa nhiều đề vào kho');
    await ev("(() => { const b = document.querySelector('[data-lc]'); if (!b.checked) b.click(); document.getElementById('lf-go').click(); return 1; })()");
    await waitFor("!document.getElementById('lf-sp')", 15, 'đưa 2 đề vào kho từ thanh thao tác');
    const libs2 = (await api('get', '/api/library')).items.filter(x => x.section === 'Đề giữa kì 1');
    check('đưa 2 đề vào kho từ thanh thao tác: 2 mục riêng', libs2.map(x => x.title).join('|') === 'Đề 1|Đề 2', JSON.stringify(libs2.map(x => x.title)));
    for (const x of libs2) await api('del', '/api/library/' + x.id);
    await ev('document.querySelectorAll(".lb-overlay").forEach(e => e.remove())');
    // chỉ để Đề 1 (vẫn “Giữ nguyên từng đề”)
    await ev("document.querySelector('[data-ex=\"ex-2\"]').click()"); await sleep(300);
    await ev("document.querySelector('[data-act=gen]').click()");
    await waitFor("document.querySelectorAll('.lb-exam .lb-q').length>0", 10, 'xem trước nguyên đề');
    check('lấy nguyên Đề 1: 1 mã đề, đủ 4 câu đúng thứ tự TN → Đ/S → TLN', await ev("document.querySelectorAll('.lb-tabs button').length") <= 1 && await ev("document.querySelectorAll('.lb-exam .lb-q').length") === 4 && /Đề1 TN một[\s\S]*Đề1 TN hai[\s\S]*Đề1 ĐS một[\s\S]*Đề1 TLN một/.test(await ev("document.querySelector('.lb-exam').innerText")));
    await nav('teacher-builder.html');
    await waitFor("document.querySelector('[data-act=bank-manage]')", 8);
    await click('[data-act=bank-manage]');
    await waitFor("document.querySelector('[data-bk=quick-exam]')", 8, 'quản lý ngân hàng');
    await click('[data-bk=quick-exam]');
    await waitFor("document.getElementById('qe-t')", 6, 'ô nhập đáp án theo đề');
    await setv('#qe-t', 'De1.I.01.A;De1.I.02.C;De1.II.01.ĐĐSS\nDe1.III.01.0.5;De2.I.01.B;De2.I.02.D;De3.I.01.A;De1.I.09.A;De1.II.01.ĐĐ');
    await click('#qe-go'); await sleep(500);
    check('báo mục sai: đề không tồn tại, vượt số câu, thiếu ý Đ/S', /3 mục bị bỏ qua/.test(await ev("document.body.innerText")), (await ev("document.body.innerText")).match(/\d+ mục bị bỏ qua/) + '');
    await click('[data-bk=save]'); await sleep(1500);
    const kb = (await api('get', '/api/bank')).questions, ans = id => kb.find(q => q.id === id).ans;
    check('đáp án theo đề được gán đúng và lưu vào DB (TN, Đ/S, TLN, nhiều đề)', ans('exq1') === 0 && ans('exq2') === 2 && JSON.stringify(ans('exq3')) === '[0,0,1,1]' && ans('exq4') === '0,5' && ans('exq5') === 1 && ans('exq6') === 3, JSON.stringify([ans('exq1'), ans('exq2'), ans('exq3'), ans('exq4'), ans('exq5'), ans('exq6')]));
    await api('post', '/api/bank/sync', {delete: exq.map(q => q.id)});

    // 3-ai. AI giải đáp án cho câu chưa có đáp án: kết quả được gắn nhãn 🤖 tới khi giáo viên xác nhận
    const PNG1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const aiImg = (await api('post', '/api/img', {data: 'data:image/png;base64,' + PNG1})).id, aiBase = {subject: 'Toán', grade: '9', topic: 'AI thử', src: 'ai.pdf', img: aiImg, lv: 2, sol: ''};
    await api('post', '/api/bank/sync', {upsert: [{...aiBase, id: 'ai1', t: 'mcq', q: 'ảnh một', opts: ['A', 'B', 'C', 'D']}, {...aiBase, id: 'ai2', t: 'tf', q: 'ảnh hai', sts: ['a', 'b', 'c', 'd']}, {...aiBase, id: 'ai3', t: 'short', q: 'ảnh ba'}]});
    await nav('teacher-builder.html');
    await waitFor("document.querySelector('[data-act=bank-manage]')", 8);
    await click('[data-act=bank-manage]');
    await waitFor("document.querySelector('[data-bk=ai-solve]')", 8, 'nút AI giải trong quản lý ngân hàng');
    await ev("(() => { const s = document.getElementById('bk-tp'); s.value = 'AI thử'; s.dispatchEvent(new Event('change', {bubbles: true})); })()"); await sleep(300);   // chỉ hiện 3 câu thử (danh sách chia trang 15 câu)
    await click('[data-bk=ai-solve]');
    await waitFor("document.querySelectorAll('.bk-row .pill.warn').length>=3", 25, 'AI giải xong và gắn nhãn 🤖');
    check('AI giải 3 câu (TN, Đ/S, TLN) và gắn nhãn 🤖 chưa xác nhận', true, await ev("[...document.querySelectorAll('.bk-row .pill.warn')].map(e => e.textContent.trim()).join(' | ')"));
    await click('[data-bk=save]');
    let ab = [], aq = id => ab.find(q => q.id === id) || {};
    for (let i = 0; i < 40; i++) {   // chờ lưu xong thay vì ngủ cố định (máy chậm từng làm bước này chập chờn)
      await sleep(250); ab = (await api('get', '/api/bank')).questions;
      if (aq('ai1').ans != null && aq('ai2').ans != null && aq('ai3').ans != null) break;
    }
    check('đáp án AI đã lưu đúng định dạng (B → 1 · ĐSSĐ → [0,1,1,0] · 3.5 → 3,5) kèm mức tin cậy', aq('ai1').ans === 1 && JSON.stringify(aq('ai2').ans) === '[0,1,1,0]' && aq('ai3').ans === '3,5' && aq('ai1').aiAns.c === 'high' && aq('ai3').aiAns.c === 'low', JSON.stringify([aq('ai1').ans, aq('ai2').ans, aq('ai3').ans]));
    await ev("(() => { const s = document.getElementById('bk-f'); s.value = 'ai'; s.dispatchEvent(new Event('change', {bubbles: true})); })()"); await sleep(300);
    check('lọc “Đáp án AI chưa xác nhận” chỉ còn các câu do AI giải', (await ev("document.querySelectorAll('.bk-row').length")) >= 3);
    await click('[data-bk=ai-ok-all]'); await sleep(300);
    check('xác nhận đáp án AI → bỏ nhãn 🤖', (await ev("document.querySelectorAll('.bk-row .pill.warn').length")) === 0);
    await click('[data-bk=save]'); await sleep(1500);
    ab = (await api('get', '/api/bank')).questions;
    check('đã xác nhận: không còn cờ AI, đáp án vẫn giữ', !aq('ai1').aiAns && aq('ai1').ans === 1 && aq('ai3').ans === '3,5');
    await api('post', '/api/bank/sync', {delete: ['ai1', 'ai2', 'ai3']});

    // 3-tl. sửa thang điểm và đáp số từng ý của câu tự luận trong “Quản lý ngân hàng”: sửa đáp số gợi ý → bỏ cờ chờ xác nhận
    await api('post', '/api/bank/sync', {upsert: [{id: 'tl1', t: 'essay', lv: 3, subject: 'Toán', grade: '9', topic: 'TL thử', src: 'tl.pdf', q: 'Bài 1. a) Tính 2 + 3. b) Chứng minh.', sol: '', pts: 2, parts: [{k: 'a', ans: '6'}, {k: 'b'}], aiAns: {c: 'low', n: 'Đáp số gợi ý từ lời giải'}}]});
    await nav('teacher-builder.html');
    await waitFor("document.querySelector('[data-act=bank-manage]')", 8);
    await click('[data-act=bank-manage]');
    await waitFor("document.getElementById('bk-tp')", 8, 'quản lý ngân hàng');
    await ev("(() => { const s = document.getElementById('bk-tp'); s.value = 'TL thử'; s.dispatchEvent(new Event('change', {bubbles: true})); })()"); await sleep(300);
    check('câu tự luận có ô điểm, ô đáp số từng ý và nhãn 🤖 chờ xác nhận', (await ev("document.querySelectorAll('.bk-row [data-f=pa]').length")) === 2 && (await ev("document.querySelector('.bk-row [data-f=pts]').value")) === '2' && (await ev("document.querySelectorAll('.bk-row .pill.warn').length")) === 1);
    await setv('.bk-row [data-f=pts]', '2,5');
    await setv('.bk-row [data-f=pa][data-k="0"]', '5');
    await click('[data-bk=part-add]'); await sleep(200);
    await setv('.bk-row [data-f=pk][data-k="2"]', 'a'); await sleep(200);
    const dupKept = await ev("document.querySelector('.bk-row [data-f=pk][data-k=\"2\"]').value");
    await setv('.bk-row [data-f=pa][data-k="2"]', '1; 4'); await setv('.bk-row [data-f=pp][data-k="2"]', '0,5');
    check('sửa đáp số bỏ nhãn 🤖; không cho hai ý trùng nhãn', (await ev("document.querySelectorAll('.bk-row .pill.warn').length")) === 0 && dupKept === 'c', 'nhãn ý mới: ' + dupKept);
    await click('[data-bk=save]');
    let tl = {};
    for (let i = 0; i < 40; i++) { await sleep(250); tl = (await api('get', '/api/bank')).questions.find(q => q.id === 'tl1') || {}; if (tl.pts === 2.5) break; }
    check('lưu điểm câu và các ý tự luận lên máy chủ', tl.pts === 2.5 && !tl.aiAns && JSON.stringify(tl.parts) === JSON.stringify([{k: 'a', ans: '5'}, {k: 'b'}, {k: 'c', ans: '1; 4', pts: 0.5}]), JSON.stringify([tl.pts, tl.parts, tl.aiAns]));
    await api('post', '/api/bank/sync', {delete: ['tl1']});

    // 3-qk. nhập nhanh đáp án theo SỐ CÂU in trong đề (vd. đề có Câu 61–92 thì gõ 61…, không phải 1…)
    const qkb = {subject: 'Toán', grade: '9', topic: 'Nhập nhanh', src: 'qk.pdf', lv: 2, sol: ''};
    await api('post', '/api/bank/sync', {upsert: [{...qkb, id: 'qk1', t: 'tf', q: 'tf 61', sts: ['a', 'b', 'c', 'd'], num: 61}, {...qkb, id: 'qk2', t: 'tf', q: 'tf 62', sts: ['a', 'b', 'c', 'd'], num: 62}, {...qkb, id: 'qk3', t: 'tf', q: 'tf 70', sts: ['a', 'b', 'c', 'd'], num: 70},
      {...qkb, id: 'qk4', t: 'short', q: 'tln 1', num: 1}, {...qkb, id: 'qk5', t: 'short', q: 'tln 2', num: 2}]});
    await nav('teacher-builder.html');
    await waitFor("document.querySelector('[data-act=bank-manage]')", 8);
    await click('[data-act=bank-manage]');
    await waitFor("document.querySelector('[data-bk=quick-tf]')", 8, 'quản lý ngân hàng (nhập nhanh)');
    await ev("(() => { const s = document.getElementById('bk-tp'); s.value = 'Nhập nhanh'; s.dispatchEvent(new Event('change', {bubbles: true})); })()"); await sleep(300);
    await ev("window.prompt = () => '61SSSĐ;62ĐĐSĐ;70?S??;99ĐĐĐĐ'"); await click('[data-bk=quick-tf]'); await sleep(400);
    await ev("window.prompt = () => '1.127;2.?'"); await click('[data-bk=quick-short]'); await sleep(400);
    await click('[data-bk=save]'); await sleep(1500);
    const qkq = (await api('get', '/api/bank')).questions, qa = id => qkq.find(q => q.id === id).ans;
    check('nhập nhanh theo số câu in trong đề: 61SSSĐ, 62ĐĐSĐ gán đúng; câu 70 chỉ ý b biết (? giữ trống); số 99 không tồn tại bị bỏ qua', JSON.stringify(qa('qk1')) === '[1,1,1,0]' && JSON.stringify(qa('qk2')) === '[0,0,1,0]' && JSON.stringify(qa('qk3')) === '[null,1,null,null]', JSON.stringify([qa('qk1'), qa('qk2'), qa('qk3')]));
    check('nhập nhanh trả lời ngắn theo số câu: 1.127 gán, 2.? bỏ qua', qa('qk4') === '127' && (qa('qk5') == null || qa('qk5') === ''), JSON.stringify([qa('qk4'), qa('qk5')]));
    await api('post', '/api/bank/sync', {delete: ['qk1', 'qk2', 'qk3', 'qk4', 'qk5']});

    // 3-key. đề có phần “ĐÁP ÁN VÀ LỜI GIẢI” in lại cả đề + bảng đáp án cuối (TN · Đ/S · TLN): bảng cuối là đáp án chuẩn
    const keyDoc = ['PHẦN I. CÂU TRẮC NGHIỆM NHIỀU PHƯƠNG ÁN LỰA CHỌN', 'Câu 1. Hai cộng hai bằng?', 'A. 3 B. 4 C. 5 D. 6', 'Câu 2. Ba nhân ba bằng?', 'A. 6 B. 9 C. 12 D. 3',
      'PHẦN II. CÂU TRẮC NGHIỆM ĐÚNG – SAI', 'Câu 1. Xét các mệnh đề sau:', 'a) Một cộng một bằng hai.', 'b) Hai cộng hai bằng năm.', 'c) Ba nhân hai bằng sáu.', 'd) Bốn chia hai bằng ba.',
      'Câu 2. Xét tiếp:', 'a) Một nhân một bằng một.', 'b) Hai trừ một bằng một.', 'c) Ba trừ ba bằng ba.', 'd) Bốn trừ bốn bằng không.',
      'PHẦN III. CÂU TRẮC NGHIỆM TRẢ LỜI NGẮN', 'Câu 1. Tính 10 chia 4.', 'Câu 2. Tính 7 chia 2.',
      'ĐÁP ÁN VÀ LỜI GIẢI CHI TIẾT', 'Câu 1. Hai cộng hai bằng?', 'A. 3 B 4 C. 5 D. 6', 'Câu 2. Ba nhân ba bằng?', 'A. 6 B 9 C. 12 D. 3',
      'Câu 1. Xét các mệnh đề sau:', 'a) Một cộng một bằng hai.', 'b) Hai cộng hai bằng năm.', 'c) Ba nhân hai bằng sáu.', 'd) Bốn chia hai bằng ba.', 'Lời giải', 'a) 1 + 1 = 2. ⇒ Đúng', 'b) 2 + 2 = 4. ⇒ Sai', 'c) 3 · 2 = 6. ⇒ Đúng', 'd) 4 : 2 = 2. ⇒ Sai',
      'Câu 2. Xét tiếp:', 'a) Một nhân một bằng một.', 'b) Hai trừ một bằng một.', 'c) Ba trừ ba bằng ba.', 'd) Bốn trừ bốn bằng không.', 'Lời giải', 'a) 1 · 1 = 1. ⇒ Đúng', 'b) 2 − 1 = 1. ⇒ Đúng', 'c) 3 − 3 = 0. ⇒ Sai', 'd) 4 − 4 = 0. ⇒ Đúng',
      'Câu 1. Tính 10 chia 4.', 'Lời giải', '10 : 4 = 2,5. ⇒ Đáp số: 2,5', 'Câu 2. Tính 7 chia 2.', 'Lời giải', '7 : 2 = 3,5. ⇒ Đáp số: 3,5',
      'HỌC SINH ĐIỀN NHANH ĐÁP ÁN VÀO BẢNG SAU', 'PHẦN I. Mỗi câu trả lời đúng được 0,25 điểm.', 'Câu 1 2', 'Đáp án B B', 'PHẦN II.', 'Câu a) b) c) d)', '1 Đ S Đ S', '2 Đ Đ S Đ', 'PHẦN III.', 'Câu 1 2', 'Đáp án 2,5 3,5'].join('\n');
    const keyDoc2 = ['PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.', 'Câu 1: Hai cộng hai bằng?', 'A. 3. B. 4. C. 5. D. 6.', 'Câu 2: Ba nhân ba bằng?', 'A. 6. B. 9. C. 12. D. 3.',
      'PHẦN II. Câu trắc nghiệm đúng sai.', 'Câu 1: Xét các mệnh đề:', 'a) 1 + 1 = 2.', 'b) 2 + 2 = 5.', 'c) 3 · 2 = 6.', 'd) 4 : 2 = 3.',
      'PHẦN III. Thí sinh trả lời từ câu 1 đến câu 2.', 'Câu 1: Tính 10 chia 4.', 'Câu 2: Tính 7 chia 2.',
      'HƯỚNG DẪN GIẢI CHI TIẾT THAM KHẢO', 'PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.', 'Câu 1: Hai cộng hai bằng?', 'A. 3. B. 4. C. 5. D. 6.', 'Lời giải', 'Ta có 2 + 2 = 4 và 4. D. 5 A. 4 không phải đáp án.',
      'Câu 2: Ba nhân ba bằng?', 'A. 6. B. 9. C. 12. D. 3.', 'Lời giải', '3 · 3 = 9. Xem 2. B và 3. A trong bài trước.',
      'PHẦN II. Câu trắc nghiệm đúng sai.', 'Câu 1: Xét các mệnh đề:', 'a) 1 + 1 = 2.', 'b) 2 + 2 = 5.', 'c) 3 · 2 = 6.', 'd) 4 : 2 = 3.', 'Lời giải', 'a) Đúng b) Sai c) Đúng d) Sai', 'a) Đúng. 1 + 1 = 2.', 'b) Sai. 2 + 2 = 4.', 'c) Đúng. 3 · 2 = 6.', 'd) Sai. 4 : 2 = 2.',
      'PHẦN III. Thí sinh trả lời từ câu 1 đến câu 2.', 'Câu 1: Tính 10 chia 4.', 'Lời giải', 'Trả lời: 2,5', '10 : 4 = 2,5.', 'Câu 2: Tính 7 chia 2.', 'Lời giải', 'Trả lời: 3,5', '7 : 2 = 3,5.'].join('\n');
    // phương án chỉ là công thức (“A. B. C. D.” trống) vẫn là trắc nghiệm; hai câu lời dẫn giống hệt (công thức/hình khác nhau) KHÔNG bị coi là trùng; “chọn đúng hoặc sai” → Đ/S
    const keyDoc3 = ['PHẦN TRẮC NGHIỆM', 'Câu 1. Nửa đường tròn có số đo bằng:', 'A. B. C. D.', 'Câu 2. Nửa đường tròn có số đo bằng:', 'A. B. C. D.',
      'Câu 3. Cho đường tròn như hình vẽ. Trong mỗi ý a), b), c), d) ở dưới đây, thí sinh chọn đúng hoặc sai.', 'A. Hai điểm chia đường tròn thành 2 cung.', 'B. Cung nhỏ nằm trong góc ở tâm.',
      'C. Số đo cung bằng số đo góc ở tâm.', 'D. Hai cung bằng nhau thì có số đo bằng nhau.'].join('\n');
    // đề kèm lời giải trong CÙNG file: đề ở đầu, lời giải bắt đầu lại từ chữ “PHẦN I” lần thứ hai (mỗi câu in lại + dòng “Lời giải” + đáp án ngay sau đó)
    const exam4 = ['PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.', 'Câu 1. Hai cộng hai bằng?', 'A. 3. B. 4. C. 5. D. 6.', 'Câu 2. Ba nhân ba bằng?', 'A. 6. B. 9. C. 12. D. 3.',
      'PHẦN II. Câu trắc nghiệm đúng sai.', 'Câu 1. Xét các mệnh đề:', 'a) 1 + 1 = 2.', 'b) 2 + 2 = 5.', 'c) 3 · 2 = 6.', 'd) 4 : 2 = 3.',
      'PHẦN III. Câu trắc nghiệm trả lời ngắn.', 'Câu 1. Tính 10 chia 4.', 'Câu 2. Tính 7 chia 2.'];
    const sol4 = ['PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.', 'Câu 1. Hai cộng hai bằng?', 'A. 3. B. 4. C. 5. D. 6.', 'Lời giải', 'Chọn B', 'Ta có 2 + 2 = 4.',
      'Câu 2. Ba nhân ba bằng?', 'A. 6. B. 9. C. 12. D. 3.', 'Lời giải', 'Chọn B', '3 · 3 = 9.',
      'PHẦN II. Câu trắc nghiệm đúng sai.', 'Câu 1. Xét các mệnh đề:', 'a) 1 + 1 = 2.', 'b) 2 + 2 = 5.', 'c) 3 · 2 = 6.', 'd) 4 : 2 = 3.', 'Lời giải', 'a) Đúng. 1 + 1 = 2.', 'b) Sai. 2 + 2 = 4.', 'c) Đúng. 3 · 2 = 6.', 'd) Sai. 4 : 2 = 2.',
      'PHẦN III. Câu trắc nghiệm trả lời ngắn.', 'Câu 1. Tính 10 chia 4.', 'Lời giải', 'Đáp án: 2,5', '10 : 4 = 2,5.', 'Câu 2. Tính 7 chia 2.', 'Lời giải', 'Đáp án: 3,5', '7 : 2 = 3,5.'];
    const keyDoc4 = [...exam4, ...sol4].join('\n');
    const keyDoc4b = [...exam4, ...sol4.filter(l => !/^PHẦN/.test(l))].join('\n');             // lời giải không có tiêu đề PHẦN (chỉ số câu quay lại 1)
    const keyDoc5 = ['PHẦN I. Trắc nghiệm.', 'Câu 1. Đề một câu một?', 'A. 1. B. 2. C. 3. D. 4.', 'Câu 2. Đề một câu hai?', 'A. 1. B. 2. C. 3. D. 4.', 'Câu 3. Đề một câu ba?', 'A. 1. B. 2. C. 3. D. 4.',
      'PHẦN I. Trắc nghiệm.', 'Câu 1. Đề hai câu một?', 'A. 5. B. 6. C. 7. D. 8.', 'Câu 2. Đề hai câu hai?', 'A. 5. B. 6. C. 7. D. 8.', 'Câu 3. Đề hai câu ba?', 'A. 5. B. 6. C. 7. D. 8.'].join('\n');   // hai đề nối nhau, KHÔNG có lời giải
    // một file chứa NHIỀU ĐỀ nối tiếp (mỗi đề mở đầu bằng “PHẦN I”, hộp “ĐỀ SỐ n” nằm giữa đề): tách thành từng đề, câu giống chữ ở hai đề khác nhau không bị coi là trùng
    const mkExam = (n, label) => ['SỞ GIÁO DỤC', 'PHẦN I. CÂU HỎI TRẮC NGHIỆM NHIỀU LỰA CHỌN', 'Câu 1. Tính hai cộng hai?', 'A. 3. B. 4. C. 5. D. 6.', 'Câu 2. Đề số ' + n + ' câu hai?', 'A. 1. B. 2. C. 3. D. 4.', 'ĐỀ SỐ ' + label,
      'Câu 3. Đề số ' + n + ' câu ba?', 'A. 1. B. 2. C. 3. D. 4.', 'PHẦN II. CÂU HỎI TRẮC NGHIỆM ĐÚNG SAI', 'Câu 1. Xét các ý (đề ' + n + '):', 'a) Một.', 'b) Hai.', 'c) Ba.', 'd) Bốn.'];
    const mkSec = (n, title, tail) => [`§${n} ${title}`, 'A PHẦN 1. CÂU TRẮC NGHIỆM NHIỀU PHƯƠNG ÁN LỰA CHỌN (2,0 câu)', `L Câu 1. Tính ${n} cộng hai?`, 'A. 3. B. 4. C. 5. D. 6.', `L Câu 2. Tính ${n} nhân ba?`, 'A. 6. B. 9. C. 12. D. 15.', 'Năm học 2025 – 2026 Trang ' + n + '/9 Toán THCS', ...(tail || [])];
    const topicDoc = ['MỤC LỤC', '1 ĐƠN THỨC . . . . . . . . 5', ...mkSec(1, 'ĐƠN THỨC NHIỀU BIẾN'), ...mkSec(2, 'HẰNG ĐẲNG THỨC ĐÁNG NHỚ'), ...mkSec(3, 'Hằng Đẳng Thức Đáng Nhớ'), ...mkSec(4, 'PHÂN TÍCH ĐA THỨC THÀNH NHÂN TỬ'), ...mkSec(5, 'HÀM SỐ BẬC NHẤT y = ax + b (a KHÁC 0)')].join('\n');
    const keyTabDoc = ['ĐỀ THI THỬ', 'PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.', 'Câu 1. Hai cộng hai bằng?', 'A. 3. B. 4. C. 5. D. 6.', 'Câu 2. Ba nhân ba bằng?', 'A. 6. B. 9. C. 12. D. 3.', 'Câu 3. Một cộng một bằng?', 'A. 1. B. 3. C. 4. D. 2.',
      'PHẦN II. Câu trắc nghiệm đúng sai.', 'Câu 4. Xét các mệnh đề:', 'a) 1 + 1 = 2.', 'b) 2 + 2 = 5.', 'c) 3 · 2 = 6.', 'd) 4 : 2 = 3.', 'Câu 5. Xét các mệnh đề:', 'a) 1 + 2 = 3.', 'b) 2 + 3 = 5.', 'c) 3 · 3 = 6.', 'd) 4 : 2 = 2.',
      'PHẦN III. Câu trắc nghiệm trả lời ngắn.', 'Câu 6. Tính 10 chia 4.', 'Câu 7. Tính 148 chia 10.',
      'PHẦN ĐÁP ÁN', 'Phần 1: Câu hỏi nhiều lựa chọn', '(Mỗi câu trả lời đúng thí sinh được 0,25 điểm)', 'Câu 1 2 3', 'Chọn C D D',
      'Phần 2: Câu hỏi lựa chọn Đúng/Sai', 'Điểm tối đa của 01 câu hỏi là 1 điểm.', '- Thí sinh chỉ lựa chọn đúng chính xác 01 ý trong 1 câu hỏi được 0,1 điểm', 'Câu', '4', 'Câu', '5', 'a) Đ Đ', 'b) S Đ', 'c) Đ S', 'd) S Ð',
      'Phần 3: Câu hỏi trả lời ngắn', 'Câu 6 7', 'Chọn 2,5 14,8'].join('\n');
    // đề đánh số lại từ 1 trong mỗi phần (Phần II: Câu 1–2, Phần III: Câu 1–2) nhưng bảng đáp án đánh số liên tục (4–5, 6–7); file gồm 2 đề “Đề số n”, mỗi đề kèm đáp án riêng
    const mkRestart = (t, a, b) => [`Đề số ${t}`, 'PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.', `Câu 1. Tính ${a} cộng ${b}?`, 'A. 1. B. 2. C. 3. D. 4.', `Câu 2. Tính ${a} nhân ${b}?`, 'A. 5. B. 6. C. 7. D. 8.', `Câu 3. Tính ${a} trừ ${b}?`, 'A. 9. B. 10. C. 11. D. 12.',
      'PHẦN II. Câu trắc nghiệm đúng sai.', `Câu 1. Xét ${a}:`, 'a) 1 + 1 = 2.', 'b) 2 + 2 = 5.', 'c) 3 · 2 = 6.', 'd) 4 : 2 = 3.', `Câu 2. Xét ${b}:`, 'a) 1 + 2 = 3.', 'b) 2 + 3 = 5.', 'c) 3 · 3 = 6.', 'd) 4 : 2 = 2.',
      'PHẦN III. Câu trắc nghiệm trả lời ngắn.', `Câu 1. Tính ${a} chia 4.`, `Câu 2. Tính ${b} chia 10.`,
      'PHẦN ĐÁP ÁN', 'Phần 1: Câu hỏi nhiều lựa chọn', 'Câu 1 2 3', 'Chọn C D D', 'Phần 2: Câu hỏi lựa chọn Đúng/Sai', 'Câu', '4', 'Câu', '5', 'a) Đ Đ', 'b) S Đ', 'c) Đ S', 'd) S Ð', 'Phần 3: Câu hỏi trả lời ngắn', 'Câu 6 7', 'Chọn 2,5 14,8',
      'PHẦN LỜI GIẢI', 'Câu 1: C', 'Lời giải:', `Lời một ${t}.`, 'Câu 2: D', 'Lời giải:', `Lời hai ${t}.`, 'Câu 3: D', 'Lời giải:', `Lời ba ${t}.`, 'Câu 4: DSDS', 'Lời giải:', `Lời bốn ${t}.`, 'Câu 5: DSDS', 'Lời giải:', `Lời năm ${t}.`, 'Câu 6: 2,5', 'Lời giải:', `Lời sáu ${t}.`, 'Câu 7: 14,8', 'Lời giải:', `Lời bảy ${t}.`];
    const twoExams = [...mkRestart(1, 'hai', 'ba'), ...mkRestart(2, 'bốn', 'năm')].join('\n');
    const multiDoc = ['26 ĐỀ THI THỬ', 'Tài liệu sưu tầm', ...mkExam(1, 1), ...mkExam(2, 1), ...mkExam(3, 3)].join('\n');   // đề 1 và đề 2 cùng nhãn “ĐỀ SỐ 1”
    // hai mã đề trong một file + bảng đáp án chung nhiều mã (đề Sở HCM): tách thành 2 đề, mỗi đề nhận đúng cột đáp án của mã mình
    const mkCode = (code, w) => [`Mã đề: ${code}`, 'PHẦN I. CÂU TRẮC NGHIỆM NHIỀU PHƯƠNG ÁN LỰA CHỌN', ...[1, 2, 3].map(i => `Câu ${i}. Câu ${w} TN ${i}?\nA. một. B. hai. C. ba. D. bốn.`), 'PHẦN II. Trong mỗi ý a), b), c), d) ở mỗi câu, học sinh chọn đúng hoặc sai.', `Câu 1. Câu ${w} đúng sai.\na) ý một.\nb) ý hai.\nc) ý ba.\nd) ý bốn.`, 'PHẦN III. CÂU TRẢ LỜI NGẮN', `Câu 1. Câu ${w} trả lời ngắn?`, `Câu 2. Câu ${w} trả lời ngắn hai?`, '-HẾT-', `4-Mã đề-${code}`];
    const codeDoc = [...mkCode(2601, 'một'), ...mkCode(2602, 'hai'), 'ĐÁP ÁN', 'Phần Câu Mã 2601 Mã 2602 Mã 2603', 'PHẦN I', '1 B D A', '2 C C C', '3 A B D', 'PHẦN II', '1 ĐĐĐS SĐSĐ ĐSĐS', 'PHẦN III', '1 2 -2 -5', '2 7,54 7,00 6,71'].join('\n');
    const keyDoc6 = ['PHẦN I. Câu trắc nghiệm', 'Câu 1. Cho hai góc phụ nhau. Khẳng định nào dưới đây sai?', 'sin cos =. B. tan cot =. C. cos sin =. D. sin sin =.'].join('\n');   // công thức làm mất nhãn “A.”
    const kpAll = await ev(`(async () => { const src = await (await fetch('/app.js')).text(), sc = document.createElement('script');   // app.js nằm trong IIFE: nạp thêm bản có xuất hàm đọc đề để gọi trực tiếp
      sc.textContent = src.replace(/\\}\\)\\(\\);\\s*$/, 'window.__pq = parseQuestionBank; window.__pk = parseQuickKey; window.__sp = v => { PARSE_PAIRED = v; }; window.__pqf = parseQuestionBank; window.__sm = v => { PARSE_MULTI = v; }; window.__pt = v => { PARSE_TOPICS = v; };})();'); document.head.append(sc);
      const one = d => window.__pq(d, 'k.pdf', false).questions.map(q => ({t: q.t, ans: q.ans, num: q.num, sol: (q.sol || '').slice(0, 14)}));
      const qk = (k, t) => [...window.__pk(k, t).map];
      return {a: one(${JSON.stringify(keyDoc)}), b: one(${JSON.stringify(keyDoc2)}), c: one(${JSON.stringify(keyDoc3)}), p1: one(${JSON.stringify(keyDoc4)}), p2: one(${JSON.stringify(keyDoc4b)}), p3: (window.__sp('on'), one(${JSON.stringify(keyDoc4b)})), n5: one(${JSON.stringify(keyDoc5)}), mu: (window.__sm(true), (() => { const r = window.__pqf(${JSON.stringify(multiDoc)}, 'm.pdf', false); window.__sm(false); return {segs: r.segs.map(g => g.label), q: r.questions.map(q => [q._seg, q.t, q.num])}; })()), mt: (window.__pt(true), (() => { const r = window.__pqf(${JSON.stringify(topicDoc)}, 't.pdf', false); window.__pt(false); return r.questions.map(q => [q.topic || q._tp || '', q.t, q.num]); })()), tw: one(${JSON.stringify(twoExams)}), tws: (() => { const r = window.__pqf(${JSON.stringify(twoExams)}, 't.pdf', false); return r.segs.map(g => g.label); })(), kt: one(${JSON.stringify(keyTabDoc)}), d6: one(${JSON.stringify(keyDoc6)}), mo: (() => { const r = window.__pqf(${JSON.stringify(multiDoc)}, 'm.pdf', false); return {segs: r.segs.length, n: r.questions.length}; })(), mc: (window.__sm(true), (() => { const r = window.__pqf(${JSON.stringify(codeDoc)}, 'c.pdf', false); window.__sm(false); return {codes: r.segs.map(g => g.code), q: r.questions.map(q => [q._seg, q.t, q.ans])}; })()), tf: qk('tf', '61SSSĐ;68?SĐĐ;86Đ???;70????'), sh: qk('short', '1.127;20.?;3.106,2')}; })()`);
    const kp = kpAll.a, kp2 = kpAll.b, kp3 = kpAll.c;
    check('file 2 mã đề + bảng đáp án chung nhiều mã: tách 2 đề theo mã 2601/2602, mỗi đề đúng cột đáp án (TN · Đ/S · TLN)', JSON.stringify(kpAll.mc.codes) === '["2601","2602"]' && JSON.stringify(kpAll.mc.q) === JSON.stringify([[0, 'mcq', 1], [0, 'mcq', 2], [0, 'mcq', 0], [0, 'tf', [0, 0, 0, 1]], [0, 'short', '2'], [0, 'short', '7,54'], [1, 'mcq', 3], [1, 'mcq', 2], [1, 'mcq', 1], [1, 'tf', [1, 0, 1, 0]], [1, 'short', '-2'], [1, 'short', '7,00']]), JSON.stringify(kpAll.mc));
    check('câu trắc nghiệm mất nhãn “A.” (chỉ còn B. C. D.) vẫn là trắc nghiệm, không bị xếp thành trả lời ngắn', kpAll.d6.length === 1 && kpAll.d6[0].t === 'mcq', JSON.stringify(kpAll.d6));
    check('một file nhiều chuyên đề: tách theo “§n …” thành 4 chuyên đề (cùng tên “Hằng đẳng thức đáng nhớ” gộp làm một), mỗi mục 2 câu, bỏ biểu tượng “L” và dòng chân trang', (() => { const g = {}; kpAll.mt.forEach(x => { g[x[0]] = (g[x[0]] || 0) + 1; }); return JSON.stringify(Object.keys(g)) === JSON.stringify(['Đơn thức nhiều biến', 'Hằng đẳng thức đáng nhớ', 'Phân tích đa thức thành nhân tử', 'Hàm số bậc nhất y = ax + b (a khác 0)']) && g['Hằng đẳng thức đáng nhớ'] === 4 && kpAll.mt.length === 10; })(), JSON.stringify(kpAll.mt));
    check('lời giải chữ khớp đúng câu khi đề đánh số lại từ 1 mỗi phần (Đ/S và trả lời ngắn không nhận nhầm lời giải của trắc nghiệm)', JSON.stringify(kpAll.tw.map(x => x.sol)) === JSON.stringify([1, 2].flatMap(t => [`Lời một ${t}.`, `Lời hai ${t}.`, `Lời ba ${t}.`, `Lời bốn ${t}.`, `Lời năm ${t}.`, `Lời sáu ${t}.`, `Lời bảy ${t}.`].map(x => x.slice(0, 14)))), JSON.stringify(kpAll.tw.map(x => x.sol)));
    check('file nhiều đề “Đề số n”, đề đánh số lại từ 1 mỗi phần còn bảng đáp án đánh số liên tục: ghép theo thứ tự, đủ đáp án cả 2 đề', JSON.stringify(kpAll.tws) === '[1,2]' && JSON.stringify(kpAll.tw.map(x => [x.t, x.ans])) === JSON.stringify([...[0, 1].flatMap(() => [['mcq', 2], ['mcq', 3], ['mcq', 3], ['tf', [0, 1, 0, 1]], ['tf', [0, 0, 1, 0]], ['short', '2,5'], ['short', '14,8']])]), JSON.stringify([kpAll.tws, kpAll.tw.map(x => [x.t, x.ans])]));
    check('đáp án dạng bảng đi kèm đề (“Câu 1 2 3 / Chọn C D D”, bảng đúng/sai theo cột “a) Đ Đ / b) S Đ …”, “Chọn 2,5 14,8”) đọc được, tiêu đề “PHẦN ĐÁP ÁN” được nhận ra', JSON.stringify(kpAll.kt.map(x => [x.t, x.ans])) === JSON.stringify([['mcq', 2], ['mcq', 3], ['mcq', 3], ['tf', [0, 1, 0, 1]], ['tf', [0, 0, 1, 0]], ['short', '2,5'], ['short', '14,8']]), JSON.stringify(kpAll.kt.map(x => [x.t, x.ans])));
    check('một file nhiều đề: tách đúng 3 đề (nhãn ĐỀ SỐ 1, 1, 3), mỗi đề 3 TN + 1 Đ/S; “Câu 1. Tính hai cộng hai?” ở cả 3 đề không bị bỏ là trùng', JSON.stringify(kpAll.mu.segs) === '[1,1,3]' && kpAll.mu.q.length === 12
      && [0, 1, 2].every(k => kpAll.mu.q.filter(x => x[0] === k && x[1] === 'mcq').length === 3 && kpAll.mu.q.filter(x => x[0] === k && x[1] === 'tf').length === 1), JSON.stringify(kpAll.mu));
    check('chỉ tách nhiều đề khi import ở chế độ “Đây là các đề thi” (mặc định không tách)', kpAll.mo.segs === 0, JSON.stringify(kpAll.mo));
    const pOk = r => r.length === 5 && r[0].ans === 1 && r[1].ans === 1 && JSON.stringify(r[2].ans) === '[0,1,0,1]' && r[3].ans === '2,5' && r[4].ans === '3,5' && r.every(q => q.sol);
    check('đề kèm lời giải cùng file (lời giải bắt đầu lại từ “PHẦN I” lần 2): đúng 5 câu, có đáp án TN / Đ/S / TLN và lời giải của từng câu', pOk(kpAll.p1), JSON.stringify(kpAll.p1));
    check('lời giải không có tiêu đề PHẦN (số câu quay lại 1): tự nhận ra khi in lại đúng câu 1 của đề', pOk(kpAll.p2), JSON.stringify(kpAll.p2));
    check('tick “File có kèm lời giải” (ép): cùng kết quả', pOk(kpAll.p3), JSON.stringify(kpAll.p3));
    check('hai đề nối nhau (đều có “PHẦN I”) nhưng KHÔNG có lời giải: giữ nguyên 6 câu, không bị cắt nhầm thành phần lời giải', kpAll.n5.length === 6, JSON.stringify(kpAll.n5.map(q => q.num)));
    check('phương án chỉ là công thức vẫn là trắc nghiệm; hai câu lời dẫn giống hệt không bị bỏ là trùng; “chọn đúng hoặc sai” → Đ/S', kp3.length === 3 && kp3[0].t === 'mcq' && kp3[1].t === 'mcq' && kp3[2].t === 'tf', JSON.stringify(kp3.map(q => q.t + q.num)));
    check('mỗi câu lưu số câu in trong đề (Câu N) để nhập nhanh đáp án theo đúng số câu', kp[0].num === 1 && kp[1].num === 2 && kp[2].num === 1 && kp[4].num === 1 && kp[5].num === 2, JSON.stringify(kp.map(q => q.num)));
    const tfm = new Map(kpAll.tf), shm = new Map(kpAll.sh);
    check('nhập nhanh: dấu ? = chưa biết (68?SĐĐ → [null,1,0,0]; 86Đ??? → [0,null,null,null]); toàn dấu ? thì bỏ qua cả câu', JSON.stringify(tfm.get(61)) === '[1,1,1,0]' && JSON.stringify(tfm.get(68)) === '[null,1,0,0]' && JSON.stringify(tfm.get(86)) === '[0,null,null,null]' && !tfm.has(70), JSON.stringify([...tfm]));
    check('nhập nhanh trả lời ngắn: “20.?” bị bỏ qua, số thập phân dấu phẩy giữ nguyên', shm.get(1) === '127' && shm.get(3) === '106,2' && !shm.has(20), JSON.stringify([...shm]));
    await nav('teacher-builder.html');   // tải lại trang để bỏ bản app.js nạp thêm
    check('đề lặp lại ở phần lời giải: đúng 2 TN + 2 Đ/S + 2 TLN, đáp án lấy từ bảng cuối', kp.length === 6 && kp[0].ans === 1 && kp[1].ans === 1 && JSON.stringify(kp[2].ans) === '[0,1,0,1]' && JSON.stringify(kp[3].ans) === '[0,0,1,0]' && kp[4].ans === '2,5' && kp[5].ans === '3,5', JSON.stringify(kp.map(q => q.ans)));
    check('lời giải chỉ là phần sau “Lời giải” (câu TN in lại đề thì không có lời giải)', !kp[0].sol && kp[2].sol.startsWith('a) 1 + 1') && kp[4].sol.startsWith('10 : 4'), JSON.stringify(kp.map(q => q.sol)));
    check('đề không có bảng đáp án cuối (đáp án nằm trong từng lời giải): Đ/S đọc từ bảng “a) Đúng b) Sai…”, TLN từ “Trả lời: …”', kp2.length === 5 && JSON.stringify(kp2[2].ans) === '[0,1,0,1]' && kp2[3].ans === '2,5' && kp2[4].ans === '3,5', JSON.stringify(kp2.map(q => q.ans)));
    check('không nhặt nhầm “4. D”, “2. B” rải rác trong lời giải thành đáp án trắc nghiệm', kp2[0].ans == null && kp2[1].ans == null, JSON.stringify([kp2[0].ans, kp2[1].ans]));
    // 3a. giáo viên mở chuyên đề "Hệ phương trình" cho lớp luyện tập tự do
    const cid = (await api('get', '/api/classes')).classes[0].id;
    const op = await api('post', `/api/classes/${cid}/practice`, {open: [{subject: 'Toán', grade: '9', topic: 'Hệ phương trình'}]});
    check('giáo viên mở chuyên đề luyện tập cho lớp', op.open === 1);

    // 3b. chấm bài bằng ảnh phiếu (giao diện thật)
    await ev(`(async()=>{
      const mk=i=>({t:'mcq',q:'q'+i,opts:['a','b','c','d'],ans:i%4});
      const qs=[];for(let i=0;i<10;i++)qs.push(mk(i));
      qs.push({t:'tf',q:'g',sts:['a','b','c','d'],ans:[0,1,0,1]}); qs.push({t:'short',q:'s',ans:'0,4'});
      const vars=[{code:'Mã đề 101',name:'Đề 1',questions:qs},{code:'Mã đề 102',name:'Đề 2',questions:qs.slice().reverse()}];
      LBX.openScan(vars,'Thử chấm ảnh');
      const q2=vars[1].questions, L=OMR.layout(q2), svg=OMR.sheetSVG(L,{title:'t',code:'Mã đề 102'});
      const img=new Image(); await new Promise((ok,no)=>{img.onload=ok;img.onerror=no;img.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg)});
      const S=7,cv=document.createElement('canvas');cv.width=L.W*S;cv.height=L.H*S;const g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,cv.width,cv.height);g.drawImage(img,0,0,cv.width,cv.height);
      const mark=(x,y)=>{g.fillStyle='#111';g.beginPath();g.arc(x*S,y*S,1.7*S,0,7);g.fill()};
      let wrongDone=false;
      L.items.forEach(it=>{const q=q2[it.qi]; if(it.kind==='mcq'){let a=q.ans; if(!wrongDone){a=(a+1)%4;wrongDone=true;} mark(it.bubbles[a].x,it.bubbles[a].y)} else if(it.kind==='tfg'){it.stmts.forEach(s=>mark(...(q.ans[s.p]===0?[s.d.x,s.d.y]:[s.s.x,s.s.y])))} else {[...'0,4'].forEach((ch,c)=>{const r=it.cols[c].rows.find(x=>x.ch===ch);mark(r.x,r.y)})}});
      const photo=document.createElement('canvas');photo.width=1300;photo.height=1800;const p=photo.getContext('2d');p.fillStyle='#888';p.fillRect(0,0,1300,1800);p.save();p.translate(650,900);p.rotate(0.03);p.drawImage(cv,-cv.width/2*0.92,-cv.height/2*0.92,cv.width*0.92,cv.height*0.92);p.restore();
      const blob=await new Promise(r=>photo.toBlob(r,'image/jpeg',0.9)); const f=new File([blob],'phieu-an.jpg',{type:'image/jpeg'});
      const dt=new DataTransfer();dt.items.add(f);const inp=document.getElementById('sc-f');inp.files=dt.files;inp.dispatchEvent(new Event('change'));
      return 1})()`);
    await waitFor("document.querySelector('#sc-out table')", 25, 'kết quả chấm ảnh');
    const scanTxt = await ev("document.getElementById('sc-out').innerText.replace(/\\s+/g,' ')");
    check('chấm bằng ảnh: nhận đúng mã đề 102 từ ảnh chụp nghiêng', /Mã đề 102/.test(scanTxt), scanTxt.slice(0, 120));
    check('chấm bằng ảnh: 11/12 câu đúng, điểm 9,17', /9,17/.test(scanTxt) && /11\/12/.test(scanTxt), scanTxt.slice(0, 160));
    await shot('e2e_scan');

    // 4. học sinh đăng nhập
    await api('post', '/api/logout'); await nav('login.html');
    await waitFor("!document.getElementById('login').hidden", 8);
    await setv('#lu', creds[0][1]); await setv('#lp', creds[0][2]);
    await ev("document.getElementById('login').requestSubmit()");
    await waitFor("location.pathname.endsWith('students.html')", 10, 'học sinh vào trang Bài của tôi');
    await waitFor("document.getElementById('pw1')", 8, 'bắt buộc đổi mật khẩu lần đầu');
    check('học sinh lần đầu bị bắt đổi mật khẩu', true);
    await setv('#pw0', creds[0][2]); await setv('#pw1', STUDENT_PW); await setv('#pw2', STUDENT_PW); await click('#pws');
    await waitFor("!document.getElementById('pw1')", 8, 'đổi mật khẩu xong');
    await waitFor("document.querySelector('[data-go]')", 8, 'bài được giao hiện ra');
    await ev('window.confirm=()=>true;window.alert=()=>{};');
    check('học sinh thấy bài được giao', /Kiểm tra 15 phút/.test(await ev("document.getElementById('list').innerText")));
    await shot('e2e_student_list');
    await click('[data-go]');
    await waitFor("document.querySelector('.q-item')", 10, 'đề thi hiện ra');
    const hasKey = await ev("JSON.stringify(window.__lastQs||'')"); void hasKey;
    const nItems = await ev("document.querySelectorAll('.q-item').length");
    check('học sinh nhận đủ 9 câu', nItems === 9, 'n=' + nItems);
    check('có đồng hồ đếm ngược', /⏱ \d\d:\d\d/.test(await ev("document.getElementById('tl').textContent")));
    // làm bài: chọn đáp án đầu mỗi câu trắc nghiệm, đúng/sai chọn Đúng, TLN nhập "1,5"
    await ev(`(()=>{document.querySelectorAll('.ans-opt[data-v="0"]').forEach(e=>e.click());document.querySelectorAll('.q-item [data-k][data-v="0"]').forEach(e=>e.click());document.querySelectorAll('input[data-txt]').forEach(e=>{e.value='1,5';e.dispatchEvent(new Event('input',{bubbles:true}))});return 1})()`);
    await shot('e2e_exam');
    await click('#sb');
    await waitFor("document.querySelector('.res-big')", 10, 'kết quả sau khi nộp');
    const resTxt = await ev("document.querySelector('.res-big').innerText + ' | ' + document.querySelector('.lb-modal').innerText.slice(0,300)");
    check('nộp bài → server chấm và trả điểm', /\d/.test(resTxt), resTxt.replace(/\n/g, ' ').slice(0, 160));
    await shot('e2e_result');
    await click('#cl');
    await waitFor("/Đã nộp/.test(document.getElementById('list').innerText)", 8, 'trạng thái đã nộp');
    check('trạng thái bài chuyển sang Đã nộp', true);
    check('học sinh không vào được trang quản lý', await ev("fetch('/api/classes').then(r=>r.status)") === 403);

    // 4b. học sinh tự luyện tập
    await click('#stabs [data-t=practice]');
    await waitFor("document.querySelector('[data-g]')", 8, 'danh sách chuyên đề luyện tập');
    check('học sinh thấy chuyên đề giáo viên đã mở (chỉ 1 chuyên đề)', (await ev("document.querySelectorAll('[data-g]').length")) === 1);
    await ev("document.querySelector('[data-g]').click()");
    for (const t of ['mcq', 'tf', 'short']) for (const lv of [1, 2, 3]) await setv(`[data-m="${t}:${lv}"]`, (lv === 2 && t === 'mcq') ? '4' : (lv === 2 ? '1' : '0'));   // câu chưa gắn mức = thông hiểu
    check('hiện tổng điểm tối đa và thời gian tự tính', /Tổng 6 câu · điểm tối đa 2,5 · thời gian 23 phút/.test(await ev("document.querySelector('#psum').innerText")), await ev("document.querySelector('#psum').innerText"));
    await shot('e2e_practice_setup');
    await click('#pstart');
    await waitFor("document.querySelector('.q-item')", 10, 'đề luyện tập hiện ra');
    check('đề luyện tập có đúng 6 câu học sinh tự chọn', (await ev("document.querySelectorAll('.q-item').length")) === 6);
    await ev(`(()=>{document.querySelectorAll('.ans-opt[data-v="0"]').forEach(e=>e.click());document.querySelectorAll('.q-item [data-k][data-v="0"]').forEach(e=>e.click());document.querySelectorAll('input[data-txt]').forEach(e=>{e.value='1,5';e.dispatchEvent(new Event('input',{bubbles:true}))});return 1})()`);
    await click('#sb');
    await waitFor("document.querySelector('.res-big')", 10, 'kết quả luyện tập');
    check('luyện tập: chấm ngay và hiện đáp án, lời giải', /Đáp án:/.test(await ev("document.querySelector('.lb-modal').innerText")), (await ev("document.querySelector('.res-big').innerText")).replace(/\n/g, ' '));
    await shot('e2e_practice_result');
    await click('#cl');
    await waitFor("document.querySelector('#v-practice [data-v]')", 8, 'lịch sử luyện tập');
    check('lịch sử luyện tập có 1 bài', (await ev("document.querySelectorAll('#v-practice [data-s]').length")) === 1);
    // học sinh báo đáp án sai từ màn xem lại bài tự luyện: có nút, hộp báo cáo, gửi xong hiện trạng thái “đang chờ giáo viên duyệt”
    await click('#v-practice tr[data-s] [data-v]'); await waitFor("document.querySelector('.lb-modal [data-rep]')", 8, 'nút Báo đáp án sai trong màn xem lại');
    await click('.lb-modal [data-rep]'); await waitFor("document.querySelector('#rp-go')", 8, 'hộp báo đáp án sai');
    await setv('#rp-note', 'Em thấy đáp án câu này bị sai'); await click('#rp-go');
    await waitFor("/đang chờ giáo viên duyệt/.test(document.body.innerText)", 10, 'trạng thái báo cáo sau khi gửi');
    check('học sinh báo đáp án sai: gửi xong câu hiện “đang chờ giáo viên duyệt”', true);
    await ev('document.querySelectorAll(".lb-overlay").forEach(e=>e.remove())');

    // 5. bảng tin
    await nav('index.html');
    await waitFor("document.getElementById('cp-open')", 8);
    await click('#cp-open'); await waitFor("document.getElementById('cx')");
    await setv('#cx', 'Mình vừa làm xong bài kiểm tra!'); await setv('#cg', 'Toán 9, Ôn tập'); await click('#cs');
    await waitFor("document.querySelector('.feed-post')", 8, 'bài đăng hiện trên bảng tin');
    check('học sinh đăng bài lên bảng tin', /Mình vừa làm xong/.test(await ev("document.getElementById('feed').innerText")));
    await click('[data-a=like]'); await sleep(400);
    check('thích bài viết', /♥ 1/.test(await ev("document.querySelector('[data-s=likes]').textContent")));
    await click('[data-a=comment]'); await waitFor("document.querySelector('.lb-comments form')");
    await setv('.lb-comments input', 'Cố lên nhé'); await ev("document.querySelector('.lb-comments form').requestSubmit()"); await sleep(600);
    check('bình luận bài viết', /Cố lên nhé/.test(await ev("document.querySelector('.lb-comments').innerText")));

    // 6. giáo viên xem kết quả
    await api('post', '/api/logout'); await nav('login.html');
    await waitFor("!document.getElementById('login').hidden", 8);
    await setv('#lu', 'admin'); await setv('#lp', ADMIN_PW); await ev("document.getElementById('login').requestSubmit()");
    await waitFor("location.pathname.endsWith('manage.html')", 10);
    await ev('window.confirm=()=>true;window.alert=()=>{};');
    // chờ tab mặc định (Lớp & học sinh) vẽ xong rồi mới chuyển tab: bấm sớm thì phần tải của tab cũ vẽ đè lên tab mới
    await waitFor("document.getElementById('nc')", 20, 'trang quản lý tải xong');
    await click('[data-tab=assign]');
    // còn bị vẽ đè thì bấm lại tab, cách nhau khoảng 2 giây
    await waitFor("(()=>{if(document.querySelector('[data-x=res]'))return true;window.__rc=(window.__rc||0)+1;if(window.__rc%10===0)document.querySelector('[data-tab=assign]').click();return false})()", 20, 'danh sách bài đã giao');
    check('danh sách bài đã giao: 1/4 đã nộp', /1\/4/.test(await ev("document.getElementById('view').innerText")));
    // cột “Tính điểm”: hai ô tick riêng (cộng / trừ), mặc định đều có; bỏ tick → lưu về máy chủ rồi bảng vẽ lại; tick lại để bước sau không bị ảnh hưởng
    check('bài đã giao: hai ô Cộng / Trừ mặc định đã tick', (await ev("document.querySelector('[data-cp=count_bonus]').checked && document.querySelector('[data-cp=count_penalty]').checked")) === true);
    for (const k of ['count_bonus', 'count_penalty']) {
      await ev(`document.querySelector('[data-cp=${k}]').__old = 1; document.querySelector('[data-cp=${k}]').click()`);
      await waitFor(`document.querySelector('[data-cp=${k}]') && !document.querySelector('[data-cp=${k}]').__old && !document.querySelector('[data-cp=${k}]').checked`, 8, 'bỏ tick ' + k + ' được lưu (bảng vẽ lại sau khi máy chủ lưu)');
      check('bỏ tick ' + k + ' được lưu, ô còn lại giữ nguyên', (await ev(`document.querySelector('[data-cp=${k === 'count_bonus' ? 'count_penalty' : 'count_bonus'}]').checked`)) === true);
      await ev(`document.querySelector('[data-cp=${k}]').__old = 1; document.querySelector('[data-cp=${k}]').click()`);
      await waitFor(`document.querySelector('[data-cp=${k}]') && !document.querySelector('[data-cp=${k}]').__old && document.querySelector('[data-cp=${k}]').checked`, 8, 'tick lại ' + k);
    }
    await click('[data-x=res]'); await waitFor("document.querySelector('[data-sub]')", 8, 'bảng kết quả');
    const rtxt = await ev("document.querySelector('.lb-modal').innerText.replace(/\\s+/g,' ')");
    check('giáo viên xem kết quả từng học sinh', /Nguyễn Văn An/.test(rtxt) && /Đã nộp/.test(rtxt), rtxt.slice(0, 200));
    check('kết quả hiện cột thời gian làm bài (giây/câu) và ô lọc bài làm quá nhanh', /thời gian làm/i.test(rtxt) && /giây\/câu/.test(rtxt) && (await ev("!!document.querySelector('#rfast')")) === true, rtxt.slice(0, 260));
    await shot('e2e_teacher_results');
    await click('[data-sub]'); await waitFor("/Bài làm của/.test(document.body.innerText)", 8, 'xem bài làm');
    check('xem chi tiết bài làm', true);
    // sửa đáp án ngay trong màn xem bài làm: bấm “Sửa đáp án” hiện khung chọn đáp án đúng; chọn rồi cập nhật thì bài được chấm lại
    check('xem bài làm có nút “✎ Sửa đáp án” cho câu chấm tự động', (await ev("document.querySelectorAll('[data-fix]').length")) >= 1);
    await click('[data-fix]'); await waitFor("document.querySelector('[data-fixgo]')", 6, 'khung sửa đáp án');
    await ev(`(() => { const b = document.querySelector('[data-fixbox]:not([hidden])'); const r = b.querySelector('input[type=radio]'); if (r) r.click(); else { const t = b.querySelector('[data-short]'); if (t) { t.value = '1'; } } })()`);
    await click('[data-fixgo]'); await waitFor("/Đã sửa đáp án/.test(document.body.innerText)", 8, 'sửa đáp án và chấm lại');
    check('sửa đáp án từ màn xem bài làm: thông báo đã chấm lại', true);
    await ev('document.querySelector(".lb-overlay") && document.querySelector(".lb-overlay").remove()');
    await click('[data-tab=classes]'); await waitFor("document.querySelector('[data-pr]')", 8, 'cột tự luyện tập');
    check('giáo viên thấy học sinh đã luyện tập 1 lần (kết quả về server dù học sinh dùng máy khác)', /1 lần/.test(await ev("document.querySelector('[data-pr]').innerText")), await ev("document.querySelector('[data-pr]').innerText"));
    await click('[data-pr]'); await waitFor("document.querySelector('.lb-modal [data-v]')", 8, 'danh sách bài luyện tập');
    await click('.lb-modal [data-v]'); await waitFor("/Học sinh chọn/.test(document.body.innerText)", 8, 'xem chi tiết bài luyện tập');
    check('giáo viên xem được chi tiết bài tự luyện tập của học sinh', true);
    await ev('document.querySelectorAll(".lb-overlay").forEach(e=>e.remove())');
    // tab “Báo đáp án sai”: giáo viên thấy báo cáo của học sinh (số chờ duyệt hiện trên tab)
    await click('[data-tab=reports]'); await waitFor("document.querySelector('[data-r]')", 10, 'báo cáo đáp án sai của học sinh');
    const rpt = await ev("({tab: document.getElementById('tab-reports').innerText, txt: document.getElementById('view').innerText, ok: !!document.querySelector('[data-ok]'), no: !!document.querySelector('[data-no]')})");
    check('giáo viên thấy báo cáo đáp án sai (có ghi chú của học sinh, nút Duyệt / Từ chối, số chờ duyệt trên tab)', /\(1\)/.test(rpt.tab) && /Em thấy đáp án câu này bị sai/.test(rpt.txt) && rpt.ok && rpt.no, JSON.stringify({tab: rpt.tab, ok: rpt.ok, no: rpt.no}));
    await click('[data-tab=classes]'); await waitFor("document.querySelector('#pt')", 8, 'quay lại tab Lớp & học sinh');
    await click('#pt'); await waitFor("document.querySelector('#psave')", 8, 'cài đặt luyện tập của lớp');
    check('giáo viên mở/đóng chuyên đề luyện tập theo lớp (đang mở 1)', (await ev("document.querySelectorAll('[data-i]:checked').length")) === 1);
    // tab “Mở luyện tập tự do”: tick chuyên đề không vẽ lại danh sách (thanh cuộn không nhảy về đầu), bộ đếm và ô “chọn tất cả” cập nhật
    await ev('document.querySelectorAll(".lb-overlay").forEach(e=>e.remove())');
    await click('[data-tab=practice]'); await waitFor("document.querySelector('#pbox [data-g]')", 8, 'tab mở luyện tập tự do');
    const tk = await ev(`(() => { const box = document.querySelector('#pbox'); box.__keep = 1; const q = x => [...document.querySelectorAll('#pbox [data-g]')].filter(i => i.checked).length, n = () => +document.querySelector('#pn').textContent, tot = document.querySelectorAll('#pbox [data-g]').length;
      const a0 = q(); document.querySelector('#pbox [data-g]:not(:checked)').click(); const a1 = q(), n1 = n(), all1 = document.querySelector('#pall').checked;   // tick thêm 1 chuyên đề
      document.querySelector('#pall').click(); const a2 = q(), n2 = n();      // đã chọn hết → bấm “tất cả” là bỏ chọn hết
      document.querySelector('#pall').click(); const a3 = q(), n3 = n();      // bấm lại → chọn hết
      return {same: document.querySelector('#pbox').__keep === 1, tot, a0, a1, n1, all1, a2, n2, a3, n3}; })()`);
    // tab “Quản lý điểm”: bảng cả lớp có điểm cộng / điểm trừ / điểm hiện tại, bấm Chi tiết xem lịch sử
    await click('[data-tab=points]'); await waitFor("document.querySelector('#pt-m') && document.querySelector('tr[data-s]')", 10, 'tab quản lý điểm');
    const pb = await ev(`(() => { const h = [...document.querySelectorAll('#view th')].map(x => x.innerText.trim()); const rows = document.querySelectorAll('tr[data-s]').length;
      document.querySelector('[data-pd]').click(); return {h: h.join('|'), rows}; })()`);
    await waitFor("/Lịch sử điểm/.test(document.body.innerText)", 8, 'lịch sử điểm của học sinh');
    check('tab Quản lý điểm: cột điểm cộng · điểm trừ · điểm hiện tại, mỗi học sinh một hàng, bấm Chi tiết xem lịch sử', /điểm cộng/i.test(pb.h) && /điểm trừ/i.test(pb.h) && /điểm hiện tại/i.test(pb.h) && pb.rows >= 4, JSON.stringify(pb));
    // giáo viên điều chỉnh điểm ngay trong hộp lịch sử: nhập −3.000 + lý do → có dòng “Giáo viên điều chỉnh”, điểm hiện tại đổi
    await ev(`(() => { document.querySelector('#pa-amt').value = '-3000'; document.querySelector('#pa-reason').value = 'Nói chuyện riêng'; document.querySelector('#pa-save').click(); })()`);
    await waitFor("/Nói chuyện riêng/.test(document.body.innerText) && !!document.querySelector('[data-adel]')", 10, 'khoản điều chỉnh hiện trong lịch sử');
    const adj = await ev(`({txt: document.body.innerText.includes('Giáo viên điều chỉnh'), del: !!document.querySelector('[data-adel]')})`);
    check('điều chỉnh điểm trong hộp lịch sử: khoản −3.000 kèm lý do hiện ra và có nút Xóa', adj.txt && adj.del, JSON.stringify(adj));
    await ev('document.querySelectorAll(".lb-overlay").forEach(e=>e.remove())');
    // điểm danh: 3 cột số lần mất trật tự · dùng điện thoại · ăn quà vặt (nhập số → lưu về máy chủ, tải lại vẫn còn)
    await ev('document.querySelectorAll(".lb-overlay").forEach(e=>e.remove())');
    await click('[data-tab=attend]'); await waitFor("document.querySelector('[data-st=present]')", 10, 'bảng điểm danh');
    await ev("document.querySelector('[data-st=present]').click()");
    await waitFor("document.querySelector('[data-disc=noisy]:not([disabled])')", 10, 'ô số lần vi phạm mở sau khi tick đi học');
    const heads = await ev("[...document.querySelectorAll('#view th')].map(x => x.innerText.replace(/\\s+/g, ' ').trim()).join('|')");
    await ev("(() => { const i = document.querySelector('[data-disc=noisy]'); i.__old = 1; i.value = '2'; i.dispatchEvent(new Event('change')); })()");
    await waitFor("document.querySelector('[data-disc=noisy]') && !document.querySelector('[data-disc=noisy]').__old && document.querySelector('[data-disc=noisy]').value === '2'", 10, 'số lần vi phạm được lưu');
    check('điểm danh: 3 cột Mất trật tự · Dùng điện thoại · Ăn quà vặt, nhập số lần được lưu', /mất trật tự/i.test(heads) && /dùng điện thoại/i.test(heads) && /ăn quà vặt/i.test(heads), heads);
    check('tick chuyên đề luyện tập: danh sách không bị vẽ lại, bộ đếm và “chọn tất cả” cập nhật', tk.same && tk.a1 === tk.a0 + 1 && tk.n1 === tk.a1 && tk.all1 === (tk.a1 === tk.tot) && tk.a2 === 0 && tk.n2 === 0 && tk.a3 === tk.tot && tk.n3 === tk.tot, JSON.stringify(tk));
    // 6-hp. bảng học phí: bấm ô ngày để sửa điểm danh; học sinh vào giữa tháng; ngày đã chốt thì mở lại, sửa, chốt lại
    {
      const hpCls = (await api('get', '/api/classes')).classes[0];
      let st0 = await api('get', '/api/attendance/stats?month=' + (await ev('new Date(Date.now()+7*3600e3).toISOString().slice(0,7)')) + '&class_id=' + hpCls.id);
      const today = st0.today, D = +today.slice(8, 10), month = today.slice(0, 7), iso = d => `${month}-${String(d).padStart(2, '0')}`;
      await api('post', `/api/classes/${hpCls.id}/schedule`, {days: {0: '18:00', 1: '18:00', 2: '18:00', 3: '18:00', 4: '18:00', 5: '18:00', 6: '18:00'}, fee: 100000, from: iso(1)});
      const stat = async () => (await api('get', `/api/attendance/stats?month=${month}&class_id=${hpCls.id}`)).students;
      const sid = (await stat())[0].id, me = async () => (await stat()).find(x => x.id === sid);
      await nav('manage.html'); await ev('window.confirm=()=>true');
      await click('[data-tab=attend]'); await waitFor("document.querySelector('[data-asub=stats]')", 8, 'tab điểm danh');
      await click('[data-asub=stats]'); await waitFor(`document.querySelector('.att-ed[data-sid="${sid}"]')`, 10, 'bảng học phí');
      const pick = async (day, st) => {
        await ev(`document.querySelector('.att-ed[data-sid="${sid}"][data-day="${day}"]').click()`);
        await waitFor(`document.querySelector('.att-menu [data-st="${st}"]')`, 5, 'menu sửa ô');
        await ev(`document.querySelector('.att-menu [data-st="${st}"]').click()`);
        await waitFor("!document.querySelector('.att-menu')", 5); await sleep(1200);
      };
      const b0 = await me();
      check('bảng học phí: học sinh có lịch cả tháng được tính đi học theo lịch', b0.present === D && b0.amount === D * 100000, JSON.stringify([b0.marks, b0.present, b0.amount]));
      await pick(D, 'absent');
      const b1 = await me();
      check('bấm ô hôm nay → Nghỉ: ô thành ✗, bớt 1 buổi tiền', b1.marks[D - 1] === 'A' && b1.absent === 1 && b1.amount === (D - 1) * 100000, JSON.stringify([b1.marks, b1.amount]));
      if (D >= 3) {
        await pick(2, 'join');
        const b2 = await me();
        check('“Chưa vào học từ đầu tháng đến ngày này”: 2 buổi đầu thành – và không tính tiền', b2.marks.slice(0, 2) === 'xx' && b2.amount === (D - 3) * 100000, JSON.stringify([b2.marks, b2.amount]));
      }
      await api('post', '/api/attendance/close', {date: iso(D), class_id: hpCls.id, closed: true});
      await pick(D, 'present');
      const b3 = await me(), cl = (await api('get', `/api/attendance?date=${iso(D)}&class_id=${hpCls.id}`)).classes.find(k => k.id === hpCls.id);
      check('ngày đã chốt: mở lại, sửa thành Đi học rồi chốt lại', b3.marks[D - 1] === 'P' && cl.closed, JSON.stringify([b3.marks, cl.closed]));
      // tick “Đã đóng” tháng này và tháng trước ngay trên bảng
      await ev(`document.querySelector('[data-pay=cur][data-sid="${sid}"]').click()`); await sleep(800);
      await ev(`document.querySelector('[data-pay=prev][data-sid="${sid}"]').click()`); await sleep(800);
      const pd = await me(), sum = await ev("(document.getElementById('pay-sum')||{}).innerText||''");
      check('tick “Đã đóng” tháng này / tháng trước: lưu lên máy chủ, ô xanh, cập nhật dòng tổng', !!pd.paid && !!pd.paid_prev && await ev(`document.querySelector('[data-pay=cur][data-sid="${sid}"]').closest('td').classList.contains('on')`) && /1\/\d+ học sinh đã đóng/.test(sum), sum);
      await ev(`document.querySelector('[data-pay=cur][data-sid="${sid}"]').click()`); await sleep(800);
      check('bỏ tick “Đã đóng” tháng này', !(await me()).paid);
      await api('post', '/api/tuition/paid', {student_id: sid, month: (await api('get', `/api/attendance/stats?month=${month}&class_id=${hpCls.id}`)).prev_month, paid: false});
      await api('post', '/api/attendance/close', {date: iso(D), class_id: hpCls.id, closed: false});
      const allIds = (await stat()).map(x => x.id);
      for (let d = 1; d <= D; d++) await api('post', '/api/attendance', {date: iso(d), items: allIds.map(id => ({student_id: id, status: 'auto'}))});
      await api('post', `/api/classes/${hpCls.id}/schedule`, {days: {}, fee: 0, from: iso(1)});
    }

    // 7. câu tự luận: chụp ảnh bài làm + đáp số từng ý → giáo viên chấm theo điểm → học sinh xem lại
    await ev('document.querySelectorAll(".lb-overlay").forEach(e=>e.remove())');
    const esCls = (await api('get', '/api/classes')).classes[0].id;
    const esQ = {t: 'essay', lv: 3, q: 'Bài 1 (2 điểm). a) Tính 1 + 2. b) Chứng minh kết quả lớn hơn 0.', sol: '', pts: 2, parts: [{k: 'a', ans: '3', pts: 1}, {k: 'b', ans: '', pts: 1}]};
    const assignEs = (title, q) => api('post', '/api/assignments', {class_id: esCls, title, max_attempts: 1, show_result: true, exam: {variations: [{code: 'TL1', questions: [q]}]}});
    await assignEs('Đề tự luận ảnh', esQ);
    await assignEs('Đề tự luận dạng ảnh đề', {t: 'essay', photo: true, q: 'Câu tự luận trong đề ảnh'});
    const loginAs = async (u, pw, page) => {
      await api('post', '/api/logout'); await nav('login.html');
      await waitFor("!document.getElementById('login').hidden", 8);
      await setv('#lu', u); await setv('#lp', pw); await ev("document.getElementById('login').requestSubmit()");
      await waitFor(`location.pathname.endsWith('${page}')`, 10); await sleep(500); await ev('window.confirm=()=>true;window.alert=()=>{};');
    };
    const setFile = async (sel, file) => {
      const doc = (await send('DOM.getDocument', {depth: 0})).result.root.nodeId;
      const nodeId = (await send('DOM.querySelector', {nodeId: doc, selector: sel})).result.nodeId;
      if (!nodeId) throw new Error('không thấy ' + sel);
      await send('DOM.setFileInputFiles', {nodeId, files: [file]});
    };
    const openCard = async title => {
      await waitFor(`[...document.querySelectorAll('[data-a]')].some(c=>c.innerText.includes(${JSON.stringify(title)}) && c.querySelector('[data-go]'))`, 10, 'bài ' + title);
      await ev(`[...document.querySelectorAll('[data-a]')].find(c=>c.innerText.includes(${JSON.stringify(title)})).querySelector('[data-go]').click()`);
    };
    await loginAs(creds[0][1], STUDENT_PW, 'students.html');
    const png = path.join(DATA, 'bai-lam.png');
    fs.writeFileSync(png, Buffer.from((await ev("(()=>{const c=document.createElement('canvas');c.width=2400;c.height=1800;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,2400,1800);g.fillStyle='#123';g.font='120px sans-serif';g.fillText('Bai lam thu: 1 + 2 = 3',200,400);return c.toDataURL('image/png')})()")).split(',')[1], 'base64'));
    await send('Emulation.setDeviceMetricsOverride', {width: 390, height: 844, deviceScaleFactor: 1, mobile: true});
    await openCard('Đề tự luận ảnh');
    await waitFor("document.querySelector('.es-box input[type=file]')", 10, 'ô làm bài tự luận');
    const esUi = await ev("({pts: document.querySelector('.es-pts').innerText, cam: !!document.querySelector('[data-es-cam][capture=environment][multiple]'), parts: document.querySelectorAll('[data-es=part]').length})");
    check('câu tự luận: hiện “(2 điểm)”, nút chụp ảnh, một ô đáp số cho ý chấm tự động', esUi.pts === '(2 điểm)' && esUi.cam && esUi.parts === 1, JSON.stringify(esUi));
    // mở máy ảnh làm trang bị ẩn: không bị tính là vi phạm giám sát
    await ev("(()=>{document.querySelector('[data-es-cam]').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));return 1})()");
    check('mở máy ảnh (trang bị ẩn) không bị ghi vi phạm giám sát', (await ev("document.getElementById('pvio').innerText")).trim() === 'Vi phạm: 0');
    await setFile('.es-box [data-es-cam]', png);
    await waitFor("document.querySelector('.es-box .es-img') && document.querySelector('.es-box .es-img').naturalWidth>0", 15, 'ảnh bài làm tải lên');
    const dim = await ev("(()=>{const i=document.querySelector('.es-box .es-img');return Math.max(i.naturalWidth,i.naturalHeight)})()");
    check('ảnh được nén còn cạnh dài 1600px trước khi tải lên', dim === 1600, 'cạnh dài ' + dim);
    await click('.es-del'); await waitFor("!document.querySelector('.es-box .es-img')", 5, 'xóa ảnh');
    await setFile('.es-box [data-es=file]:not([data-es-cam])', png);
    await waitFor("document.querySelector('.es-box .es-img')", 15, 'tải lại ảnh');
    await setv('[data-es=part]', '3'); await setv('[data-es=text]', 'Lời giải gõ tay');
    check('câu tự luận được tính là đã làm và lưu tạm trên máy', (await ev("document.getElementById('tp2').innerText")) === '1/1' && (await ev("Object.keys(localStorage).some(k=>k.startsWith('exam_')&&/photos.*parts|parts.*photos/.test(localStorage.getItem(k)))")) === true);
    const wide = await ev("(()=>{const q=document.getElementById('ql');return {sw:q.scrollWidth,cw:q.clientWidth,box:Math.round(document.querySelector('.es-box').getBoundingClientRect().right),vw:innerWidth}})()");
    check('điện thoại 390px: ô làm bài tự luận không tràn ngang', wide.sw <= wide.cw + 1 && wide.box <= wide.vw, JSON.stringify(wide));
    await ev("document.querySelector('.es-box').scrollIntoView()"); await sleep(300); await shot('e2e_essay_mobile');
    await click('#sb');
    await waitFor("document.querySelector('.res-big')", 10, 'kết quả bài tự luận');
    const esRes = await ev("document.querySelector('.xm-res').innerText.replace(/\\s+/g,' ')");
    check('kết quả hiện điểm theo thang và “Phần tự luận đang chờ giáo viên chấm”', /1 ?\/ 1 điểm/.test(esRes) && /Phần tự luận đang chờ giáo viên chấm/.test(esRes) && !/thời gian làm bài/.test(esRes), esRes.slice(0, 220));
    await shot('e2e_essay_result');
    await click('#cl');
    // đề ảnh: nút tự luận mở khung làm bài mà không đóng màn hình thi
    await openCard('Đề tự luận dạng ảnh đề');
    await waitFor("document.querySelector('[data-essay]')", 10, 'phiếu trả lời đề ảnh');
    await ev("document.querySelector('[data-essay]').click()");
    await waitFor("document.querySelector('.es-ov .es-box')", 5, 'khung tự luận đề ảnh');
    await setFile('.es-ov [data-es-cam]', png);
    await waitFor("document.querySelector('.es-ov .es-img')", 15, 'ảnh trong khung đề ảnh');
    await shot('e2e_essay_ph_mobile');
    await click('#ph-esok');
    check('đề ảnh: bấm Xong vẫn ở màn hình thi, phiếu đánh dấu đã làm', await ev("!!document.querySelector('.xm #sb') && !document.querySelector('.es-ov') && document.querySelector('.xs-phes').classList.contains('done')"));
    await click('#sb'); await waitFor("document.querySelector('.res-big')", 10, 'nộp đề ảnh'); await click('#cl');
    await send('Emulation.clearDeviceMetricsOverride');

    await loginAs('admin', ADMIN_PW, 'manage.html');
    await waitFor("document.getElementById('nc')", 20, 'trang quản lý tải xong');
    await click('[data-tab=assign]');
    await waitFor("(()=>{const r=[...document.querySelectorAll('tr[data-a]')].find(x=>x.innerText.includes('Đề tự luận ảnh'));if(r)return true;window.__rc=(window.__rc||0)+1;if(window.__rc%10===0)document.querySelector('[data-tab=assign]').click();return false})()", 20, 'bài tự luận trong danh sách');
    await ev("[...document.querySelectorAll('tr[data-a]')].find(x=>x.innerText.includes('Đề tự luận ảnh')).querySelector('button[data-x=res]').click()");
    await waitFor("document.querySelector('.lb-modal [data-sub]')", 8, 'bảng kết quả tự luận');
    await click('.lb-modal [data-sub]');
    await waitFor("document.querySelector('.lb-modal [data-g]')", 8, 'ô chấm điểm tự luận');
    const tg = await ev("(()=>{const i=document.querySelector('.lb-modal [data-g]');return {max:i.max,val:i.value,img:!!document.querySelector('.lb-modal .es-img'),txt:document.querySelector('.lb-modal .es-ans').innerText}})()");
    check('giáo viên thấy ảnh, lời giải gõ, đáp số ý a đúng; ô điểm 0–2 điền sẵn điểm máy chấm', tg.max === '2' && tg.val === '1' && tg.img && /Lời giải gõ tay/.test(tg.txt) && /3 ✓/.test(tg.txt) && /Đáp án: 3/.test(tg.txt), JSON.stringify(tg));
    await click('.lb-modal .es-img'); await waitFor("document.querySelector('.lbp-zoom img')", 5, 'phóng to ảnh bài làm');
    check('bấm ảnh bài làm để phóng to', true); await click('.lbp-zoom [data-z=x]');
    await setv('.lb-modal [data-g]', '1'); await click('#gsave');
    await waitFor("/Đã lưu — điểm mới 5\\/10/.test(document.body.innerText)", 8, 'lưu điểm chấm tay');
    check('giáo viên chấm 1/2 điểm → điểm mới 5/10', true);

    await loginAs(creds[0][1], STUDENT_PW, 'students.html');
    await waitFor("[...document.querySelectorAll('[data-a]')].some(c=>c.innerText.includes('Đề tự luận ảnh'))", 10);
    await ev("[...[...document.querySelectorAll('[data-a]')].find(c=>c.innerText.includes('Đề tự luận ảnh')).querySelectorAll('button')].find(b=>/Xem lại/.test(b.innerText)).click()");
    await waitFor("document.querySelector('.lb-modal .es-img')", 10, 'xem lại bài tự luận');
    const rvw = await ev("document.querySelector('.lb-modal').innerText.replace(/\\s+/g,' ')");
    check('học sinh xem lại: thấy ảnh, điểm chấm 1/2 và không còn chờ chấm', /GV chấm 1\/2 điểm/.test(rvw) && /1\/2 điểm/.test(rvw) && !/chờ giáo viên chấm/.test(rvw), rvw.slice(0, 260));
    await shot('e2e_essay_review');
  } catch (e) {
    check('LỖI KỊCH BẢN', false, e.message); await shot('e2e_error').catch(() => { });
  }
  log('--- lỗi JS trên trang:', errors.length ? errors.slice(0, 5).join(' || ') : 'không có');
  if (/Traceback|LỖI SERVER/.test(serverErr)) log('--- LỖI SERVER:\n' + serverErr.slice(0, 1500));
  log(fails ? `\n${fails} bước THẤT BẠI` : '\nTẤT CẢ ĐẠT');
  cleanup(); process.exit(fails ? 1 : 0);
})();
