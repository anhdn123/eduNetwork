/* Hiệu ứng Noel: tuyết rơi, ông già Noel đi xe tuần lộc, đèn nhấp nháy, mũ Noel trên logo.
   Chỉ bật từ 01/12 đến hết 06/01 (giờ Việt Nam). Ép bật: ?festive=1 hoặc localStorage lb.festive=force.
   Tắt/bật bằng nút ❄ (lưu lb.festive=off). */
(function () {
  'use strict';
  if (window.__lbFestive) return;
  window.__lbFestive = true;

  var KEY = 'lb.festive';
  function store(v) { try { if (v == null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch (e) {} }
  function load() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }

  // Mùa Noel theo giờ Việt Nam
  function inSeason() {
    try {
      var p = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', month: 'numeric', day: 'numeric' }).formatToParts(new Date());
      var m = 0, d = 0;
      p.forEach(function (x) { if (x.type === 'month') m = +x.value; if (x.type === 'day') d = +x.value; });
      return m === 12 || (m === 1 && d <= 6);
    } catch (e) { var n = new Date(); return n.getMonth() === 11 || (n.getMonth() === 0 && n.getDate() <= 6); }
  }
  var force = false;
  try {
    var q = new URLSearchParams(location.search).get('festive');
    if (q === '1') { force = true; }
    else if (q === '0') { store('off'); }
  } catch (e) {}
  if (load() === 'force') force = true;
  if (!force && !inSeason()) return;

  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var root = document.documentElement;
  var enabled = load() !== 'off';
  var examOn = false;

  var canvas, ctx, W = 0, H = 0, dpr = 1, flakes = [], raf = 0, last = 0, flyTimer = 0, flyEl = null, flyAnims = [];

  function isMobile() { return window.innerWidth < 760; }

  /* ---------- Tuyết ---------- */
  function makeFlake(top) {
    var r = Math.random();
    return {
      x: Math.random() * W, y: top ? -10 - Math.random() * H : Math.random() * H,
      r: r < .6 ? 1 + Math.random() * 1.2 : (r < .9 ? 2.2 + Math.random() * 1.4 : 3.6 + Math.random() * 1.6),
      vy: 0, ph: Math.random() * 6.28, sw: .3 + Math.random() * .9, a: .45 + Math.random() * .5
    };
  }
  function flakeCount() { return isMobile() ? 45 : 110; }
  function resize() {
    if (!canvas) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var n = flakeCount();
    while (flakes.length < n) flakes.push(makeFlake(false));
    flakes.length = n;
  }
  function frame(t) {
    raf = 0;
    if (!running()) return;
    var dt = Math.min(48, t - (last || t)) / 16.7; last = t;
    ctx.clearRect(0, 0, W, H);
    for (var i = 0; i < flakes.length; i++) {
      var f = flakes[i];
      f.ph += .012 * dt * f.sw;
      f.y += (.35 + f.r * .3) * dt;
      f.x += Math.sin(f.ph) * .45 * f.sw * dt;
      if (f.y > H + 8) { f.y = -8; f.x = Math.random() * W; }
      if (f.x > W + 8) f.x = -8; else if (f.x < -8) f.x = W + 8;
      // mờ dần khi gần đáy
      var fade = f.y > H * .85 ? Math.max(0, (H - f.y) / (H * .15)) : 1;
      ctx.globalAlpha = f.a * fade;
      ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.2832); ctx.fillStyle = '#fff'; ctx.fill();
      if (f.r > 3) { ctx.globalAlpha *= .35; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * 1.8, 0, 6.2832); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
    raf = requestAnimationFrame(frame);
  }
  function running() { return enabled && !examOn && !document.hidden && !reduce; }
  function kick() { if (!raf && canvas && running()) { last = 0; raf = requestAnimationFrame(frame); } }

  /* ---------- Xe tuần lộc (SVG tự vẽ) ---------- */
  function deer(x, nose) {
    return '<g transform="translate(' + x + ',6)"><use href="#fx-deer"/>' +
      (nose ? '<circle class="fx-nose" cx="9" cy="37" r="4.5" fill="#ff3b3b"/>' : '') + '</g>';
  }
  var SVG = '<svg viewBox="0 0 540 130" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">' +
    '<defs>' +
    '<symbol id="fx-deer" viewBox="0 0 84 90" width="84" height="90" overflow="visible">' +
      '<g class="fx-leg fx-lb"><rect x="58" y="52" width="6" height="26" rx="3" fill="#8a5a33"/></g>' +
      '<g class="fx-leg fx-lf"><rect x="30" y="52" width="6" height="26" rx="3" fill="#8a5a33"/></g>' +
      '<ellipse cx="48" cy="46" rx="28" ry="14" fill="#a8703f"/>' +
      '<ellipse cx="46" cy="52" rx="20" ry="7" fill="#c99363" opacity=".7"/>' +
      '<g class="fx-leg fx-rb"><rect x="50" y="52" width="6" height="26" rx="3" fill="#a8703f"/></g>' +
      '<g class="fx-leg fx-rf"><rect x="22" y="52" width="6" height="26" rx="3" fill="#a8703f"/></g>' +
      '<path d="M73 40 q9 -4 8 6 q-6 -2 -8 -3z" fill="#e8d6c0"/>' +
      '<path d="M24 38 q-6 -14 -3 -20 q6 -4 14 4 q4 10 -2 18z" fill="#a8703f"/>' +
      '<ellipse cx="14" cy="26" rx="12" ry="10" fill="#a8703f"/>' +
      '<ellipse cx="8" cy="31" rx="6" ry="5" fill="#d9b48a"/>' +
      '<circle cx="14" cy="23" r="2" fill="#2b1b10"/><circle cx="14.6" cy="22.4" r=".7" fill="#fff"/>' +
      '<path d="M16 17 q-1 -9 -7 -13 M12 8 q-6 -1 -8 -5 M16 17 q4 -9 11 -11 M22 9 q5 0 8 -3" stroke="#6b4423" stroke-width="3" stroke-linecap="round" fill="none"/>' +
      '<path d="M20 15 q4 -3 8 1 l-2 5z" fill="#8a5a33"/>' +
    '</symbol>' +
    '<radialGradient id="fx-glow"><stop offset="0" stop-color="#ff5a5a" stop-opacity=".9"/><stop offset="1" stop-color="#ff5a5a" stop-opacity="0"/></radialGradient>' +
    '</defs>' +
    // dây cương
    '<path d="M70 44 Q150 52 240 48 T330 64" stroke="#fcaf16" stroke-width="1.6" fill="none"/>' +
    '<path d="M70 50 Q150 58 240 54 T330 68" stroke="#d8941a" stroke-width="1.2" fill="none"/>' +
    '<circle cx="12" cy="43" r="14" fill="url(#fx-glow)" class="fx-glow"/>' +
    deer(0, true) + deer(92, false) + deer(184, false) +
    // xe trượt
    '<g class="fx-sleigh" transform="translate(290,18)">' +
      '<path d="M0 86 Q-10 80 -4 70" stroke="#fcaf16" stroke-width="4" fill="none" stroke-linecap="round"/>' +
      '<path d="M0 88 H150 Q164 88 160 76" stroke="#fcaf16" stroke-width="4" fill="none" stroke-linecap="round"/>' +
      '<path d="M22 88 V76 M78 88 V76 M128 88 V76" stroke="#fcaf16" stroke-width="3" stroke-linecap="round"/>' +
      '<path d="M6 46 H146 Q150 76 128 78 H26 Q6 76 6 46z" fill="#d6262c"/>' +
      '<path d="M6 46 H146" stroke="#fcaf16" stroke-width="5" stroke-linecap="round"/>' +
      '<path d="M14 62 H138" stroke="#fcaf16" stroke-width="3" stroke-linecap="round" opacity=".9"/>' +
      '<path d="M120 46 Q136 40 150 22 Q150 40 146 46z" fill="#b81e24"/>' +
      // quà
      '<rect x="102" y="26" width="22" height="20" rx="3" fill="#2a2b86"/><path d="M113 26 V46 M102 36 H124" stroke="#fcaf16" stroke-width="3"/>' +
      '<rect x="124" y="32" width="16" height="14" rx="3" fill="#18a67a"/><path d="M132 32 V46" stroke="#fff" stroke-width="2.5"/>' +
      // ông già Noel
      '<g class="fx-santa">' +
        '<path d="M44 48 Q46 24 66 22 Q86 24 88 48z" fill="#e8353b"/>' +
        '<circle cx="66" cy="18" r="13" fill="#f6c9a0"/>' +
        '<path d="M52 20 Q66 6 80 20 L80 28 Q66 40 52 28z" fill="#fff"/>' +
        '<path d="M53 24 Q66 40 79 24 Q80 44 66 46 Q52 44 53 24z" fill="#fff"/>' +
        '<ellipse cx="66" cy="21" rx="6" ry="4.5" fill="#f6c9a0"/>' +
        '<circle cx="62" cy="19" r="1.4" fill="#2b1b10"/><circle cx="70" cy="19" r="1.4" fill="#2b1b10"/>' +
        '<circle cx="66" cy="23" r="2.6" fill="#f0a58a"/>' +
        '<path d="M53 12 Q66 -6 82 8 L80 14 Q66 6 53 16z" fill="#e8353b"/>' +
        '<rect x="52" y="10" width="30" height="7" rx="3.5" fill="#fff" transform="rotate(-8 66 14)"/>' +
        '<circle cx="84" cy="2" r="5" fill="#fff"/>' +
        '<path d="M46 50 H88" stroke="#222" stroke-width="5"/><rect x="62" y="47" width="8" height="7" rx="1.5" fill="#fcaf16"/>' +
        '<g class="fx-wave"><path d="M50 36 Q34 30 28 14" stroke="#e8353b" stroke-width="9" stroke-linecap="round" fill="none"/><circle cx="27" cy="11" r="6" fill="#fff"/></g>' +
      '</g>' +
    '</g>' +
    // vệt lấp lánh phía sau
    '<g class="fx-trail">' +
      '<path class="fx-st s1" d="M458 70 l3 8 8 3 -8 3 -3 8 -3 -8 -8 -3 8 -3z" fill="#fcaf16"/>' +
      '<path class="fx-st s2" d="M486 52 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5z" fill="#fff"/>' +
      '<path class="fx-st s3" d="M510 86 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" fill="#ffe08a"/>' +
      '<circle class="fx-st s4" cx="440" cy="92" r="3" fill="#fff"/>' +
      '<circle class="fx-st s5" cx="528" cy="68" r="2.5" fill="#fcaf16"/>' +
      '<circle class="fx-st s2" cx="470" cy="104" r="2" fill="#fff"/>' +
    '</g></svg>';

  function ensureFly() {
    if (flyEl) return flyEl;
    flyEl = document.createElement('div');
    flyEl.className = 'fx-fly';
    flyEl.innerHTML = '<div class="fx-bob"><div class="fx-flip">' + SVG + '</div></div>';
    const sky = document.createElement('div');   // khung cố định cắt phần xe bay ra ngoài màn hình (không sinh thanh cuộn ngang trên điện thoại)
    sky.className = 'fx-sky';
    sky.appendChild(flyEl);
    document.body.appendChild(sky);
    return flyEl;
  }
  function cancelFly() {
    flyAnims.forEach(function (a) { try { a.cancel(); } catch (e) {} });
    flyAnims = [];
    if (flyEl) flyEl.style.display = 'none';
  }
  function fly() {
    clearTimeout(flyTimer);
    if (reduce || !document.body) return;
    if (!running()) { flyTimer = setTimeout(fly, 5000); return; }
    var el = ensureFly();
    var bob = el.firstChild, flip = bob.firstChild;
    var w = isMobile() ? 170 : 260, h = w * 130 / 540;
    var dur = 12000 + Math.random() * 4000;
    var ltr = Math.random() < .25;
    var topPct = 8 + Math.random() * 22;
    el.style.cssText = 'display:block;width:' + w + 'px;height:' + h + 'px;top:' + (topPct * window.innerHeight / 100) + 'px;left:0';
    flip.style.transform = ltr ? 'scaleX(-1)' : 'none';
    var vw = window.innerWidth;
    var from = ltr ? -w - 20 : vw + 20, to = ltr ? vw + 20 : -w - 20;
    var amp = 14 + Math.random() * 10, kf = [];
    for (var i = 0; i <= 8; i++) kf.push({ transform: 'translateY(' + (Math.sin(i / 8 * Math.PI * 2 * 1.5) * amp).toFixed(1) + 'px)' });
    flyAnims = [
      el.animate([{ transform: 'translateX(' + from + 'px)' }, { transform: 'translateX(' + to + 'px)' }], { duration: dur, easing: 'linear', fill: 'forwards' }),
      bob.animate(kf, { duration: dur, easing: 'ease-in-out' })
    ];
    flyAnims[0].onfinish = function () { el.style.display = 'none'; flyAnims = []; flyTimer = setTimeout(fly, 60000 + Math.random() * 60000); };
  }
  function scheduleFly(ms) { clearTimeout(flyTimer); if (!reduce) flyTimer = setTimeout(fly, ms); }

  /* ---------- Nút bật/tắt ---------- */
  var btn;
  function makeBtn() {
    btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'fx-btn'; btn.textContent = '❄';
    btn.setAttribute('aria-label', 'Tắt/bật hiệu ứng tuyết');
    btn.addEventListener('click', function () { enabled = !enabled; store(enabled ? (force ? 'force' : null) : 'off'); apply(); });
    document.body.appendChild(btn);
  }

  function apply() {
    root.classList.toggle('fx-on', enabled);
    if (btn) { btn.classList.toggle('fx-off', !enabled); btn.title = enabled ? 'Tắt hiệu ứng tuyết' : 'Bật hiệu ứng tuyết'; btn.setAttribute('aria-pressed', enabled ? 'true' : 'false'); }
    if (canvas) canvas.style.display = (enabled && !examOn) ? 'block' : 'none';
    if (running()) { kick(); if (!flyTimer && !flyAnims.length) scheduleFly(3000); }
    else { if (raf) { cancelAnimationFrame(raf); raf = 0; } if (!enabled || examOn) { clearTimeout(flyTimer); flyTimer = 0; cancelFly(); } }
  }

  /* ---------- Phát hiện đang làm bài ---------- */
  function checkExam() {
    var on = !!document.querySelector('.xm, .xm-ov, .lbp-zoom');
    if (on !== examOn) { examOn = on; root.classList.toggle('fx-pause', on); apply(); }
  }

  function init() {
    if (!reduce) {
      canvas = document.createElement('canvas');
      canvas.className = 'fx-snow'; canvas.setAttribute('aria-hidden', 'true');
      document.body.appendChild(canvas);
      ctx = canvas.getContext('2d');
      resize();
      var rt = 0;
      window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(resize, 150); });
    }
    makeBtn();
    checkExam();
    apply();
    try { new MutationObserver(checkExam).observe(document.body, { childList: true, subtree: true }); } catch (e) { setInterval(checkExam, 1000); }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { if (raf) { cancelAnimationFrame(raf); raf = 0; } flyAnims.forEach(function (a) { try { a.pause(); } catch (e) {} }); }
      else { kick(); flyAnims.forEach(function (a) { try { a.play(); } catch (e) {} }); }
    });
  }
  if (document.body) init(); else document.addEventListener('DOMContentLoaded', init);
})();
