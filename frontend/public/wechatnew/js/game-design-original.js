/* 2027 HPE New Year · 好运合合乐
   Static WeChat H5 game + 13 UI states, 940 x 1672 logical canvas. */
(function () {
  'use strict';

  var STAGE_W = 940, STAGE_H = 1672;

  var LEVELS = [
    { n: 1, name: '金铃', w: 70 },
    { n: 2, name: '福包', w: 86 },
    { n: 3, name: '元宝', w: 102 },
    { n: 4, name: '锦囊', w: 120 },
    { n: 5, name: '初喜羊', w: 140 },
    { n: 6, name: '迎春羊', w: 160 },
    { n: 7, name: '招财羊', w: 184 },
    { n: 8, name: '福运满堂羊', w: 210 }
  ];
  var COLLISION_RATIO = 0.4921875;            // 504 / 1024
  var MERGE_POINTS = [0, 0, 10, 30, 80, 200, 500, 1200, 3000];
  var MAX_SHUFFLE = 3;
  var ACTIVITY_END = new Date('2027-01-15T12:00:00+08:00').getTime();
  var STORAGE_BEST = 'hpe2027_best';
  var STORAGE_NAME = 'hpe2027_name';

  var WORLD = { left: 60, right: 880, floor: 1428, warning: 431, spawnY: 347 };
  var GRAVITY = 2600;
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
   *  Data layer (mock server for the leaderboard, real local best)
   * ------------------------------------------------------------------ */
  var NAMES = ['新年快乐', '福气满满', '喜气洋洋', '好运常在', '羊羊得意', '春风送福', '心想事成', '岁岁平安',
    '花开富贵', '万事如意', '笑口常开', '迎春纳福', '福星高照', '吉星拱照', '步步高升', '年年有余',
    '团团圆圆', '红红火火', '平安喜乐', '锦上添花', '大吉大利', '恭喜发财', '顺顺利利', '五福临门'];

  function boardEntry(index) { // 0-based
    var name = NAMES[index % NAMES.length] + (index >= NAMES.length ? ' ' + (Math.floor(index / NAMES.length) + 1) : '');
    var score = 6880 - index * 140 - (index % 5) * 10;
    return { name: name, score: score > 100 ? score : 100 };
  }
  var BOARD_SIZE = 300;

  function boardScore(i) { return boardEntry(i).score; }

  function getRank(score) {
    if (!score || score <= 0) return null;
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
    preview: false
  };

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
  function ended() { return Date.now() >= ACTIVITY_END; }
  function objectSrc(level) { return '../images/object-l' + Math.min(8, Math.max(1, level)) + '.png'; }
  function tokenSrc(level) { return '../images/token-l' + Math.min(8, Math.max(1, level)) + '.png'; }
  function levelName(level) { return LEVELS[Math.min(8, Math.max(1, level)) - 1].name; }

  /* ------------------------------------------------------------------ *
   *  Audio
   *  资源：../res/bgm/{home,play,result}.mp3、../res/sfx/*.wav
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
      : 'sfx/' + name + '.wav');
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
    curTrack = name;
    loadBuf('bgm:' + name, function (buf) {
      if (!buf) { if (curTrack === name) curTrack = null; return; }   /* 载入失败允许下次重试 */
      if (curTrack !== name) return;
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

  function syncMute() {
    var m = readMuted();
    if (m === muted) return;
    muted = m;
    applyMute();
  }

  /* 画面切换时的配乐策略 */
  function syncAudio(name) {
    if (name === 'B03' || name === 'B04' || name === 'B05') { setBusHold(true); return; }
    if (name === 'S03-1' || name === 'S03-2') {
      var back = state.rulesReturn;
      if (['B02', 'B03', 'B04', 'B05', 'B07'].indexOf(back) >= 0) { setBusHold(true); return; }
      if (AUDIO.trackOf[back]) { setBusHold(false); playTrack(AUDIO.trackOf[back]); }
      return;
    }
    if (!AUDIO.trackOf[name]) return;
    setBusHold(false);
    playTrack(AUDIO.trackOf[name]);
  }

  var audio = {
    track: syncAudio,
    hold: function () { setBusHold(true); },
    release: function () { setBusHold(false); },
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
    if (!actx) return;
    if (document.hidden) {
      try { actx.suspend(); } catch (e) { /* ignore */ }
      return;
    }
    syncMute();                                  /* 回前台尊重静音状态 */
    try { actx.resume(); } catch (e) { /* ignore */ }
  });

  function firstGesture() {
    document.removeEventListener('pointerdown', firstGesture, true);
    document.removeEventListener('touchstart', firstGesture, true);
    unlock();
    if (wantTrack) { var t = wantTrack; wantTrack = null; playTrack(t); }
    /* 解锁后预载局内音频，避免开局 / 结算时才现下载 */
    window.setTimeout(preload, 60);
  }

  var PRELOAD_SFX = ['start', 'drop', 'land', 'merge', 'line', 'end', 'shuffle',
    'pause', 'resume', 'score', 'rank', 'poster'];

  function preload() {
    if (!actx) return;
    var noop = function () { /* 只预载 */ };
    loadBuf('bgm:play', noop);
    loadBuf('bgm:result', noop);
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
    setHash(name);
    syncAudio(name);
    if (name !== 'B02' && name !== 'B03' && name !== 'B04' && name !== 'B05' && name !== 'B07') {
      // leaving the game view pauses the simulation
      game.paused = true;
    }
  }

  function goHome() {
    go(ended() ? 'A02' : 'B01');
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
    age: 0
  };

  function radiusOf(level) { return LEVELS[level - 1].w * COLLISION_RATIO; }
  function widthOf(level) { return LEVELS[level - 1].w; }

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
    game.shuffleLeft = MAX_SHUFFLE;
    game.pending = { level: randLevel(), x: WORLD.left + 120 };
    game.pendingX = 470;
    game.paused = false;
    game.ended = false;
    game.cooldown = 0;
    game.overflow = 0;
    game.age = 0;
    game.dragging = false;
    updateHud();
    updateGuide();
    if (seed) seedPreviewBodies();
  }

  function randLevel() {
    var r = Math.random();
    if (r < 0.52) return 1;
    if (r < 0.85) return 2;
    return 3;
  }

  function makeBody(level, x, y, vx, vy) {
    var r = radiusOf(level);
    return {
      level: level, x: x, y: y, vx: vx || 0, vy: vy || 0,
      r: r, angle: Math.random() * Math.PI * 2, av: (Math.random() - 0.5) * 1.6,
      age: 0, dead: false, merged: false, fresh: false, landed: false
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
    if (ended() && !state.preview) { go('A02'); return; }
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
    game.cooldown = 0.34;
    game.pending = { level: randLevel(), x: x };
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
        if (b.vx < 0) b.vx = -b.vx * 0.18;
        b.av += (b.vy / Math.max(1, b.r)) * 0.06;
      } else if (b.x + b.r > WORLD.right) {
        b.x = WORLD.right - b.r;
        if (b.vx > 0) b.vx = -b.vx * 0.18;
        b.av -= (b.vy / Math.max(1, b.r)) * 0.06;
      }
      // floor
      if (b.y + b.r > WORLD.floor) {
        b.y = WORLD.floor - b.r;
        if (b.vy > 0) b.vy = -b.vy * 0.12;
        b.vx *= 0.94;
        b.av = b.av * 0.6 + (b.vx / Math.max(1, b.r)) * 0.55;
        landBody(b);
      }
      b.av *= 0.997;
      if (b.av > 8) b.av = 8; else if (b.av < -8) b.av = -8;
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

        if (A.level === B.level && !A.merged && !B.merged && A.age > 0.03 && B.age > 0.03) {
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
        A.av += vt / Math.max(1, A.r) * 0.012;
        B.av -= vt / Math.max(1, B.r) * 0.012;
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
    game.score += info.level >= 8 ? 8000 : MERGE_POINTS[next];
    if (next > game.maxLevel) game.maxLevel = Math.min(8, next);
    if (next <= 8) {
      var nb = makeBody(next, info.x, info.y, info.vx * 0.35, info.vy * 0.35);
      nb.av = (Math.random() - 0.5) * 3;
      game.bodies.push(nb);
    }
    sfx('merge');
    updateHud();
  }

  function checkOverflow(dt) {
    if (game.paused || game.ended) return;
    var over = false;
    for (var i = 0; i < game.bodies.length; i++) {
      var b = game.bodies[i];
      if (!b.dead && b.age > 0.8 && b.y - b.r < WORLD.warning && Math.abs(b.vy) < 120) {
        over = true;
        break;
      }
    }
    if (over) {
      if (game.overflow === 0) sfx('line');   /* 进入持续越线状态时一次，回落后重置 */
      game.overflow += dt;
    } else {
      game.overflow = 0;
    }
    if (game.overflow > 1.0) endRound();
  }

  function endRound() {
    if (game.ended) return;
    game.ended = true;
    game.paused = true;
    var activityEnded = ended();
    var score = game.score;
    if (!activityEnded && score > state.personalBest) {
      state.personalBest = score;
      lsSet(STORAGE_BEST, String(score));
    }
    state.result = {
      score: score,
      best: state.personalBest,
      maxLevel: game.maxLevel,
      rank: activityEnded ? null : getRank(state.personalBest),
      activityEnded: activityEnded,
      date: Date.now()
    };
    updateHud();
    updateGuide();
    sfx('end');                 /* 0.99s，留出切成绩页的时间 */
    audio.stop(AUDIO.endFade);  /* 局内音乐随本局结束淡出 */
    setTimeout(function () {
      if (game.ended && ['B02', 'B03', 'B04', 'B05'].indexOf(state.screen) >= 0) go('B07');
    }, 480);
  }

  function shuffleBoard() {
    if (game.paused || game.ended) return;
    if (game.shuffleLeft <= 0) { toast('本局重排次数已用完'); return; }
    if (!game.bodies.length) { toast('暂无可重排元素'); return; }
    game.shuffleLeft--;
    var xs = game.bodies.map(function (b) { return b.x; });
    for (var i = xs.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = xs[i]; xs[i] = xs[j]; xs[j] = t;
    }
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
    $('#' + prefix + 'Hero').src = objectSrc(r.maxLevel);
    var rankEl = $('#' + prefix + 'Rank');
    rankEl.textContent = (!isC04 && r.rank) ? String(r.rank) : '—';
  }

  var rankShown = 0;
  var rankLoading = false;

  function rankRowHTML(index, entry) {
    var rank = index + 1;
    var top = rank <= 3;
    var medal = top
      ? '<img class="rr-medal" src="../images/icon-rank.png" alt=""><span class="rr-medal-num">' + rank + '</span>'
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
      html += rankRowHTML(idx, boardEntry(idx));
    }
    $('#rankList').insertAdjacentHTML('beforeend', html);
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
    var start = $('#c02Start');
    start.classList.toggle('is-disabled', ended());
    start.classList.toggle('btn-grey', ended());
    if (ended()) start.querySelector('.btn-label').textContent = '活动已结束';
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
  }

  function fillPoster() {
    var r = state.result;
    var back = $('#c03Back');
    if (!r) {
      $('#posterName').textContent = state.nickname;
      $('#posterScore').textContent = '—';
      $('#posterMax').textContent = '暂无本局成绩';
      //-------$('#posterHero').src = objectSrc(1);
      back.classList.add('is-disabled', 'btn-grey');
      return;
    }
    $('#posterName').textContent = state.nickname;
    $('#posterScore').textContent = fmt(r.score);
    $('#posterMax').textContent = '最高合成 ' + r.maxLevel + ' 级 · ' + levelName(r.maxLevel);
    //-------$('#posterHero').src = objectSrc(r.maxLevel);
    back.classList.remove('is-disabled', 'btn-grey');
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
    go(tab === 2 ? 'S03-2' : 'S03-1');
    updateRuleThumb();
  }

  /* ------------------------------------------------------------------ *
   *  Wiring
   * ------------------------------------------------------------------ */
  function on(id, fn) { var el = $('#' + id); if (el) el.addEventListener('click', fn); }

  /* 第一批已并入 b2 目录，左上角"返回首页"回到活动总首页 */
  function goActivityHome() {
    audio.stop(AUDIO.fade);
    window.location.href = 'index.html';
  }

  // home
  on('b01Start', function () { startGame(); });
  on('b01Rank', function () { initLeaderboard(); go('C02'); });
  on('b01Rules', function () { openRules(1, 'B01'); });
  on('b01HomeTop', goActivityHome);
  on('b01Gallery', function () { go('U00'); });

  // U00 / U01
  on('u00Home', function () { go('B01'); });
  on('u01Home', goHome);
  on('u01Continue', function () { startGame(); });
  on('u01Pause', function () { toast('请先继续挑战'); });
  on('u01Shuffle', function () { toast('请先继续挑战'); });
  on('u01Help', function () { openRules(1, 'U01'); });

  on('a02Start', function () { toast('活动已结束'); });
  on('a02Rank', function () { initLeaderboard(); go('C02'); });
  on('a02Rules', function () { openRules(1, 'A02'); });
  on('a02HomeTop', goActivityHome);

  // game
  on('gameHome', function () { game.paused = true; sfx('pause'); go('B05'); });
  on('gamePause', function () { game.paused = true; sfx('pause'); go('B03'); });
  on('gameHelp', function () { game.paused = true; sfx('pause'); openRules(1, 'B02'); });
  on('pauseRules', function () { openRules(1, 'B03'); });
  on('pauseHome', function () { sfx('pause'); go('B05'); });
  on('shuffleBtn', shuffleBoard);

  $$('.modal-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var act = btn.getAttribute('data-act');
      if (act === 'pause-resume') { game.paused = false; sfx('resume'); go('B02'); }
      else if (act === 'pause-restart') { go('B04'); }
      else if (act === 'restart-cancel') { go('B03'); }
      else if (act === 'restart-confirm') { startGame(); }
      else if (act === 'home-cancel') { go('B03'); }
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
  on('c04Home', function () { go('A02'); });
  on('c04RankBtn', function () { initLeaderboard(); go('C02'); });
  on('c04HomeBtn', function () { go('A02'); });
  on('c04Share', function () { if (state.result) go('C03'); else toast('暂无可分享的本局成绩'); });

  // leaderboard
  on('c02Home', goHome);
  on('c02Start', function () {
    if (ended()) { toast('活动已结束'); return; }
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
    var params = new URLSearchParams(location.search);
    if (params.get('name')) state.nickname = params.get('name');
    if (params.get('best')) state.personalBest = parseInt(params.get('best'), 10) || 0;
    var hash = (location.hash || '').replace('#', '');
    state.preview = !!hash;

    if (params.has('score')) {
      // preview hook: values come from the URL, never from hard-coded logic
      state.result = currentResult();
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
      go(ended() ? 'A02' : 'B01');
    }

    requestAnimationFrame(loop);
  }

  boot();
})();
