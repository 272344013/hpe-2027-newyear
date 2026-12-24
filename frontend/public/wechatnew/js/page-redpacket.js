/* 红包领取页（含金额弹层 / 商家转账拉起） */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;
  var $$ = HPE.$$;

  var claiming = false;
  var receiving = false;
  var redpackSt = null;
  var receivedPollTimer = null;
  var ROOT = document.querySelector('.spa-page[data-spa-page="redpacket"]');

  function claimExpired() { return !!(redpackSt && redpackSt.claim_expired); }
  function claimBlocked() {
    if (!redpackSt) return false;
    if (redpackSt.grace) return false;
    return !redpackSt.has_played || redpackSt.redpack_phase !== 'ongoing';
  }
  function claimSoldOut() {
    if (!redpackSt || redpackSt.grace || redpackSt.allocated || claimExpired()) return false;
    if (claimBlocked()) return false;
    return !!redpackSt.sold_out;
  }

  function paintWhen() {
    var received = HPE.received();
    $$('[data-when]', ROOT).forEach(function (el) {
      var key = el.getAttribute('data-when');
      var show = (key === 'claimed' || key === 'claimed-result') ? received : (key === 'unclaimed' ? !received : true);
      if (show) el.removeAttribute('hidden'); else el.setAttribute('hidden', 'hidden');
    });
    var pkt = HPE.packet();
    $$('[data-amount]', ROOT).forEach(function (el) {
      el.textContent = HPE.money(pkt && pkt.amount ? pkt.amount : '0');
    });
    var blocked = claimBlocked();
    var soldOut = claimSoldOut();
    var expired = claimExpired();
    var gray = blocked || soldOut || expired;
    var btn = $('.b2-btn[data-act="claim"]');
    if (btn) {
      var img = $('img', btn);
      if (img) {
        var want = 'images/' + (gray ? 'btn-claimed-03.webp' : 'btn-claim-03.webp');
        if (img.getAttribute('src') !== want) img.setAttribute('src', want);
      }
      if (gray) btn.classList.add('is-gray'); else btn.classList.remove('is-gray');
      var label = $('.b2-label', btn);
      if (label) label.textContent = soldOut ? '红包已领完' : '领取红包';
    }
    /* 金额弹层「领取」按钮：已到账后变灰显示「已领取」，不再可点 */
    var rbtn = $('.b2-btn[data-act="receive"]');
    if (rbtn) {
      var rimg = $('img', rbtn);
      if (rimg) rimg.style.filter = received ? 'grayscale(1)' : '';
      if (received) rbtn.classList.add('is-gray'); else rbtn.classList.remove('is-gray');
      var rlabel = $('.b2-label', rbtn);
      if (rlabel) rlabel.textContent = received ? '已领取' : '领取';
    }
  }

  function loadRedpackStatus(force) {
    return HPE.api('/api/h5/redpacket/status' + (force ? '?force=1' : '')).then(function (st) {
      redpackSt = st;
      if (st.allocated && st.amount_fen) {
        var old = HPE.packet() || {};
        HPE.setPacket({
          amount: (st.amount_fen / 100).toFixed(2),
          allocated: true, received: !!st.received, at: Date.now(), seen: old.seen || false
        });
      } else {
        HPE.setPacket(null);
      }
      paintWhen();
      return st;
    }).catch(function () { return null; });
  }

  var rpPending = false;
  function withRedpackStatus(fn) {
    if (redpackSt) { fn(); return; }
    if (rpPending) return;
    rpPending = true;
    loadRedpackStatus().then(function () { rpPending = false; fn(); });
  }

  function openAmountSheet() {
    var sheet = document.getElementById('b2SheetAmount');
    if (sheet) sheet.classList.add('is-open');
    $('.b2-app').classList.add('b2-is-locked');
    HPE.sfx('reveal');
  }
  function closeAmountSheet() {
    var sheet = document.getElementById('b2SheetAmount');
    if (sheet) sheet.classList.remove('is-open');
    $('.b2-app').classList.remove('b2-is-locked');
  }

  /* 拉起微信收款页后轮询：用户点了「开」钱到账(received=true)才停，最多约 40 秒 */
  function pollReceived() {
    if (receivedPollTimer) window.clearInterval(receivedPollTimer);
    var tries = 0;
    receivedPollTimer = window.setInterval(function () {
      tries++;
      HPE.api('/api/h5/redpacket/status').then(function (st) {
        redpackSt = st;
        if (st && st.received) {
          window.clearInterval(receivedPollTimer); receivedPollTimer = null;
          HPE.setPacket({ amount: (st.amount_fen / 100).toFixed(2), allocated: true, received: true, at: Date.now(), seen: true });
          paintWhen();
          HPE.replace('redpacket-result.html');
          return;
        }
        if (tries >= 20) { window.clearInterval(receivedPollTimer); receivedPollTimer = null; }
      }).catch(function () { /* ignore */ });
    }, 3000);
  }

  /* 点「领取红包」：分配金额后自动发起转账，再弹金额层；层上「领取」= 拉起微信收款页 */
  function claimPacket() {
    if (claiming) return;
    if (claimExpired()) { HPE.toast('红包超过24小时未领取，领取超时。', 'warn'); return; }
    if (redpackSt && redpackSt.has_played === false) { HPE.toast('请先完成一场游戏后再领取红包'); return; }
    if (claimSoldOut()) { HPE.toast('红包已领完'); return; }
    claiming = true;
    HPE.sfx('unwrap');

    HPE.api('/api/h5/redpacket/allocate', { method: 'POST' }).then(function (st) {
      redpackSt = st;
      if (st.received) {
        claiming = false;
        HPE.setPacket({ amount: (st.amount_fen / 100).toFixed(2), allocated: true, received: true, at: Date.now(), seen: true });
        paintWhen();
        HPE.replace('redpacket-result.html');
        return;
      }
      return HPE.api('/api/h5/redpacket/receive', { method: 'POST' }).then(function (st2) {
        claiming = false;
        redpackSt = st2;
        HPE.setPacket({
          amount: (st2.amount_fen / 100).toFixed(2),
          allocated: true, received: !!st2.received, at: Date.now(), seen: false
        });
        paintWhen();
        openAmountSheet();
      });
    }).catch(function (e) {
      claiming = false;
      var msg = e && e.message ? e.message : '领取失败';
      if (msg.indexOf('未绑定微信') >= 0 && /MicroMessenger/i.test(navigator.userAgent)) {
        try { window.sessionStorage.setItem('hpe2027_pending_claim', '1'); } catch (err) { /* ignore */ }
        HPE.toast('正在重新获取微信授权…');
        HPE.maybeWxAuth(true);
        return;
      }
      HPE.toast(msg);
      loadRedpackStatus();
    });
  }

  /* 弹层「领取」按钮：转账已在分配时自动发起，这里只负责拉起微信收款确认页 */
  function receivePacket() {
    if (receiving) return;
    if (HPE.received()) { HPE.replace('redpacket-result.html'); return; }
    var st = redpackSt || {};
    if (st.mode === 'mock') { HPE.replace('redpacket-result.html'); return; }
    if (!st.package_info) {
      loadRedpackStatus().then(function (s) {
        if (s && s.package_info) receivePacket();
        else HPE.replace('redpacket-result.html');
      });
      return;
    }
    if (!/MicroMessenger/i.test(navigator.userAgent)) return;
    receiving = true;
    HPE.openTransfer(st.package_info, st.mch_id, st.appid, function (cancelled, reason) {
      receiving = false;
      if (!cancelled && reason !== 'no-bridge' && reason !== 'error') {
        pollReceived();
      }
      loadRedpackStatus(true);
    });
  }

  /* 回到前台 / 从微信收款页返回：跳过节流立刻查一次，已到账直接进结果页 */
  function refreshOnVisible() {
    if (document.hidden || HPE.route() !== 'redpacket') return;
    loadRedpackStatus(true).then(function (st) {
      if (!st || !st.received) return;
      if (receivedPollTimer) { window.clearInterval(receivedPollTimer); receivedPollTimer = null; }
      HPE.replace('redpacket-result.html');
    });
  }

  var bound = false;
  function boot() {
    if (!HPE.requireLogin()) return;
    HPE.initAudio('home');
    HPE.setupDevLogout();
    HPE.fillNick();
    loadRedpackStatus();
    HPE.maybeWxAuth();
    if (bound) { checkClaimParam(); return; }
    bound = true;

    document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshOnVisible(); }, false);
    window.addEventListener('pageshow', function () { refreshOnVisible(); }, false);

    HPE.bindActions({
      home: function () { HPE.go('home.html'); },
      claim: function () {
        withRedpackStatus(function () {
          if (claimExpired()) { HPE.toast('红包超过24小时未领取，领取超时。', 'warn'); return; }
          if (claimBlocked()) { HPE.go('rules.html', { tab: 2, from: 'redpacket' }); return; }
          if (claimSoldOut()) { HPE.toast('红包已领完'); return; }
          claimPacket();
        });
      },
      'claimed-home': function () { HPE.go('redpacket-result.html'); },
      rule: function () { HPE.go('rules.html', { tab: 2, from: 'redpacket' }); },
      receive: receivePacket,
      'amount-close': function () { closeAmountSheet(); HPE.go('redpacket.html'); }
    }, { home: 'close', claim: '', rule: '', 'amount-close': 'close', receive: '' });
    checkClaimParam();
  }
  /* 授权兜底回来：自动继续领取 */
  function checkClaimParam() {
    if (HPE.query('claim') !== '1') return;
    var u = HPE.user();
    if (u && u.openid) {
      window.setTimeout(function () {
        if (HPE.route() !== 'redpacket') return;
        withRedpackStatus(function () { claimPacket(); });
      }, 600);
    }
  }
  function leave() {
    if (receivedPollTimer) { window.clearInterval(receivedPollTimer); receivedPollTimer = null; }
  }

  HPE.page('redpacket', { enter: boot, leave: leave });
})();
