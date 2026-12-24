/* 分享成绩页（成绩海报合成） */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;
  var RESULT_KEY = 'hpe2027_game_result';
  var LEVELS = ['金铃', '福包', '元宝', '锦囊', '初喜羊', '迎春羊', '招财羊', '福运满堂羊'];

  function levelName(level) {
    return LEVELS[Math.min(8, Math.max(1, level || 1)) - 1];
  }
  function loadResult() {
    try { return JSON.parse(window.sessionStorage.getItem(RESULT_KEY) || 'null'); } catch (e) { return null; }
  }
  function loadPosterImage(src) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('图片加载失败：' + src)); };
      img.src = src;
    });
  }

  function composePoster(r) {
    var poster = $('#poster');
    if (!poster || !r) return;
    var score = HPE.fmt(r.score || 0);
    var maxText = '最高合成 ' + (r.maxLevel || 1) + ' 级 · ' + levelName(r.maxLevel);
    var user = HPE.user() || {};
    var nickname = user.nick || '好运小羊';
    var FONT = '"PingFang SC","Noto Sans SC","Source Han Sans SC","Microsoft YaHei",sans-serif';

    Promise.all([
      loadPosterImage('images/poster.webp'),
      loadPosterImage('images/title.webp'),
      loadPosterImage('images/object-l9.webp')
    ]).then(function (imgs) {
      var canvas = document.createElement('canvas');
      canvas.width = 640; canvas.height = 900;
      var c = canvas.getContext('2d');
      c.drawImage(imgs[0], 0, 0, 640, 900);
      c.drawImage(imgs[1], 85, 54, 470, 103);
      c.drawImage(imgs[2], 170, 255, 300, 319);
      c.textAlign = 'center'; c.fillStyle = '#FFF1CF';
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
    }).catch(function () { /* 素材加载失败保留原分层 */ });
  }

  function boot() {
    if (!HPE.requireLogin()) return;
    HPE.initAudio('result');
    HPE.setupDevLogout();
    var r = loadResult();
    var back = $('#c03Back');
    if (!r) {
      back.classList.add('is-disabled', 'btn-grey');
    } else {
      back.classList.remove('is-disabled', 'btn-grey');
      var user = HPE.user() || {};
      $('#posterName').textContent = user.nick || '好运小羊';
      $('#posterScore').textContent = HPE.fmt(r.score || 0);
      $('#posterMax').textContent = '最高合成 ' + (r.maxLevel || 1) + ' 级 · ' + levelName(r.maxLevel);
      composePoster(r);
      HPE.sfx('poster');
    }

    HPE.on($('#c03Home'), 'click', function () { HPE.go('home.html'); });
    HPE.on(back, 'click', function () {
      if (!r) return;
      HPE.go('result.html');
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, false);
  else boot();
})();
