/* 2027 HPE New Year · 好运合合乐
   Static WeChat H5 game + 13 UI states, 940 x 1672 logical canvas. */
(function () {
  'use strict';

  var STAGE_W = 940, STAGE_H = 1672;

  var LEVELS = [
    { n: 1, name: '金铃', w: 70 },
    { n: 2, name: '福包', w: 100 },
    { n: 3, name: '元宝', w: 135 },
    { n: 4, name: '锦囊', w: 170 },
    { n: 5, name: '初喜羊', w: 210 },
    { n: 6, name: '迎春羊', w: 255 },
    { n: 7, name: '招财羊', w: 305 },
    { n: 8, name: '福运满堂羊', w: 360 }
  ];
  var COLLISION_RATIO = 0.4921875;            // 504 / 1024
  var MERGE_POINTS = [0, 0, 10, 30, 80, 200, 500, 1200, 3000];
  var MAX_SHUFFLE = 3;
  var ACTIVITY_END = new Date('2027-01-15T12:00:00+08:00').getTime();
  var STORAGE_BEST = 'hpe2027_best';
  var STORAGE_NAME = 'hpe2027_name';
  var TOKEN_KEY = 'hpe2027_h5_token';
  var H5_ORIGIN = window.location.origin;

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

  var WORLD = { left: 60, right: 880, floor: 1428, warning: 500, spawnY: 347 };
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

  function boardEntry(index) { // 0-based：内嵌 H5 只用真实榜单，独立预览保留设计演示数据
    var real = state.realBoard && state.realBoard[index];
    if (real) return { name: real.nickname || real.name || '幸运小羊', score: real.best || real.score || 0 };
    if (window.parent !== window) return null;
    var name = NAMES[index % NAMES.length] + (index >= NAMES.length ? ' ' + (Math.floor(index / NAMES.length) + 1) : '');
    var score = 6880 - index * 140 - (index % 5) * 10;
    return { name: name, score: score > 100 ? score : 100 };
  }
  var BOARD_SIZE = 300;

  function boardScore(i) { return boardEntry(i).score; }

  function getRank(score) {
    if (!score || score <= 0) return null;
    if (state.myRank && score >= state.personalBest) return state.myRank;
    var rank = 1;
    for (var i = 0; i < BOARD_SIZE; i++) {
      if (boardScore(i) >= score) rank++;
    }
    return rank;
  }

  function loadH5Data() {
    return api('/api/h5/game/leaderboard').then(function (d) {
      state.personalBest = d.my_best || 0;
      state.myRank = d.my_rank || null;
      state.realBoard = (d.list || []).map(function (r) {
        return { nickname: r.nickname || '幸运小羊', best: r.best || 0 };
      });
      lsSet(STORAGE_BEST, String(state.personalBest));
      refreshMyScore();
      updateHud();
    }).catch(function () {});
  }

  function loadStatus() {
    return api('/api/h5/game/status').then(function (d) {
      state.activityEnded = d.game === 'ended';
      if (state.screen === 'B01' && state.activityEnded) go('A02');
      var start = $('#c02Start');
      if (start) {
        start.classList.toggle('is-disabled', state.activityEnded);
        start.classList.toggle('btn-grey', state.activityEnded);
        start.querySelector('.btn-label').textContent = state.activityEnded ? '活动已结束' : '开始挑战';
      }
    }).catch(function () {});
  }

  function loadRules() {
    return api('/api/h5/rules').then(function (d) { state.rules = d; applyRules(); }).catch(function () {});
  }

  function applyRules() {
    if (!state.rules) return;
    renderRulePage($('#rulesContent1'), state.rules.R01);
    renderRulePage($('#rulesContent2'), state.rules.R02);
    updateRuleThumb();
  }

  function renderRulePage(el, page) {
    if (!el || !page) return;
    el.innerHTML = '';
    page.sections.forEach(function (sec) {
      var h = document.createElement('div'); h.className = 'rule-h'; h.textContent = sec.title; el.appendChild(h);
      var p = document.createElement('div'); p.className = 'rule-p';
      p.textContent = (sec.lines || []).join('\n');
      p.style.whiteSpace = 'pre-line';
      el.appendChild(p);
    });
  }

  /* ------------------------------------------------------------------ *
   *  Global state
   * ------------------------------------------------------------------ */
  var state = {
    screen: 'B01',
    nickname: lsGet(STORAGE_NAME) || '好运小羊',
    personalBest: parseInt(lsGet(STORAGE_BEST) || '0', 10) || 0,
    myRank: null,
    realBoard: [],
    rules: null,
    activityEnded: false,
    dev: { failScore: false, failPoster: false },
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
  function ended() {
    if (window.parent !== window) return !!state.activityEnded;
    return Date.now() >= ACTIVITY_END || !!state.activityEnded;
  }
  function objectSrc(level) { return 'images/object-l' + Math.min(8, Math.max(1, level)) + '.png'; }
  function tokenSrc(level) { return 'images/token-l' + Math.min(8, Math.max(1, level)) + '.png'; }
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
      hideModals(); showPage('C01'); fillResult('C01');
    } else if (name === 'C04') {
      hideModals(); showPage('C04'); fillResult('C04');
    } else if (name === 'C02') {
      hideModals(); showPage('C02'); refreshMyScore();
      requestAnimationFrame(updateRankThumb);
    } else if (name === 'C03') {
      hideModals(); showPage('C03'); fillPoster();
    } else if (name === 'S03-1' || name === 'S03-2') {
      hideModals(); showPage('RULES');
      setRulesTab(name === 'S03-2' ? 2 : 1);
      requestAnimationFrame(updateRuleThumb);
    }
    state.screen = name;
    setHash(name);
    if (name !== 'B02' && name !== 'B03' && name !== 'B04' && name !== 'B05' && name !== 'B07') {
      // leaving the game view pauses the simulation
      game.paused = true;
    }
  }

  function goHome() {
    // 内嵌到 H5 项目时统一通知父页面回到 H5 首页；独立预览时走设计稿自身首页
    tellParent('hpe2027:home');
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
    age: 0,
    roundId: ''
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
    game.roundId = Date.now() + '-' + Math.random().toString(36).slice(2, 10);
    updateHud();
    updateGuide();
    if (seed) seedPreviewBodies();
  }

  function randLevel() {
    var r = Math.random();
    if (r < 0.42) return 1;
    if (r < 0.72) return 2;
    if (r < 0.90) return 3;
    return 4;
  }

  function makeBody(level, x, y, vx, vy) {
    var r = radiusOf(level);
    return {
      level: level, x: x, y: y, vx: vx || 0, vy: vy || 0,
      r: r, angle: Math.random() * Math.PI * 2, av: (Math.random() - 0.5) * 1.6,
      age: 0, dead: false, merged: false
    };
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
      }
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
    game.bodies.push(b);
    game.cooldown = 0.20;
    game.pending = { level: randLevel(), x: x };
    updateGuide();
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
    if (over) game.overflow += dt; else game.overflow = 0;
    if (game.overflow > 1.0) endRound();
  }

  /* 提交成绩：round_id 保证重试只更新同一局记录；失败进入 B06 待同步 */
  function submitRound(score, maxLevel, roundId, onDone, onFail) {
    // 独立预览（无 token）时走本地演示，不调用后端
    if (!localStorage.getItem(TOKEN_KEY)) {
      onDone({ counted: !ended(), best: Math.max(state.personalBest, score), rank: state.myRank || getRank(score) });
      return;
    }
    sessionStorage.setItem('hpe2027_pending_score', JSON.stringify({ score: score, maxLevel: maxLevel, round_id: roundId }));
    if (state.dev.failScore) { onFail(new Error('模拟提交失败')); return; }
    api('/api/h5/game/score', { method: 'POST', body: { score: score, round_id: roundId } })
      .then(function (d) {
        return api('/api/h5/game/leaderboard').then(function (lb) {
          sessionStorage.removeItem('hpe2027_pending_score');
          onDone({ counted: !!d.counted, best: lb.my_best || 0, rank: lb.my_rank || null });
        });
      })
      .catch(onFail);
  }

  function finishRound(score, maxLevel, d) {
    var counted = !!d.counted;
    state.personalBest = d.best || 0;
    state.myRank = counted ? (d.rank || null) : null;
    state.realBoard = state.realBoard || [];
    lsSet(STORAGE_BEST, String(state.personalBest));
    state.result = {
      score: score, best: state.personalBest, maxLevel: maxLevel,
      rank: counted ? state.myRank : null, activityEnded: !counted,
      counted: counted, date: Date.now()
    };
    updateHud();
    refreshMyScore();
    go('B07');
  }

  function retrySubmit() {
    var pending = null;
    try { pending = JSON.parse(sessionStorage.getItem('hpe2027_pending_score') || 'null'); } catch (e) { pending = null; }
    if (!pending) { toast('暂无待同步成绩'); hideModals(); go('B01'); return; }
    var loading = $('#gameLoading');
    if (loading) loading.classList.add('show');
    submitRound(pending.score, pending.maxLevel || 1, pending.round_id, function (d) {
      if (loading) loading.classList.remove('show');
      hideModals();
      finishRound(pending.score, pending.maxLevel || 1, d);
    }, function (err) {
      if (loading) loading.classList.remove('show');
      toast(err instanceof Error ? err.message : '重试失败，请稍后再试');
    });
  }

  function endRound() {
    if (game.ended) return;
    game.ended = true;
    game.paused = true;
    var score = game.score;
    var maxLevel = game.maxLevel;
    var loading = $('#gameLoading');
    if (loading) loading.classList.add('show');
    submitRound(score, maxLevel, game.roundId, function (d) {
      if (loading) loading.classList.remove('show');
      finishRound(score, maxLevel, d);
    }, function () {
      if (loading) loading.classList.remove('show');
      hideModals();
      $('#modal-sync').classList.add('show');
    });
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
      ? '<img class="rr-medal" src="images/icon-rank.png" alt=""><span class="rr-medal-num">' + rank + '</span>'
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
      if (!entry) break;
      html += rankRowHTML(idx, entry);
    }
    if (html) $('#rankList').insertAdjacentHTML('beforeend', html);
    rankShown += count;
    if (!html && window.parent !== window) {
      var empty = document.createElement('div');
      empty.className = 'list-foot';
      empty.textContent = '还没有人上榜，快去玩游戏！';
      $('#rankList').appendChild(empty);
    }
    updateRankThumb();
  }

  function loadMoreRank() {
    if (rankLoading) return;
    if (window.parent !== window && rankShown >= (state.realBoard || []).length) return;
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

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('图片加载失败：' + src)); };
      img.src = src;
    });
  }

  function fillPoster() {
    var r = state.result;
    var back = $('#c03Back');
    var poster = $('#poster');
    if (!r) {
      toast('暂无可分享的本局成绩');
      back.classList.add('is-disabled', 'btn-grey');
      return;
    }
    if (state.dev.failPoster) {
      hideModals(); $('#modal-poster-fail').classList.add('show');
      return;
    }
    Promise.all([
      loadImage('images/poster.png'), loadImage('images/title.png'), loadImage(objectSrc(r.maxLevel))
    ]).then(function (imgs) {
      var canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 900;
      var c = canvas.getContext('2d');
      c.drawImage(imgs[0], 0, 0, 640, 900);
      c.drawImage(imgs[1], 85, 54, 470, 103);
      c.drawImage(imgs[2], 160, 265, 320, 340);
      c.textAlign = 'center'; c.fillStyle = '#FFF1CF';
      c.font = '700 44px "PingFang SC", sans-serif';
      c.fillText(state.nickname || '好运小羊', 320, 194);
      c.font = '700 37px "PingFang SC", sans-serif';
      c.fillText('本局积分', 320, 620);
      c.font = '700 94px "PingFang SC", sans-serif';
      c.fillText(fmt(r.score), 320, 680);
      c.font = '500 31px "PingFang SC", sans-serif';
      c.fillText('最高合成 ' + r.maxLevel + ' 级 · ' + levelName(r.maxLevel), 320, 773);
      c.font = '500 26px "PingFang SC", sans-serif';
      c.fillText('HPE 2027 新年活动', 320, 824);
      var shot = document.createElement('img');
      shot.className = 'poster-shot';
      shot.src = canvas.toDataURL('image/png');
      poster.innerHTML = '';
      poster.appendChild(shot);
      back.classList.remove('is-disabled', 'btn-grey');
    }).catch(function () {
      hideModals(); $('#modal-poster-fail').classList.add('show');
    });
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

  // home
  on('b01Start', function () { startGame(); });
  on('b01Rank', function () { initLeaderboard(); go('C02'); });
  on('b01Rules', function () { openRules(1, 'B01'); });
  on('b01HomeTop', goHome);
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
  on('a02HomeTop', goHome);

  // game
  on('gameHome', function () { game.paused = true; go('B05'); });
  on('gamePause', function () { game.paused = true; go('B03'); });
  on('gameHelp', function () { game.paused = true; openRules(1, 'B02'); });
  on('pauseRules', function () { openRules(1, 'B03'); });
  on('pauseHome', function () { go('B05'); });
  on('shuffleBtn', shuffleBoard);

  $$('.modal-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var act = btn.getAttribute('data-act');
      if (act === 'pause-resume') { game.paused = false; go('B02'); }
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
      else if (act === 'sync-retry') retrySubmit();
      else if (act === 'sync-home') { hideModals(); goHome(); }
      else if (act === 'poster-retry') { hideModals(); fillPoster(); }
      else if (act === 'poster-back') {
        hideModals();
        go(state.result && state.result.activityEnded ? 'C04' : 'C01');
      }
      else if (act === 'save-help-close') hideModals();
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
    if (ended()) { toast('活动已结束'); return; }
    startGame();
  });
  on('c02Rules', function () { openRules(2, 'C02'); });

  // 与 H5 容器通信：页面跳转 / 开发开关
  window.addEventListener('message', function (e) {
    if (e.origin !== H5_ORIGIN || e.source !== window.parent || window.parent === window) return;
    var d = e.data || {};
      if (d.type === 'hpe2027:navigate') {
      state.preview = false;
      if (d.dev) state.dev = d.dev;
      var page = d.page || 'B01';
      if (page === 'S03-1' || page === 'S03-2') state.rulesReturn = state.screen === 'GAME' ? 'B02' : 'B01';
      if (page === 'C02') initLeaderboard();
      go(page);
      if (page === 'S03-1' || page === 'S03-2') requestAnimationFrame(updateRuleThumb);
    } else if (d.type === 'hpe2027:dev') {
      state.dev = d.dev || { failScore: false, failPoster: false };
    }
  });

  // share
  on('c03Home', goHome);
  on('c03Help', function () { $('#modal-save-help').classList.add('show'); });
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
    } else {
      go(state.rulesReturn);
    }
  });

  /* ------------------------------------------------------------------ *
   *  Boot / hash preview
   * ------------------------------------------------------------------ */
  function boot() {
    fitStage();
    var embedded = window.parent !== window;
    var params = new URLSearchParams(location.search);
    if (params.get('name')) state.nickname = params.get('name');
    if (params.get('best')) state.personalBest = parseInt(params.get('best'), 10) || 0;
    var hash = (location.hash || '').replace('#', '');
    state.preview = !!hash && !embedded;

    if (params.has('score')) {
      // preview hook: values come from the URL, never from hard-coded logic
      state.result = currentResult();
    }

    function start() {
      if (hash === 'B01' && state.activityEnded) { go('A02'); return; }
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
      if (embedded) tellParent('hpe2027:ready', { screen: state.screen });
    }

    if (embedded) {
      Promise.all([loadH5Data(), loadStatus(), loadRules()]).then(function () {
        api('/api/h5/me').then(function (u) {
          state.nickname = u.nickname || u.name || state.nickname;
          lsSet(STORAGE_NAME, state.nickname);
          start();
        }).catch(start);
      });
    } else {
      start();
    }

    requestAnimationFrame(loop);
  }

  boot();
})();
