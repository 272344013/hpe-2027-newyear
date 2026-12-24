/* 活动规则页（玩法与积分 / 排名与奖励） */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;

  var from = 'home';
  var ROOT = document.querySelector('.spa-page[data-spa-page="rules"]');

  function paintRules(tab) {
    var a = tab !== 'b';
    /* 一屏固定画布 + 面板内滚动（同排行榜）：背景/面板/按钮不随内容高度变化，内容只在框内滚动 */
    $('#b2ContentA').hidden = !a;
    $('#b2ContentB').hidden = a;
    $('#b2TabPlay').className = 'b2-btn b2-p10-tab tab-play' + (a ? ' is-on' : ' is-cream');
    $('#b2TabRank').className = 'b2-btn b2-p10-tab tab-rank tab-b' + (a ? ' is-cream' : ' is-on');
    $('#b2TabPlayImg').src = 'images/' + (a ? 'tab-play-on.webp' : 'tab-play-off.webp');
    $('#b2TabRankImg').src = 'images/' + (a ? 'tab-rank-off.webp' : 'tab-rank-on.webp');
    var scroller = ROOT ? ROOT.querySelector('.b2-scroll') : null;
    if (scroller) scroller.scrollTop = 0;
    var box = $(a ? '#b2ContentA' : '#b2ContentB');
    if (box) box.scrollTop = 0;
  }

  function back() {
    if (from === 'play') { HPE.go('play.html', { resume: 1 }); return; }
    var map = {
      home: 'home.html', rank: 'rank.html', game: 'game.html',
      redpacket: 'redpacket.html', 'redpacket-result': 'redpacket-result.html'
    };
    HPE.go(map[from] || 'home.html');
  }

  var bound = false;
  function boot() {
    if (!HPE.requireLogin()) return;
    from = HPE.query('from') || 'home';
    /* 规则页不固定曲目：跟随进入前正在播的曲目继续（单文档里 HPE.audio.current() 就是当前曲目）
       局内暂停态过来时会带着 hold，先放开再续播 */
    var followTrack = HPE.audio.current ? HPE.audio.current() : null;
    if (HPE.audio.hold) HPE.audio.hold(false);
    if (from === 'play') followTrack = followTrack || 'play';
    followTrack = followTrack || 'home';
    HPE.initAudio(followTrack);
    HPE.setupDevLogout();
    HPE.fillNick();
    paintRules(HPE.query('tab') === '2' ? 'b' : 'a');
    HPE.loadStatus();
    HPE.loadRules();
    if (bound) return;
    bound = true;

    HPE.bindActions({
      'tab-a': function () { paintRules('a'); },
      'tab-b': function () { paintRules('b'); },
      'rules-ok': function () { back(); },
      home: function () { HPE.go('home.html'); }
    }, { 'tab-a': 'tap', 'tab-b': 'tap', 'rules-ok': 'close', home: 'close' });
  }

  HPE.page('rules', { enter: boot });
})();
