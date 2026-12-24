/* 2027 HPE New Year · 好运合合乐 —— 游戏页音频适配层（单文档 SPA）
   真正的音频引擎只有一份：core.js 里的 HPE.audio（常驻同一个文档，切页不重建）。
   本文件只负责把 GAME_AUDIO 的旧接口（按画面名切歌 / hold / stop / sfx）映射到 HPE.audio。 */
(function () {
  'use strict';
  var HPE = window.HPE;
  if (!HPE || !HPE.audio) return;
  var TRACK_OF = {
    B01: 'home', A02: 'home', U00: 'home', C02: 'home',
    U01: 'play', B02: 'play', B03: 'play', B04: 'play', B05: 'play',
    C01: 'result', C04: 'result', C03: 'result'
  };
  var api = {
    /* 画面切换：暂停/确认类弹层保持当前曲目淡停（hold），其余按画面切曲 */
    track: function (name) {
      if (name === 'B03' || name === 'B04' || name === 'B05') { HPE.audio.hold(true); return; }
      var t = TRACK_OF[name];
      if (!t) return;
      HPE.audio.hold(false);
      HPE.audio.track(t);
    },
    hold: function () { HPE.audio.hold(true); },
    release: function () { HPE.audio.hold(false); },
    stop: function (sec) { HPE.audio.stop(sec); },
    sfx: function (name) { if (HPE.sfx) HPE.sfx(name); },
    muted: function () { return HPE.muted ? HPE.muted() : false; },
    stats: function () { return HPE.audio.stats ? HPE.audio.stats() : {}; },
    kick: function () { if (HPE.initAudio) HPE.initAudio(); },
    onHidden: null
  };
  Object.defineProperty(api, 'onHidden', {
    get: function () { return HPE.audio.onHidden; },
    set: function (fn) { HPE.audio.onHidden = fn; }
  });
  window.GAME_AUDIO = api;
})();
