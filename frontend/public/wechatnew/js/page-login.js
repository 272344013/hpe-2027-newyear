/* 员工登录页 */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;
  var TOKEN_KEY = 'hpe2027_h5_token';
  var NICK_MAX = 16;

  function countChars(str) {
    return Array.from ? Array.from(str).length : str.length;
  }

  function paintLogin() {
    var user = HPE.user();
    if (!user) return;
    var staff = $('#b2Staff'), mail = $('#b2Mail'), nick = $('#b2Nick');
    if (staff && !staff.value) staff.value = user.emp || '';
    if (mail && !mail.value) mail.value = user.mail || '';
    if (nick && !nick.value) nick.value = user.nick || '';
  }

  var logging = false;
  function doLogin() {
    if (logging) return;
    var staff = $('#b2Staff'), mail = $('#b2Mail'), nick = $('#b2Nick');
    var emp = (staff.value || '').trim();
    var ml = (mail.value || '').trim();
    var nk = (nick.value || '').trim();

    if (!emp) { HPE.toast('请输入员工号'); staff.focus(); return; }
    if (!ml) { HPE.toast('请输入邮箱'); mail.focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(ml)) { HPE.toast('邮箱格式不正确'); mail.focus(); return; }
    if (!nk) { HPE.toast('请输入昵称'); nick.focus(); return; }
    if (countChars(nk) > NICK_MAX) { HPE.toast('昵称最多 16 个字符'); nick.focus(); return; }

    logging = true;
    HPE.api('/api/h5/login', { method: 'POST', body: { eid: emp, email: ml, nickname: nk } }).then(function (d) {
      window.localStorage.setItem(TOKEN_KEY, d.token);
      if (HPE.markEntered) HPE.markEntered();
      try { window.sessionStorage.removeItem('hpe2027_wxauth_tried'); } catch (e) { /* ignore */ }
      HPE.setUser({
        id: d.user.id, emp: d.user.eid, mail: d.user.email,
        nick: d.user.nickname || nk, name: d.user.name,
        openid: d.user.openid || '',
        openid_appid: d.user.openid_appid || '', wx_appid: d.user.wx_appid || ''
      });
      HPE.sfx('ok');
      logging = false;
      Promise.all([HPE.loadStatus(), HPE.loadRules()]).then(function () {
        HPE.toast('登录成功');
        HPE.maybeWxAuth();
        window.setTimeout(function () { HPE.replace('home.html'); }, 500);
      });
    }).catch(function (e) {
      logging = false;
      HPE.toast(e && e.message ? e.message : '登录失败');
      HPE.sfx('retry');
    });
  }

  var bound = false;
  function boot() {
    HPE.initAudio('home');
    HPE.setupDevLogout();
    paintLogin();
    if (bound) return;
    bound = true;

    var nickInput = $('#b2Nick');
    HPE.on(nickInput, 'input', function () {
      if (countChars(nickInput.value) > NICK_MAX) {
        nickInput.value = Array.from ? Array.from(nickInput.value).slice(0, NICK_MAX).join('') : nickInput.value.slice(0, NICK_MAX);
      }
    });
    HPE.$$('.b2-p02-field').forEach(function (input) {
      HPE.on(input, 'keydown', function (e) {
        if (e.keyCode === 13) { e.preventDefault(); doLogin(); }
      });
    });
    HPE.bindActions({ login: doLogin }, { login: '' });
  }

  HPE.page('login', { enter: boot });
})();
