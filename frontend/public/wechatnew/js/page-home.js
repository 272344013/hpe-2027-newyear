/* 活动首页（含活动截止首页状态） */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;

  var redpackSt = null;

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
  function claimExpired() {
    return !!(redpackSt && redpackSt.claim_expired);
  }

  var ROOT = document.querySelector('.spa-page[data-spa-page="home"]');
  function paintWhen() {
    var received = HPE.received();
    HPE.$$('[data-when]', ROOT).forEach(function (el) {
      var key = el.getAttribute('data-when');
      var show;
      if (key === 'claimed' || key === 'claimed-result') show = received;
      else if (key === 'unclaimed') show = !received;
      else show = true;
      if (show) el.removeAttribute('hidden'); else el.setAttribute('hidden', 'hidden');
    });

    var blocked = claimBlocked();
    var soldOut = claimSoldOut();
    var expired = claimExpired();
    var gray = blocked || soldOut || expired;
    HPE.$$('.b2-btn[data-act="claim-home"]', ROOT).forEach(function (btn) {
      var img = $('img', btn);
      if (img) {
        var want = 'images/' + (gray ? 'btn-claimed-03.webp' : 'btn-claim-03.webp');
        if (img.getAttribute('src') !== want) img.setAttribute('src', want);
      }
      if (gray) {
        btn.classList.add('is-gray');
        btn.classList.add('is-disabled');
        btn.setAttribute('aria-disabled', 'true');
      } else {
        btn.classList.remove('is-gray');
        btn.classList.remove('is-disabled');
        btn.removeAttribute('aria-disabled');
      }
      var label = $('.b2-label', btn);
      if (label) label.textContent = soldOut ? '红包已领完' : '领取红包';
    });
    /* 活动截止首页：仅当已分配且在 24 小时有效期内、尚未领取时显示领取入口 */
    var endBtn = $('#homeEndedClaim');
    if (endBtn) {
      var showEnd = !received && !!(redpackSt && redpackSt.grace);
      if (showEnd) endBtn.removeAttribute('hidden'); else endBtn.setAttribute('hidden', 'hidden');
    }

    var chBtn = $('.b2-btn[data-act="challenge"]');
    if (chBtn) {
      var notStarted = HPE.PHASE.game === 'before';
      var gameEnded = HPE.PHASE.game === 'ended';
      var gameOff = notStarted || gameEnded;
      var chImg = $('img', chBtn);
      if (chImg) {
        var chSrc = 'images/' + (gameOff ? 'btn-ended.webp' : 'btn-challenge.webp');
        if (chImg.getAttribute('src') !== chSrc) chImg.setAttribute('src', chSrc);
      }
      if (gameOff) chBtn.classList.add('is-gray'); else chBtn.classList.remove('is-gray');
      var chLabel = $('.b2-label', chBtn);
      if (chLabel) chLabel.textContent = notStarted ? '游戏尚未开始' : (gameEnded ? '活动已结束' : '点击按钮 挑战游戏');
    }
  }

  function paintEnded() {
    var ended = HPE.ended();
    var main = $('#homeMain'), endEl = $('#homeEnded');
    if (main) main.classList.toggle('is-active', !ended);
    if (endEl) endEl.classList.toggle('is-active', ended);
  }

  function loadRedpackStatus() {
    return HPE.api('/api/h5/redpacket/status').then(function (st) {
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

  var bound = false;
  function boot() {
    if (!HPE.requireLogin()) return;
    HPE.initAudio('home');
    HPE.setupDevLogout();
    HPE.fillNick();
    redpackSt = null; rpPending = false;
    paintEnded();
    paintWhen();
    HPE.loadStatus().then(function () { paintEnded(); paintWhen(); });
    loadRedpackStatus();
    if (bound) return;
    bound = true;

    HPE.bindActions({
      challenge: function () {
        if (HPE.PHASE.game !== 'ongoing') { HPE.go('rules.html', { tab: 1, from: 'home' }); return; }
        HPE.sfx('start');
        window.setTimeout(function () { HPE.go('game.html'); }, 260);
      },
      rank: function () { HPE.go('rank.html'); },
      profile: function () { HPE.go('address.html'); },
      'claim-home': function () {
        withRedpackStatus(function () {
          /* 不符合领取条件：按钮置灰不可点，不跳规则页、不弹提示 */
          if (claimExpired() || claimBlocked() || claimSoldOut()) { paintWhen(); return; }
          HPE.go('redpacket.html');
        });
      },
      'claimed-home': function () { HPE.go('redpacket-result.html'); },
      'rules-a': function () { HPE.go('rules.html', { tab: 1, from: 'home' }); }
    }, { challenge: '', 'claim-home': '', 'rules-a': '' });
  }

  HPE.page('home', { enter: boot });
})();
