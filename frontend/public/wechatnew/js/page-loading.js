/* 加载页：预加载图片、恢复会话/拉后端状态，完成后进入登录页或首页 */
(function () {
  'use strict';
  var HPE = window.HPE;

  var ready = false, readyQueue = [];
  function whenReady(fn) { if (ready) fn(); else readyQueue.push(fn); }
  function markReady() {
    ready = true;
    var q = readyQueue.slice();
    readyQueue.length = 0;
    q.forEach(function (fn) { try { fn(); } catch (e) { /* ignore */ } });
  }

  var loadingRunning = false;
  function runLoading() {
    if (loadingRunning) return;
    loadingRunning = true;

    var pctEl = HPE.$('#b2Pct');
    var fillEl = HPE.$('#b2Fill');
    var queue = [
      'images/sheep-fu-big.webp', 'images/art-home.webp', 'images/art-form.webp',
      'images/art-packet.webp', 'images/art-result.webp', 'images/art-login.webp',
      'images/title-02.webp', 'images/title-home.webp', 'images/title-profile.webp',
      'images/title-packet.webp', 'images/title-sent.webp', 'images/title-rules.webp',
      'images/panel-login.webp', 'images/panel-form.webp'
    ];
    var total = queue.length, done = 0, shown = 0, jumped = false;

    function paint(pct) {
      if (pctEl) pctEl.textContent = '加载中 ' + pct + '%';
      if (fillEl) fillEl.style.width = (5.97 * pct / 100).toFixed(3) + 'rem';
    }
    function landing() {
      if (!HPE.user()) { HPE.replace('login.html'); return; }
      var pending = null;
      try { pending = window.sessionStorage.getItem('hpe2027_pending_claim'); } catch (e) { /* ignore */ }
      var u = HPE.user();
      if (pending === '1' && u && u.openid) {
        try { window.sessionStorage.removeItem('hpe2027_pending_claim'); } catch (e) { /* ignore */ }
        HPE.replace('redpacket.html', { claim: 1 });
        return;
      }
      HPE.replace('home.html');
    }
    function jump() {
      if (jumped) return;
      jumped = true;
      window.clearInterval(timer);
      paint(100);
      window.setTimeout(function () {
        if (ready) landing(); else whenReady(landing);
      }, 240);
    }

    queue.forEach(function (src) {
      var img = new window.Image();
      img.onload = function () { done++; };
      img.onerror = function () { done++; };
      img.src = src;
    });

    paint(0);
    var timer = window.setInterval(function () {
      var target = Math.min(96, Math.round(done / total * 96));
      if (target > shown) shown = target;
      if (shown < 90) shown += 1;
      paint(Math.min(96, shown));
      if (done >= total) {
        window.clearInterval(timer);
        var pct = Math.min(96, shown);
        var tail = window.setInterval(function () {
          pct += 2;
          paint(Math.min(100, pct));
          if (pct >= 100) {
            window.clearInterval(tail);
            jump();
          }
        }, 16);
      }
    }, 30);

    window.setTimeout(jump, 8000);
  }

  function boot() {
    HPE.initAudio('home');
    HPE.setupDevLogout();
    var wxP = HPE.handleWxCode();
    Promise.all([HPE.restoreSession(), HPE.loadStatus(), HPE.loadRules(), wxP || Promise.resolve()]).then(function (res) {
      var logged = !!res[0];
      HPE.fillNick();
      if (logged) HPE.maybeWxAuth();
      markReady();
    });
    runLoading();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, false);
  else boot();
})();
