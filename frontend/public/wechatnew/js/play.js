/* 2027 HPE New Year · 好运合合乐 · 游戏页（局内 B02 + 暂停/重开/返回确认/挑战完成弹窗） */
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
  var TOKEN_SCALE = 0.8;                      // 元素整体缩放：小羊等比缩小 20%（碰撞半径/绘制尺寸同步缩放）
  var LARGE_SCALE = 1;                        // 6~7 级额外缩放（已并入 LEVELS，保留为 1）
  var SPAWN_R = 64;                           // 新掉落初始半径上限：所有等级初始统一缩小，顶部不越警戒线；完全落到警戒线下方后恢复原尺寸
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

  /* warning 与 css .warning-line 对齐（top 4.27rem=427，高 8px，中心约 431）；
     board 白线内缘：left≈49、right≈890、bottom≈1459、圆角半径≈52（设计像素） */
  /* 棋盘白线实测（board.webp，舞台坐标）：外缘 38/902/282/1441，内缘 50/890/293/1430，内圆角半径≈53 */
  var WORLD = { left: 60, right: 880, floor: 1424, warning: 431, spawnY: 347, top: 293, corner: 53 };
  var BOARD = { left: 50, right: 890, bottom: 1430, corner: 53 };
  var TOKEN_VIS = 1.02;       /* 元素可见半径 / 碰撞半径 的安全系数（图形占满方图 98.4%，四角旋转余量） */
  var GRAVITY = 3750;          // 旧引擎机制：弹性 0.18 / 空气阻力 0.998
  var RESTITUTION = 0.18;
  var AIR = 0.998;
  var STEP = 1 / 120;

  var ROOT = document.querySelector('.spa-page[data-spa-page="play"]');
  var $ = function (s, r) { return (r || ROOT).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || ROOT).querySelectorAll(s)); };
  var pageActive = false, loopStarted = false;
  var SHUFFLE_SIM = false;   /* 重排同步模拟中：屏蔽合成与越线结束判定 */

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

  var VER = '20261224g';
  var RESUME_FROM_RULES = false;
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
    }).catch(function () {});
  }

  function loadRules() {
    return api('/api/h5/rules').then(function (d) { state.rules = d; }).catch(function () {});
  }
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
    if (!pageActive) return;
    fitStage();
  }
  window.addEventListener('resize', fitIfActive);
  window.addEventListener('orientationchange', function () { setTimeout(fitIfActive, 160); });
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fitIfActive);
  var toastEl = $('#toast');
  var toastTimer = null;
  /* 音效统一走公共音频模块 */
  function sfx(name) { if (window.GAME_AUDIO) window.GAME_AUDIO.sfx(name); }

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1600);
  }

  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function ended() { return state.activityEnded; }
  function notStarted() { return state.gameBefore; }
  function objectSrc(level) { return 'images/object-l' + Math.min(8, Math.max(1, level)) + '.webp'; }
  function tokenSrc(level) { return 'images/token-l' + Math.min(8, Math.max(1, level)) + '.webp'; }
  function levelName(level) { return LEVELS[Math.min(8, Math.max(1, level)) - 1].name; }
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
    if (!game.thrown || game.ended) return;
    try {
      sessionStorage.setItem(SNAP_KEY, JSON.stringify({
        bodies: game.bodies.filter(function (b) { return !b.dead; }).map(function (b) {
          return { level: b.level, x: b.x, y: b.y, vx: b.vx, vy: b.vy, angle: b.angle, av: b.av, age: b.age, settled: b.settled, mul: b.mul || 1 };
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
      if (b.mul && b.mul < 1) { nb.mul = b.mul; nb.r = radiusOf(b.level) * b.mul; }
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
  /* 初始投放尺寸：统一缩到 SPAWN_R 以内；悬停高度按尺寸动态计算：顶部贴白线内缘下方留 5px，
     待投放/刚掉落都不会顶出上边框，且底部不越警戒线（431） */
  function spawnRadiusFor(level) { return Math.min(radiusOf(level), SPAWN_R); }
  function spawnYFor(level) { return WORLD.top + 5 + spawnRadiusFor(level) * TOKEN_VIS; }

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
      mul: 1, settled: false, dropTime: game.age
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

  function startGame() {
    /* 不在游戏开放时间内：不开始，转到活动规则「积分与玩法」页 */
    if (!state.preview && (notStarted() || ended())) {
      nav('rules.html', { tab: 1, from: 'home' });
      return;
    }
    hideModals();
    state.screen = 'B02';
    state.result = null;            /* 新局清空上一局结算，避免成绩页沿用旧数据 */
    resetWorld(false);
    game.paused = true;
    var loading = $('#gameLoading');
    if (!game.loaded) loading.classList.add('show'); else loading.classList.remove('show');
    ensureTokens().then(function () {
      loading.classList.remove('show');
      if (!pageActive) return;
      game.paused = false;
      GAME_AUDIO.track('B02');
      sfx('start');
      /* 加载期间若已离开局内，保持暂停，避免回来后继续结算 */
      if (state.screen !== 'B02' && ['B03', 'B04', 'B05'].indexOf(state.screen) < 0) game.paused = true;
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
    var r0 = radiusOf(level);
    var r = spawnRadiusFor(level);
    var x = Math.max(WORLD.left + r0, Math.min(WORLD.right - r0, game.pendingX));
    var b = makeBody(level, x, spawnYFor(level), 0, 60);
    b.r = r;
    b.mul = r / r0;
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
      /* 初始缩小的小羊：降到「原尺寸顶部也不越警戒线」后恢复原始大小 */
      if (b.mul < 1 && b.y - radiusOf(b.level) >= WORLD.warning) {
        b.mul = 1;
        b.r = radiusOf(b.level);
      }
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
      clampCorner(b);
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

        if (!SHUFFLE_SIM && A.level === B.level && A.level < 8 && !A.merged && !B.merged && A.age > 0.03 && B.age > 0.03) {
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
        /* 挤压位移后立刻重新约束边界：否则底部/角落的元素会被上层挤穿白线 */
        constrainBody(A);
        constrainBody(B);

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

  /* 棋盘白线内缘四角为圆角：元素圆心不得进入角落象限，避免视觉上压出圆角白线 */
  function clampCornerAt(b, cx, cy) {
    if (b.x >= cx || b.y <= cy) return;                 /* 不在该角落象限 */
    var dx = b.x - cx, dy = b.y - cy;
    var d = Math.sqrt(dx * dx + dy * dy) || 0.001;
    var maxD = BOARD.corner - b.r;
    if (maxD > 0) {
      if (d <= maxD) return;
      var k = maxD / d, nx = dx / d, ny = dy / d;
      b.x = cx + dx * k; b.y = cy + dy * k;
      var vn = b.vx * nx + b.vy * ny;
      if (vn > 0) { b.vx -= (1 + RESTITUTION) * vn * nx; b.vy -= (1 + RESTITUTION) * vn * ny; }
    } else if (Math.abs(dx) <= Math.abs(dy)) {
      b.x = cx;
      if (b.vx < 0) b.vx = -b.vx * RESTITUTION;
    } else {
      b.y = cy;
      if (b.vy > 0) b.vy = -b.vy * RESTITUTION;
    }
  }
  function clampCorner(b) {
    var R = BOARD.corner;
    clampCornerAt(b, BOARD.left + R, BOARD.bottom - R);
    clampCornerAt(b, BOARD.right - R, BOARD.bottom - R);
  }
  /* 纯位置约束（左右白线内缘、底部白线内缘、底部两角圆角）：碰撞分离后调用 */
  function constrainBody(b) {
    if (b.x - b.r < WORLD.left) b.x = WORLD.left + b.r;
    else if (b.x + b.r > WORLD.right) b.x = WORLD.right - b.r;
    if (b.y + b.r > WORLD.floor) b.y = WORLD.floor - b.r;
    clampCorner(b);
  }

  /* 结束判定：三条同时满足才结束
     ① 新投放的羊已完整落地（不会还在空中）
     ② 盘面上所有羊都已静止（无运动中的羊）
     ③ 有羊越线，且该状态连续保持 0.5 秒 */
  function checkOverflow(dt) {
    if (game.paused || game.ended || SHUFFLE_SIM) return;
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
    try { sessionStorage.setItem(RESULT_KEY, JSON.stringify(state.result)); } catch (e) { /* ignore */ }
    /* 进入独立的成绩显示页 */
    nav('result.html');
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
    GAME_AUDIO.stop(0.9);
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

  /* 重排：把盘面所有元素重新"投放"一遍，用现有物理引擎同步跑完落地堆叠，
     直到全部元素稳定落在警戒线（WORLD.warning）下方。不产生新合成、不触发越线结束。 */
  function shuffleMinTop(list) {
    var m = Infinity;
    for (var i = 0; i < list.length; i++) m = Math.min(m, list[i].y - list[i].r);
    return m;
  }
  function shuffleSimOnce(order) {
    var savedBodies = game.bodies.slice();
    var savedPaused = game.paused, savedAge = game.age, savedCooldown = game.cooldown, savedOverflow = game.overflow;
    SHUFFLE_SIM = true;
    try {
      var placed = [];
      var ok = true;
      var gap = 4;   /* 警戒线安全余量 */
      for (var i = 0; i < order.length; i++) {
        var b = order[i];
        var r = radiusOf(b.level);
        b.mul = 1; b.r = r;
        var span = Math.max(0, (WORLD.right - WORLD.left) - r * 2);
        b.x = WORLD.left + r + Math.random() * span;
        b.y = WORLD.warning - 16 - r;
        b.vx = 0; b.vy = 0; b.av = 0;
        b.angle = (Math.random() - 0.5) * 0.5;
        b.age = 2; b.dead = false; b.merged = false; b.fresh = false; b.landed = true;
        placed.push(b);
        game.bodies = placed.slice();
        for (var s = 0; s < 220; s++) advance(STEP);
        if (shuffleMinTop(placed) < WORLD.warning + gap) { ok = false; break; }
      }
      if (ok) {
        for (var s2 = 0; s2 < 320; s2++) advance(STEP);
        ok = placed.length === savedBodies.length && shuffleMinTop(placed) >= WORLD.warning + gap;
      }
      if (!ok) { game.bodies = savedBodies; return null; }
      for (var j = 0; j < placed.length; j++) {
        var pb = placed[j];
        pb.vx = 0; pb.vy = 0; pb.av = 0;
        pb.stillX = pb.x; pb.stillY = pb.y; pb.stillT = 0;
        constrainBody(pb);
      }
      game.bodies = placed;
      return placed;
    } finally {
      SHUFFLE_SIM = false;
      game.paused = savedPaused;
      game.age = savedAge;
      game.cooldown = savedCooldown;
      game.overflow = savedOverflow;
    }
  }

  function shuffleBoard() {
    if (game.paused || game.ended) return;
    if (game.shuffleLeft <= 0) { toast('本局重排次数已用完'); return; }
    if (game.bodies.length < 2) { toast('元素不足，重排未成功，次数未扣除'); return; }
    var orig = game.bodies.map(function (b) {
      return { b: b, x: b.x, y: b.y, r: b.r, mul: b.mul, angle: b.angle, vx: b.vx, vy: b.vy };
    });
    function restoreOrig() {
      game.bodies = orig.map(function (o) { return o.b; });
      orig.forEach(function (o) {
        o.b.x = o.x; o.b.y = o.y; o.b.r = o.r; o.b.mul = o.mul;
        o.b.angle = o.angle; o.b.vx = o.vx; o.b.vy = o.vy;
      });
    }
    function origOf(body) {
      for (var i = 0; i < orig.length; i++) if (orig[i].b === body) return orig[i];
      return null;
    }
    function isMoved(list) {
      return list.some(function (p) {
        var o = origOf(p);
        return !o || Math.abs(p.x - o.x) > 6 || Math.abs(p.y - o.y) > 6;
      });
    }
    /* 候选投放顺序：先按半径从大到小（最紧凑），再试随机顺序 */
    var result = null;
    var base = game.bodies.slice();
    for (var attempt = 0; attempt < 10 && !result; attempt++) {
      var order = base.slice();
      if (attempt === 0) {
        order.sort(function (a, c) { return radiusOf(c.level) - radiusOf(a.level) || Math.random() - 0.5; });
      } else {
        for (var k = order.length - 1; k > 0; k--) {
          var t = Math.floor(Math.random() * (k + 1));
          var tmp = order[k]; order[k] = order[t]; order[t] = tmp;
        }
      }
      var sim = shuffleSimOnce(order);
      if (!sim) continue;
      if (!isMoved(sim)) { restoreOrig(); continue; }
      result = sim;
    }
    if (!result) {
      restoreOrig();
      game.overflow = 0;
      toast('重排未成功，次数未扣除');
      return;
    }
    game.shuffleLeft--;
    game.overflow = 0;
    sfx('shuffle');
    updateHud();
    saveSnapshot();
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
      drawToken(b.level, b.x, b.y, b.angle, 1, b.r);
    }
    if (!game.ended && game.pending) {
      var bob = Math.sin(game.age * 3) * 3;
      drawToken(game.pending.level, game.pendingX, spawnYFor(game.pending.level) + bob, 0, 1, spawnRadiusFor(game.pending.level));
    }
  }

  function drawToken(level, x, y, angle, alpha, r) {
    var img = game.tokenImgs[level - 1];
    if (!img || !img.complete || !img.naturalWidth) return;
    var w = r ? (r / COLLISION_RATIO) : widthOf(level);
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
    if (!pageActive) { acc = 0; return; }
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
    if (!pageActive || state.screen !== 'B02') return;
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
   *  Wiring
   * ------------------------------------------------------------------ */
  function on(id, fn) { var el = $('#' + id); if (el) el.addEventListener('click', fn); }
  function hideModals() { $$('.modal-layer').forEach(function (m) { m.classList.remove('show'); }); }

  /* 局内画面切换：B02 进行中 / B03 暂停 / B04 重开确认 / B05 返回确认 / B07 挑战完成 */
  function setScreen(name) {
    state.screen = name;
    hideModals();
    if (name === 'B03') $('#modal-pause').classList.add('show');
    if (name === 'B04') $('#modal-restart').classList.add('show');
    if (name === 'B05') $('#modal-home').classList.add('show');
    if (name === 'B07') $('#modal-complete').classList.add('show');
    GAME_AUDIO.track(name);
  }

  function goHome() {
    clearSnapshot();
    GAME_AUDIO.stop(0.3);
    nav('home.html');
  }
  function openRules() {
    saveSnapshot();                 /* 先保存当前盘面，返回后按原样继续 */
    /* 单文档 SPA：不 hold、不换曲，规则页继续播当前局内曲目；返回后同一首接着响 */
    nav('rules.html', { tab: 1, from: 'play' });
  }

  /* 切后台自动暂停：仅局内进行中（已投放且未结束）才暂停并弹暂停层 */
  GAME_AUDIO.onHidden = function () {
    if (!pageActive) return;
    if (state.screen === 'B02' && !game.ended && game.thrown > 0) {
      game.paused = true;
      setScreen('B03');
    }
  };

  on('gameHome', function () {
    if (game.thrown === 0) { goHome(); return; }
    game.paused = true; sfx('pause'); setScreen('B05');
  });
  on('gamePause', function () { game.paused = true; sfx('pause'); setScreen('B03'); });
  on('gameHelp', function () { game.paused = true; sfx('pause'); openRules(); });
  on('devEndGame', function () {
    game.paused = true;
    var score = game.score || 0;
    var maxLevel = game.maxLevel || 1;
    var r = {
      score: score, best: Math.max(state.personalBest || 0, score), maxLevel: maxLevel,
      rank: state.myRank || getRank(score) || null, activityEnded: false, counted: false, date: Date.now()
    };
    state.result = r;
    try { sessionStorage.setItem(RESULT_KEY, JSON.stringify(r)); } catch (e) { /* ignore */ }
    sfx('end');
    nav('result.html');
  });
  on('pauseRules', openRules);
  on('pauseHome', function () { sfx('pause'); setScreen('B05'); });
  on('shuffleBtn', shuffleBoard);

  $$('.modal-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var act = btn.getAttribute('data-act');
      if (act === 'pause-resume') { game.paused = false; sfx('resume'); setScreen('B02'); }
      else if (act === 'pause-restart') { setScreen('B04'); }
      else if (act === 'restart-cancel') { game.paused = false; setScreen('B02'); }
      else if (act === 'restart-confirm') { startGame(); }
      else if (act === 'home-cancel') { game.paused = false; sfx('resume'); setScreen('B02'); }
      else if (act === 'home-confirm') { game.paused = true; goHome(); }
      else if (act === 'complete-result') {
        var r = state.result;
        if (!r) { game.paused = true; nav('result.html'); return; }
        try { sessionStorage.setItem(RESULT_KEY, JSON.stringify(r)); } catch (e) { /* ignore */ }
        nav('result.html');
      }
    });
  });

  /* ------------------------------------------------------------------ *
   *  Boot
   * ------------------------------------------------------------------ */
  function enterPlay(params) {
    pageActive = true;
    fitStage();
    RESUME_FROM_RULES = !!(params && String(params.resume) === '1');
    if (isDev()) {
      var devBtn = $('#devEndGame');
      if (devBtn) devBtn.hidden = false;
    }
    if (!localStorage.getItem(TOKEN_KEY)) { HPE.replace('login.html'); return; }
    if (window.HPE && HPE.initAudio) HPE.initAudio();

    function begin() {
      if (HPE.route() !== 'play' || !pageActive) return;
      if (ended() || notStarted()) { nav('game.html'); return; }
      /* 从规则页回来 / 有有效快照：恢复到暂停层或直接续玩 */
      if (snapshotValid()) {
        ensureTokens().then(function () {
          if (HPE.route() !== 'play' || !pageActive) return;
          if (restoreSnapshot()) {
            $('#gameLoading').classList.remove('show');
            if (RESUME_FROM_RULES) { game.paused = false; setScreen('B02'); }
            else setScreen('B03');
          } else {
            startGame();
          }
        });
        return;
      }
      startGame();
    }

    Promise.all([loadH5Data(), loadStatus()]).then(function () {
      api('/api/h5/me').then(function (u) {
        state.nickname = u.nickname || u.name || state.nickname;
        lsSet(STORAGE_NAME, state.nickname);
        begin();
      }).catch(begin);
    }).catch(begin);

    if (!loopStarted) { loopStarted = true; requestAnimationFrame(loop); }
  }
  function leavePlay() {
    pageActive = false;
    game.paused = true;
    game.dragging = false;
    acc = 0;
  }

  HPE.page('play', { enter: enterPlay, leave: leavePlay });
})();
