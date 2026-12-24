/* 成绩显示页（本局结算 C01 / 截止后结算 C04） */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;
  var RESULT_KEY = 'hpe2027_game_result';
  var LEVELS = ['金铃', '福包', '元宝', '锦囊', '初喜羊', '迎春羊', '招财羊', '福运满堂羊'];

  function levelName(level) {
    return LEVELS[Math.min(8, Math.max(1, level || 1)) - 1];
  }

  function loadResult() {
    var r = null;
    try { r = JSON.parse(window.sessionStorage.getItem(RESULT_KEY) || 'null'); } catch (e) { r = null; }
    if (!r) {
      var qs = parseInt(HPE.query('score') || '0', 10) || 0;
      var qb = HPE.query('best') != null ? (parseInt(HPE.query('best'), 10) || 0) : 0;
      var qm = Math.min(8, Math.max(1, parseInt(HPE.query('max') || '1', 10) || 1));
      var qr = HPE.query('rank');
      r = { score: qs, best: qb, maxLevel: qm, rank: qr ? parseInt(qr, 10) : null, activityEnded: false, counted: true };
    }
    return r;
  }

  function fill(r) {
    var ended = !!r.activityEnded;
    var page = ended ? 'C04' : 'C01';
    var prefix = ended ? 'c04' : 'c01';
    $('#page-C01').classList.toggle('active', !ended);
    $('#page-C04').classList.toggle('active', ended);
    $('#' + prefix + 'Score').textContent = HPE.fmt(r.score || 0);
    $('#' + prefix + 'Best').textContent = HPE.fmt(r.best || 0);
    $('#' + prefix + 'Max').textContent = '最高合成 ' + (r.maxLevel || 1) + ' 级 · ' + levelName(r.maxLevel);
    var hero = $('#' + prefix + 'Hero');
    if (hero) hero.src = 'images/object-l9.webp';
    var rankEl = $('#' + prefix + 'Rank');
    rankEl.textContent = (!ended && r.rank) ? String(r.rank) : '—';
    return page;
  }

  function goShare() {
    var rr = loadResult();
    if (rr) HPE.go('share.html');
    else HPE.toast('暂无可分享的本局成绩');
  }
  var bound = false;
  function boot() {
    if (!HPE.requireLogin()) return;
    HPE.initAudio('result');
    HPE.setupDevLogout();
    var r = loadResult();
    fill(r);
    HPE.sfx('score');
    if (bound) return;
    bound = true;

    HPE.on($('#c01Home'), 'click', function () { HPE.go('home.html'); });
    HPE.on($('#c01RankBtn'), 'click', function () { HPE.go('rank.html'); });
    HPE.on($('#c01Replay'), 'click', function () { HPE.go('game.html'); });
    HPE.on($('#c01Share'), 'click', goShare);
    HPE.on($('#c04Home'), 'click', function () { HPE.go('home.html'); });
    HPE.on($('#c04RankBtn'), 'click', function () { HPE.go('rank.html'); });
    HPE.on($('#c04HomeBtn'), 'click', function () { HPE.go('home.html'); });
    HPE.on($('#c04Share'), 'click', goShare);
  }

  HPE.page('result', { enter: boot });
})();
