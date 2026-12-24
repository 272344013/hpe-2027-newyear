/* 2027 HPE New Year · 好运合合乐 · 公共音频模块（开始挑战页 / 游戏页共用）
   资源：res/bgm/{home,play,result}.mp3、res/sfx/*.mp3
   静音开关与第二批共用同一个 key（hpe2027.b2.muted），本模块只读不写。
   对外：window.GAME_AUDIO = { track(name), hold(), release(), stop(sec), sfx(name), muted(), stats(), kick(), onHidden } */
(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  Audio
   *  资源：res/bgm/{home,play,result}.mp3、res/sfx/*.mp3
   *  静音开关与第二批共用同一个 key（hpe2027.b2.muted），本页只读不写。
   * ------------------------------------------------------------------ */
  var STORAGE_MUTED = 'hpe2027.b2.muted';
  var RES_ROOT = 'res/';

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
  var curOffset = 0, curStartAt = 0, posTimer = 0;

  /* 多页面拆分后每页都是新 AudioContext：与 core.js 共用同一份位置记录，新页面接着播而不是从头开始 */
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
      var d = curSrc.buffer ? curSrc.buffer.duration : 0;
      var pos = curOffset + (actx.currentTime - curStartAt);
      if (d) pos = pos % d;
      writePos(curTrack, pos);
    } catch (e) { /* ignore */ }
  }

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
      : 'sfx/' + name + '.mp3') + '?v=20261223p';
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
    if (src && actx) {
      try { curOffset = curOffset + (actx.currentTime - curStartAt); } catch (e) { /* ignore */ }
    }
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
    if (curTrack) { stopSource(AUDIO.fade); curOffset = 0; }
    playGen++;
    var gen = playGen;
    curTrack = name;
    /* 同曲续播（静音/暂停恢复）优先用内存里的 curOffset，否则用上一页保存的位置接着播 */
    var from = curOffset || takeSavedPos(name);
    curOffset = from;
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
        src.start(0, from % (buf.duration || 1));
        curSrc = src;
        curGain = g;
        curStartAt = actx.currentTime;
        playCount['bgm:' + name] = (playCount['bgm:' + name] || 0) + 1;
        var t0 = actx.currentTime;
        g.gain.setValueAtTime(0, t0);
        g.gain.linearRampToValueAtTime(1, t0 + AUDIO.fade);
      } catch (e) { /* ignore */ }
    });
  }

  function setBusHold(on) {
    on = !!on;
    if (on) {
      if (held) return;
      held = true;
      var track = curTrack || wantTrack;
      if (!track) return;
      if (curSrc && actx) {
        /* 记录当前播放偏移：淡出后停掉声源，恢复时从偏移处重建（暂停期间音乐不再偷跑） */
        var src = curSrc, g = curGain;
        var pos = curOffset + (actx.currentTime - curStartAt);
        var dur = src.buffer ? src.buffer.duration : 0;
        if (dur) pos = pos % dur;
        curSrc = null; curGain = null; curTrack = null; wantTrack = track;
        curOffset = pos;
        writePos(track, pos);
        playGen++;
        if (restoreTimer) { window.clearTimeout(restoreTimer); restoreTimer = 0; }
        try {
          var t0 = actx.currentTime;
          g.gain.cancelScheduledValues(t0);
          g.gain.setValueAtTime(g.gain.value, t0);
          g.gain.linearRampToValueAtTime(0, t0 + AUDIO.holdFade);
          src.stop(t0 + AUDIO.holdFade + 0.05);
        } catch (e) { /* ignore */ }
      } else {
        /* 还在解码加载中：取消本次起播，保留起始偏移，恢复时重建 */
        curTrack = null;
        wantTrack = track;
        playGen++;
      }
      return;
    }
    if (!held) return;
    held = false;
    ramp(bgmBus, AUDIO.bgmGain, AUDIO.holdFade);
    if (muted) return;
    var name = curTrack || wantTrack;
    if (name) { wantTrack = null; playTrack(name); }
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
    else if (AUDIO.trackOf[name]) {
      track = AUDIO.trackOf[name];
    }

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
    var old = actx, oldSrc = curSrc, oldGain = curGain, oldMaster = master;
    try { if (curSrc && actx) curOffset = curOffset + (actx.currentTime - curStartAt); } catch (e) { /* ignore */ }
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
    onHidden: null,   /* 页面注册：切后台时的处理（局内页用来弹暂停层） */
    kick: function () {
      /* 先尝试直接起播（部分环境允许），被拦截时等首次触摸解锁 */
      if (!ensureCtx()) return;
      unlocked = true;
      if (actx.state === 'suspended' && actx.resume) { try { actx.resume(); } catch (e) { /* ignore */ } }
    },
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
      /* 切后台自动暂停：局内页面注册 onHidden 回调（弹暂停层） */
      if (typeof audio.onHidden === 'function') { try { audio.onHidden(); } catch (e) { /* ignore */ } }
      needGestureRebuild = true;
      savePos();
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
  window.addEventListener('pagehide', savePos);
  window.addEventListener('beforeunload', savePos);
  if (!posTimer) posTimer = window.setInterval(savePos, 400);

  bindMuteButton();
  audio.kick();

})();
