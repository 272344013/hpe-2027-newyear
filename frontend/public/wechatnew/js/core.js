/* 2027 HPE New Year · 好运合合乐 —— 多页面公共内核
   提供：接口请求、本地状态、时间/状态、toast、音频（BGM+音效）、微信授权、页面跳转守卫。 */
(function (window, document) {
  'use strict';

  var HPE = window.HPE = window.HPE || {};
  var V = '20261223p';

  var KEY_USER = 'hpe2027.b2.user';
  var KEY_ADDR = 'hpe2027.b2.addr';
  var KEY_PACKET = 'hpe2027.b2.packet';
  var KEY_MUTED = 'hpe2027.b2.muted';
  var TOKEN_KEY = 'hpe2027_h5_token';
  var H5_ORIGIN = window.location.origin;
  HPE.V = V;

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
  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }

  HPE.api = api;
  HPE.tellParent = tellParent;
  HPE.parseServerTime = parseServerTime;
  HPE.fmtCN = fmtCN;
  HPE.fmt = fmt;

  /* ------------------------------ 工具 ------------------------------ */
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function on(el, type, fn) { if (el) el.addEventListener(type, fn, false); }
  function read(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function write(key, val) {
    try { window.localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ }
  }
  HPE.$ = $; HPE.$$ = $$; HPE.on = on; HPE.read = read; HPE.write = write;

  HPE.user = function () { return read(KEY_USER, null); };
  HPE.setUser = function (u) { write(KEY_USER, u); };
  HPE.address = function () { return read(KEY_ADDR, null); };
  HPE.setAddress = function (a) { write(KEY_ADDR, a); };
  HPE.packet = function () { return read(KEY_PACKET, null); };
  HPE.setPacket = function (p) { write(KEY_PACKET, p); };
  HPE.allocated = function () { var p = HPE.packet(); return !!(p && p.allocated); };
  HPE.received = function () { var p = HPE.packet(); return !!(p && p.received); };
  HPE.claimed = function () { return HPE.received(); };
  HPE.money = function (v) {
    var n = parseFloat(v);
    return isNaN(n) ? '0.00' : n.toFixed(2);
  };

  /* 页面跳转：自动带上 ?dev=1 */
  HPE.url = function (file, params) {
    var qs = [];
    if (isDev()) qs.push('dev=1');
    if (params) {
      for (var k in params) {
        if (Object.prototype.hasOwnProperty.call(params, k) && params[k] !== undefined && params[k] !== null) {
          qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
        }
      }
    }
    return file + '?v=' + V + (qs.length ? '&' + qs.join('&') : '');
  };
  HPE.go = function (file, params) {
    /* 用 replace 不新增历史记录：iOS 微信底部前进/后退条只在历史栈有可后退记录时出现 */
    window.location.replace(HPE.url(file, params));
  };
  HPE.replace = function (file, params) {
    window.location.replace(HPE.url(file, params));
  };
  function isDev() {
    try {
      if (new URLSearchParams(window.location.search).get('dev') === '1') return true;
      if (window.localStorage.getItem('hpe2027_dev') === '1') return true;
    } catch (e) { /* ignore */ }
    return false;
  }
  HPE.isDev = isDev;
  function query(name) {
    try { return new URLSearchParams(window.location.search).get(name); } catch (e) { return null; }
  }
  HPE.query = query;

  /* 登录守卫：未登录跳登录页 */
  HPE.requireLogin = function () {
    if (HPE.user() && window.localStorage.getItem(TOKEN_KEY)) return true;
    HPE.replace('login.html');
    return false;
  };

  /* ------------------------------ 状态 ------------------------------ */
  var PHASE = { activity: 'ongoing', game: 'ongoing', redpack: 'before' };
  var TIME_TEXT = {
    activity: '', game: '', redpack: '',
    activity_start: '', activity_end: '', redpack_start: '', redpack_end: ''
  };
  HPE.PHASE = PHASE;
  HPE.TIME_TEXT = TIME_TEXT;

  HPE.ended = function () { return PHASE.game === 'ended'; };
  HPE.notStarted = function () { return PHASE.game === 'before'; };
  HPE.activityEnded = function () { return PHASE.activity === 'ended'; };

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
      fillTimes();
      return d;
    }).catch(function () { return null; });
  }
  function loadRules() {
    return api('/api/h5/rules').then(function (d) { fillTimes(); return d; }).catch(function () { return null; });
  }
  HPE.loadStatus = loadStatus;
  HPE.loadRules = loadRules;
  HPE.fillTimes = fillTimes;

  HPE.fillNick = function () {
    var user = HPE.user() || {};
    $$('[data-fill="nick"]').forEach(function (el) {
      el.textContent = 'Hi，' + (user.nick || '幸运小羊');
    });
  };

  /* 用 token 拉取当前用户，覆盖本地缓存（以服务端为准） */
  HPE.restoreSession = function () {
    if (!window.localStorage.getItem(TOKEN_KEY)) return Promise.resolve(false);
    return api('/api/h5/me').then(function (u) {
      var cur = HPE.user() || {};
      HPE.setUser({
        id: u.id, emp: u.eid, mail: u.email, nick: u.nickname || u.name || '幸运小羊',
        name: u.name,
        openid: u.openid || cur.openid || '',
        openid_appid: u.openid_appid || cur.openid_appid || '',
        wx_appid: u.wx_appid || cur.wx_appid || ''
      });
      if (u.province && u.city && u.district) {
        HPE.setAddress({
          name: u.name || '', phone: u.phone || '',
          prov: u.province || '', city: u.city || '', dist: u.district || '',
          detail: u.address || '', agreed: true
        });
      }
      return u;
    }).catch(function () {
      window.localStorage.removeItem(TOKEN_KEY);
      HPE.setUser(null);
      return false;
    });
  };

  /* ------------------------------ 轻提示 ------------------------------ */
  HPE.toast = function (msg, type) {
    var el = $('#b2Toast') || $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle('is-warn', type === 'warn');
    el.classList.add('is-show');
    el.classList.add('show');
    window.clearTimeout(HPE.toast.timer);
    HPE.toast.timer = window.setTimeout(function () {
      el.classList.remove('is-show');
      el.classList.remove('show');
    }, 1700);
  };

  /* ------------------------------ 音频 ------------------------------ */
  var A = {
    root: 'res/',
    bgmGain: 0.48,
    sfxGain: 0.85,
    fade: 0.3,
    duckRatio: 0.53,
    duckBack: 170,
    gap: { tap: 110, open: 240, close: 200, ok: 400, retry: 420, unwrap: 420, reveal: 1400, start: 700,
      score: 1366, rank: 545, poster: 654, end: 990 }
  };
  var actx = null, master = null, bgmBus = null, sfxBus = null;
  var bufCache = {}, bufLoading = {};
  var curTrack = null, curSrc = null, curStartAt = 0, curOffset = 0;
  var wantTrack = null, unlocked = false, duckTimer = 0;
  var lastAt = {}, playCount = {}, muted = read(KEY_MUTED, false) === true;
  var outerSuppressed = false;
  var restorePending = false;
  var hiddenSuspended = false;
  var needGestureRebuild = false;
  var playGen = 0;
  var restoreTimer = 0;
  var posTimer = 0;
  /* 多页面拆分后每页都是新 AudioContext：用 sessionStorage 记录当前曲目播放位置，新页面接着播而不是从头开始 */
  var KEY_POS = 'hpe2027.bgm.pos';
  var POS_TTL = 15000;
  function readPos() {
    try { return JSON.parse(window.sessionStorage.getItem(KEY_POS) || 'null'); } catch (e) { return null; }
  }
  function writePos(track, pos) {
    try {
      window.sessionStorage.setItem(KEY_POS, JSON.stringify({ t: track, p: pos, at: new Date().getTime() }));
    } catch (e) { /* ignore */ }
  }
  function takeSavedPos(name) {
    var sv = readPos();
    if (!sv || sv.t !== name) return 0;
    var age = (new Date().getTime() - (sv.at || 0)) / 1000;
    if (age < 0 || age > POS_TTL / 1000) return 0;
    return (sv.p || 0) + age;
  }
  function savePos() {
    if (!curTrack || !curSrc || !actx) return;
    try {
      var buf = bufCache['bgm:' + curTrack];
      var d = buf ? buf.duration : 0;
      var pos = curOffset + (actx.currentTime - curStartAt);
      if (d) pos = pos % d;
      writePos(curTrack, pos);
    } catch (e) { /* ignore */ }
  }

  function paintMute() {
    ['b2Mute', 'gmMute'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      if (muted) el.classList.add('is-off'); else el.classList.remove('is-off');
      el.setAttribute('aria-pressed', muted ? 'true' : 'false');
    });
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
    var url = A.root + (name.indexOf('bgm:') === 0 ? 'bgm/' + name.slice(4) + '.mp3' : 'sfx/' + name + '.mp3') + '?v=' + V;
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
  function playTrack(name) {
    if (!name || name === curTrack) return;
    if (muted) { wantTrack = name; return; }
    if (!ensureCtx() || !unlocked) { wantTrack = name; return; }
    playGen++;
    var gen = playGen;
    var prev = curSrc, prevGain = null;
    if (curTrack) {
      prevGain = actx.createGain();
      prevGain.gain.value = 1;
      try { prev.disconnect(); prev.connect(prevGain); prevGain.connect(bgmBus); } catch (e) { /* ignore */ }
      try {
        var t0 = actx.currentTime;
        prevGain.gain.setValueAtTime(1, t0);
        prevGain.gain.linearRampToValueAtTime(0, t0 + A.fade);
        prev.stop(t0 + A.fade + 0.02);
      } catch (e) { /* ignore */ }
      curOffset = 0;
      curSrc = null;
    }
    curTrack = name;
    /* 同曲续播（静音/暂停恢复）优先用内存里的 curOffset，否则用上一页保存的位置接着播 */
    var from = curOffset || takeSavedPos(name);
    curOffset = from;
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
  function tryRestore() {
    if (!restorePending || !actx) return;
    if (actx.state !== 'running') return;
    if (muted) { restorePending = false; return; }
    if (outerSuppressed) return;
    if (curTrack && !curSrc) { restorePending = false; return; }
    restorePending = false;
    var name = curTrack || wantTrack;
    if (!name) return;
    if (curTrack) stopCurrent();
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
    bufCache = {}; bufLoading = {};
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

  HPE.audio = {
    track: function (name) {
      if (!name) return;
      if (outerSuppressed) { wantTrack = name; return; }
      playTrack(name);
    },
    hold: function (onOff) {
      onOff = !!onOff;
      if (onOff === outerSuppressed) return;
      outerSuppressed = onOff;
      if (outerSuppressed) {
        if (curTrack) { wantTrack = curTrack; stopCurrent(); }
        return;
      }
      if (muted) return;
      resumeAudio();
    },
    duck: function (sec) {
      if (!bgmBus || !actx) return;
      ramp(bgmBus, A.bgmGain * A.duckRatio, 0.2);
      if (duckTimer) window.clearTimeout(duckTimer);
      duckTimer = window.setTimeout(function () {
        ramp(bgmBus, A.bgmGain, 0.3);
      }, Math.round(sec * 1000) + A.duckBack);
    },
    stop: function (sec) {
      wantTrack = null;
      if (curSrc) stopCurrent();
    },
    muted: function () { return muted; },
    setMuted: function (onOff) {
      muted = !!onOff;
      write(KEY_MUTED, muted);
      paintMute();
      if (muted) {
        if (curTrack) { wantTrack = curTrack; stopCurrent(); }
      } else if (needGestureRebuild && !outerSuppressed) {
        rebuildAudio();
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
  HPE.muted = function () { return muted; };

  HPE.sfx = function (cue, opts) {
    if (!cue || muted) return;
    var gap = A.gap[cue] || 90;
    var t = nowMs();
    if (lastAt[cue] && t - lastAt[cue] < gap) return;
    lastAt[cue] = t;
    playCount[cue] = (playCount[cue] || 0) + 1;
    if (cue === 'reveal') HPE.audio.duck(1.54);
    if (!ensureCtx()) return;
    if (!unlocked) unlock();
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
          savePos();
          if (actx && actx.suspend) actx.suspend();
          return;
        }
        if (actx && hiddenSuspended) { hiddenSuspended = false; if (!muted) resumeAudio(); }
      });
      window.addEventListener('pageshow', function (e) {
        if (e && e.persisted) needGestureRebuild = true;
        if (!document.hidden && actx && !muted) resumeAudio();
      });
      window.addEventListener('focus', function () {
        if (!document.hidden && actx && actx.state !== 'running' && !muted) resumeAudio();
      });
      window.addEventListener('pagehide', savePos);
      window.addEventListener('beforeunload', savePos);
      if (!posTimer) posTimer = window.setInterval(savePos, 400);
      var bindWxState = function () {
        try {
          if (!window.WeixinJSBridge || !window.WeixinJSBridge.on) return false;
          window.WeixinJSBridge.on('onPageStateChange', function (res) {
            var active = !!(res && (res.active === true || (res.res && res.res.active === true)));
            if (active && actx && !muted && !document.hidden) {
              needGestureRebuild = true;
              if (actx.state !== 'running') resumeAudio();
            }
          });
          return true;
        } catch (e) { return false; }
      };
      if (!bindWxState()) document.addEventListener('WeixinJSBridgeReady', function () { bindWxState(); }, false);
    }
  }
  function bindMuteButtons() {
    ['b2Mute', 'gmMute'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('click', function () {
        HPE.sfx('tap');
        HPE.audio.setMuted(!muted);
      }, false);
    });
    paintMute();
  }
  HPE.initAudio = function (track) {
    bindAudio();
    bindMuteButtons();
    if (track) {
      /* 先尝试直接起播（部分环境允许），被拦截时等首次触摸解锁 */
      if (ensureCtx()) {
        unlocked = true;
        if (actx.state === 'suspended' && actx.resume) { try { actx.resume(); } catch (e) { /* ignore */ } }
      }
      HPE.audio.track(track);
    }
    window.addEventListener('storage', function (e) {
      if (!e.key || e.key === KEY_MUTED) HPE.audio.syncFromStorage();
    });
  };

  /* ------------------------------ 微信授权 ------------------------------ */
  /* 静默授权回调：?code=xxx 换取 openid 绑定 */
  HPE.handleWxCode = function () {
    var code = query('code');
    if (!code || !window.localStorage.getItem(TOKEN_KEY)) return Promise.resolve(false);
    return api('/api/h5/wechat/exchange', { method: 'POST', body: { code: code } }).then(function (d) {
      var u = HPE.user() || {};
      u.openid = d.openid;
      u.openid_appid = d.openid_appid || '';
      u.wx_appid = d.openid_appid || u.wx_appid || '';
      HPE.setUser(u);
      try { window.sessionStorage.removeItem('hpe2027_wxauth_tried'); } catch (e) { /* ignore */ }
      return true;
    }).catch(function (e) {
      try { window.sessionStorage.removeItem('hpe2027_pending_claim'); } catch (err) { /* ignore */ }
      var msg = e && e.message ? e.message : '微信授权失败';
      window.setTimeout(function () { HPE.toast(msg); }, 1500);
      return false;
    }).then(function (ok) {
      try { window.history.replaceState({}, '', '/wechatnew/index.html' + (window.location.hash || '')); } catch (e) { /* ignore */ }
      return ok;
    });
  };

  HPE.maybeWxAuth = function (force) {
    var u = HPE.user();
    if (!u) return;
    var curAppid = u.wx_appid || '';
    var hasOpenidForCurAppid = !!u.openid && !!curAppid && u.openid_appid === curAppid;
    if (hasOpenidForCurAppid) return;
    if (query('code')) return;
    if (!/MicroMessenger/i.test(navigator.userAgent)) return;
    if (!force) {
      try {
        var triedAt = parseInt(window.sessionStorage.getItem('hpe2027_wxauth_tried') || '0', 10);
        if (triedAt && Date.now() - triedAt < 60000) return;
      } catch (e) { /* ignore */ }
    }
    api('/api/h5/wechat/authorize-url').then(function (d) {
      if (!d || !d.url) return;
      try { window.sessionStorage.setItem('hpe2027_wxauth_tried', String(Date.now())); } catch (e) { /* ignore */ }
      if (window.parent !== window) {
        tellParent('hpe2027:wxauth', { url: d.url });
      } else {
        window.location.replace(d.url);
      }
    }).catch(function () { /* ignore */ });
  };

  /* 商家转账确认收款页（transfer provider） */
  HPE.openTransfer = function (pkg, mchId, appid, after) {
    var fired = false;
    function done(cancelled, reason) { if (!fired) { fired = true; if (after) after(cancelled, reason); } }
    if (window.parent !== window) {
      window.__transferDone = done;
      tellParent('hpe2027:merchant-transfer', { package: pkg, mchId: mchId || '', appId: appid || '' });
      window.setTimeout(function () { done(false, 'no-bridge'); }, 4000);
      return true;
    }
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
  };

  /* 接收父页面（H5App）回传的转账结果 */
  window.addEventListener('message', function (e) {
    if (e.origin !== window.location.origin) return;
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'hpe2027:merchant-transfer-result') {
      var msg = (d.payload && d.payload.msg) || '';
      var cb = window.__transferDone;
      window.__transferDone = null;
      if (cb) cb(msg.indexOf('cancel') >= 0, msg || 'invoked');
    }
  });

  /* dev=1 显示「退出」按钮 */
  HPE.setupDevLogout = function () {
    var dev = isDev();
    try {
      if (query('dev') === '1') window.localStorage.setItem('hpe2027_dev', '1');
      else window.localStorage.removeItem('hpe2027_dev');
    } catch (e) { /* ignore */ }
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
      window.localStorage.removeItem('hpe2027.b2.bound');
      try { window.sessionStorage.removeItem('hpe2027_wxauth_tried'); } catch (e) { /* ignore */ }
      HPE.replace('login.html');
    });
    document.body.appendChild(btn);
  };

  /* 触摸按压反馈（通用） */
  function bindPress() {
    on(document, 'touchstart', function (e) {
      var btn = e.target.closest ? e.target.closest('.b2-btn, .btn') : null;
      if (btn && !btn.classList.contains('is-disabled')) btn.classList.add('is-press');
    });
    var release = function () {
      $$('.b2-btn.is-press, .btn.is-press').forEach(function (b) { b.classList.remove('is-press'); });
    };
    on(document, 'touchend', release);
    on(document, 'touchcancel', release);
  }
  HPE.bindPress = bindPress;

  /* 动作点击分发：注册 data-act 处理器 */
  HPE.bindActions = function (actions, sfxMap) {
    sfxMap = sfxMap || {};
    document.addEventListener('click', function (e) {
      if (e.target.closest && e.target.closest('a[href]')) return;
      var el = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!el) return;
      if (el.classList.contains('b2-btn') && el.classList.contains('is-disabled')) return;
      var act = el.getAttribute('data-act');
      if (!act || !actions[act]) return;
      e.preventDefault();
      var cue = sfxMap[act];
      if (cue === undefined) cue = 'tap';
      if (cue) HPE.sfx(cue);
      actions[act](e);
    }, false);
  };

  HPE.bindPress();
})(window, document);
