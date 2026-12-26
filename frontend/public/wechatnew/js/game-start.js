/* 2027 HPE New Year · 好运合合乐 · 开始挑战页（B01 / A02 / U00 / U01） */
(function () {
  'use strict';


  var STAGE_W = 940, STAGE_H = 1672;

  var LEVELS = [
    { n: 1, name: '金铃', w: 170 },
    { n: 2, name: '福包', w: 204 },
    { n: 3, name: '元宝', w: 245 },
    { n: 4, name: '锦囊', w: 294 },
    { n: 5, name: '初喜羊', w: 352 },
    { n: 6, name: '迎春羊', w: 423 },
    { n: 7, name: '招财羊', w: 508 },
    { n: 8, name: '福运满堂羊', w: 609 }
  ];
  var COLLISION_RATIO = 0.4921875;            // 504 / 1024
  var TOKEN_SCALE = 1;                        // 元素整体缩放（尺寸已按级别直接写在 LEVELS 里）
  var LARGE_SCALE = 1;                        // 6~7 级额外缩放（已并入 LEVELS，保留为 1）
  var OVERFLOW_HOLD = 0.5;                    // 越线后需保持 N 秒（且所有羊都已静止）才结束
  var STILL_DIST = 3;                         // 位移式静止判定：相对锚点移动不超过 3px 视为没动
  var STILL_TIME = 0.15;                      // 连续 N 秒没动才算静止
  var MERGE_POINTS = [0, 0, 2, 4, 8, 16, 32, 64, 128];
  var MAX_SHUFFLE = 3;
  var STORAGE_BEST = 'hpe2027_best';
  var STORAGE_NAME = 'hpe2027_name';
  var TOKEN_KEY = 'hpe2027_h5_token';
  var SNAP_KEY = 'hpe2027_game_snapshot';
  var H5_ORIGIN = window.location.origin;
  var EMBEDDED = false; /* 独立页面，不再内嵌 */

  var WORLD = { left: 60, right: 880, floor: 1428, warning: 500, spawnY: 347 };
  var GRAVITY = 3750;          // 旧引擎机制：弹性 0.18 / 空气阻力 0.998
  var RESTITUTION = 0.18;
  var AIR = 0.998;
  var STEP = 1 / 120;

  var ROOT = document.querySelector('.spa-page[data-spa-page="game"]');
  var $ = function (s, r) { return (r || ROOT).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || ROOT).querySelectorAll(s)); };

  function lsGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function lsSet(key, value) {
    try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
  }

  /* ------------------------------------------------------------------ *
   *  Backend API + iframe messaging（接回真实后端）
   * ------------------------------------------------------------------ */
  function api(path, opts) {
    var headers = { 'Content-Type': 'application/json' };
    var token = localStorage.getItem(TOKEN_KEY);
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(path, {
      method: opts && opts.method ? opts.method : 'GET',
      headers: headers,
      body: opts && opts.body ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) {
        if (r.status === 401) {
          localStorage.removeItem(TOKEN_KEY);
          if (window.parent !== window) window.parent.postMessage({ type: 'hpe2027:auth-expired' }, H5_ORIGIN);
          throw new Error('登录已过期');
        }
        if (!r.ok) throw new Error((d && d.detail) || ('请求失败(' + r.status + ')'));
        return d;
      });
    });
  }
  function tellParent(type, payload) {
    if (window.parent !== window) window.parent.postMessage({ type: type, payload: payload || {} }, H5_ORIGIN);
  }

  var VER = '20261226c';
  var RESULT_KEY = 'hpe2027_game_result';
  function isDev() {
    try {
      if (new URLSearchParams(location.search).get('dev') === '1') return true;
      if (localStorage.getItem('hpe2027_dev') === '1') return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  function nav(file, params) {
    if (window.HPE && window.HPE.nav) { window.HPE.nav(file, params || {}); return; }
    var q = [];
    if (isDev()) q.push('dev=1');
    if (params) {
      for (var k in params) {
        if (Object.prototype.hasOwnProperty.call(params, k) && params[k] !== undefined && params[k] !== null) {
          q.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
        }
      }
    }
    window.location.replace(file + '?v=' + VER + (q.length ? '&' + q.join('&') : ''));
  }
  /* ------------------------------------------------------------------ *
   *  Data layer (real backend leaderboard, local mock only in standalone preview)
   * ------------------------------------------------------------------ */
  var NAMES = ['新年快乐', '福气满满', '喜气洋洋', '好运常在', '羊羊得意', '春风送福', '心想事成', '岁岁平安',
    '花开富贵', '万事如意', '笑口常开', '迎春纳福', '福星高照', '吉星拱照', '步步高升', '年年有余',
    '团团圆圆', '红红火火', '平安喜乐', '锦上添花', '大吉大利', '恭喜发财', '顺顺利利', '五福临门'];

  function boardEntry(index) { // 0-based：内嵌 H5 只用真实榜单，独立预览保留设计演示数据
    var real = state.realBoard && state.realBoard[index];
    if (real) return { name: real.nickname || real.name || '幸运小羊', score: real.best || real.score || 0 };
    if (window.parent !== window) return null;
    var name = NAMES[index % NAMES.length] + (index >= NAMES.length ? ' ' + (Math.floor(index / NAMES.length) + 1) : '');
    var score = 6880 - index * 140 - (index % 5) * 10;
    return { name: name, score: score > 100 ? score : 100 };
  }
  var BOARD_SIZE = 300;

  function boardScore(i) { var e = boardEntry(i); return e ? e.score : 0; }

  function getRank(score) {
    if (!score || score <= 0) return null;
    if (state.myRank && score >= state.personalBest) return state.myRank;
    var rank = 1;
    for (var i = 0; i < BOARD_SIZE; i++) {
      if (boardScore(i) >= score) rank++;
    }
    return rank;
  }

  /* ------------------------------------------------------------------ *
   *  Global state
   * ------------------------------------------------------------------ */
  var state = {
    screen: 'B01',
    nickname: lsGet(STORAGE_NAME) || '好运小羊',
    personalBest: parseInt(lsGet(STORAGE_BEST) || '0', 10) || 0,
    result: null,
    rulesTab: 1,
    rulesReturn: 'B01',
    preview: false,
    realBoard: [],
    myRank: null,
    activityEnded: false,
    gameBefore: false,
    rules: null,
    roundId: null
  };

  function applyLeaderboard(d) {
    if (!d) return;
    state.personalBest = d.my_best || 0;
    state.myRank = d.my_rank || null;
    state.realBoard = (d.list || []).map(function (r) {
      return { nickname: r.nickname || '幸运小羊', best: r.best || 0 };
    });
    lsSet(STORAGE_BEST, String(state.personalBest));
    if ($('#u01Best')) $('#u01Best').textContent = '个人最佳 ' + fmt(state.personalBest);
  }

  function loadH5Data() {
    return api('/api/h5/game/leaderboard').then(applyLeaderboard).catch(function () {});
  }

  function fmtRuleTime(s) {
    if (!s) return '活动公告';
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s);
    return m ? (m[1] + '年' + (+m[2]) + '月' + (+m[3]) + '日' + m[4] + ':' + m[5]) : s;
  }
  function fillRuleTimes(d) {
    var t = d.times || {};
    var map = {
      activity_start: fmtRuleTime(t.activity_start), activity_end: fmtRuleTime(t.activity_end),
      redpack_start: fmtRuleTime(t.redpack_start), redpack_end: fmtRuleTime(t.redpack_end)
    };
    var els = document.querySelectorAll('[data-time]');
    for (var i = 0; i < els.length; i++) {
      var k = els[i].getAttribute('data-time');
      if (map[k] !== undefined) els[i].textContent = map[k];
    }
  }
  function loadStatus() {
    return api('/api/h5/game/status').then(function (d) {
      state.activityEnded = d.game === 'ended';
      state.gameBefore = d.game === 'before';
      fillRuleTimes(d);
      paintStartGates();
    }).catch(function () {});
  }

  function loadRules() {
    return api('/api/h5/rules').then(function (d) { state.rules = d; }).catch(function () {});
  }
  var pageIds = ['B01', 'A02', 'U00', 'U01'];
  var pageEls = {};
  pageIds.forEach(function (id) { pageEls[id] = $('#page-' + id); });
  var stage = $('#stage');
  var toastEl = $('#toast');
  var toastTimer = null;

  /* ------------------------------------------------------------------ *
   *  Fit 940 x 1672 stage to any viewport (same logical capacity)
   * ------------------------------------------------------------------ */
  function fitRoot() {
    var vp = $('#viewport');
    var cs = getComputedStyle(vp);
    var w = vp.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    var h = vp.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    if (!w || !h) return;
    var s = Math.min(w / STAGE_W, h / STAGE_H);
    var size = Math.max(18, Math.min(100, s * 100));
    document.documentElement.style.fontSize = size + 'px';
  }

  function rootFontPx() {
    return parseFloat(getComputedStyle(document.documentElement).fontSize) || 100;
  }

  function fitStage() {
    fitRoot();
    // Layout is driven by the rem root font-size (1rem = 100 design px).
    // On tall phones the fixed-capacity board is vertically balanced, and
    // custom scrollbars are recalculated.
    var fs = rootFontPx();
    if (stage.clientHeight) {
      var designH = stage.clientHeight * 100 / fs;
      var shift = Math.max(0, (designH - STAGE_H) / 2);
      stage.style.setProperty('--game-shift', (shift / 100) + 'rem');
    }
  }
  function fitIfActive() {
    if (window.HPE && HPE.route && HPE.route() !== 'game') return;
    fitStage();
  }
  window.addEventListener('resize', fitIfActive);
  window.addEventListener('orientationchange', function () { setTimeout(fitIfActive, 160); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fitIfActive);

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1600);
  }

  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function ended() { return state.activityEnded; }
  function notStarted() { return state.gameBefore; }
  /* B01 / C02 的开始按钮：未开始/已结束都置灰并改文字 */
  function paintStartGates() {
    var ns = notStarted(), ed = ended();
    var ids = ['b01Start', 'c02Start'];
    for (var i = 0; i < ids.length; i++) {
      var btn = $('#' + ids[i]);
      if (!btn) continue;
      btn.classList.toggle('is-disabled', ns || ed);
      btn.classList.toggle('btn-grey', ns || ed);
      var lab = btn.querySelector('.btn-label');
      if (lab) lab.textContent = ns ? '游戏尚未开始' : (ed ? '活动已结束' : '开始挑战');
    }
  }
  function objectSrc(level) { return 'images/object-l' + Math.min(8, Math.max(1, level)) + '.webp'; }
  function tokenSrc(level) { return 'images/token-l' + Math.min(8, Math.max(1, level)) + '.webp'; }
  function levelName(level) { return LEVELS[Math.min(8, Math.max(1, level)) - 1].name; }
  /* ------------------------------------------------------------------ *
   *  Navigation
   * ------------------------------------------------------------------ */
  function setHash(name) {
    if (history && history.replaceState) {
      try { history.replaceState(null, '', '#' + name); } catch (e) { /* ignore */ }
    }
  }

  function showPage(id) {
    pageIds.forEach(function (k) { pageEls[k].classList.remove('active'); });
    pageEls[id].classList.add('active');
    stage.classList.toggle('game-mode', id === 'U01');
    stage.classList.toggle('c-bg-mode', id === 'C01' || id === 'C04' || id === 'C02' || id === 'C03');
  }

  function hideModals() {
    $$('.modal-layer').forEach(function (m) { m.classList.remove('show'); });
  }

  function go(name) {
    if (name !== 'B01' && name !== 'A02' && name !== 'U00' && name !== 'U01') return;
    hideModals();
    showPage(name);
    state.screen = name;
    if (name === 'U01') fillUnlockHud();
    if (name === 'B01' || name === 'A02') paintStartGates();
    GAME_AUDIO.track(name);
  }

  function goHome() {
    /* 所有"返回首页"统一回活动真正首页 */
    GAME_AUDIO.stop(0.3);
    nav('home.html');
  }

  /* ------------------------------------------------------------------ *
   *  U01 unlock dialog
   * ------------------------------------------------------------------ */
  function renderUnlock(level) {
    level = Math.max(1, Math.min(8, level || 1));
    state.unlockLevel = level;
    $('#u01UnlockToken').src = objectSrc(level);
    $('#u01UnlockName').textContent = 'Lv.' + level + ' ' + levelName(level);
  }

  function fillUnlockHud() {
    /* 独立页无对局数据：仅设计预览值，可用 ?score=&best=&level= 覆盖 */
    var params = new URLSearchParams(location.search);
    var score = params.has('score') ? (parseInt(params.get('score'), 10) || 0) : 1798;
    var best = params.has('best') ? (parseInt(params.get('best'), 10) || 0) : Math.max(state.personalBest, 2680);
    var level = Math.min(8, Math.max(1, parseInt(params.get('level') || '1', 10) || 1));
    $('#u01Score').textContent = fmt(score);
    $('#u01Best').textContent = '个人最佳 ' + fmt(best);
    renderUnlock(level);
  }

  /* ------------------------------------------------------------------ *
   *  Wiring
   * ------------------------------------------------------------------ */
  function on(id, fn) { var el = $('#' + id); if (el) el.addEventListener('click', fn); }

  function goActivityHome() {
    GAME_AUDIO.stop(0.3);
    nav('home.html');
  }
  function openRules() {
    nav('rules.html', { tab: 1, from: 'game' });
  }

  // B01 开始挑战页
  on('b01Start', function () {
    if (notStarted() || ended()) { openRules(); return; }
    nav('play.html');
  });
  on('b01Rank', function () { GAME_AUDIO.stop(0.3); nav('rank.html'); });
  on('b01Rules', openRules);
  on('b01HomeTop', goActivityHome);
  on('b01Gallery', function () { go('U00'); });

  // A02 活动已结束
  on('a02Start', openRules);
  on('a02Rank', function () { GAME_AUDIO.stop(0.3); nav('rank.html'); });
  on('a02Rules', openRules);
  on('a02HomeTop', goActivityHome);

  // U00 八级图鉴 / U01 解锁预览
  on('u00Home', goActivityHome);
  on('u00Play', function () { go('B01'); });
  on('u01Home', goActivityHome);
  on('u01Continue', function () { nav('play.html'); });
  on('u01Pause', function () { toast('请先继续挑战'); });
  on('u01Shuffle', function () { toast('请先继续挑战'); });
  on('u01Help', openRules);

  /* ------------------------------------------------------------------ *
   *  Boot
   * ------------------------------------------------------------------ */
  function enterGame() {
    fitStage();
    if (!localStorage.getItem(TOKEN_KEY)) { HPE.replace('login.html'); return; }
    HPE.initAudio();
    function start() {
      if (HPE.route() !== 'game') return;
      var name = ended() ? 'A02' : 'B01';
      showPage(name);
      state.screen = name;
      paintStartGates();
      GAME_AUDIO.track(name);
    }
    HPE.loadStatus && HPE.loadStatus();
    loadStatus().then(function () {
      api('/api/h5/me').then(function (u) {
        state.nickname = u.nickname || u.name || state.nickname;
        lsSet(STORAGE_NAME, state.nickname);
        start();
      }).catch(start);
    }).catch(start);
  }

  HPE.page('game', { enter: enterGame });
})();
