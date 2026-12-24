/* 红包发放结果页 */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;

  var ROOT = document.querySelector('.spa-page[data-spa-page="redpacket-result"]');
  function paint() {
    var pkt = HPE.packet();
    HPE.$$('[data-amount]', ROOT).forEach(function (el) {
      el.textContent = HPE.money(pkt && pkt.amount ? pkt.amount : '0');
    });
  }

  function syncStatus() {
    if (HPE.route() !== 'redpacket-result') return Promise.resolve();
    return HPE.api('/api/h5/redpacket/status').then(function (st) {
      if (HPE.route() !== 'redpacket-result') return;
      if (st && st.allocated && st.amount_fen) {
        var old = HPE.packet() || {};
        HPE.setPacket({
          amount: (st.amount_fen / 100).toFixed(2),
          allocated: true, received: !!st.received, at: Date.now(), seen: old.seen || false
        });
        paint();
        if (!st.received) { HPE.replace('redpacket.html'); return; }
      } else {
        HPE.setPacket(null);
        HPE.replace('redpacket.html');
      }
    }).catch(function () { /* ignore */ });
  }

  var bound = false;
  function boot() {
    if (!HPE.requireLogin()) return;
    HPE.initAudio('home');
    HPE.setupDevLogout();
    HPE.fillNick();
    paint();
    if (!HPE.received()) { HPE.replace('redpacket.html'); return; }
    syncStatus();
    HPE.maybeWxAuth();
    if (bound) return;
    bound = true;

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) syncStatus();
    }, false);

    HPE.bindActions({
      home: function () { HPE.go('home.html'); },
      rule: function () { HPE.go('rules.html', { tab: 2, from: 'redpacket-result' }); },
      'claimed-tip': function () { /* 已领取无操作 */ }
    }, { home: 'close', rule: '' });
  }

  HPE.page('redpacket-result', { enter: boot });
})();
