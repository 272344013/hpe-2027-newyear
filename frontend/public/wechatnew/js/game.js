/* 2027 HPE New Year · 好运合合乐
   Static WeChat H5 game + 13 UI states, 940 x 1672 logical canvas. */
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
  var EMBEDDED = window.parent !== window;

  var WORLD = { left: 60, right: 880, floor: 1428, warning: 500, spawnY: 347 };
  var GRAVITY = 3750;          // 旧引擎机制：弹性 0.18 / 空气阻力 0.998
  var RESTITUTION = 0.18;
  var AIR = 0.998;
  var STEP = 1 / 120;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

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
    updateHud();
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

  var pageIds = ['B01', 'A02', 'U00', 'U01', 'GAME', 'C01', 'C04', 'C02', 'C03', 'RULES'];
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
    updateRankThumb();
    updateRuleThumb();
  }
  window.addEventListener('resize', fitStage);
  window.addEventListener('orientationchange', function () { setTimeout(fitStage, 160); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fitStage);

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
  function objectSrc(level) { return '../images/object-l' + Math.min(8, Math.max(1, level)) + '.webp'; }
  function tokenSrc(level) { return '../images/token-l' + Math.min(8, Math.max(1, level)) + '.webp'; }
  function levelName(level) { return LEVELS[Math.min(8, Math.max(1, level)) - 1].name; }

  /* ------------------------------------------------------------------ *
   *  Audio
   *  资源：../res/bgm/{home,play,result}.mp3、../res/sfx/*.mp3
   *  静音开关与第二批共用同一个 key（hpe2027.b2.muted），本页只读不写。
   * ------------------------------------------------------------------ */
  var STORAGE_MUTED = 'hpe2027.b2.muted';
  var RES_ROOT = '../res/';

  var AUDIO = {
    bgmGain: 0.48,
    sfxGain: 0.85,
    fade: 0.3,          /* 切换配乐时的交叉淡化 */
    endFade: 0.9,       /* 一局结束：局内音乐淡出，给成绩页留出切换时间 */
    holdFade: 0.25,     /* 暂停 / 局内读规则：音乐淡停 */
    /* 画面 -> 配乐。规则页沿用进入前的配乐，故不在此表 */
    trackOf: {
      B01: 'home', A02: 'home', U00: 'home', C02: 'home',
      U01: 'play', B02: 'play', B03: 'play', B04: 'play', B05: 'play',
      C01: 'result', C04: 'result', C03: 'result'
    },
    /* 同一音效最小间隔（毫秒），取 cues.json 中的时长，避免叠播 */
    gap: {
      start: 795, drop: 169, land: 140, merge: 70, line: 465,
      end: 990, shuffle: 695, pause: 318, resume: 341,
      score: 1366, rank: 545, poster: 654
    }
  };

  var actx = null, master = null, bgmBus = null, sfxBus = null;
  var bufCache = {}, bufLoading = {};
  var curTrack = null, curSrc = null, curGain = null;
  var wantTrack = null, unlocked = false, held = false;
  var restorePending = false;   /* 从后台/浮窗回来：等待重建当前曲目 */
  var hiddenSuspended = false;  /* 页面隐藏时挂起过 AudioContext */
  var needGestureRebuild = false; /* 页面隐藏过：回来后的第一次手势强制重建 AudioContext */
  var playGen = 0;              /* 播放代次：每次停/切/重建都递增，异步解码回调只认最新代次，避免重复建声源 */
  var restoreTimer = 0;         /* 恢复定时器：同一轮恢复只允许一条定时重试 */
  var lastAt = {}, sfxWaiting = 0, playCount = {}, muted = readMuted();

  function readMuted() {
    try {
      return JSON.parse(window.localStorage.getItem(STORAGE_MUTED) || 'false') === true;
    } catch (e) { return false; }
  }

  function ensureCtx() {
    if (actx) return actx;
    var Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    try {
      actx = new Ctor();
      master = actx.createGain();
      master.gain.value = muted ? 0 : 1;
      master.connect(actx.destination);
      bgmBus = actx.createGain();
      bgmBus.gain.value = held ? 0 : AUDIO.bgmGain;
      bgmBus.connect(master);
      sfxBus = actx.createGain();
      sfxBus.gain.value = AUDIO.sfxGain;
      sfxBus.connect(master);
    } catch (e) { actx = null; }
    return actx;
  }

  /* 首次手势内创建 / 恢复 AudioContext，微信与 iOS 都要求 */
  function unlock() {
    if (unlocked) return;
    if (!ensureCtx()) return;
    if (actx.state === 'suspended' && actx.resume) {
      try { actx.resume(); } catch (e) { /* ignore */ }
    }
    unlocked = true;
  }

  function loadBuf(name, cb) {
    if (bufCache[name]) { cb(bufCache[name]); return; }
    if (!ensureCtx()) return;
    if (bufLoading[name]) { bufLoading[name].push(cb); return; }
    bufLoading[name] = [cb];
    var url = RES_ROOT + (name.indexOf('bgm:') === 0
      ? 'bgm/' + name.slice(4) + '.mp3'
      : 'sfx/' + name + '.mp3') + '?v=20261217w';
    var done = function (buf) {
      if (buf) bufCache[name] = buf;
      var list = bufLoading[name] || [];
      delete bufLoading[name];
      for (var i = 0; i < list.length; i++) list[i](buf || null);
    };
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      xhr.responseType = 'arraybuffer';
      xhr.onload = function () {
        if (xhr.status && xhr.status >= 400) { done(null); return; }
        try {
          var okFn = function (buf) { done(buf); };
          var errFn = function () { done(null); };
          var r = actx.decodeAudioData(xhr.response, okFn, errFn);
          if (r && r.then) r.then(okFn, errFn);
        } catch (e) { done(null); }
      };
      xhr.onerror = function () { done(null); };
      xhr.send();
    } catch (e) { done(null); }
  }

  function ramp(node, to, sec) {
    if (!node || !actx) return;
    try {
      var t = actx.currentTime;
      node.gain.cancelScheduledValues(t);
      node.gain.setValueAtTime(node.gain.value, t);
      node.gain.linearRampToValueAtTime(to, t + sec);
    } catch (e) { /* ignore */ }
  }

  function stopSource(sec) {
    playGen++;
    if (restoreTimer) { window.clearTimeout(restoreTimer); restoreTimer = 0; }
    var src = curSrc, g = curGain;
    curSrc = null;
    curGain = null;
    curTrack = null;
    if (!src || !actx) return;
    try {
      var t0 = actx.currentTime;
      g.gain.cancelScheduledValues(t0);
      g.gain.setValueAtTime(g.gain.value, t0);
      g.gain.linearRampToValueAtTime(0, t0 + sec);
      src.stop(t0 + sec + 0.05);
    } catch (e) { /* ignore */ }
  }

  /* 切歌：旧曲淡出 300ms，新曲淡入 300ms，同一首不重启 */
  function playTrack(name) {
    if (!name || name === curTrack) return;
    if (!ensureCtx() || !unlocked) { wantTrack = name; return; }
    if (curTrack) stopSource(AUDIO.fade);
    playGen++;
    var gen = playGen;
    curTrack = name;
    loadBuf('bgm:' + name, function (buf) {
      if (!buf) { if (gen === playGen && curTrack === name) curTrack = null; return; }   /* 载入失败允许下次重试 */
      if (gen !== playGen || curTrack !== name) return;
      if (curSrc) { try { curSrc.stop(0); } catch (e2) { /* ignore */ } curSrc = null; curGain = null; }
      try {
        var src = actx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        var g = actx.createGain();
        g.gain.value = 0;
        src.connect(g);
        g.connect(bgmBus);
        src.start(0);
        curSrc = src;
        curGain = g;
        playCount['bgm:' + name] = (playCount['bgm:' + name] || 0) + 1;
        var t0 = actx.currentTime;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(1, t0 + AUDIO.fade);
      } catch (e) { /* ignore */ }
    });
  }

  function setBusHold(on) {
    held = !!on;
    ramp(bgmBus, held ? 0 : AUDIO.bgmGain, AUDIO.holdFade);
    if (!held) tryRestore();          /* 暂停层/规则页收起后补播（若回来时被 held 挂起） */
  }

  function emitSfx(name) {
    if (muted || document.hidden) return;
    if (!ensureCtx() || !unlocked) return;
    loadBuf(name, function (buf) {
      if (!buf || muted || document.hidden) return;
      try {
        var src = actx.createBufferSource();
        src.buffer = buf;
        src.connect(sfxBus);
        src.start(0);
        playCount[name] = (playCount[name] || 0) + 1;
      } catch (e) { /* ignore */ }
    });
  }

  /* 音效：按 cues.json 的时长限频；合成连锁按最小 70ms 排队，不丢音 */
  function sfx(name) {
    var gap = AUDIO.gap[name] || 0;
    var now = new Date().getTime();
    var wait = gap > 0 ? Math.max(0, gap - (now - (lastAt[name] || 0))) : 0;
    if (wait > 0) {
      if (wait > 1500 || sfxWaiting > 6) return;
      lastAt[name] = now + wait;
      sfxWaiting++;
      window.setTimeout(function () { sfxWaiting--; emitSfx(name); }, wait);
      return;
    }
    lastAt[name] = now;
    emitSfx(name);
  }

  function applyMute() {
    if (!master) return;
    try { master.gain.value = muted ? 0 : 1; } catch (e) { /* ignore */ }
  }

  function paintMute() {
    var el = document.getElementById('gmMute');
    if (!el) return;
    if (muted) el.classList.add('is-off'); else el.classList.remove('is-off');
    el.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }

  function syncMute() {
    var m = readMuted();
    if (m === muted) { paintMute(); return; }
    muted = m;
    applyMute();
    paintMute();
  }

  function bindMuteButton() {
    var el = document.getElementById('gmMute');
    if (!el) return;
    el.addEventListener('click', function () {
      muted = !muted;
      try { localStorage.setItem(STORAGE_MUTED, JSON.stringify(muted)); } catch (e) { /* ignore */ }
      if (!muted && needGestureRebuild) { rebuildAudio(); paintMute(); return; }
      applyMute();
      paintMute();
    });
    paintMute();
  }

  /* 画面切换时的配乐策略 */
  function syncAudio(name) {
    var track = null, holdOwn = false;
    if (name === 'B03' || name === 'B04' || name === 'B05') { holdOwn = true; }
    else if (name === 'S03-1' || name === 'S03-2') {
      var back = state.rulesReturn;
      if (['B02', 'B03', 'B04', 'B05', 'B07'].indexOf(back) >= 0) { holdOwn = true; }
      else if (AUDIO.trackOf[back]) { track = AUDIO.trackOf[back]; }
    } else if (AUDIO.trackOf[name]) {
      track = AUDIO.trackOf[name];
    }

    /* 内嵌在外层 b2 里：开始挑战页 / 排行榜等使用 home 配乐的页面，由外层继续播放 home 配乐
       （与首页一致、不中断也不叠加），本页不再自己播 home；局内/结算由本页播自己的配乐并通知外层暂停 */
    if (EMBEDDED && track === 'home') {
      wantTrack = null;
      if (curSrc) stopSource(AUDIO.fade);
      tellParent('hpe2027:audio', { outer: true });
      return;
    }
    if (EMBEDDED) tellParent('hpe2027:audio', { outer: false });
    if (holdOwn) { setBusHold(true); return; }
    if (!track) return;
    setBusHold(false);
    playTrack(track);
  }

  /* 从后台/浮窗回来：iOS 微信会挂起 AudioContext，回来时无手势 resume 被拒；
     playTrack 对同曲目会短路、旧源可能已静音，恢复后强制停旧源重建当前曲目 */
  function tryRestore() {
    if (!restorePending || !actx) return;
    if (actx.state !== 'running') return;
    if (muted) { restorePending = false; return; }
    if (held) return;
    if (curTrack && !curSrc) { restorePending = false; return; } /* 当前曲目还在解码加载，等回调建源，不重复发起 */
    restorePending = false;
    var name = curTrack || wantTrack;
    if (!name) return;
    if (curTrack) stopSource(0.02);
    wantTrack = null;
    playTrack(name);
  }

  function resumeAudio() {
    if (!actx || muted) return;
    if (restoreTimer) { window.clearTimeout(restoreTimer); restoreTimer = 0; }
    restorePending = true;
    var gen = playGen;
    if (actx.state !== 'running') {
      try {
        var p = actx.resume ? actx.resume() : null;
        if (p && p.then) p.then(function () { if (gen === playGen) tryRestore(); }, function () { /* 等下一次手势 */ });
        else tryRestore();
      } catch (e) { /* 等下一次手势 */ }
    }
    tryRestore();
    restoreTimer = window.setTimeout(function () { restoreTimer = 0; tryRestore(); }, 250);
  }

  /* 浮窗/切后台后 iOS AudioContext 可能整体挂死（state 仍报 running 但无输出），
     只 resume 或重建声源无效：丢弃旧上下文，新建后重新解码并续上当前曲目（须在手势内调用） */
  function rebuildAudio() {
    needGestureRebuild = false;
    if (!actx || muted) return;
    var name = curTrack || wantTrack;
    if (EMBEDDED && name === 'home') name = null;   /* 内嵌时 home 配乐由外层负责 */
    var old = actx, oldSrc = curSrc, oldGain = curGain, oldMaster = master;
    playGen++;
    if (restoreTimer) { window.clearTimeout(restoreTimer); restoreTimer = 0; }
    actx = null; master = null; bgmBus = null; sfxBus = null;
    curSrc = null; curGain = null; curTrack = null;
    restorePending = false;
    bufCache = {}; bufLoading = {};
    /* 先彻底停掉旧上下文里的循环声源并静音，再关闭（close 失败或延迟时旧声源不会继续响） */
    try { if (oldSrc) oldSrc.stop(0); } catch (e) { /* ignore */ }
    try { if (oldGain) oldGain.gain.value = 0; } catch (e) { /* ignore */ }
    try { if (oldMaster) oldMaster.gain.value = 0; } catch (e) { /* ignore */ }
    try { if (old && old.close) old.close(); } catch (e) { /* ignore */ }
    if (!name) return;
    unlocked = true;
    wantTrack = name;
    if (!ensureCtx()) { wantTrack = name; return; }
    restorePending = true;
    var gen = playGen;
    if (actx.state !== 'running' && actx.resume) {
      try {
        var p = actx.resume();
        if (p && p.then) p.then(function () { if (gen === playGen) { restorePending = true; tryRestore(); } }, function () { /* ignore */ });
      } catch (e) { /* ignore */ }
    }
    tryRestore();
    restoreTimer = window.setTimeout(function () { restoreTimer = 0; if (gen === playGen) tryRestore(); }, 200);
  }

  var audio = {
    track: syncAudio,
    hold: function () { setBusHold(true); },
    release: function () { setBusHold(false); },   /* 内部已 tryRestore */
    stop: function (sec) { wantTrack = null; if (curSrc) stopSource(sec || AUDIO.fade); },
    sfx: sfx,
    muted: function () { return muted; },
    stats: function () {
      return {
        ctx: !!actx,
        state: actx ? actx.state : 'none',
        unlocked: unlocked,
        track: curTrack,
        want: wantTrack,
        muted: muted,
        held: held,
        bgmGain: bgmBus ? bgmBus.gain.value : 0,
        masterGain: master ? master.gain.value : 0,
        counts: playCount
      };
    }
  };
  window.GAME_AUDIO = audio;

  window.addEventListener('storage', function (e) {
    if (!e.key || e.key === STORAGE_MUTED) syncMute();
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      /* 切后台自动暂停：仅局内进行中（已投放且未结束）才暂停并弹暂停层 */
      if (state.screen === 'B02' && !game.ended && game.thrown > 0) {
        game.paused = true;
        go('B03');
      }
      needGestureRebuild = true;
      if (actx) { hiddenSuspended = true; try { actx.suspend(); } catch (e) { /* ignore */ } }
      return;
    }
    syncMute();                                  /* 回前台尊重静音状态 */
    if (hiddenSuspended) { hiddenSuspended = false; if (!muted) resumeAudio(); }
  });

  /* 首次手势解锁；之后常驻：iOS 浮窗/切后台回来无手势 resume 被拒，任意一次触摸补 resume 并重建当前曲目 */
  function firstGesture() {
    if (!unlocked) {
      unlock();
      if (wantTrack) { var t = wantTrack; wantTrack = null; playTrack(t); }
      /* 解锁后预载局内音频，避免开局 / 结算时才现下载 */
      window.setTimeout(preload, 60);
      return;
    }
    /* 浮窗/切后台回来后第一次触摸/点击：直接重建 AudioContext 再续播 */
    if (needGestureRebuild && actx && !muted && !document.hidden) { rebuildAudio(); return; }
    if (actx && actx.state !== 'running' && !muted) {
      restorePending = true;
      try {
        var p = actx.resume ? actx.resume() : null;
        if (p && p.then) p.then(tryRestore, function () { /* ignore */ });
      } catch (e) { /* ignore */ }
      tryRestore();
      window.setTimeout(tryRestore, 120);
    } else {
      tryRestore();
    }
  }

  /* 首次手势只预载局内高频小音效；bgm 与其余音效改为按需加载（playTrack/emitSfx 内 loadBuf），
     避免窄带宽下一次性下载 1MB+ 音频阻塞游戏资源 */
  var PRELOAD_SFX = ['drop', 'land', 'merge', 'line'];

  function preload() {
    if (!actx) return;
    var noop = function () { /* 只预载 */ };
    for (var i = 0; i < PRELOAD_SFX.length; i++) loadBuf(PRELOAD_SFX[i], noop);
  }

  document.addEventListener('pointerdown', firstGesture, true);
  document.addEventListener('touchstart', firstGesture, true);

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
    stage.classList.toggle('game-mode', id === 'GAME' || id === 'U01');
    stage.classList.toggle('c-bg-mode', id === 'C01' || id === 'C04' || id === 'C02' || id === 'C03');
  }

  function hideModals() {
    $$('.modal-layer').forEach(function (m) { m.classList.remove('show'); });
  }

  function go(name, skipHash) {
    if (name === 'B01' || name === 'A02' || name === 'U00') {
      hideModals();
      showPage(name);
    } else if (name === 'U01') {
      hideModals();
      showPage('U01');
      fillUnlockHud();
    } else if (name === 'B02' || name === 'B03' || name === 'B04' || name === 'B05' || name === 'B07') {
      showPage('GAME');
      hideModals();
      if (name === 'B03') $('#modal-pause').classList.add('show');
      if (name === 'B04') $('#modal-restart').classList.add('show');
      if (name === 'B05') $('#modal-home').classList.add('show');
      if (name === 'B07') $('#modal-complete').classList.add('show');
    } else if (name === 'C01') {
      hideModals(); showPage('C01'); fillResult('C01'); playScoreCue();
    } else if (name === 'C04') {
      hideModals(); showPage('C04'); fillResult('C04'); playScoreCue();
    } else if (name === 'C02') {
      hideModals(); showPage('C02'); refreshMyScore();
      requestAnimationFrame(updateRankThumb);
      sfx('rank');
    } else if (name === 'C03') {
      hideModals(); showPage('C03'); fillPoster();
      if (state.result) sfx('poster');
    } else if (name === 'S03-1' || name === 'S03-2') {
      hideModals(); showPage('RULES');
      setRulesTab(name === 'S03-2' ? 2 : 1);
      requestAnimationFrame(updateRuleThumb);
    }
    state.screen = name;
    if (name === 'B01' || name === 'A02' || name === 'C02') paintStartGates();
    setHash(name);
    syncAudio(name);
    if (name !== 'B02' && name !== 'B03' && name !== 'B04' && name !== 'B05' && name !== 'B07') {
      // leaving the game view pauses the simulation
      game.paused = true;
    }
  }

  function goHome() {
    /* 所有"返回首页"统一回活动真正首页（内嵌通知外层 b2），不回游戏开始挑战页 */
    clearSnapshot();
    goActivityHome();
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
    var inGame = ['B02', 'B03', 'B04', 'B05', 'B07'].indexOf(state.screen) >= 0;
    var params = new URLSearchParams(location.search);
    var score, best, level;
    if (inGame) {
      score = game.score;
      best = state.personalBest;
      level = game.maxLevel;
    } else {
      // preview-only mock values (design board), overridable via ?score=&best=&level=
      score = params.has('score') ? (parseInt(params.get('score'), 10) || 0) : 1798;
      best = params.has('best') ? (parseInt(params.get('best'), 10) || 0) : Math.max(state.personalBest, 2680);
      level = Math.min(8, Math.max(1, parseInt(params.get('level') || '1', 10) || 1));
    }
    $('#u01Score').textContent = fmt(score);
    $('#u01Best').textContent = '个人最佳 ' + fmt(best);
    renderUnlock(level);
  }

  /* ------------------------------------------------------------------ *
   *  Game world
   * ------------------------------------------------------------------ */
  var game = {
    bodies: [],
    pending: null,
    pendingX: 470,
    score: 0,
    maxLevel: 1,
    shuffleLeft: MAX_SHUFFLE,
    loaded: false,
    loading: null,
    paused: true,
    ended: false,
    cooldown: 0,
    overflow: 0,
    tokenImgs: [],
    dragging: false,
    age: 0,
    thrown: 0,
    lastDropLevel: 0,
    spawnGap: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    recentSpawns: []
  };

  /* 局面快照：内嵌模式下刷新页面后恢复到暂停层，进度不丢 */
  function saveSnapshot() {
    if (window.parent === window || !game.thrown || game.ended) return;
    try {
      sessionStorage.setItem(SNAP_KEY, JSON.stringify({
        bodies: game.bodies.filter(function (b) { return !b.dead; }).map(function (b) {
          return { level: b.level, x: b.x, y: b.y, vx: b.vx, vy: b.vy, angle: b.angle, av: b.av, age: b.age, settled: b.settled };
        }),
        score: game.score, maxLevel: game.maxLevel, shuffleLeft: game.shuffleLeft,
        thrown: game.thrown, roundId: game.roundId, pending: game.pending,
        pendingX: game.pendingX, age: game.age, lastDropLevel: game.lastDropLevel,
        spawnGap: game.spawnGap, recentSpawns: game.recentSpawns
      }));
    } catch (e) { /* ignore */ }
  }
  function clearSnapshot() {
    try { sessionStorage.removeItem(SNAP_KEY); } catch (e) { /* ignore */ }
  }
  function snapshotValid() {
    try {
      var s = JSON.parse(sessionStorage.getItem(SNAP_KEY) || 'null');
      return !!(s && s.thrown > 0 && s.bodies);
    } catch (e) { return false; }
  }
  function restoreSnapshot() {
    var s;
    try { s = JSON.parse(sessionStorage.getItem(SNAP_KEY) || 'null'); } catch (e) { return false; }
    if (!s || !s.thrown || !s.bodies) return false;
    game.bodies = s.bodies.map(function (b) {
      var nb = makeBody(b.level, b.x, b.y, b.vx, b.vy);
      nb.angle = b.angle || 0; nb.av = b.av || 0; nb.age = b.age || 0;
      nb.settled = !!b.settled;
      return nb;
    });
    game.score = s.score || 0;
    game.maxLevel = s.maxLevel || 1;
    game.shuffleLeft = typeof s.shuffleLeft === 'number' ? s.shuffleLeft : MAX_SHUFFLE;
    game.thrown = s.thrown || 0;
    game.roundId = s.roundId || '';
    game.pending = s.pending || { level: randLevel(), x: WORLD.left + 120 };
    game.pendingX = s.pendingX || 470;
    game.age = s.age || 0;
    game.lastDropLevel = s.lastDropLevel || 0;
    game.spawnGap = Array.isArray(s.spawnGap) ? s.spawnGap.slice(0, 9) : [0, 0, 0, 0, 0, 0, 0, 0, 0];
    while (game.spawnGap.length < 9) game.spawnGap.push(0);
    game.recentSpawns = Array.isArray(s.recentSpawns) ? s.recentSpawns.slice(-2) : [];
    game.cooldown = 0; game.overflow = 0; game.ended = false; game.dragging = false;
    game.paused = true;
    updateHud(); updateGuide();
    return true;
  }

  function radiusOf(level) { return widthOf(level) * COLLISION_RATIO; }
  function widthOf(level) { return LEVELS[level - 1].w * TOKEN_SCALE * (level >= 6 ? LARGE_SCALE : 1); }

  function ensureTokens() {
    if (game.loading) return game.loading;
    game.loading = new Promise(function (resolve) {
      var left = 8;
      for (var i = 0; i < 8; i++) {
        (function (idx) {
          var img = new Image();
          img.onload = img.onerror = function () {
            left--;
            if (left === 0) { game.loaded = true; resolve(); }
          };
          img.src = tokenSrc(idx + 1);
          game.tokenImgs[idx] = img;
        })(i);
      }
    });
    return game.loading;
  }

  function resetWorld(seed) {
    game.bodies = [];
    game.score = 0;
    game.maxLevel = 1;
    game.roundId = Date.now() + '-' + Math.random().toString(36).slice(2, 10);
    game.shuffleLeft = MAX_SHUFFLE;
    game.age = 0;
    game.lastDropLevel = 0;
    game.spawnGap = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    game.recentSpawns = [];
    game.pending = { level: randLevel(), x: WORLD.left + 120 };
    game.pendingX = 470;
    game.paused = false;
    game.ended = false;
    game.cooldown = 0;
    game.overflow = 0;
    game.thrown = 0;
    game.dragging = false;
    clearSnapshot();
    updateHud();
    updateGuide();
    if (seed) seedPreviewBodies();
  }

  /* 投放池分三阶段：按最高合成等级解锁；局内时间兜底推进，防止故意慢玩拖延。
     Suika（合成大西瓜）式偏斜：强烈偏向最小级，只出 1~3 级，2、3 级少量，
     想要大羊只能靠 1~3 级逐级合上去。数值为相对权重，抽样前按盘面同级数量调整后归一化。 */
  var SPAWN_POOLS = [
    { 1: 65, 2: 28, 3: 7 },                                   // 开局：最高合成 ≤2 级
    { 1: 65, 2: 28, 3: 7 },                                   // 中期：最高合成 3~4 级，仍只出 1~3 级
    { 1: 60, 2: 30, 3: 10 }                                   // 后期：最高合成 ≥5 级，2、3 级略多
  ];
  var SPAWN_TIME_STEP = 30;     // 每 30 秒时间推进一档（60 秒进中期，120 秒进后期）
  /* 高等级投放间隔（单位：次投放）：投放该等级后，需间隔 N 次投放才可能再次出现，避免高级块成对刷出 */
  var SPAWN_GAP = [0, 0, 0, 0, 6, 10, 12, 0, 0];

  function spawnStage() {
    var lvl = game.maxLevel || 1;
    var byTime = 1 + Math.floor((game.age || 0) / SPAWN_TIME_STEP);
    if (byTime > lvl) lvl = byTime;
    if (lvl <= 2) return 0;
    if (lvl <= 4) return 1;
    return 2;
  }

  function randLevel() {
    var stage = spawnStage();
    var pool = SPAWN_POOLS[stage];
    var counts = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (var i = 0; i < game.bodies.length; i++) {
      var b = game.bodies[i];
      if (!b.dead && b.level >= 1 && b.level < 8) counts[b.level]++;
    }
    var levels = [], weights = [], total = 0, highSum = 0;
    for (var key in pool) {
      if (!Object.prototype.hasOwnProperty.call(pool, key)) continue;
      var lv = parseInt(key, 10), w = pool[key];
      if (stage > 0) {
        /* 盘上同级越多权重越低：≥1 个 ×0.7、≥2 个 ×0.35、≥4 个 ×0.1
           （不做“最近两次不出同款”的强惩罚，保持 Suika 式 1 级偏斜，让盘面自然堆满） */
        if (counts[lv] >= 4) w *= 0.1;
        else if (counts[lv] >= 2) w *= 0.35;
        else if (counts[lv] >= 1) w *= 0.7;
        /* 高等级投放间隔未到则本次不投放 */
        if (game.spawnGap && game.spawnGap[lv] > 0) w = 0;
        /* 高级块（≥4 级）总占比封顶 5%，避免小级被压后高级块反而刷屏 */
        if (lv >= 4) highSum += w;
      }
      levels.push(lv); weights.push(w); total += w;
    }
    if (total <= 0) return 1;
    if (stage > 0 && highSum > 0) {
      var lowSum = total - highSum;
      /* 让高级块占最终总权重的 5%：high' = 0.05*(lowSum + high') */
      var highCap = lowSum * 0.05 / 0.95;
      if (highSum > highCap) {
        var k = highCap / highSum;
        total = 0;
        for (var hi = 0; hi < levels.length; hi++) {
          if (levels[hi] >= 4) weights[hi] *= k;
          total += weights[hi];
        }
      }
    }
    if (total <= 0) return 1;
    var r = Math.random() * total, acc = 0;
    for (var j = 0; j < levels.length; j++) {
      acc += weights[j];
      if (r <= acc) return levels[j];
    }
    return levels[levels.length - 1];
  }

  function makeBody(level, x, y, vx, vy) {
    var r = radiusOf(level);
    return {
      level: level, x: x, y: y, vx: vx || 0, vy: vy || 0,
      r: r, angle: Math.random() * Math.PI * 2, av: (Math.random() - 0.5) * 0.16,
      age: 0, dead: false, merged: false, fresh: false, landed: false,
      settled: false, dropTime: game.age
    };
  }

  /* 本局新投放的元素首次有效着地时播一次；直接合成则省略 */
  function landBody(b) {
    if (!b.fresh || b.landed || b.merged) return;
    b.landed = true;
    sfx('land');
  }

  function seedPreviewBodies() {
    var seeds = [
      [3, 115, 1377], [2, 215, 1385], [6, 350, 1348], [4, 500, 1368], [5, 640, 1358],
      [1, 755, 1393], [2, 839, 1385], [1, 195, 1309], [7, 520, 1217], [5, 112, 1245]
    ];
    seeds.forEach(function (s) {
      var b = makeBody(s[0], s[1], s[2], 0, 0);
      b.age = 5;
      b.av = 0;
      b.angle = (Math.random() - 0.5) * 0.5;
      game.bodies.push(b);
      if (s[0] > game.maxLevel) game.maxLevel = s[0];
    });
  }

  function startGame(previewState) {
    /* 不在游戏开放时间内：不开始，弹出活动规则「积分与玩法」页，知道了回到当前页 */
    if (!state.preview && (notStarted() || ended())) {
      openRules(1, state.screen || 'B01');
      return;
    }
    showPage('GAME');
    hideModals();
    state.screen = 'B02';
    if (!previewState) setHash('B02');
    state.result = null;            /* 新局清空上一局结算，避免成绩页沿用旧数据 */
    scoreCueDone = false;
    resetWorld(false);
    game.paused = true;
    var loading = $('#gameLoading');
    if (!game.loaded) loading.classList.add('show'); else loading.classList.remove('show');
    ensureTokens().then(function () {
      loading.classList.remove('show');
      game.paused = false;
      if (previewState && previewState !== 'B02') {
        seedPreviewBodies();
        game.paused = true;
        var names = { B03: 'B03', B04: 'B04', B05: 'B05', B07: 'B07' };
        go(names[previewState] || 'B02');
      } else {
        syncAudio('B02');
        if (!previewState) sfx('start');
      }
      /* 加载期间若已离开局内，保持暂停，避免回来后继续结算 */
      if (['B02', 'B03', 'B04', 'B05'].indexOf(state.screen) < 0) game.paused = true;
      updateHud();
      updateGuide();
    });
  }

  function updateHud() {
    $('#gameScore').textContent = fmt(game.score);
    $('#gameBest').textContent = '个人最佳 ' + fmt(state.personalBest);
    var label = game.shuffleLeft > 0
      ? '重新排列 ' + game.shuffleLeft + '/3'
      : '次数已用完 0/3';
    $('#shuffleLabel').textContent = label;
    $('#shuffleBtn').classList.toggle('is-empty', game.shuffleLeft <= 0);
  }

  function updateGuide() {
    var g = $('#guideLine');
    if (g) {
      g.style.left = ((game.pendingX - 4) / 100) + 'rem';
      g.style.opacity = game.ended ? 0 : 1;
    }
  }

  function currentPendingLevel() { return game.pending ? game.pending.level : 1; }

  function dropToken() {
    if (game.paused || game.ended || !game.loaded || game.cooldown > 0) return;
    var level = currentPendingLevel();
    var r = radiusOf(level);
    var x = Math.max(WORLD.left + r, Math.min(WORLD.right - r, game.pendingX));
    var b = makeBody(level, x, WORLD.spawnY, 0, 60);
    b.age = 0;
    b.fresh = true;
    game.bodies.push(b);
    game.thrown++;
    game.cooldown = 0.28;
    game.lastDropLevel = level;
    /* 高等级投放间隔：先递减已有间隔，再把刚投出的等级写入间隔 */
    for (var gi = 0; gi < game.spawnGap.length; gi++) {
      if (game.spawnGap[gi] > 0) game.spawnGap[gi]--;
    }
    game.spawnGap[level] = SPAWN_GAP[level] || 0;
    game.recentSpawns.push(level);
    if (game.recentSpawns.length > 2) game.recentSpawns.shift();
    game.pending = { level: randLevel(), x: x };
    saveSnapshot();
    updateGuide();
    sfx('drop');
  }

  function advance(dt) {
    if (!game.paused && !game.ended) game.cooldown = Math.max(0, game.cooldown - dt);
    game.age += dt;

    var bodies = game.bodies;
    for (var i = 0; i < bodies.length; i++) {
      var b = bodies[i];
      if (b.dead) continue;
      b.age += dt;
      b.vy += GRAVITY * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.av * dt;

      // walls
      if (b.x - b.r < WORLD.left) {
        b.x = WORLD.left + b.r;
        if (b.vx < 0) b.vx = -b.vx * RESTITUTION;
        b.av += (b.vy / Math.max(1, b.r)) * 0.006;
      } else if (b.x + b.r > WORLD.right) {
        b.x = WORLD.right - b.r;
        if (b.vx > 0) b.vx = -b.vx * RESTITUTION;
        b.av -= (b.vy / Math.max(1, b.r)) * 0.006;
      }
      // floor
      if (b.y + b.r > WORLD.floor) {
        b.y = WORLD.floor - b.r;
        if (b.vy > 0) b.vy = -b.vy * 0.12;
        b.vx *= 0.94;
        b.av = b.av * 0.6 + (b.vx / Math.max(1, b.r)) * 0.055;
        landBody(b);
      }
      b.av *= 0.997;
      if (b.av > 0.8) b.av = 0.8; else if (b.av < -0.8) b.av = -0.8;   /* 最快转速为原来的 1/10 */
    }

    // body-body collisions & merges
    var merges = [];
    for (var a = 0; a < bodies.length; a++) {
      var A = bodies[a];
      if (A.dead) continue;
      for (var c = a + 1; c < bodies.length; c++) {
        var B = bodies[c];
        if (B.dead) continue;
        var dx = B.x - A.x, dy = B.y - A.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var minDist = A.r + B.r;
        if (dist >= minDist) continue;

        if (A.level === B.level && A.level < 8 && !A.merged && !B.merged && A.age > 0.03 && B.age > 0.03) {
          A.merged = B.merged = true;
          A.dead = B.dead = true;
          var nx2 = dx || 0.01, ny2 = dy || 0.01;
          var len = Math.sqrt(nx2 * nx2 + ny2 * ny2) || 1;
          var mx = A.x + nx2 / len * A.r * 0.5;
          var my = A.y + ny2 / len * A.r * 0.5;
          merges.push({ level: A.level, x: mx, y: my, vx: (A.vx + B.vx) / 2, vy: (A.vy + B.vy) / 2 });
          continue;
        }

        if (dist === 0) { dx = 0.01; dy = 0; dist = 0.01; }
        var nx = dx / dist, ny = dy / dist;
        var overlap = minDist - dist;
        var massA = A.r * A.r, massB = B.r * B.r, massSum = massA + massB;
        A.x -= nx * overlap * (massB / massSum);
        A.y -= ny * overlap * (massB / massSum);
        B.x += nx * overlap * (massA / massSum);
        B.y += ny * overlap * (massA / massSum);

        var rvx = B.vx - A.vx, rvy = B.vy - A.vy;
        var vn = rvx * nx + rvy * ny;
        if (vn < 0) {
          var j = -(1 + 0.06) * vn / 2;
          A.vx -= j * nx; A.vy -= j * ny;
          B.vx += j * nx; B.vy += j * ny;
        }
        var tx = -ny, ty = nx;
        var vt = rvx * tx + rvy * ty;
        var friction = vt * 0.05;
        A.vx += friction * tx; A.vy += friction * ty;
        B.vx -= friction * tx; B.vy -= friction * ty;
        A.av += vt / Math.max(1, A.r) * 0.0012;
        B.av -= vt / Math.max(1, B.r) * 0.0012;
        landBody(A);
        landBody(B);
      }
    }

    if (merges.length) {
      for (var m = 0; m < merges.length; m++) addMerge(merges[m]);
      game.bodies = bodies.filter(function (x) { return !x.dead; });
    } else if (bodies.some(function (x) { return x.dead; })) {
      game.bodies = bodies.filter(function (x) { return !x.dead; });
    }

    checkOverflow(dt);
  }

  function addMerge(info) {
    var next = info.level + 1;
    game.score += info.level >= 8 ? 256 : MERGE_POINTS[next];
    if (next > game.maxLevel) game.maxLevel = Math.min(8, next);
    if (next <= 8) {
      var nb = makeBody(next, info.x, info.y, info.vx * 0.35, info.vy * 0.35);
      nb.av = (Math.random() - 0.5) * 0.3;
      game.bodies.push(nb);
    }
    sfx('merge');
    updateHud();
  }

  /* 结束判定：三条同时满足才结束
     ① 新投放的羊已完整落地（不会还在空中）
     ② 盘面上所有羊都已静止（无运动中的羊）
     ③ 有羊越线，且该状态连续保持 0.5 秒 */
  function checkOverflow(dt) {
    if (game.paused || game.ended) return;
    var allStill = true, over = false, t = dt || 0;
    for (var i = 0; i < game.bodies.length; i++) {
      var b = game.bodies[i];
      if (b.dead) continue;
      /* 新投放还没落地的不算静止 */
      if (b.fresh && !b.landed) allStill = false;
      /* 静止判定改看位移：堆叠时的重力/碰撞抖动会让瞬时速度虚高（>120 很常见），
         但位置几乎不动；连续 STILL_TIME 秒位置基本不变才算静止 */
      if (b.stillX === undefined) { b.stillX = b.x; b.stillY = b.y; b.stillT = 0; }
      if (Math.abs(b.x - b.stillX) > STILL_DIST || Math.abs(b.y - b.stillY) > STILL_DIST) {
        b.stillX = b.x; b.stillY = b.y; b.stillT = 0;
      } else {
        b.stillT += t;
      }
      if (b.stillT < STILL_TIME) allStill = false;
      if (b.y - b.r < WORLD.warning) over = true;
    }
    if (allStill && over) {
      if (game.overflow === 0) sfx('line');
      game.overflow += dt || 0;
      if (game.overflow >= OVERFLOW_HOLD) {
        endRound();
        return;
      }
    } else {
      game.overflow = 0;
    }
  }

  /* 提交成绩：round_id 保证重试只更新同一局记录；失败进入待同步弹窗 */
  function submitRound(score, maxLevel, roundId, onDone, onFail) {
    if (!localStorage.getItem(TOKEN_KEY)) {
      onDone({ counted: !ended(), best: Math.max(state.personalBest, score), rank: state.myRank || getRank(score) });
      return;
    }
    sessionStorage.setItem('hpe2027_pending_score', JSON.stringify({ score: score, maxLevel: maxLevel, round_id: roundId }));
    api('/api/h5/game/score', { method: 'POST', body: { score: score, round_id: roundId } })
      .then(function (d) {
        sessionStorage.removeItem('hpe2027_pending_score');
        var counted = !!d.counted;
        var result = { counted: counted, best: Math.max(state.personalBest, score), rank: state.myRank || null };
        return api('/api/h5/game/leaderboard').then(function (lb) {
          /* 刷新本地榜单缓存：结算后进排行榜/分享页立即显示最新成绩 */
          applyLeaderboard(lb);
          result.best = lb.my_best || result.best;
          result.rank = lb.my_rank || result.rank;
        }).catch(function () {}).then(function () {
          try { onDone(result); } catch (e) { console.error('finishRound error', e); }
        });
      })
      .catch(onFail);
  }

  function finishRound(score, maxLevel, d) {
    clearSnapshot();
    var counted = !!d.counted;
    state.personalBest = d.best || 0;
    state.myRank = counted ? (d.rank || null) : null;
    lsSet(STORAGE_BEST, String(state.personalBest));
    state.result = {
      score: score, best: state.personalBest, maxLevel: maxLevel,
      rank: counted ? state.myRank : null, activityEnded: !counted,
      counted: counted, date: Date.now()
    };
    updateHud();
    refreshMyScore();
    // 结算后直接进入成绩页，跳过"本局挑战完成"弹窗层
    go(state.result.activityEnded ? 'C04' : 'C01');
  }

  function endRound() {
    if (game.ended) return;
    game.ended = true;
    game.paused = true;
    var score = game.score;
    var maxLevel = game.maxLevel;
    var loading = $('#gameLoading');
    if (loading) loading.classList.add('show');
    sfx('end');
    audio.stop(AUDIO.endFade);
    /* 结算时提前拉取成绩页配乐，避免切到成绩页才现下载 */
    loadBuf('bgm:result', function () {});
    submitRound(score, maxLevel, game.roundId, function (d) {
      if (loading) loading.classList.remove('show');
      finishRound(score, maxLevel, d);
    }, function () {
      if (loading) loading.classList.remove('show');
      toast('成绩同步失败，请检查网络后重试本局');
      // 保留待同步成绩，刷新页面后由恢复逻辑重新提交
      sessionStorage.setItem('hpe2027_pending_score', JSON.stringify({ score: score, maxLevel: maxLevel, round_id: game.roundId }));
      game.ended = false;
      game.paused = true;
    });
  }

  function shuffleBoard() {
    if (game.paused || game.ended) return;
    if (game.shuffleLeft <= 0) { toast('本局重排次数已用完'); return; }
    if (game.bodies.length < 2) { toast('元素不足，重排未成功，次数未扣除'); return; }
    // 预演：先算目标位置，确认盘面确实发生变化才算成功；否则不扣次数
    var xs = game.bodies.map(function (b) { return b.x; });
    var origin = xs.slice();
    for (var i = xs.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = xs[i]; xs[i] = xs[j]; xs[j] = t;
    }
    var changed = xs.some(function (x, idx) { return Math.abs(x - origin[idx]) > 4; });
    if (!changed) { toast('重排未成功，次数未扣除'); return; }
    game.shuffleLeft--;
    game.bodies.forEach(function (b, idx) {
      b.x = Math.max(WORLD.left + b.r, Math.min(WORLD.right - b.r, xs[idx]));
      b.vx += (Math.random() - 0.5) * 220;
      b.vy -= 60;
      b.av += (Math.random() - 0.5) * 4;
    });
    sfx('shuffle');
    updateHud();
  }

  /* ------------------------------------------------------------------ *
   *  Canvas rendering
   * ------------------------------------------------------------------ */
  var canvas = $('#gameCanvas');
  var ctx = canvas.getContext('2d');
  var CANVAS_DPR = 2;
  canvas.width = STAGE_W * CANVAS_DPR;
  canvas.height = STAGE_H * CANVAS_DPR;
  ctx.scale(CANVAS_DPR, CANVAS_DPR);

  function render() {
    ctx.clearRect(0, 0, STAGE_W, STAGE_H);
    if (!game.loaded) return;
    for (var i = 0; i < game.bodies.length; i++) {
      var b = game.bodies[i];
      if (b.dead) continue;
      drawToken(b.level, b.x, b.y, b.angle, 1);
    }
    if (!game.ended && game.pending) {
      var bob = Math.sin(game.age * 3) * 3;
      drawToken(game.pending.level, game.pendingX, WORLD.spawnY + bob, 0, 1);
    }
  }

  function drawToken(level, x, y, angle, alpha) {
    var img = game.tokenImgs[level - 1];
    if (!img || !img.complete || !img.naturalWidth) return;
    var w = widthOf(level);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.drawImage(img, -w / 2, -w / 2, w, w);
    ctx.restore();
  }

  var lastTs = 0, acc = 0;
  function loop(ts) {
    requestAnimationFrame(loop);
    if (!lastTs) lastTs = ts;
    var delta = Math.min(0.05, (ts - lastTs) / 1000);
    lastTs = ts;
    var isGame = state.screen === 'B02' || state.screen === 'B03' || state.screen === 'B04' ||
      state.screen === 'B05' || state.screen === 'B07';
    if (!isGame) return;
    if (!game.paused && !game.ended) {
      acc += delta;
      var guard = 0;
      while (acc >= STEP && guard < 6) { advance(STEP); acc -= STEP; guard++; }
    } else {
      acc = 0;
    }
    render();
  }

  /* ------------------------------------------------------------------ *
   *  Input
   * ------------------------------------------------------------------ */
  function playfieldX(clientX) {
    var el = $('#playfield');
    var rect = el.getBoundingClientRect();
    var rel = (clientX - rect.left) / rect.width;
    return 34 + rel * 872;
  }

  function aimAt(clientX) {
    if (game.paused || game.ended) return;
    var r = radiusOf(currentPendingLevel());
    game.pendingX = Math.max(WORLD.left + r, Math.min(WORLD.right - r, playfieldX(clientX)));
    updateGuide();
  }

  var pf = $('#playfield');
  pf.addEventListener('pointerdown', function (e) {
    if (game.paused || game.ended) return;
    game.dragging = true;
    aimAt(e.clientX);
    e.preventDefault();
  });
  pf.addEventListener('pointermove', function (e) {
    if (game.paused || game.ended) return;
    if (game.dragging || e.pointerType === 'mouse') aimAt(e.clientX);
  });
  function endDrag(e) {
    if (!game.dragging) return;
    game.dragging = false;
    aimAt(e.clientX);
    dropToken();
  }
  pf.addEventListener('pointerup', endDrag);
  pf.addEventListener('pointercancel', function () { game.dragging = false; });
  pf.addEventListener('pointerleave', function () { game.dragging = false; });

  document.addEventListener('keydown', function (e) {
    if (state.screen !== 'B02') return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      var d = e.key === 'ArrowLeft' ? -22 : 22;
      var r = radiusOf(currentPendingLevel());
      game.pendingX = Math.max(WORLD.left + r, Math.min(WORLD.right - r, game.pendingX + d));
      updateGuide();
      e.preventDefault();
    } else if (e.key === ' ' || e.key === 'Enter') {
      dropToken();
      e.preventDefault();
    }
  });

  /* ------------------------------------------------------------------ *
   *  Result / leaderboard / share rendering
   * ------------------------------------------------------------------ */
  var scoreCueDone = false;

  /* 成绩卡首次出现时播放一次，再玩一次后重置 */
  function playScoreCue() {
    if (scoreCueDone) return;
    scoreCueDone = true;
    sfx('score');
  }

  function currentResult() {
    if (state.result) return state.result;
    var params = new URLSearchParams(location.search);
    var qs = parseInt(params.get('score') || '0', 10) || 0;
    var qb = params.get('best') != null ? (parseInt(params.get('best'), 10) || 0) : state.personalBest;
    var qm = parseInt(params.get('max') || '1', 10) || 1;
    qm = Math.min(8, Math.max(1, qm));
    var qr = params.get('rank');
    return { score: qs, best: qb, maxLevel: qm, rank: qr ? parseInt(qr, 10) : getRank(qb), activityEnded: false };
  }

  function fillResult(page) {
    var r = currentResult();
    var isC04 = page === 'C04';
    var prefix = isC04 ? 'c04' : 'c01';
    $('#' + prefix + 'Score').textContent = fmt(r.score);
    $('#' + prefix + 'Best').textContent = fmt(r.best);
    $('#' + prefix + 'Max').textContent = '最高合成 ' + r.maxLevel + ' 级 · ' + levelName(r.maxLevel);
    /* 成绩页/分享页羊图写死为 object-l9.webp，不随成绩等级变化（与第一版一致） */
    var hero = $('#' + prefix + 'Hero');
    if (hero) hero.src = '../images/object-l9.webp';
    var rankEl = $('#' + prefix + 'Rank');
    rankEl.textContent = (!isC04 && r.rank) ? String(r.rank) : '—';
  }

  var rankShown = 0;
  var rankLoading = false;

  function rankRowHTML(index, entry) {
    var rank = index + 1;
    var top = rank <= 3;
    var medal = top
      ? '<img class="rr-medal" src="../images/icon-rank.webp" alt=""><span class="rr-medal-num">' + rank + '</span>'
      : '';
    return '<div class="rank-row' + (top ? ' top' : '') + (index % 2 === 0 ? ' odd' : '') + '">' +
      '<div class="rr-rank">' + rank + '</div>' + medal +
      '<div class="rr-name">' + entry.name + '</div>' +
      '<div class="rr-score">' + fmt(entry.score) + '</div></div>';
  }

  function appendRankRows(count) {
    var html = '';
    for (var i = 0; i < count; i++) {
      var idx = rankShown + i;
      var entry = boardEntry(idx);
      if (!entry) break;                 /* 有多少显示多少，不补占位行 */
      html += rankRowHTML(idx, entry);
    }
    if (html) $('#rankList').insertAdjacentHTML('beforeend', html);
    rankShown += count;
    updateRankThumb();
  }

  function loadMoreRank() {
    if (rankLoading) return;
    rankLoading = true;
    var list = $('#rankList');
    var foot = document.createElement('div');
    foot.className = 'list-foot';
    foot.textContent = '加载更多…';
    list.appendChild(foot);
    setTimeout(function () {
      foot.remove();
      appendRankRows(10);
      rankLoading = false;
    }, 420);
  }

  function refreshMyScore() {
    var has = state.personalBest > 0;
    $('#myScoreNoData').hidden = has;
    $('#myScoreHasData').hidden = !has;
    if (has) {
      var rank = getRank(state.personalBest);
      $('#myRankText').textContent = rank ? '第 ' + rank + ' 名' : '—';
      $('#myBestText').textContent = fmt(state.personalBest) + ' 分';
      $('#myNameText').textContent = state.nickname;
    }
    paintStartGates();
  }

  function rootFontPx() {
    return parseFloat(getComputedStyle(document.documentElement).fontSize) || 100;
  }

  function updateRankThumb() {
    var vp = $('#rankViewport');
    var thumb = $('#rankThumb');
    var track = $('.rank-track');
    if (!vp || !thumb || !track) return;
    var fs = rootFontPx();
    var viewH = vp.clientHeight;
    var contentH = vp.scrollHeight;
    var trackTop = track.offsetTop;
    var trackH = track.offsetHeight;
    if (!viewH || !contentH) return;
    var pad = 0.15 * fs;
    var h = Math.max(0.56 * fs, Math.min(trackH - pad * 2, trackH * viewH / contentH));
    var maxScroll = contentH - viewH;
    var top = trackTop + pad + (maxScroll > 0 ? (vp.scrollTop / maxScroll) * (trackH - pad * 2 - h) : 0);
    thumb.style.height = (h / fs) + 'rem';
    thumb.style.top = (top / fs) + 'rem';
  }

  $('#rankViewport').addEventListener('scroll', function () {
    updateRankThumb();
    var vp = this;
    if (vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 90) loadMoreRank();
  });

  // draggable leaderboard scrollbar
  (function () {
    var thumb = $('#rankThumb');
    var vp = $('#rankViewport');
    var drag = null;
    thumb.addEventListener('pointerdown', function (e) {
      var track = $('.rank-track').getBoundingClientRect();
      var tr = thumb.getBoundingClientRect();
      drag = {
        y: e.clientY,
        top: vp.scrollTop,
        range: track.height - tr.height,
        max: vp.scrollHeight - vp.clientHeight
      };
      try { thumb.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      e.preventDefault();
    });
    thumb.addEventListener('pointermove', function (e) {
      if (!drag || drag.range <= 0) return;
      vp.scrollTop = drag.top + (e.clientY - drag.y) / drag.range * drag.max;
    });
    thumb.addEventListener('pointerup', function () { drag = null; });
    thumb.addEventListener('pointercancel', function () { drag = null; });
  })();

  function initLeaderboard() {
    $('#rankList').innerHTML = '';
    rankShown = 0;
    appendRankRows(50);
    $('#rankViewport').scrollTop = 0;
    updateRankThumb();
    /* 每次进排行榜都重新拉最新榜单（含本人刚刷新的成绩），拉到后重绘 */
    loadH5Data().then(function () {
      if (state.screen !== 'C02') return;
      $('#rankList').innerHTML = '';
      rankShown = 0;
      appendRankRows(50);
      refreshMyScore();
      updateRankThumb();
    });
  }

  /* 海报分层骨架：合成后 poster 被清空只留一张图，重复进入时用此模板恢复，
     保证 composePoster 每次都能取到 posterHero 的 src。 */
  var POSTER_HTML =
    '<img class="poster-bg" src="../images/poster.webp" alt="">' +
    '<img class="poster-title" src="../images/title.webp" alt="好运合合乐">' +
    '<div class="txt cream poster-name" id="posterName">好运小羊</div>' +
    '<img class="poster-hero" id="posterHero" src="../images/object-l9.webp" alt="">' +
    '<div class="txt cream poster-score-label">本局积分</div>' +
    '<div class="txt cream poster-score" id="posterScore">0</div>' +
    '<div class="txt cream poster-max" id="posterMax">最高合成 1 级 · 金铃</div>' +
    '<div class="txt cream poster-brand">HPE 2027 新年活动</div>';

  /* 海报合成：把背景/标题/羊/文字画到一张 canvas，清空容器只留这一张图，
     这样微信长按保存到手机的是完整海报，而不是被按住的那一层。
     坐标沿用老版调好的参数（羊 170,255,300,319；文字基线 630/725/798/845）。 */
  function loadPosterImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('图片加载失败：' + src)); };
      img.src = src;
    });
  }
  function composePoster() {
    var poster = $('#poster');
    var r = state.result;
    if (!poster || !r) return;
    var score = fmt(r.score);
    var maxText = '最高合成 ' + r.maxLevel + ' 级 · ' + levelName(r.maxLevel);
    var nickname = state.nickname || '好运小羊';
    var FONT = '"PingFang SC","Noto Sans SC","Source Han Sans SC","Microsoft YaHei",sans-serif';

    Promise.all([
      loadPosterImage('../images/poster.webp'),
      loadPosterImage('../images/title.webp'),
      loadPosterImage('../images/object-l9.webp')
    ]).then(function (imgs) {
      var canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 900;
      var c = canvas.getContext('2d');
      c.drawImage(imgs[0], 0, 0, 640, 900);
      c.drawImage(imgs[1], 85, 54, 470, 103);
      c.drawImage(imgs[2], 170, 255, 300, 319);
      c.textAlign = 'center'; c.fillStyle = '#FFF1CF';
      /* 标题下方昵称（与 .poster-name 样式一致：top 1.94rem、44px 700） */
      c.font = '700 44px ' + FONT;
      c.fillText(nickname, 320, 228, 560);
      c.font = '700 40px ' + FONT;
      c.fillText('本局积分', 320, 630);
      c.font = '700 96px ' + FONT;
      c.fillText(score, 320, 725);
      c.font = '500 31px ' + FONT;
      c.fillText(maxText, 320, 798);
      c.font = '500 26px ' + FONT;
      c.fillText('HPE 2027 新年活动', 320, 845);
      var shot = document.createElement('img');
      shot.className = 'poster-shot';
      shot.alt = '好运合合乐成绩海报';
      shot.src = canvas.toDataURL('image/png');
      poster.innerHTML = '';
      poster.appendChild(shot);
    }).catch(function () { /* 素材加载失败则保留原分层，不影响显示 */ });
  }

  function fillPoster() {
    var r = state.result;
    var back = $('#c03Back');
    var poster = $('#poster');
    if (!r) {
      back.classList.add('is-disabled', 'btn-grey');
      return;
    }
    back.classList.remove('is-disabled', 'btn-grey');
    /* 每次进入都重建：先恢复分层骨架，再合成单图，避免 innerHTML 清空后节点丢失 */
    if (poster && !poster.querySelector('.poster-bg')) poster.innerHTML = POSTER_HTML;
    composePoster();
  }

  /* ------------------------------------------------------------------ *
   *  Rules
   * ------------------------------------------------------------------ */
  function setRulesTab(tab) {
    state.rulesTab = tab;
    $('#tabRules1').classList.toggle('active', tab === 1);
    $('#tabRules2').classList.toggle('active', tab === 2);
    $('#rulesContent1').hidden = tab !== 1;
    $('#rulesContent2').hidden = tab !== 2;
    $('#ruleTabLine').style.left = (tab === 1 ? 1.59 : 5.4) + 'rem';
    $('#ruleViewport').scrollTop = 0;
    updateRuleThumb();
  }

  function updateRuleThumb() {
    var vp = $('#ruleViewport');
    var thumb = $('#ruleThumb');
    var track = $('.rule-track');
    if (!vp || !thumb || !track) return;
    var fs = rootFontPx();
    var viewH = vp.clientHeight;
    var contentH = vp.scrollHeight;
    var trackTop = track.offsetTop;
    var trackH = track.offsetHeight;
    if (contentH <= viewH + 2) {
      thumb.style.height = '1.27rem';
      thumb.style.top = ((trackTop + 0.36 * fs) / fs) + 'rem';
      return;
    }
    var h = Math.max(0.9 * fs, trackH * viewH / contentH);
    var maxScroll = contentH - viewH;
    thumb.style.height = (h / fs) + 'rem';
    thumb.style.top = ((trackTop + (vp.scrollTop / maxScroll) * (trackH - h)) / fs) + 'rem';
  }

  $('#ruleViewport').addEventListener('scroll', updateRuleThumb);

  function openRules(tab, returnTo) {
    state.rulesReturn = returnTo;
    /* 内嵌模式：交给外层 b2 显示统一的活动规则页；游戏画面隐藏但保留局面 */
    if (window.parent !== window) {
      audio.hold();
      tellParent('hpe2027:rules', { tab: tab, from: state.screen });
      return;
    }
    /* 独立预览才用游戏内 S03 规则页 */
    go(tab === 2 ? 'S03-2' : 'S03-1');
    updateRuleThumb();
  }

  /* ------------------------------------------------------------------ *
   *  Wiring
   * ------------------------------------------------------------------ */
  function on(id, fn) { var el = $('#' + id); if (el) el.addEventListener('click', fn); }

  /* 返回首页：内嵌模式通知外层 H5App；独立预览跳 b2 首页 */
  function goActivityHome() {
    audio.stop(AUDIO.fade);
    if (window.parent !== window) {
      tellParent('hpe2027:home');
      return;
    }
    window.location.href = 'index.html';
  }

  // home
  on('b01Start', function () { startGame(); });
  on('b01Rank', function () { initLeaderboard(); go('C02'); });
  on('b01Rules', function () { openRules(1, 'B01'); });
  on('b01HomeTop', goActivityHome);
  on('b01Gallery', function () { go('U00'); });

  // U00 / U01
  on('u00Home', goHome);          // 顶部"返回首页"→ 活动真正首页
  on('u00Play', function () { go('B01'); });  // 底部"返回"→ 游戏开始挑战页
  on('u01Home', goHome);
  on('u01Continue', function () { startGame(); });
  on('u01Pause', function () { toast('请先继续挑战'); });
  on('u01Shuffle', function () { toast('请先继续挑战'); });
  on('u01Help', function () { openRules(1, 'U01'); });

  on('a02Start', function () { openRules(1, 'A02'); });
  on('a02Rank', function () { initLeaderboard(); go('C02'); });
  on('a02Rules', function () { openRules(1, 'A02'); });
  on('a02HomeTop', goActivityHome);

  // game
  on('gameHome', function () {
    /* 未开局直接返回首页，不弹暂停确认层、不标记暂停 */
    if (game.thrown === 0) { goHome(); return; }
    game.paused = true; sfx('pause'); go('B05');
  });
  on('gamePause', function () { game.paused = true; sfx('pause'); go('B03'); });
  on('gameHelp', function () { game.paused = true; sfx('pause'); openRules(1, 'B02'); });
  /* ?dev=1 测试按钮：不提交成绩（不进排行榜），用当前分数直接进成绩页测分享/海报 */
  on('devEndGame', function () {
    game.paused = true;
    var score = game.score || 0;
    var maxLevel = game.maxLevel || 1;
    state.result = {
      score: score, best: Math.max(state.personalBest || 0, score), maxLevel: maxLevel,
      rank: state.myRank || getRank(score) || null, activityEnded: false, counted: false, date: Date.now()
    };
    scoreCueDone = false;
    sfx('end');
    go('C01');
  });
  on('pauseRules', function () { openRules(1, 'B03'); });
  on('pauseHome', function () { sfx('pause'); go('B05'); });
  on('shuffleBtn', shuffleBoard);

  $$('.modal-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var act = btn.getAttribute('data-act');
      if (act === 'pause-resume') { game.paused = false; sfx('resume'); go('B02'); }
      else if (act === 'pause-restart') { go('B04'); }
      else if (act === 'restart-cancel') { game.paused = false; go('B02'); }
      else if (act === 'restart-confirm') { startGame(); }
      else if (act === 'home-cancel') { game.paused = false; sfx('resume'); go('B02'); }
      else if (act === 'home-confirm') { game.paused = true; goHome(); }
      else if (act === 'complete-result') {
        var r = state.result;
        if (!r) { game.paused = true; go('C01'); return; }
        go(r.activityEnded ? 'C04' : 'C01');
      }
    });
  });

  // results
  on('c01Home', goHome);
  on('c01RankBtn', function () { initLeaderboard(); go('C02'); });
  on('c01Replay', function () { go('B01'); });
  on('c01Share', function () { if (state.result) go('C03'); else toast('暂无可分享的本局成绩'); });
  on('c04Home', goHome);
  on('c04RankBtn', function () { initLeaderboard(); go('C02'); });
  on('c04HomeBtn', goHome);
  on('c04Share', function () { if (state.result) go('C03'); else toast('暂无可分享的本局成绩'); });

  // leaderboard
  on('c02Home', goHome);
  on('c02Start', function () {
    if (notStarted() || ended()) { openRules(1, 'C02'); return; }
    startGame();
  });
  on('c02Rules', function () { openRules(2, 'C02'); });

  // share
  on('c03Home', goHome);
  on('c03Back', function () {
    if (!state.result) return;
    go(state.result.activityEnded ? 'C04' : 'C01');
  });

  // rules
  on('tabRules1', function () { setRulesTab(1); });
  on('tabRules2', function () { setRulesTab(2); });
  on('rulesHome', goHome);
  on('rulesOk', function () {
    if (state.rulesReturn === 'B02') {
      go('B02');
      game.paused = false;
      sfx('resume');
    } else {
      go(state.rulesReturn);
    }
  });

  /* ------------------------------------------------------------------ *
   *  Boot / hash preview
   * ------------------------------------------------------------------ */
  function boot() {
    fitStage();
    bindMuteButton();
    var params = new URLSearchParams(location.search);
    var embedded = window.parent !== window;
    /* ?dev=1：游戏页显示「结束游戏」按钮，直接用当前分数进成绩页，方便测试分享/海报。
       兼容两种来源：game.html 自身的 ?dev=1，或 index.html 透传写到 localStorage 的标志。 */
    var isDev = params.get('dev') === '1';
    try { if (localStorage.getItem('hpe2027_dev') === '1') isDev = true; } catch (e) {}
    if (isDev) {
      var devBtn = $('#devEndGame');
      if (devBtn) devBtn.hidden = false;
    }
    if (params.get('name')) state.nickname = params.get('name');
    if (params.get('best')) state.personalBest = parseInt(params.get('best'), 10) || 0;
    var hash = (location.hash || '').replace('#', '');
    state.preview = !embedded && !!hash;

    if (params.has('score')) {
      state.result = currentResult();
    }

    function start() {
      /* 刷新自动暂停：内嵌模式回到 B01 且有有效快照 → 恢复到暂停层 */
      if (embedded && !state.preview && !ended() && (hash === 'B01' || hash === '') && snapshotValid()) {
        ensureTokens().then(function () {
          if (restoreSnapshot()) {
            $('#gameLoading').classList.remove('show');
            go('B03');
          } else {
            go('B01');
          }
          tellParent('hpe2027:ready', { screen: state.screen });
        });
        return;
      }
      if (hash === 'B01' || hash === 'A02' || hash === 'U00' || hash === 'U01' || hash === 'C01' ||
        hash === 'C02' || hash === 'C03' || hash === 'C04' || hash === 'S03-1' || hash === 'S03-2') {
        if (hash === 'C02') initLeaderboard();
        go(hash);
      } else if (hash === 'B02' || hash === 'B03' || hash === 'B04' || hash === 'B05' || hash === 'B07') {
        initLeaderboard();
        startGame(hash);
      } else {
        initLeaderboard();
        go(embedded ? 'B01' : (ended() ? 'A02' : 'B01'));
      }
      // 与外层 H5App 的通信协议（与旧版一致）
      if (embedded) tellParent('hpe2027:ready', { screen: state.screen });
    }

    // 内嵌 H5：先拉真实榜单/状态/规则，再渲染，避免 C02 榜单空白
    if (embedded) {
      Promise.all([loadH5Data(), loadStatus(), loadRules()]).then(function () {
        api('/api/h5/me').then(function (u) {
          state.nickname = u.nickname || u.name || state.nickname;
          lsSet(STORAGE_NAME, state.nickname);
          start();
        }).catch(start);
      }).catch(start);
    } else {
      loadStatus().then(start);
    }

    window.addEventListener('message', function (e) {
      if (e.origin !== location.origin) return;
      var d = e.data;
      if (!d) return;
      if (d.type === 'hpe2027:hidden') {
        needGestureRebuild = true;
        if (actx) { hiddenSuspended = true; try { actx.suspend(); } catch (e) { /* ignore */ } }
        return;
      }
      if (d.type === 'hpe2027:resume') {
        /* 外层从后台/浮窗回到页面：同步恢复局内音频（同文档可能收不到 visibilitychange） */
        if (actx && !muted) resumeAudio();
        return;
      }
      if (d.type === 'hpe2027:rules-back') {
        /* 外层活动规则页关闭，恢复游戏配乐，局面保持 */
        audio.release();
        return;
      }
      if (d.type !== 'hpe2027:navigate') return;
      var dev = !!d.dev;
      state.dev = { failScore: dev && !!d.failScore };
      var p = d.page || 'B01';
      if (p === 'B01' || p === 'C02' || p === 'S03-1' || p === 'C03') {
        if (p === 'C02') initLeaderboard();
        go(p);
        if (p === 'S03-1') state.rulesReturn = d.rulesFrom === 'home' ? 'home' : 'B01';
      } else {
        go('B01');
      }
    });

    requestAnimationFrame(loop);
  }

  boot();
})();
