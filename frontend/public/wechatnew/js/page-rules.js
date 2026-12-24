/* 活动规则页（玩法与积分 / 排名与奖励） */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;

  var from = 'home';

  function paintRules(tab) {
    var a = tab !== 'b';
    var canvas = $('#b2RulesCanvas');
    canvas.classList.toggle('is-tall-a', a);
    canvas.classList.toggle('is-tall-b', !a);
    $('#b2RulesBg').src = 'images/' + (a ? 'bg-1940.webp' : 'bg-2250.webp');
    var panel = $('#b2Panel');
    panel.className = 'b2-p10-panel ' + (a ? 'is-a' : 'is-b');
    panel.src = 'images/' + (a ? 'panel-rules-a.webp' : 'panel-rules-b.webp');
    $('#b2ContentA').hidden = !a;
    $('#b2ContentB').hidden = a;
    $('#b2TabPlay').className = 'b2-btn b2-p10-tab tab-play' + (a ? ' is-on' : ' is-cream');
    $('#b2TabRank').className = 'b2-btn b2-p10-tab tab-rank tab-b' + (a ? ' is-cream' : ' is-on');
    $('#b2TabPlayImg').src = 'images/' + (a ? 'tab-play-on.webp' : 'tab-play-off.webp');
    $('#b2TabRankImg').src = 'images/' + (a ? 'tab-rank-off.webp' : 'tab-rank-on.webp');
    $('#b2Ok').className = 'b2-btn b2-p10-ok ' + (a ? 'ok-a' : 'ok-b');
    var scroller = $('.b2-scroll');
    if (scroller) scroller.scrollTop = 0;
  }

  function back() {
    if (from === 'play') { HPE.go('play.html', { resume: 1 }); return; }
    var map = {
      home: 'home.html', rank: 'rank.html', game: 'game.html',
      redpacket: 'redpacket.html', 'redpacket-result': 'redpacket-result.html'
    };
    HPE.go(map[from] || 'home.html');
  }

  function boot() {
    if (!HPE.requireLogin()) return;
    from = HPE.query('from') || 'home';
    /* 规则页不固定曲目：跟随进入前那一页正在播的曲目续播（core/game-audio 都把当前曲目记在 hpe2027.bgm.pos） */
    var followTrack = 'home';
    try {
      var sv = JSON.parse(window.sessionStorage.getItem('hpe2027.bgm.pos') || 'null');
      if (sv && sv.t) followTrack = sv.t;
    } catch (e) { /* ignore */ }
    if (from === 'play') followTrack = 'play';
    HPE.initAudio(followTrack);
    HPE.setupDevLogout();
    HPE.fillNick();
    paintRules(HPE.query('tab') === '2' ? 'b' : 'a');
    HPE.loadStatus();
    HPE.loadRules();

    HPE.bindActions({
      'tab-a': function () { paintRules('a'); },
      'tab-b': function () { paintRules('b'); },
      'rules-ok': function () { back(); },
      home: function () { HPE.go('home.html'); }
    }, { 'tab-a': 'tap', 'tab-b': 'tap', 'rules-ok': 'close', home: 'close' });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, false);
  else boot();
})();
