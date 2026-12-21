/* 2027 HPE New Year · 好运合合乐 —— 第二批外围页面（单页应用）
   ---------------------------------------------------------------------------
   一个 HTML 承载 12 个状态，用 hash 直接定位：
     #01 加载   #02 员工登录   #03 活动总首页   #04 收件信息   #05 地区选择
     #06 填写须知  #07 红包领取  #08 发放结果  #08A 首次金额弹窗
     #10A 玩法与积分  #10B 排名与奖励  #11 领取规则  #12 活动截止首页
   05 / 06 / 08A / 11 是页内弹层状态，底页分别是 04 / 08 / 07 或 08。
   坐标写在 css/b2.css，本文件只做路由、状态与校验。
   ------------------------------------------------------------------------- */
(function (window, document) {
  'use strict';

  var B2 = window.B2 = window.B2 || {};

  var KEY_USER = 'hpe2027.b2.user';
  var KEY_ADDR = 'hpe2027.b2.addr';
  var KEY_PACKET = 'hpe2027.b2.packet';
  var KEY_BOUND = 'hpe2027.b2.bound';
  var KEY_MUTED = 'hpe2027.b2.muted';
  var TOKEN_KEY = 'hpe2027_h5_token';
  var H5_ORIGIN = window.location.origin;

  /* 活动时间：全部来自后端 /api/h5/game/status，不再写死 */
  var T = {
    start: 0, end: 0, packetStart: 0, packetEnd: 0
  };
  /* 后端下发的可展示时间文本（规则页用） */
  var TIME_TEXT = {
    activity: '', game: '', redpack: '',
    activity_start: '', activity_end: '', redpack_start: '', redpack_end: ''
  };
  var PHASE = { activity: 'ongoing', game: 'ongoing', redpack: 'before' };
  var RULES = null;
  var NICK_MAX = 16;

  /* ---------------------------- 后端接口 ---------------------------- */
  function api(path, opts) {
    var headers = { 'Content-Type': 'application/json' };
    var token = window.localStorage.getItem(TOKEN_KEY);
    if (token) headers.Authorization = 'Bearer ' + token;
    return fetch(path, {
      method: opts && opts.method ? opts.method : 'GET',
      headers: headers,
      body: opts && opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (d) {
        if (r.status === 401) {
          window.localStorage.removeItem(TOKEN_KEY);
          tellParent('hpe2027:auth-expired');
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
  /* 后端时间字符串 "2026-12-31 12:00:00" -> 毫秒（按北京时间） */
  function parseServerTime(s) {
    if (!s) return 0;
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
    if (!m) return 0;
    return Date.parse(m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + (m[6] || '00') + '+08:00');
  }
  function fmtCN(s) {
    if (!s) return '待公布';
    var m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s);
    return m ? (m[1] + '年' + (+m[2]) + '月' + (+m[3]) + '日 ' + m[4] + ':' + m[5]) : s;
  }

  /* 状态表：page 为空时按来源决定底页（11） */
  var SCREENS = {
    '01': { page: '01' },
    '02': { page: '02' },
    '03': { page: '03', guard: true },
    '04': { page: '04', guard: true },
    '05': { page: '04', guard: true, sheet: 'b2SheetArea' },
    '06': { page: '04', guard: true, sheet: 'b2SheetNotice' },
    '07': { page: '07', guard: true },
    '08': { page: '08', guard: true },
    '08A': { page: '08', guard: true, sheet: 'b2SheetAmount' },
    '10A': { page: '10', guard: true },
    '10B': { page: '10', guard: true },
    '11': { page: null, guard: true, sheet: 'b2SheetRule' },
    '12': { page: '12', guard: true }
  };

  /* ------------------------------ 基础工具 ------------------------------ */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }
  function on(el, type, fn) { if (el) el.addEventListener(type, fn, false); }
  function pageEl(name) {
    return $('.b2-page[data-screen="' + name + '"]');
  }

  function read(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function write(key, val) {
    try { window.localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* 隐私模式忽略 */ }
  }

  B2.user = function () { return read(KEY_USER, null); };
  B2.setUser = function (u) { write(KEY_USER, u); };
  B2.address = function () { return read(KEY_ADDR, null); };
  B2.setAddress = function (a) { write(KEY_ADDR, a); };
  B2.packet = function () { return read(KEY_PACKET, null); };
  B2.setPacket = function (p) { write(KEY_PACKET, p); };
  /* 两个维度：allocated=已分配（金额已定、库存已占）；received=已领取（转账已受理） */
  B2.allocated = function () { var p = B2.packet(); return !!(p && p.allocated); };
  B2.received = function () { var p = B2.packet(); return !!(p && p.received); };
  B2.claimed = function () { return B2.received(); };  /* 页面「已领取」按钮口径=received */

  /* 时间状态全部来自后端 status；未加载前按"进行中"处理，避免误判截止 */
  B2.ended = function () { return PHASE.game === 'ended'; };
  B2.notStarted = function () { return PHASE.game === 'before'; };
  B2.activityEnded = function () { return PHASE.activity === 'ended'; };
  B2.inPacketWindow = function () { return PHASE.redpack === 'ongoing'; };
  B2.money = function (v) {
    var n = parseFloat(v);
    return isNaN(n) ? '0.00' : n.toFixed(2);
  };

  /* 启动就绪门闩：后端状态拉取完成后放行加载页跳转 */
  B2.bootReady = false;
  var readyQueue = [];
  B2.whenReady = function (fn) {
    if (B2.bootReady) fn();
    else readyQueue.push(fn);
  };
  function markReady() {
    B2.bootReady = true;
    var q = readyQueue.slice();
    readyQueue.length = 0;
    q.forEach(function (fn) { try { fn(); } catch (e) {} });
  }

  /* 拉取后端状态：时间、阶段、规则文案 */
  function loadStatus() {
    return api('/api/h5/game/status').then(function (d) {
      PHASE.activity = d.activity;
      PHASE.game = d.game;
      PHASE.redpack = d.redpack;
      var t = d.times || {};
      TIME_TEXT.activity_start = t.activity_start;
      TIME_TEXT.activity_end = t.activity_end;
      TIME_TEXT.redpack_start = t.redpack_start;
      TIME_TEXT.redpack_end = t.redpack_end;
      TIME_TEXT.activity = fmtCN(t.activity_start) + ' — ' + fmtCN(t.activity_end);
      TIME_TEXT.game = fmtCN(t.game_start) + ' — ' + fmtCN(t.game_end);
      TIME_TEXT.redpack = fmtCN(t.redpack_start) + ' — ' + fmtCN(t.redpack_end);
      T.start = parseServerTime(t.activity_start);
      T.end = parseServerTime(t.activity_end);
      T.packetStart = parseServerTime(t.redpack_start);
      T.packetEnd = parseServerTime(t.redpack_end);
      fillTimes();
    }).catch(function () {});
  }
  function loadRules() {
    return api('/api/h5/rules').then(function (d) { RULES = d; fillTimes(); }).catch(function () {});
  }
  /* 把后端时间写进规则页/红包规则里所有 data-time 占位 */
  function fillTimes() {
    var map = {
      activity: TIME_TEXT.activity, game: TIME_TEXT.game, redpack: TIME_TEXT.redpack,
      activity_start: fmtCN(TIME_TEXT.activity_start), activity_end: fmtCN(TIME_TEXT.activity_end),
      redpack_start: fmtCN(TIME_TEXT.redpack_start), redpack_end: fmtCN(TIME_TEXT.redpack_end)
    };
    $$('[data-time]').forEach(function (el) {
      var k = el.getAttribute('data-time');
      if (map[k] !== undefined) el.textContent = map[k];
    });
  }
  B2.loadStatus = loadStatus;

  /* ------------------------------ 轻提示 ------------------------------ */
  B2.toast = function (msg, type) {
    var el = $('#b2Toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-warn', type === 'warn');
    el.classList.add('is-show');
    window.clearTimeout(B2.toast.timer);
    B2.toast.timer = window.setTimeout(function () {
      el.classList.remove('is-show');
    }, 1700);
  };
  function hideToast() {
    var el = $('#b2Toast');
    if (el) el.classList.remove('is-show');
  }

  /* ------------------------------ 音频 ------------------------------
     资源：../res/bgm/{home,play,result}.mp3、../res/sfx/*.mp3。
     规则按《2027 HPE New Year 好运合合乐音频接入说明 V03》：
     单条常驻配乐 + 300ms 交叉淡化、试听增益 0.48 / 0.85；
     金额揭晓 duck 到 53%，庆祝音结束后约 170ms 恢复；
     专属操作音与 tap 二选一，同一音效按最小间隔限频。 */
  var A = {
    root: '../res/',
    bgmGain: 0.48,
    sfxGain: 0.85,
    fade: 0.3,
    duckRatio: 0.53,
    duckBack: 170,
    /* 状态 -> 配乐。本批无局内页面，play.mp3 留给第一批 B01 */
    trackOf: {
      '01': 'home', '02': 'home', '03': 'home', '04': 'home', '05': 'home', '06': 'home',
      '07': 'home', '10A': 'home', '10B': 'home', '11': 'home', '12': 'home',
      '08': 'result', '08A': 'result'
    },
    /* 音效最小间隔（毫秒），略大于 cues.json 中的时长，避免叠播 */
    gap: { tap: 110, open: 240, close: 200, ok: 400, retry: 420, unwrap: 420, reveal: 1400, start: 700 }
  };
  var actx = null, master = null, bgmBus = null, sfxBus = null;
  var bufCache = {}, bufLoading = {};
  var curTrack = null, curSrc = null, curStartAt = 0, curOffset = 0;
  var wantTrack = null, unlocked = false, duckTimer = 0;
  var lastAt = {}, playCount = {}, muted = read(KEY_MUTED, false) === true;
  var gameOpen = false;        /* 游戏 iframe 打开期间 */
  var outerSuppressed = false;  /* 游戏内局内/结算配乐接管期间：外层 home 配乐暂停 */
  var restorePending = false;   /* 从后台/浮窗回来：等待重建当前曲目 */
  var hiddenSuspended = false;  /* 页面隐藏时挂起过 AudioContext */
  var needGestureRebuild = false; /* 页面隐藏过：回来后的第一次手势强制重建 AudioContext（iOS 上下文可能已挂死） */
  var playGen = 0;              /* 播放代次：每次停/切/重建都递增，异步解码回调只认最新代次，避免重复建声源 */
  var restoreTimer = 0;         /* 恢复定时器：同一轮恢复只允许一条定时重试 */

  function paintMute() {
    var el = document.getElementById('b2Mute');
    if (!el) return;
    if (muted) el.classList.add('is-off'); else el.classList.remove('is-off');
    el.setAttribute('aria-pressed', muted ? 'true' : 'false');
  }

  function nowMs() { return new Date().getTime(); }
  function hasAudio() { return !!(window.AudioContext || window.webkitAudioContext); }

  function ensureCtx() {
    if (actx || !hasAudio()) return actx;
    try {
      var Ctor = window.AudioContext || window.webkitAudioContext;
      actx = new Ctor();
      master = actx.createGain();
      master.gain.value = 1;
      master.connect(actx.destination);
      bgmBus = actx.createGain();
      bgmBus.gain.value = A.bgmGain;
      bgmBus.connect(master);
      sfxBus = actx.createGain();
      sfxBus.gain.value = A.sfxGain;
      sfxBus.connect(master);
    } catch (e) { actx = null; }
    return actx;
  }

  /* 首次手势内创建/恢复 AudioContext，微信与 iOS 都要求 */
  function unlock() {
    if (unlocked) return;
    if (!ensureCtx()) return;
    if (actx.state === 'suspended' && actx.resume) actx.resume();
    unlocked = true;
    if (wantTrack) { var t = wantTrack; wantTrack = null; playTrack(t); }
  }

  function loadBuf(name, cb) {
    if (bufCache[name]) { cb(bufCache[name]); return; }
    if (!ensureCtx()) return;
    if (bufLoading[name]) { bufLoading[name].push(cb); return; }
    bufLoading[name] = [cb];
    var url = A.root + (name.indexOf('bgm:') === 0 ? 'bgm/' + name.slice(4) + '.mp3' : 'sfx/' + name + '.mp3') + '?v=20261217w';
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
    if (!node) return;
    try {
      var t = actx.currentTime;
      node.gain.cancelScheduledValues(t);
      node.gain.setValueAtTime(node.gain.value, t);
      node.gain.linearRampToValueAtTime(to, t + sec);
    } catch (e) { /* ignore */ }
  }

  function stopCurrent() {
    playGen++;
    if (restoreTimer) { window.clearTimeout(restoreTimer); restoreTimer = 0; }
    if (curSrc) {
      try {
        curOffset = ((actx.currentTime - curStartAt) + curOffset) % (bufCache['bgm:' + curTrack] ? bufCache['bgm:' + curTrack].duration : 1);
      } catch (e) { curOffset = 0; }
      try { curSrc.stop(0); } catch (e) { /* ignore */ }
      curSrc = null;
    }
    curTrack = null;
  }

  /* 切歌：交叉淡化 300ms；同曲目直接沿用进度不重启 */
  function playTrack(name) {
    if (!name || name === curTrack) return;
    if (muted) { wantTrack = name; return; }
    if (!ensureCtx() || !unlocked) { wantTrack = name; return; }
    playGen++;
    var gen = playGen;
    var prev = curSrc, prevGain = null;
    if (curTrack) {
      /* 旧曲目单独一条 gain 做淡出，避免影响新曲目 */
      prevGain = actx.createGain();
      prevGain.gain.value = 1;
      try { prev.disconnect(); prev.connect(prevGain); prevGain.connect(bgmBus); } catch (e) { }
      try {
        var t0 = actx.currentTime;
        prevGain.gain.setValueAtTime(1, t0);
        prevGain.gain.linearRampToValueAtTime(0, t0 + A.fade);
        prev.stop(t0 + A.fade + 0.02);
      } catch (e) { }
      try {
        curOffset = ((actx.currentTime - curStartAt) + curOffset) % (bufCache['bgm:' + curTrack] ? bufCache['bgm:' + curTrack].duration : 1);
      } catch (e) { curOffset = 0; }
      curSrc = null;
    }
    curTrack = name;
    var from = curOffset || 0;
    curOffset = 0;
    loadBuf('bgm:' + name, function (buf) {
      if (!buf) { if (gen === playGen && curTrack === name) curTrack = null; return; }
      if (gen !== playGen || curTrack !== name) return;
      if (curSrc) { try { curSrc.stop(0); } catch (e2) { /* ignore */ } curSrc = null; }
      try {
        var src = actx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        var g = actx.createGain();
        g.gain.value = 0;
        src.connect(g);
        g.connect(bgmBus);
        src.start(0, from % (buf.duration || 1));
        curSrc = src;
        curStartAt = actx.currentTime;
        playCount['bgm:' + name] = (playCount['bgm:' + name] || 0) + 1;
        var t = actx.currentTime;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(1, t + A.fade);
      } catch (e) { /* ignore */ }
    });
  }

  /* 从后台/浮窗回来：iOS 微信会把 AudioContext 挂起（suspended / interrupted），
     回到页面时无手势 resume 会被拒；且同曲目 playTrack 会短路、旧声源可能已静音，
     所以恢复后强制停掉旧源并重建当前曲目（从上次偏移续播） */
  function tryRestore() {
    if (!restorePending || !actx) return;
    if (actx.state !== 'running') return;          /* 还没恢复：等下一次手势再试 */
    if (muted) { restorePending = false; return; }
    if (outerSuppressed) return;                   /* 游戏接管中：保留标记，等 hold(false) */
    if (curTrack && !curSrc) { restorePending = false; return; } /* 当前曲目还在解码加载，等回调建源，不重复发起 */
    restorePending = false;
    var name = curTrack || wantTrack;
    if (!name) return;
    if (curTrack) stopCurrent();                   /* 记录当前偏移并停掉旧源 */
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

  /* iOS 微信浮窗/后台后 AudioContext 可能整个挂死（state 有时仍报 running 但无输出），
     resume 或只重建声源都救不回来：丢弃旧上下文、新建 AudioContext、清缓冲重新解码并续上当前曲目。
     iOS 要求在手势内创建/恢复音频，所以只在用户触摸/点击时调用 */
  function rebuildAudio() {
    needGestureRebuild = false;
    if (!actx || muted || outerSuppressed) return;
    var name = curTrack || wantTrack;
    var old = actx, oldSrc = curSrc, oldMaster = master;
    playGen++;
    if (restoreTimer) { window.clearTimeout(restoreTimer); restoreTimer = 0; }
    actx = null; master = null; bgmBus = null; sfxBus = null;
    curSrc = null; curTrack = null; curOffset = 0; curStartAt = 0;
    restorePending = false;
    bufCache = {}; bufLoading = {};            /* 音频缓冲绑定上下文，清空重新解码 */
    /* 先彻底停掉旧上下文里的循环声源并静音，再关闭（close 失败或延迟时旧声源不会继续响） */
    try { if (oldSrc) oldSrc.stop(0); } catch (e) { /* ignore */ }
    try { if (oldMaster) oldMaster.gain.value = 0; } catch (e) { /* ignore */ }
    try { if (old && old.close) old.close(); } catch (e) { /* ignore */ }
    if (!name) return;
    wantTrack = name;
    if (!ensureCtx()) { wantTrack = name; return; }
    unlocked = true;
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

  /* 通知内嵌游戏页同步页面状态（同源） */
  function notifyFrame(type) {
    var ifr = document.getElementById('b2GameIframe');
    try {
      if (ifr && ifr.contentWindow) ifr.contentWindow.postMessage({ type: type || 'hpe2027:resume' }, window.location.origin);
    } catch (e) { /* ignore */ }
  }
  function notifyFrameResume() { notifyFrame('hpe2027:resume'); }

  B2.audio = {
    /* 状态切换时调用；游戏打开期间只记录目标曲目，不播放 */
    track: function (state) {
      var n = A.trackOf[state];
      if (!n) return;
      if (outerSuppressed) { wantTrack = n; return; }
      playTrack(n);
    },
    /* 暂停/恢复外层 home 配乐（游戏内局内/结算配乐接管时暂停；回到开始挑战页/排行榜/关闭游戏后恢复） */
    hold: function (on) {
      on = !!on;
      if (on === outerSuppressed) return;
      outerSuppressed = on;
      if (outerSuppressed) {
        if (curTrack) { wantTrack = curTrack; stopCurrent(); }
        return;
      }
      if (muted) return;
      resumeAudio();
    },
    /* 软 duck：金额揭晓等庆祝音期间压低配乐 */
    duck: function (sec) {
      if (!bgmBus || !actx) return;
      ramp(bgmBus, A.bgmGain * A.duckRatio, 0.2);
      if (duckTimer) window.clearTimeout(duckTimer);
      duckTimer = window.setTimeout(function () {
        ramp(bgmBus, A.bgmGain, 0.3);
      }, Math.round(sec * 1000) + A.duckBack);
    },
    muted: function () { return muted; },
    setMuted: function (on) {
      muted = !!on;
      write(KEY_MUTED, muted);
      paintMute();
      if (muted) {
        if (curTrack) { wantTrack = curTrack; stopCurrent(); }
      } else if (needGestureRebuild && !outerSuppressed) {
        rebuildAudio();   /* 浮窗/后台回来后的首次交互：直接重建上下文 */
      } else {
        if (actx && actx.state === 'suspended' && !document.hidden && actx.resume) actx.resume();
        if (outerSuppressed) return;
        if (wantTrack) {
          var t = wantTrack; wantTrack = null; playTrack(t);
        } else if (curTrack) {
          playTrack(curTrack);
        }
      }
    },
    /* 游戏 iframe 里切换开关后（同源 localStorage 变化）同步外层静音状态与图标 */
    syncFromStorage: function () {
      var m = read(KEY_MUTED, false) === true;
      if (m === muted) { paintMute(); return; }
      muted = m;
      paintMute();
      if (muted) {
        if (curTrack) { wantTrack = curTrack; stopCurrent(); }
      } else if (!outerSuppressed) {
        if (needGestureRebuild) {
          rebuildAudio();
        } else {
          if (actx && actx.state === 'suspended' && !document.hidden && actx.resume) actx.resume();
          if (wantTrack) { var t = wantTrack; wantTrack = null; playTrack(t); }
          else if (curTrack) playTrack(curTrack);
        }
      }
    },
    /* 调试/自检用 */
    stats: function () {
      return {
        ctx: actx ? actx.state : 'none',
        unlocked: unlocked,
        track: curTrack,
        want: wantTrack,
        muted: muted,
        bgmGain: bgmBus ? Math.round(bgmBus.gain.value * 100) / 100 : 0,
        counts: playCount
      };
    }
  };

  B2.muted = function () { return muted; };

  B2.sfx = function (cue, opts) {
    if (!cue || muted) return;
    var gap = A.gap[cue] || 90;
    var t = nowMs();
    if (lastAt[cue] && t - lastAt[cue] < gap) return;   /* 限频：滚动、长按、连点不重播 */
    lastAt[cue] = t;
    playCount[cue] = (playCount[cue] || 0) + 1;
    if (cue === 'reveal') B2.audio.duck(1.54);
    if (!ensureCtx()) return;
    if (!unlocked) { unlock(); }
    loadBuf(cue, function (buf) {
      if (!buf || muted) return;
      try {
        var src = actx.createBufferSource();
        src.buffer = buf;
        src.connect(sfxBus);
        src.start(0);
      } catch (e) { /* ignore */ }
    });
  };

  /* 首次手势解锁 + 切后台/回前台 + 浮窗回来后的手势兜底（监听常驻） */
  function bindAudio() {
    var kick = function () {
      if (!actx) { unlock(); return; }
      /* 浮窗/切后台回来后第一次触摸/点击：直接重建 AudioContext 再续播（最稳的兜底） */
      if (needGestureRebuild && !muted && !document.hidden) { rebuildAudio(); return; }
      if (!muted && actx.state !== 'running') {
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
    };
    if (document.addEventListener) {
      document.addEventListener('touchstart', kick, true);
      document.addEventListener('touchend', kick, true);
      document.addEventListener('mousedown', kick, true);
      document.addEventListener('click', kick, true);
      document.addEventListener('keydown', kick, true);
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) {
          hiddenSuspended = true;
          needGestureRebuild = true;
          if (actx && actx.suspend) actx.suspend();
          notifyFrame('hpe2027:hidden');
          return;
        }
        if (actx && hiddenSuspended) { hiddenSuspended = false; if (!muted) resumeAudio(); }
        notifyFrameResume();
      });
      window.addEventListener('pageshow', function (e) {
        if (e && e.persisted) needGestureRebuild = true;
        if (!document.hidden && actx && !muted) resumeAudio();
      });
      window.addEventListener('focus', function () {
        if (!document.hidden && actx && actx.state !== 'running' && !muted) resumeAudio();
      });
      /* 部分 iOS 微信版本从浮窗返回不触发 visibilitychange，用微信桥页面状态事件兜底 */
      var bindWxState = function () {
        try {
          if (!window.WeixinJSBridge || !window.WeixinJSBridge.on) return false;
          window.WeixinJSBridge.on('onPageStateChange', function (res) {
            var active = !!(res && (res.active === true || (res.res && res.res.active === true)));
            if (active && actx && !muted && !document.hidden) {
              needGestureRebuild = true;                 /* 兜底：回来后的第一次手势仍会重建上下文 */
              if (actx.state !== 'running') resumeAudio();
            }
          });
          return true;
        } catch (e) { return false; }
      };
      if (!bindWxState()) document.addEventListener('WeixinJSBridgeReady', function () { bindWxState(); }, false);
    }
  }

  /* ------------------------------ 表单草稿 ------------------------------ */
  var draft = {
    name: '', phone: '', prov: '', city: '', dist: '', detail: '', agreed: false
  };
  var areaPick = { prov: '', city: '', dist: '' };

  function loadDraft() {
    var saved = B2.address() || {};
    draft.name = saved.name || '';
    draft.phone = saved.phone || '';
    draft.prov = saved.prov || '';
    draft.city = saved.city || '';
    draft.dist = saved.dist || '';
    draft.detail = saved.detail || '';
    draft.agreed = !!saved.agreed;
  }
  function stashDraft() {
    B2.setAddress({
      name: draft.name, phone: draft.phone,
      prov: draft.prov, city: draft.city, dist: draft.dist,
      detail: draft.detail, agreed: draft.agreed
    });
  }

  /* ------------------------------ 状态绘制 ------------------------------ */
  function fillText() {
    var user = B2.user() || {};
    $$('[data-fill="nick"]').forEach(function (el) {
      el.textContent = 'Hi，' + (user.nick || '幸运小羊');
    });
  }

  /* 领红包资格：完成过一场游戏 且 在红包开放时间内。
     redpackSt 未加载时不拦截（交给后端兜底），加载后按真实状态判断 */
  function claimBlocked() {
    if (!redpackSt) return false;
    if (redpackSt.grace) return false;   /* 已分配/已发红包 24 小时内：截止后仍可领取 */
    return !redpackSt.has_played || redpackSt.redpack_phase !== 'ongoing';
  }

  /* 库存已发完：未分配的用户按钮置灰并显示「红包已领完」（已分配的用户不受库存影响） */
  function claimSoldOut() {
    if (!redpackSt || redpackSt.grace || redpackSt.allocated || claimExpired()) return false;
    if (claimBlocked()) return false;
    return !!redpackSt.sold_out;
  }

  /* 已分配待领取但超过 24 小时未领取：按钮置灰，点击提示领取超时 */
  function claimExpired() {
    return !!(redpackSt && redpackSt.claim_expired);
  }

  /* data-when：unclaimed / claimed / agreed / unagreed
     claimed/unclaimed 一律按「是否已领取」判断（未分配、已分配未领取都算未领取） */
  function paintWhen() {
    var received = B2.received();
    $$('[data-when]').forEach(function (el) {
      var key = el.getAttribute('data-when');
      var show;
      if (key === 'claimed') show = received;
      else if (key === 'claimed-result') show = received;
      else if (key === 'unclaimed') show = !received;
      else if (key === 'agreed') show = draft.agreed;
      else if (key === 'unagreed') show = !draft.agreed;
      else show = true;
      if (show) el.removeAttribute('hidden');
      else el.setAttribute('hidden', 'hidden');
    });
    var pkt = B2.packet();
    $$('[data-amount]').forEach(function (el) {
      el.textContent = B2.money(pkt && pkt.amount ? pkt.amount : '0');
    });
    /* 首页 / 红包页「领取红包」按钮：不满足条件时换成与已领取同款灰底图，文字仍为「领取红包」；
       库存发完时同样置灰，文字改为「红包已领完」 */
    var blocked = claimBlocked();
    var soldOut = claimSoldOut();
    var expired = claimExpired();
    var gray = blocked || soldOut || expired;
    [['claim-home', 'btn-claim-03.webp', 'btn-claimed-03.webp'],
     ['claim', 'btn-claim-03.webp', 'btn-claimed-03.webp']].forEach(function (cfg) {
      var btn = $('.b2-btn[data-act="' + cfg[0] + '"]');
      if (!btn) return;
      var img = $('img', btn);
      if (img) {
        var want = '../images/b2/' + (gray ? cfg[2] : cfg[1]);
        if (img.getAttribute('src') !== want) img.setAttribute('src', want);
      }
      if (gray) btn.classList.add('is-gray');
      else btn.classList.remove('is-gray');
      var label = $('.b2-label', btn);
      if (label) label.textContent = soldOut ? '红包已领完' : '领取红包';
    });
    /* 首页「挑战游戏」按钮：游戏不在开放时间内（未开始/已结束）时置灰，
       点击弹出活动规则「积分与玩法」页，知道了返回首页 */
    var chBtn = $('.b2-btn[data-act="challenge"]');
    if (chBtn) {
      var gamePhase = PHASE.game;
      var notStarted = gamePhase === 'before';
      var gameEnded = gamePhase === 'ended';
      var gameOff = notStarted || gameEnded;
      var chImg = $('img', chBtn);
      if (chImg) {
        var chSrc = '../images/b2/' + (gameOff ? 'btn-ended.webp' : 'btn-challenge.webp');
        if (chImg.getAttribute('src') !== chSrc) chImg.setAttribute('src', chSrc);
      }
      if (gameOff) chBtn.classList.add('is-gray');
      else chBtn.classList.remove('is-gray');
      var chLabel = $('.b2-label', chBtn);
      if (chLabel) chLabel.textContent = notStarted ? '游戏尚未开始' : (gameEnded ? '活动已结束' : '点击按钮 挑战游戏');
    }
  }

  function paintAddress() {
    var name = $('#b2Name');
    var phone = $('#b2Phone');
    var detail = $('#b2Detail');
    var area = $('#b2AreaText');
    if (name && name.value !== draft.name) name.value = draft.name;
    if (phone && phone.value !== draft.phone) phone.value = draft.phone;
    if (detail && detail.value !== draft.detail) detail.value = draft.detail;
    if (area) {
      var full = draft.prov && draft.city && draft.dist;
      area.textContent = full
        ? draft.prov + ' ' + draft.city + ' ' + draft.dist
        : '请选择省 / 市 / 区';
      area.classList.toggle('is-on', !!full);
    }
    $('#b2CheckOn').hidden = !draft.agreed;
    $('#b2CheckOff').hidden = draft.agreed;
  }

  function paintLogin() {
    var user = B2.user();
    if (!user) return;
    var staff = $('#b2Staff');
    var mail = $('#b2Mail');
    var nick = $('#b2Nick');
    if (staff && !staff.value) staff.value = user.emp || '';
    if (mail && !mail.value) mail.value = user.mail || '';
    if (nick && !nick.value) nick.value = user.nick || '';
  }

  function paintRules(name) {
    var tab = name === '10B' ? 'b' : 'a';
    var canvas = $('#b2RulesCanvas');
    canvas.classList.toggle('is-tall-a', tab === 'a');
    canvas.classList.toggle('is-tall-b', tab === 'b');
    $('#b2RulesBg').src = '../images/b2/' + (tab === 'a' ? 'bg-1940.webp' : 'bg-2250.webp');
    $('#b2Panel').className = 'b2-p10-panel ' + (tab === 'a' ? 'is-a' : 'is-b');
    $('#b2Panel').src = '../images/b2/' + (tab === 'a' ? 'panel-rules-a.webp' : 'panel-rules-b.webp');
    $('#b2ContentA').hidden = tab !== 'a';
    $('#b2ContentB').hidden = tab !== 'b';
    $('#b2TabPlay').className = 'b2-btn b2-p10-tab tab-play' + (tab === 'a' ? ' is-on' : ' is-cream');
    $('#b2TabRank').className = 'b2-btn b2-p10-tab tab-rank tab-b' + (tab === 'b' ? ' is-on' : ' is-cream');
    $('#b2TabPlayImg').src = '../images/b2/' + (tab === 'a' ? 'tab-play-on.webp' : 'tab-play-off.webp');
    $('#b2TabRankImg').src = '../images/b2/' + (tab === 'b' ? 'tab-rank-on.webp' : 'tab-rank-off.webp');
    $('#b2Ok').className = 'b2-btn b2-p10-ok ' + (tab === 'a' ? 'ok-a' : 'ok-b');
  }

  /* ------------------------------ 路由 ------------------------------ */
  var current = null;
  var previous = null;
  var ruleFrom = '07';   /* 11 的底页来源 */
  var rulesFrom = '03';  /* 10A/10B 活动规则页的来源（从哪进返回哪） */
  var gameRulesReturn = null; /* 从游戏 iframe 进活动规则：记住返回时的 hash */

  function readHash() {
    var h = (window.location.hash || '').replace(/^#/, '');
    return SCREENS[h] ? h : '';
  }

  function closeSheets() {
    $$('.b2-sheet').forEach(function (s) { s.classList.remove('is-open'); });
    $('.b2-app').classList.remove('b2-is-locked');
  }

  function apply(name, opts) {
    opts = opts || {};
    var conf = SCREENS[name];
    if (!conf) return;

    if (conf.guard && !B2.user()) {
      replace('02');
      return;
    }
    if (name === '08' && !B2.received()) {
      replace('07');
      return;
    }

    var basePage = conf.page;
    if (name === '11') basePage = ruleFrom === '08' ? '08' : '07';

    /* 清掉上一个状态的残留：弹层、按压态、锁定、toast */
    closeSheets();
    hideToast();
    $$('.b2-btn.is-press').forEach(function (b) { b.classList.remove('is-press'); });

    $$('.b2-page').forEach(function (p) { p.classList.remove('is-active'); });
    var page = pageEl(basePage);
    if (page) {
      page.classList.add('is-active');
      var scroller = $('.b2-scroll', page);
      if (scroller) scroller.scrollTop = 0;   /* 进入状态一律回到顶部 */
    }

    var muteEl = document.getElementById('b2Mute');
    if (muteEl) muteEl.hidden = (name === '01');

    if (name !== '01' && name !== '02') paintWhen();
    if (basePage === '04') paintAddress();
    if (basePage === '02') paintLogin();
    if (basePage === '10') paintRules(name);
    if (basePage === '03' || basePage === '07' || basePage === '08') {
      loadRedpackStatus();   /* 首页也要刷新：玩完游戏回来要更新 has_played / 红包时间状态 */
      if (basePage === '07' || basePage === '08') maybeWxAuth();   /* 进红包页兜底：已登录但还没绑微信的会话自动授权 */
    }

    if (name === '08A') {
      /* 分配金额弹层：已分配未领取时每次点「领取红包」都展示金额 */
      B2.sfx('reveal');
    }
    if (name === '05') openArea();

    if (conf.sheet) {
      var sheet = document.getElementById(conf.sheet);
      if (sheet) {
        sheet.classList.add('is-open');
        $('.b2-app').classList.add('b2-is-locked');
      }
      if (name !== '08A') B2.sfx('open');
    }
    B2.audio.track(name);

    if (previous !== name) previous = current;
    current = name;

    if (!opts.silent) {
      try { document.title = TITLE; } catch (e) { /* ignore */ }
    }

    if (name === '01') {
      loadingRunning = false;
      runLoading();
    }
  }

  /* 标题固定统一，不随页面变化 */
  var TITLE = '2027 HPE 新年活动';
  function titleOf() { return TITLE; }

  function go(name) {
    if (readHash() === name) {
      apply(name);
      return;
    }
    /* 用 hash 跳转，浏览器后退可回到上一个状态 */
    window.location.hash = name;
  }
  function replace(name) {
    try {
      window.history.replaceState(null, '', '#' + name);
    } catch (e) {
      window.location.hash = name;
    }
    apply(name);
  }
  /* 关闭弹层：上一个状态就是目标时退栈，否则直接跳 */
  function leave(name) {
    if (previous === name) window.history.back();
    else replace(name);
  }

  B2.go = go;
  B2.leave = leave;

  /* ------------------------------ 01 加载 ------------------------------ */
  var loadingRunning = false;
  function runLoading() {
    if (loadingRunning) return;
    loadingRunning = true;

    var pctEl = $('#b2Pct');
    var fillEl = $('#b2Fill');
    var queue = [
      '../images/b2/sheep-fu-big.webp', '../images/b2/art-home.webp', '../images/b2/art-form.webp',
      '../images/b2/art-packet.webp', '../images/b2/art-result.webp', '../images/b2/art-login.webp',
      '../images/b2/title-02.webp', '../images/b2/title-home.webp', '../images/b2/title-profile.webp',
      '../images/b2/title-packet.webp', '../images/b2/title-sent.webp', '../images/b2/title-rules.webp',
      '../images/b2/panel-login.webp', '../images/b2/panel-form.webp'
    ];
    var total = queue.length;
    var done = 0;
    var shown = 0;
    var jumped = false;

    function paint(pct) {
      if (pctEl) pctEl.textContent = '加载中 ' + pct + '%';
      if (fillEl) fillEl.style.width = (5.97 * pct / 100).toFixed(3) + 'rem';
    }
    function landing() {
      if (current !== '01') return;
      if (!B2.user()) replace('02');
      else replace(B2.ended() ? '12' : '03');
    }
    function jump() {
      if (jumped) return;
      jumped = true;
      window.clearInterval(timer);
      paint(100);
      window.setTimeout(function () {
        if (B2.bootReady) landing();
        else B2.whenReady(landing);
      }, 240);
    }

    queue.forEach(function (src) {
      var img = new window.Image();
      img.onload = function () { done++; };
      img.onerror = function () { done++; };
      img.src = src;
    });

    paint(0);
    var timer = window.setInterval(function () {
      var target = Math.min(96, Math.round(done / total * 96));
      if (target > shown) shown = target;
      if (shown < 90) shown += 1;
      paint(Math.min(96, shown));
      if (done >= total) {
        window.clearInterval(timer);
        var pct = Math.min(96, shown);
        var tail = window.setInterval(function () {
          pct += 2;
          paint(Math.min(100, pct));
          if (pct >= 100) {
            window.clearInterval(tail);
            jump();
          }
        }, 16);
      }
    }, 30);

    window.setTimeout(jump, 8000);   /* 兜底 */
  }

  /* ------------------------------ 会话恢复 / 微信授权 ------------------------------ */
  /* 用 token 拉取当前用户，覆盖本地缓存（以服务端为准） */
  function restoreSession() {
    if (!window.localStorage.getItem(TOKEN_KEY)) return Promise.resolve(false);
    return api('/api/h5/me').then(function (u) {
      var cur = B2.user() || {};
      B2.setUser({
        id: u.id, emp: u.eid, mail: u.email, nick: u.nickname || u.name || '幸运小羊',
        name: u.name,
        /* /me 可能先于授权回调返回（openid 还是空），保留本地刚换到的 openid 不被覆盖 */
        openid: u.openid || cur.openid || '',
        openid_appid: u.openid_appid || cur.openid_appid || '',
        wx_appid: u.wx_appid || cur.wx_appid || ''
      });
      /* 服务端已存收件信息则回填草稿，覆盖本地旧值 */
      if (u.province && u.city && u.district) {
        draft.name = u.name || '';
        draft.phone = u.phone || '';
        draft.prov = u.province || '';
        draft.city = u.city || '';
        draft.dist = u.district || '';
        draft.detail = u.address || '';
        stashDraft();
        paintAddress();
      }
      fillText();
      return true;
    }).catch(function () {
      window.localStorage.removeItem(TOKEN_KEY);
      B2.setUser(null);
      return false;
    });
  }

  /* 微信静默授权回调：?code=xxx 换取 openid 绑定 */
  function handleWxCode() {
    var code = new URLSearchParams(window.location.search).get('code');
    if (!code || !window.localStorage.getItem(TOKEN_KEY)) return false;
    window.__hpeWxExchange = api('/api/h5/wechat/exchange', { method: 'POST', body: { code: code }     }).then(function (d) {
      var u = B2.user() || {};
      u.openid = d.openid;
      u.openid_appid = d.openid_appid || '';
      u.wx_appid = d.openid_appid || u.wx_appid || '';
      B2.setUser(u);
      try { window.sessionStorage.removeItem('hpe2027_wxauth_tried'); } catch (e) {}
    }).catch(function (e) {
      /* 换 openid 失败（code 失效 / 网络等）：延迟提示，避开加载遮罩 */
      try { window.sessionStorage.removeItem('hpe2027_pending_claim'); } catch (err) {}
      var msg = e && e.message ? e.message : '微信授权失败';
      window.setTimeout(function () { B2.toast(msg); }, 1500);
    }).then(function () {
      try { window.history.replaceState({}, '', '/wechatnew/b2/index.html' + (window.location.hash || '')); } catch (e) {}
    });
    return true;
  }

  /* 微信内自动网页授权：当前公众号下没有 openid 就自动获取。
     判断口径——服务端返回当前生效公众号 wx_appid，用户记录里存 openid_appid（该 openid 属于哪个公众号）。
     只有 openid 存在且 openid_appid === wx_appid 才算「本公众号已获取」，否则自动重新授权。 */
  function maybeWxAuth(force) {
    var u = B2.user();
    if (!u) return;
    var curAppid = u.wx_appid || '';
    var hasOpenidForCurAppid = !!u.openid && !!curAppid && u.openid_appid === curAppid;
    if (hasOpenidForCurAppid) return;
    /* 回调已带 code 时不再跳（handleWxCode 正在处理），这是唯一的防循环条件 */
    if (new URLSearchParams(window.location.search).get('code')) return;
    if (!/MicroMessenger/i.test(navigator.userAgent)) return;
    /* 防循环：60 秒内已自动授权过一次仍没绑上（如 code 失效）就不再连续跳转；
       超过 60 秒（用户手动刷新/重进）允许重试；force=true（领取遇到未绑定微信）立即重试 */
    if (!force) {
      try {
        var triedAt = parseInt(window.sessionStorage.getItem('hpe2027_wxauth_tried') || '0', 10);
        if (triedAt && Date.now() - triedAt < 60000) return;
      } catch (e) {}
    }
    api('/api/h5/wechat/authorize-url').then(function (d) {
      if (!d || !d.url) return;
      try { window.sessionStorage.setItem('hpe2027_wxauth_tried', String(Date.now())); } catch (e) {}
      /* 微信 OAuth 必须顶层跳转：内嵌时交给外层 H5App */
      if (window.parent !== window) {
        tellParent('hpe2027:wxauth', { url: d.url });
      } else {
        window.location.href = d.url;
      }
    }).catch(function () {});
  }

  /* ------------------------------ 02 登录 ------------------------------ */
  function countChars(str) {
    return Array.from ? Array.from(str).length : str.length;
  }

  var logging = false;
  function doLogin() {
    if (logging) return;
    var staff = $('#b2Staff');
    var mail = $('#b2Mail');
    var nick = $('#b2Nick');
    var emp = (staff.value || '').trim();
    var ml = (mail.value || '').trim();
    var nk = (nick.value || '').trim();

    if (!emp) { B2.toast('请输入员工号'); staff.focus(); return; }
    if (!ml) { B2.toast('请输入邮箱'); mail.focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(ml)) { B2.toast('邮箱格式不正确'); mail.focus(); return; }
    if (!nk) { B2.toast('请输入昵称'); nick.focus(); return; }
    if (countChars(nk) > NICK_MAX) { B2.toast('昵称最多 16 个字符'); nick.focus(); return; }

    logging = true;
    /* 真后端：EID + 邮箱在名单中匹配，昵称由用户输入 */
    api('/api/h5/login', {
      method: 'POST',
      body: { eid: emp, email: ml, nickname: nk }
    }).then(function (d) {
      window.localStorage.setItem(TOKEN_KEY, d.token);
      try { window.sessionStorage.removeItem('hpe2027_wxauth_tried'); } catch (e) {}
      B2.setUser({
        id: d.user.id, emp: d.user.eid, mail: d.user.email,
        nick: d.user.nickname || nk, name: d.user.name,
        openid: d.user.openid || '',
        openid_appid: d.user.openid_appid || '', wx_appid: d.user.wx_appid || ''
      });
      B2.sfx('ok');
      fillText();
      logging = false;
      /* 登录后立即同步后端时间/状态与红包状态，再决定入口（首页按钮直接按真实状态置灰） */
      Promise.all([loadStatus(), loadRedpackStatus()]).then(function () {
        B2.toast('登录成功');
        /* 新登录/换微信：立即静默授权绑定 openid（微信内） */
        maybeWxAuth();
        go(B2.ended() ? '12' : '03');
      });
    }).catch(function (e) {
      logging = false;
      B2.toast(e && e.message ? e.message : '登录失败');
      B2.sfx('retry');
    });
  }

  /* ------------------------------ 04 收件信息 ------------------------------ */
  var AREA = window.CHINA_AREA || {};
  /* 长省份名在列表里用简称显示，存值仍用全称 */
  var AREA_SHORT = {
    '内蒙古自治区': '内蒙古', '广西壮族自治区': '广西', '西藏自治区': '西藏',
    '宁夏回族自治区': '宁夏', '新疆维吾尔自治区': '新疆',
    '香港特别行政区': '香港', '澳门特别行政区': '澳门'
  };

  function rowsHTML(list, empty, short) {
    if (!list.length) return '<div class="b2-area-row is-empty">' + empty + '</div>';
    return list.map(function (n) {
      var label = short && AREA_SHORT[n] ? AREA_SHORT[n] : n;
      return '<div class="b2-area-row" data-v="' + n + '">' + label + '</div>';
    }).join('');
  }
  function renderProv() {
    $('#b2ProvList').innerHTML = rowsHTML(Object.keys(AREA), '暂无数据', true);
  }
  function renderCity(prov) {
    var list = prov ? Object.keys(AREA[prov] || {}) : [];
    $('#b2CityList').innerHTML = rowsHTML(list, prov ? '暂无数据' : '请先选择省');
  }
  function renderDist(prov, city) {
    var list = (prov && city && AREA[prov] && AREA[prov][city]) || [];
    $('#b2DistList').innerHTML = rowsHTML(list, city ? '暂无数据' : '请先选择市');
  }
  function markColumn(col, value) {
    $$('.b2-area-row', $('#b2' + col + 'List')).forEach(function (r) {
      r.classList.toggle('is-on', r.getAttribute('data-v') === value);
    });
  }
  function openArea(force) {
    if (!force) {
      areaPick = { prov: draft.prov, city: draft.city, dist: draft.dist };
    }
    /* 未选过时预置首个省份，三列都有内容（确定前不写入草稿） */
    if (!areaPick.prov) {
      var first = Object.keys(AREA)[0];
      if (first) areaPick.prov = first;
    }
    renderProv();
    renderCity(areaPick.prov);
    renderDist(areaPick.prov, areaPick.city);
    markColumn('Prov', areaPick.prov);
    markColumn('City', areaPick.city);
    markColumn('Dist', areaPick.dist);
  }

  function bindAreaColumns() {
    on($('#b2ProvList'), 'click', function (e) {
      var row = e.target.closest ? e.target.closest('.b2-area-row') : null;
      if (!row || row.classList.contains('is-empty')) return;
      areaPick.prov = row.getAttribute('data-v');
      areaPick.city = '';
      areaPick.dist = '';
      markColumn('Prov', areaPick.prov);
      renderCity(areaPick.prov);
      renderDist(areaPick.prov, '');
      B2.sfx('tap');
    });
    on($('#b2CityList'), 'click', function (e) {
      var row = e.target.closest ? e.target.closest('.b2-area-row') : null;
      if (!row || row.classList.contains('is-empty')) return;
      areaPick.city = row.getAttribute('data-v');
      areaPick.dist = '';
      markColumn('City', areaPick.city);
      renderDist(areaPick.prov, areaPick.city);
      B2.sfx('tap');
    });
    on($('#b2DistList'), 'click', function (e) {
      var row = e.target.closest ? e.target.closest('.b2-area-row') : null;
      if (!row || row.classList.contains('is-empty')) return;
      areaPick.dist = row.getAttribute('data-v');
      markColumn('Dist', areaPick.dist);
      B2.sfx('tap');
    });
  }

  function bindAddress() {
    var name = $('#b2Name');
    var phone = $('#b2Phone');
    var detail = $('#b2Detail');

    on(name, 'input', function () { draft.name = name.value; stashDraft(); });
    on(phone, 'input', function () {
      draft.phone = phone.value.replace(/\D/g, '').slice(0, 11);
      if (phone.value !== draft.phone) phone.value = draft.phone;
      stashDraft();
    });
    on(detail, 'input', function () { draft.detail = detail.value; stashDraft(); });

    bindAreaColumns();

    $$('.b2-p02-field').forEach(function (input) {
      on(input, 'keydown', function (e) {
        if (e.keyCode === 13) { e.preventDefault(); doLogin(); }
      });
    });
  }

  var savingAddr = false;
  function saveAddress() {
    if (savingAddr) return;
    var n = ($('#b2Name').value || '').trim();
    var p = ($('#b2Phone').value || '').trim();
    var d = ($('#b2Detail').value || '').trim();
    if (!n) { B2.toast('请输入收件人姓名'); $('#b2Name').focus(); return; }
    if (!/^1[3-9]\d{9}$/.test(p)) { B2.toast('请输入正确的手机号码'); $('#b2Phone').focus(); return; }
    if (!draft.prov || !draft.city || !draft.dist) { B2.toast('请选择所在地区'); return; }
    if (!d) { B2.toast('请填写详细地址'); $('#b2Detail').focus(); return; }
    savingAddr = true;
    api('/api/h5/profile', {
      method: 'PUT',
      body: {
        name: n, phone: p,
        province: draft.prov, city: draft.city, district: draft.dist, address: d
      }
    }).then(function (u) {
      draft.name = n; draft.phone = p; draft.detail = d; draft.agreed = true;
      stashDraft();
      if (u) B2.setUser({
        emp: (B2.user() || {}).emp, mail: (B2.user() || {}).mail,
        nick: (B2.user() || {}).nick, name: u.name, openid: u.openid || ''
      });
      savingAddr = false;
      B2.sfx('ok');
      B2.toast('信息已保存');
      window.setTimeout(function () { go('03'); }, 900);
    }).catch(function (e) {
      savingAddr = false;
      B2.toast(e && e.message ? e.message : '保存失败');
    });
  }

  /* ------------------------------ 07 红包领取 ------------------------------ */
  var claiming = false;
  var receiving = false;
  var redpackSt = null;
  var receivedPollTimer = null;

  /* 拉起微信商家转账确认收款页（transfer provider 专用）
     微信内 WeixinJSBridge 注入有延迟，未就绪时监听 WeixinJSBridgeReady 再拉起 */
  function openTransfer(pkg, mchId, appid, after) {
    var fired = false;
    function done(cancelled, reason) { if (!fired) { fired = true; if (after) after(cancelled, reason); } }
    /* 嵌在 iframe 里：微信只给顶层页面注入 WeixinJSBridge，交给外层代理拉起 */
    if (window.parent !== window) {
      window.__transferDone = done;
      tellParent('hpe2027:merchant-transfer', { package: pkg, mchId: mchId || '', appId: appid || '' });
      window.setTimeout(function () { done(false, 'no-bridge'); }, 4000);
      return true;
    }
    /* 顶层直开（设计页直链调试）：本地拉起 */
    function doInvoke() {
      var invoke = (window.WeixinJSBridge && window.WeixinJSBridge.invoke) || null;
      if (!invoke) { done(false, 'no-bridge'); return false; }
      try {
        invoke('requestMerchantTransfer', { mchId: mchId || '', appId: appid || '', package: pkg }, function (res) {
          var msg = res && res.err_msg || '';
          done(msg.indexOf('cancel') >= 0, msg || 'invoked');
        });
      } catch (e) { done(false, 'error'); }
      return true;
    }
    if (window.WeixinJSBridge && window.WeixinJSBridge.invoke) return doInvoke();
    if (document.addEventListener) document.addEventListener('WeixinJSBridgeReady', doInvoke, false);
    window.setTimeout(function () { done(false, 'no-bridge'); }, 2500);
    return true;
  }

  /* 点击领取类按钮前确保红包状态已就绪：未加载则先拉一次 status 再判断 */
  var rpPending = false;
  function withRedpackStatus(fn) {
    if (redpackSt) { fn(); return; }
    if (rpPending) return;
    rpPending = true;
    loadRedpackStatus().then(function () {
      rpPending = false;
      fn();
    });
  }

  /* 从后端同步红包状态：allocated=是否分配，received=是否领取，金额、阶段 */
  function loadRedpackStatus() {
    return api('/api/h5/redpacket/status').then(function (st) {
      redpackSt = st;
      if (st.allocated && st.amount_fen) {
        var old = B2.packet() || {};
        B2.setPacket({
          amount: (st.amount_fen / 100).toFixed(2),
          allocated: true,
          received: !!st.received,
          at: Date.now(),
          seen: old.seen || false
        });
      } else {
        /* 后台删除分配记录后：清掉本机旧缓存，允许重新分配测试 */
        B2.setPacket(null);
        if (current === '08' || current === '08A') { replace('07'); return st; }
      }
      paintWhen();
      return st;
    }).catch(function () { return null; });
  }

  /* 从微信收款页点返回箭头回来：页面重新可见时同步一次到账状态 */
  function refreshOnVisible() {
    if (document.hidden) return;
    /* 只在红包相关页刷新，避免其它场景误触发查单 */
    if (current !== '08' && current !== '08A' && current !== '07') return;
    loadRedpackStatus().then(function (st) {
      if (!st || !st.received) return;
      if (receivedPollTimer) { window.clearInterval(receivedPollTimer); receivedPollTimer = null; }
      /* 已到账：关闭金额弹层，进入结果页展示「已领取」 */
      if (current === '08A' || current === '08') replace('08');
    });
  }
  if (document.addEventListener) {
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshOnVisible();
    }, false);
    window.addEventListener('pageshow', function (e) {
      if (!e || !e.persisted) refreshOnVisible();
    }, false);
  }

  /* 拉起微信收款页后轮询：用户点了「开」钱到账(received=true)才停，最多约 40 秒 */
  function pollReceived() {
    if (receivedPollTimer) window.clearInterval(receivedPollTimer);
    var tries = 0;
    receivedPollTimer = window.setInterval(function () {
      tries++;
      api('/api/h5/redpacket/status').then(function (st) {
        redpackSt = st;
        if (st && st.received) {
          window.clearInterval(receivedPollTimer); receivedPollTimer = null;
          B2.setPacket({ amount: (st.amount_fen / 100).toFixed(2), allocated: true, received: true, at: Date.now(), seen: true });
          paintWhen();
          return;
        }
        if (tries >= 20) { window.clearInterval(receivedPollTimer); receivedPollTimer = null; }
      }).catch(function () {});
    }, 3000);
  }

  /* 点 07 的「领取红包」：分配金额后自动发起转账，再弹金额层；层上「领取」= 拉起微信收款页 */
  function claimPacket() {
    if (claiming) return;                 /* 点按只发一次 */
    if (claimExpired()) { B2.toast('红包超过24小时未领取，领取超时。', 'warn'); return; }
    if (redpackSt && redpackSt.has_played === false) {
      B2.toast('请先完成一场游戏后再领取红包');
      return;
    }
    if (claimSoldOut()) { B2.toast('红包已领完'); return; }
    claiming = true;
    B2.sfx('unwrap');

    api('/api/h5/redpacket/allocate', { method: 'POST' }).then(function (st) {
      redpackSt = st;
      if (st.received) {                  /* 已领取：直接进结果页 */
        claiming = false;
        B2.setPacket({
          amount: (st.amount_fen / 100).toFixed(2),
          allocated: true, received: true, at: Date.now(), seen: true
        });
        paintWhen();
        go('08');
        return;
      }
      /* 分配成功 → 自动发起转账（不再等用户点弹层按钮） */
      return api('/api/h5/redpacket/receive', { method: 'POST' }).then(function (st2) {
        claiming = false;
        redpackSt = st2;
        B2.setPacket({
          amount: (st2.amount_fen / 100).toFixed(2),
          allocated: true, received: !!st2.received, at: Date.now(), seen: false
        });
        paintWhen();
        go('08A');                        /* 弹金额层，层上「领取」现在只负责拉起收款页 */
      });
    }).catch(function (e) {
      claiming = false;
      var msg = e && e.message ? e.message : '领取失败';
      /* 未绑定微信：自动重新触发一次授权，授权回来后自动继续领取 */
      if (msg.indexOf('未绑定微信') >= 0 && /MicroMessenger/i.test(navigator.userAgent)) {
        try { window.sessionStorage.setItem('hpe2027_pending_claim', '1'); } catch (err) {}
        B2.toast('正在重新获取微信授权…');
        maybeWxAuth(true);
        return;
      }
      B2.toast(msg);
      loadRedpackStatus();
    });
  }

  /* 弹层「领取」按钮：转账已在分配时自动发起，这里只负责拉起微信收款确认页 */
  function receivePacket() {
    var st = redpackSt || {};
    if (st.mode === 'mock') { go('08'); return; }
    if (!st.package_info) {
      /* 没有凭证：回服务端同步一次状态，可能是已到账或需刷新 */
      loadRedpackStatus().then(function (s) {
        if (s && s.package_info) receivePacket();
        else go('08');
      });
      return;
    }
    if (!/MicroMessenger/i.test(navigator.userAgent)) return;
    openTransfer(st.package_info, st.mch_id, st.appid, function (cancelled, reason) {
      if (!cancelled && reason !== 'no-bridge' && reason !== 'error') {
        pollReceived();   /* 收款页已弹出：轮询直到用户点「开」到账 */
      }
      loadRedpackStatus();
    });
  }

  /* ------------------------------ 游戏内嵌层 ------------------------------ */
  function openGame(page) {
    var frame = $('#b2GameFrame');
    var iframe = $('#b2GameIframe');
    if (!frame || !iframe) return;
    /* dev=1 透传到游戏页：显示「结束游戏」按钮，方便测试分享/海报；
       同时给 game.html 加版本串，避免浏览器缓存旧游戏代码 */
    var dev = '';
    try { dev = new URLSearchParams(window.location.search).get('dev') === '1' ? '&dev=1' : ''; } catch (e) {}
    /* 游戏页与本页面同源，自己从 localStorage 读 token 并以内嵌模式接真后端 */
    iframe.src = 'game.html?v=20261221l' + dev + '#' + (page || 'B01');
    /* 开始挑战页/排行榜与首页共用 home 配乐：外层不暂停，由游戏页内通知何时接管 */
    frame.hidden = false;
  }
  function closeGame() {
    var frame = $('#b2GameFrame');
    var iframe = $('#b2GameIframe');
    if (frame) frame.hidden = true;
    if (iframe) { try { iframe.src = ''; } catch (e) {} }
    B2.audio.hold(false);   /* 关闭游戏：恢复外层 home 配乐（按当前开关状态） */
    go(B2.ended() ? '12' : '03');
  }
  function bindGameMessages() {
    window.addEventListener('message', function (e) {
      if (e.origin !== window.location.origin) return;
      var d = e.data;
      if (!d || typeof d !== 'object') return;
      if (d.type === 'hpe2027:home') closeGame();
      else if (d.type === 'hpe2027:audio') {
        /* 游戏页通知：局内/结算配乐由游戏页播（outer:false → 暂停外层 home）；回到 home 配乐页（outer:true → 恢复外层） */
        B2.audio.hold(!(d.payload && d.payload.outer));
      }
      else if (d.type === 'hpe2027:merchant-transfer-result') {
        var msg = (d.payload && d.payload.msg) || '';
        var cb = window.__transferDone;
        window.__transferDone = null;
        if (cb) cb(msg.indexOf('cancel') >= 0, msg || 'invoked');
      }
      else if (d.type === 'hpe2027:auth-expired') {
        window.localStorage.removeItem(TOKEN_KEY);
        B2.setUser(null);
        closeGame();
        replace('02');
      } else if (d.type === 'hpe2027:rules') {
        /* 游戏内点活动规则：外层显示 10A/10B，知道了/返回首页都回到游戏画面 */
        gameRulesReturn = (d.payload && d.payload.from) || 'B01';
        rulesFrom = 'game';
        var frame = $('#b2GameFrame');
        if (frame) frame.hidden = true;
        go(d.payload && d.payload.tab === 2 ? '10B' : '10A');
      }
    });
  }

  /* ------------------------------ 动作分发 ------------------------------ */
  var ACTIONS = {
    home: function () {
      /* 从游戏里进的规则页点「返回首页」：真正退出游戏回活动首页 */
      if (rulesFrom === 'game' || gameRulesReturn) {
        gameRulesReturn = null; rulesFrom = '03';
        closeGame();
        return;
      }
      go(B2.ended() ? '12' : '03');
    },
    login: doLogin,
    challenge: function () {
      /* 不在游戏开放时间：和领取红包按钮一样，弹活动规则「积分与玩法」页，知道了回首页 */
      if (PHASE.game !== 'ongoing') {
        rulesFrom = '03';
        go('10A');
        return;
      }
      B2.sfx('start');
      /* 留出起手音的时间再切局内 */
      window.setTimeout(function () { openGame('B01'); }, 260);
    },
    rank: function () { openGame('C02'); },
    profile: function () { go('04'); },
    'claim-home': function () {
      withRedpackStatus(function () {
        /* 已分配但超过 24 小时未领取：按钮置灰，点击提示领取超时 */
        if (claimExpired()) { B2.toast('红包超过24小时未领取，领取超时。', 'warn'); return; }
        /* 未完成游戏 / 不在红包开放时间：按钮是灰的，点了弹「排名与奖励」规则，知道了回首页 */
        if (claimBlocked()) { rulesFrom = '03'; go('10B'); return; }
        if (claimSoldOut()) { B2.toast('红包已领完'); return; }
        go('07');
      });
    },
    'claimed-home': function () { go('08'); },
    claim: function () {
      withRedpackStatus(function () {
        if (claimExpired()) { B2.toast('红包超过24小时未领取，领取超时。', 'warn'); return; }
        /* 不满足领取条件：弹「排名与奖励」规则，知道了回红包页 */
        if (claimBlocked()) { rulesFrom = current === '07' ? '07' : '03'; go('10B'); return; }
        if (claimSoldOut()) { B2.toast('红包已领完'); return; }
        claimPacket();
      });
    },
    receive: receivePacket,
    'claimed-tip': function () { },
    /* 07/08 的「领取规则」也统一进活动规则页（排名与奖励），知道了回到原页 */
    rule: function () {
      rulesFrom = current === '08' || current === '08A' ? '08' : '07';
      go('10B');
    },
    'rule-close': function () { leave(ruleFrom === '08' ? '08' : '07'); },
    'claim-hint': function () { },
    /* 弹层右上角 X：不发起转账，分配保留（已分配未领取），回到领取页 */
    'amount-close': function () { replace('07'); },
    area: function () { openArea(); go('05'); },
    'area-cancel': function () { leave('04'); },
    'area-ok': function () {
      if (!areaPick.prov || !areaPick.city || !areaPick.dist) {
        B2.toast('请选择完整的省 / 市 / 区');
        return;
      }
      draft.prov = areaPick.prov;
      draft.city = areaPick.city;
      draft.dist = areaPick.dist;
      stashDraft();
      leave('04');
    },
    notice: function () { go('06'); },
    'notice-close': function () { leave('04'); },   /* 返回保留草稿 */
    privacy: function () { B2.toast('HPE 隐私声明'); },
    agree: function () {
      draft.agreed = !draft.agreed;
      stashDraft();
      $('#b2CheckOn').hidden = !draft.agreed;
      $('#b2CheckOff').hidden = draft.agreed;
      paintWhen();
    },
    save: saveAddress,
    'rules-a': function () { rulesFrom = current === '12' ? '12' : '03'; go('10A'); },
    'rules-ok': function () {
      if (rulesFrom === 'game') {
        /* 从游戏内进的规则页：知道了就回到原游戏画面 */
        var base = gameRulesReturn || 'B01';
        gameRulesReturn = null;
        rulesFrom = '03';
        var frame = $('#b2GameFrame');
        if (frame) frame.hidden = false;
        /* iframe 并未换页，只需恢复配乐，局面保持原样 */
        var iframe = $('#b2GameIframe');
        if (iframe && iframe.contentWindow) {
          try { iframe.contentWindow.postMessage({ type: 'hpe2027:rules-back', page: base }, H5_ORIGIN); } catch (e) {}
        }
        return;
      }
      leave(rulesFrom);
    },
    'tab-a': function () { if (current !== '10A') { B2.sfx('tap'); go('10A'); } },
    'tab-b': function () { if (current !== '10B') { B2.sfx('tap'); go('10B'); } },
    mute: function () { B2.sfx('tap'); B2.audio.setMuted(!muted); }
  };

  /* 动作 -> 专属音效。'' 表示由动作内部或弹层自身发声，不再叠加 tap */
  var ACT_SFX = {
    login: '', save: '', claim: '', challenge: '',
    area: '', notice: '', rule: '',
    'amount-close': 'close', 'rule-close': 'close', 'notice-close': 'close', 'area-cancel': 'close',
    home: 'close', 'rules-ok': 'close',
    'area-ok': 'ok',
    mute: ''
  };

  function dispatch(e) {
    /* 外链（如收件信息里的「填写须知」）：交给浏览器默认跳转，不拦点击 */
    if (e.target.closest && e.target.closest('a[href]')) return;
    var el = e.target.closest ? e.target.closest('[data-act]') : null;
    if (!el) return;
    if (el.classList.contains('b2-btn') && el.classList.contains('is-disabled')) return;
    var act = el.getAttribute('data-act');
    if (!act || !ACTIONS[act]) return;
    /* 弹层打开时禁止操作底层 */
    if (current && SCREENS[current] && SCREENS[current].sheet && !el.closest('.b2-sheet')) return;
    e.preventDefault();
    var cue = ACT_SFX[act];
    if (cue === undefined) cue = 'tap';
    if (cue) B2.sfx(cue);
    ACTIONS[act](e);
  }

  /* dev=1 时显示「退出」按钮（对齐旧 React 版首页顶栏的退出）：清登录态并回登录页 */
  function setupDevLogout() {
    var dev = false;
    try { dev = new URLSearchParams(window.location.search).get('dev') === '1'; } catch (e) {}
    /* 把 dev 标志写进 localStorage，游戏 iframe (game.html) 同源读取，
       避免多层 iframe 的 query 参数传递丢失导致「结束游戏」按钮不显示 */
    try {
      if (dev) window.localStorage.setItem('hpe2027_dev', '1');
      else window.localStorage.removeItem('hpe2027_dev');
    } catch (e) {}
    if (!dev) return;
    var btn = document.createElement('div');
    btn.className = 'b2-dev-logout';
    btn.textContent = '退出';
    btn.style.cssText = 'position:fixed;top:10px;right:10px;z-index:999;padding:7px 14px;' +
      'background:rgba(0,0,0,.55);color:#fff;border-radius:16px;font-size:13px;' +
      'line-height:1;cursor:pointer;-webkit-user-select:none;user-select:none;';
    on(btn, 'click', function () {
      window.localStorage.removeItem(TOKEN_KEY);
      window.localStorage.removeItem(KEY_USER);
      window.localStorage.removeItem(KEY_ADDR);
      window.localStorage.removeItem(KEY_PACKET);
      window.localStorage.removeItem(KEY_BOUND);
      try { window.sessionStorage.removeItem('hpe2027_wxauth_tried'); } catch (e) {}
      B2.setUser(null);
      replace('02');
    });
    document.body.appendChild(btn);
  }

  /* ------------------------------ 启动 ------------------------------ */
  function boot() {
    loadDraft();
    fillText();
    bindAddress();
    bindAudio();
    paintMute();
    on(window, 'storage', function (e) {
      if (!e.key || e.key === KEY_MUTED) B2.audio.syncFromStorage();
    });
    bindGameMessages();
    setupDevLogout();

    on(document, 'click', dispatch);
    on(window, 'hashchange', function () {
      var name = readHash();
      /* 从游戏内进的规则页被浏览器后退退出：恢复游戏画面 */
      if (gameRulesReturn && name !== '10A' && name !== '10B') {
        gameRulesReturn = null;
        rulesFrom = '03';
        var f = $('#b2GameFrame');
        if (f) f.hidden = false;
      } else if (gameRulesReturn && (name === '10A' || name === '10B')) {
        /* 仍在规则页，保持隐藏 */
      }
      if (name) apply(name);
      else replace(B2.user() ? '03' : '02');
    });

    /* 触摸按压反馈 */
    on(document, 'touchstart', function (e) {
      var btn = e.target.closest ? e.target.closest('.b2-btn') : null;
      if (btn && !btn.classList.contains('is-disabled')) btn.classList.add('is-press');
    });
    var release = function () {
      $$('.b2-btn.is-press').forEach(function (b) { b.classList.remove('is-press'); });
    };
    on(document, 'touchend', release);
    on(document, 'touchcancel', release);

    /* 昵称最多 16 字 */
    var nickInput = $('#b2Nick');
    on(nickInput, 'input', function () {
      if (countChars(nickInput.value) > NICK_MAX) {
        nickInput.value = Array.from
          ? Array.from(nickInput.value).slice(0, NICK_MAX).join('')
          : nickInput.value.slice(0, NICK_MAX);
      }
    });
    $$('.b2-p02-field').forEach(function (input) {
      on(input, 'keydown', function (e) {
        if (e.keyCode === 13) { e.preventDefault(); doLogin(); }
      });
    });

    /* 先显示加载页，再恢复会话/拉后端状态，最后决定落点 */
    replace('01');
    var hasWxCode = handleWxCode();
    Promise.all([restoreSession(), loadStatus(), loadRules(), window.__hpeWxExchange || Promise.resolve()]).then(function (res) {
      var logged = !!res[0];
      fillText();
      if (logged) maybeWxAuth();
      /* 登录后立即同步红包状态：服务端无记录则清掉本机旧缓存，避免首页一直显示"已领取" */
      return logged ? loadRedpackStatus() : null;
    }).then(function () {
      /* 授权兜底回来：openid 已拿到，自动回到红包页继续刚才被拦下的领取 */
      try {
        if (window.sessionStorage.getItem('hpe2027_pending_claim') === '1') {
          window.sessionStorage.removeItem('hpe2027_pending_claim');
          var uu = B2.user();
          if (uu && uu.openid) {
            go('07');
            window.setTimeout(claimPacket, 600);
          }
        }
      } catch (e) {}
      /* 加载页动画跑完后由 runLoading 决定跳 02/03/12 */
      markReady();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, false);
  } else {
    boot();
  }
})(window, document);
