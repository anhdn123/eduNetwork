/* Tùy chỉnh giao diện: nền sáng/tối, màu chủ đạo, cỡ chữ. Lưu localStorage "lb.ui".
   Thuộc tính trên <html>: data-theme, data-accent, data-fs (CSS trong theme.css bám vào). */
(function () {
  'use strict';
  var KEY = 'lb.ui';
  var ACCENTS = [['indigo', '#2a2b86', 'Tím than'], ['blue', '#2563eb', 'Xanh dương'], ['teal', '#0d9488', 'Xanh ngọc'],
    ['green', '#16a34a', 'Xanh lá'], ['pink', '#db2777', 'Hồng'], ['orange', '#ea580c', 'Cam']];
  var THEMES = [['light', '☀️', 'Sáng'], ['dark', '🌙', 'Tối'], ['system', '🖥️', 'Theo máy']];
  var SIZES = [['sm', 'Nhỏ', 12], ['md', 'Vừa', 14], ['lg', 'Lớn', 16], ['xl', 'Rất lớn', 19]];
  // Điện thoại mặc định cỡ chữ lớn nhất. Lựa chọn lưu trước bản này (chưa có v) không áp cho điện thoại;
  // từ khi người dùng tự chọn lại, lưu kèm v:2 và tôn trọng lựa chọn đó.
  var PHONE = !!(window.matchMedia && matchMedia('(max-width:899px)').matches);
  var DEF = {theme: 'light', accent: 'indigo', fs: PHONE ? 'xl' : 'lg'};
  var root = document.documentElement;
  var mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;

  function has(list, v) { for (var i = 0; i < list.length; i++) if (list[i][0] === v) return true; return false; }
  function load() {
    var s = {};
    try { s = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { s = {}; }
    return {
      theme: has(THEMES, s.theme) ? s.theme : DEF.theme,
      accent: has(ACCENTS, s.accent) ? s.accent : DEF.accent,
      fs: has(SIZES, s.fs) && (s.v || !PHONE) ? s.fs : DEF.fs
    };
  }
  var state = load();

  function resolved() { return state.theme === 'system' ? (mq && mq.matches ? 'dark' : 'light') : state.theme; }
  function apply(emit) {
    var t = resolved();
    root.setAttribute('data-theme', t);
    root.setAttribute('data-accent', state.accent);
    root.setAttribute('data-fs', state.fs);
    var m = document.querySelector('meta[name=theme-color]');
    if (m) m.setAttribute('content', t === 'dark' ? '#0f1222' : '#ffffff');
    if (emit) { try { window.dispatchEvent(new CustomEvent('lb:ui', {detail: {theme: state.theme, accent: state.accent, fs: state.fs}})); } catch (e) { /* bỏ qua */ } }
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify({theme: state.theme, accent: state.accent, fs: state.fs, v: 2})); } catch (e) { /* bỏ qua */ } }
  function set(patch) {
    for (var k in patch) state[k] = patch[k];
    save(); apply(true); sync();
  }
  if (mq) {
    var onMq = function () { if (state.theme === 'system') apply(true); };
    if (mq.addEventListener) mq.addEventListener('change', onMq); else if (mq.addListener) mq.addListener(onMq);
  }
  window.addEventListener('storage', function (e) { if (e.key === KEY) { state = load(); apply(true); sync(); } });
  apply(false);

  /* ---------- Giao diện bảng chọn ---------- */
  var css = '' +
    '.ap-btn{display:inline-flex;align-items:center;justify-content:center;width:38px;height:38px;border-radius:50%;border:1px solid #e3e5ee;background:#fff;color:#1f2340;font-size:17px;line-height:1;cursor:pointer;padding:0;flex:none}' +
    '.ap-btn:hover{background:#f2f3fa}' +
    '.ap-float{position:fixed;top:calc(10px + env(safe-area-inset-top,0px));right:12px;z-index:2147483000;box-shadow:0 2px 10px rgba(20,22,60,.18)}' +
    'body:has(.lb-overlay) .ap-float{display:none}' +   /* hộp thoại đang mở: nút nổi không đè lên nút đóng × */
    '.ap-wrap{position:relative;display:inline-flex;flex:none}' +
    '.ap-panel{position:absolute;top:calc(100% + 8px);right:0;width:296px;max-width:calc(100vw / var(--ui-zoom,1) - 20px);box-sizing:border-box;background:#fff;color:#1f2340;border:1px solid #e3e5ee;border-radius:14px;box-shadow:0 12px 36px rgba(20,22,60,.22);padding:14px 16px 16px;z-index:2147483001;font-size:14px;text-align:left}' +
    '.ap-panel[hidden]{display:none}' +
    '.ap-float+.ap-panel{position:fixed;top:calc(56px + env(safe-area-inset-top,0px));right:12px}' +
    '.ap-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;font-weight:700;font-size:15px}' +
    '.ap-x{display:none;border:0;background:transparent;color:inherit;font-size:20px;line-height:1;cursor:pointer;padding:4px 8px}' +
    '.ap-sec{margin-top:12px}' +
    '.ap-lab{font-size:12px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;opacity:.65;margin-bottom:6px}' +
    '.ap-row{display:flex;gap:8px}' +
    '.ap-opt{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:48px;padding:6px 4px;border:1.5px solid #e3e5ee;border-radius:10px;background:#fff;color:inherit;font:inherit;font-size:12.5px;cursor:pointer}' +
    '.ap-opt:hover{background:#f2f3fa}' +
    '.ap-opt.on{border-color:#2a2b86;background:#eef0ff;font-weight:700}' +
    '.ap-opt .ap-ic{font-size:18px;line-height:1}' +
    '.ap-dots{display:flex;gap:10px;flex-wrap:wrap}' +
    '.ap-dot{width:34px;height:34px;border-radius:50%;border:2px solid transparent;padding:0;cursor:pointer;box-shadow:inset 0 0 0 2px #fff;position:relative}' +
    '.ap-dot.on{border-color:#1f2340}' +
    '.ap-dot.on::after{content:"✓";position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:#fff;font-size:15px;font-weight:700}' +
    '.ap-size{font-weight:700;line-height:1}' +
    '.ap-reset{margin-top:14px;width:100%;min-height:40px;border:1px solid #e3e5ee;border-radius:10px;background:transparent;color:inherit;font:inherit;font-size:13.5px;cursor:pointer}' +
    '.ap-reset:hover{background:#f2f3fa}' +
    '.ap-back{display:none}' +
    '.ap-btn:focus-visible,.ap-opt:focus-visible,.ap-dot:focus-visible,.ap-reset:focus-visible,.ap-x:focus-visible{outline:3px solid #fcaf16;outline-offset:2px}' +
    '@media (max-width:760px){' +
    '.ap-btn{width:36px;height:36px;font-size:16px}' +
    '.ap-wrap{position:static}' +
    '.ap-panel,.ap-float+.ap-panel{position:fixed;top:auto;left:0;right:0;bottom:0;width:auto;max-width:none;border-radius:18px 18px 0 0;padding:16px 18px calc(18px + env(safe-area-inset-bottom,0px));box-shadow:0 -8px 30px rgba(20,22,60,.28);max-height:80vh;overflow:auto}' +
    '.ap-x{display:block}' +
    '.ap-back{display:block;position:fixed;inset:0;background:rgba(10,12,30,.45);z-index:2147483000}' +
    '.ap-back[hidden]{display:none}' +
    '}' +
    /* nền tối */
    'html[data-theme=dark] .ap-btn{background:#1b1f3a;border-color:#363b66;color:#e8eaff}' +
    'html[data-theme=dark] .ap-btn:hover{background:#262b50}' +
    'html[data-theme=dark] .ap-panel{background:#171a33;color:#e8eaff;border-color:#363b66;box-shadow:0 12px 36px rgba(0,0,0,.6)}' +
    'html[data-theme=dark] .ap-opt{background:#1f2347;border-color:#363b66}' +
    'html[data-theme=dark] .ap-opt:hover{background:#2a2f5a}' +
    'html[data-theme=dark] .ap-opt.on{border-color:#fcaf16;background:#2d2f63}' +
    'html[data-theme=dark] .ap-dot{box-shadow:inset 0 0 0 2px #171a33}' +
    'html[data-theme=dark] .ap-dot.on{border-color:#fff}' +
    'html[data-theme=dark] .ap-reset{border-color:#363b66}' +
    'html[data-theme=dark] .ap-reset:hover{background:#2a2f5a}';
  if (!document.getElementById('ap-style')) {
    var st = document.createElement('style'); st.id = 'ap-style'; st.textContent = css;
    (document.head || root).appendChild(st);
  }

  function html() {
    var h = '<div class="ap-head"><span>Giao diện</span><button type="button" class="ap-x" aria-label="Đóng">×</button></div>';
    h += '<div class="ap-sec"><div class="ap-lab">Nền</div><div class="ap-row">';
    THEMES.forEach(function (t) { h += '<button type="button" class="ap-opt" data-ap-theme="' + t[0] + '" aria-pressed="false"><span class="ap-ic">' + t[1] + '</span>' + t[2] + '</button>'; });
    h += '</div></div><div class="ap-sec"><div class="ap-lab">Màu chủ đạo</div><div class="ap-dots">';
    ACCENTS.forEach(function (a) { h += '<button type="button" class="ap-dot" data-ap-accent="' + a[0] + '" style="background:' + a[1] + '" title="' + a[2] + '" aria-label="' + a[2] + '" aria-pressed="false"></button>'; });
    h += '</div></div><div class="ap-sec"><div class="ap-lab">Cỡ chữ</div><div class="ap-row">';
    SIZES.forEach(function (s) { h += '<button type="button" class="ap-opt" data-ap-fs="' + s[0] + '" aria-pressed="false" title="' + s[1] + '"><span class="ap-size" style="font-size:' + s[2] + 'px">A</span>' + s[1] + '</button>'; });
    h += '</div></div><button type="button" class="ap-reset" data-ap-reset>Mặc định</button>';
    return h;
  }

  var btn, panel, back, wrap;
  function sync() {
    if (!panel) return;
    var q = function (a, v) {
      Array.prototype.forEach.call(panel.querySelectorAll('[' + a + ']'), function (el) {
        var on = el.getAttribute(a) === v; el.classList.toggle('on', on); el.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    };
    q('data-ap-theme', state.theme); q('data-ap-accent', state.accent); q('data-ap-fs', state.fs);
  }
  function isOpen() { return panel && !panel.hidden; }
  var mqSheet = window.matchMedia ? matchMedia('(max-width:760px)') : null;
  /* Điện thoại: đưa bảng chọn ra <body> để không bị kẹt dưới lớp nền mờ (header tạo stacking context riêng). */
  function mount() {
    var sheet = mqSheet && mqSheet.matches;
    if (sheet) { if (panel.parentNode !== document.body || panel.previousSibling !== back) document.body.insertBefore(panel, back.nextSibling); }
    else if (panel.parentNode !== wrap) wrap.appendChild(panel);
  }
  function open() { mount(); panel.hidden = false; if (back) back.hidden = false; btn.setAttribute('aria-expanded', 'true'); sync(); }
  function close() { if (!panel) return; panel.hidden = true; if (back) back.hidden = true; btn.setAttribute('aria-expanded', 'false'); }

  function build() {
    btn = document.createElement('button');
    btn.type = 'button'; btn.id = 'ap-btn'; btn.className = 'ap-btn icon-btn';
    btn.setAttribute('aria-label', 'Giao diện'); btn.setAttribute('title', 'Giao diện');
    btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false');
    btn.textContent = '🎨';
    panel = document.createElement('div');
    panel.className = 'ap-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Tùy chỉnh giao diện'); panel.hidden = true;
    panel.innerHTML = html();
    back = document.createElement('div'); back.className = 'ap-back'; back.hidden = true;
    wrap = document.createElement('span'); wrap.className = 'ap-wrap'; wrap.id = 'ap-wrap';
    wrap.appendChild(btn); wrap.appendChild(panel);

    btn.addEventListener('click', function (e) { e.stopPropagation(); if (isOpen()) close(); else open(); });
    panel.addEventListener('click', function (e) {
      e.stopPropagation();
      var el = e.target.closest ? e.target.closest('button') : null;
      if (!el || !panel.contains(el)) return;
      if (el.classList.contains('ap-x')) { close(); return; }
      if (el.hasAttribute('data-ap-reset')) { set({theme: DEF.theme, accent: DEF.accent, fs: DEF.fs}); return; }
      if (el.hasAttribute('data-ap-theme')) set({theme: el.getAttribute('data-ap-theme')});
      else if (el.hasAttribute('data-ap-accent')) set({accent: el.getAttribute('data-ap-accent')});
      else if (el.hasAttribute('data-ap-fs')) set({fs: el.getAttribute('data-ap-fs')});
    });
    back.addEventListener('click', close);
    document.addEventListener('click', function (e) { if (isOpen() && !wrap.contains(e.target) && !panel.contains(e.target)) close(); });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && isOpen()) { close(); btn.focus(); } });
    if (mqSheet) { var onSheet = function () { if (isOpen()) mount(); }; if (mqSheet.addEventListener) mqSheet.addEventListener('change', onSheet); else if (mqSheet.addListener) mqSheet.addListener(onSheet); }
    document.body.appendChild(back);
    sync();
  }

  /* Gắn nút vào .header-actions; header có thể bị JS dựng lại (innerHTML) nên quan sát và chèn lại khi mất. */
  var obs = null, fallbackTimer = null;
  function place() {
    if (!document.body) return;
    if (!btn) build();
    var act = document.querySelector('.header-actions');
    if (act) {
      btn.classList.remove('ap-float');
      if (wrap.parentNode !== act || act.firstElementChild !== wrap) act.insertBefore(wrap, act.firstChild);
    } else if (!document.querySelector('header')) {
      if (wrap.parentNode !== document.body) document.body.appendChild(wrap);
      btn.classList.add('ap-float');
    }
  }
  function init() {
    place();
    var act = document.querySelector('.header-actions');
    if (act) {
      obs = new MutationObserver(function () { if (wrap.parentNode !== act || act.firstElementChild !== wrap) { var o = isOpen(); act.insertBefore(wrap, act.firstChild); if (o) open(); } });
      obs.observe(act, {childList: true});
    } else if (document.querySelector('header')) {
      /* header có nhưng chưa có .header-actions: chờ thêm một lúc */
      var n = 0; fallbackTimer = setInterval(function () {
        n++; if (document.querySelector('.header-actions')) { clearInterval(fallbackTimer); init(); }
        else if (n > 20) { clearInterval(fallbackTimer); if (!wrap.parentNode) { document.body.appendChild(wrap); btn.classList.add('ap-float'); } }
      }, 250);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();

  window.LBAppearance = {get: function () { return {theme: state.theme, accent: state.accent, fs: state.fs}; }, set: set};
})();
