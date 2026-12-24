/* 一键清理当前用户数据（客服/测试用）：访问 reset.html 自动执行
   1) 清登录记录 + 最近登录时间 → 下次登录视为首次登录
   2) 清全部游戏成绩与记录
   3) 最新一条红包记录解绑 → 可重新领取
   4) 清本地登录态，回到加载页(index.html)，加载完成需重新登录 */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;
  var TOKEN_KEY = 'hpe2027_h5_token';

  function setState(text) { var el = $('#resetState'); if (el) el.textContent = text; }
  function setDetail(text) { var el = $('#resetDetail'); if (el) el.textContent = text; }

  function clearLocal() {
    try {
      var keys = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf('hpe2027') === 0) keys.push(k);
      }
      for (var j = 0; j < keys.length; j++) window.localStorage.removeItem(keys[j]);
    } catch (e) { /* ignore */ }
    try { window.sessionStorage.clear(); } catch (e) { /* ignore */ }
  }

  function goLoading() {
    window.location.replace('index.html?v=' + (HPE.V || ''));
  }

  function boot() {
    var token = null;
    try { token = window.localStorage.getItem(TOKEN_KEY); } catch (e) { /* ignore */ }
    if (!token) {
      setState('当前未登录，无需清理');
      clearLocal();
      window.setTimeout(goLoading, 1200);
      return;
    }
    setState('正在清理…');
    HPE.api('/api/h5/account/reset', { method: 'POST' }).then(function (d) {
      d = d || {};
      setState('清理完成，正在返回加载页…');
      setDetail(
        '登录记录：已清除 ' + (d.login_logs || 0) + ' 条，登录时间已重置\n' +
        '游戏成绩：已清除 ' + (d.scores || 0) + ' 条\n' +
        '红包记录：' + (d.redpacket_unbound ? '最新一条已解绑，可重新领取' : '无需解绑')
      );
      clearLocal();
      window.setTimeout(goLoading, 1600);
    }).catch(function (e) {
      var msg = (e && e.message) ? e.message : '清理失败';
      setState('清理失败：' + msg);
      clearLocal();
      window.setTimeout(goLoading, 1800);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, false);
  else boot();
})();
