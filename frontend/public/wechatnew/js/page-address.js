/* 收件地址页（含地区选择 / 填写须知弹层） */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;
  var $$ = HPE.$$;
  var AREA = window.CHINA_AREA || {};
  var AREA_SHORT = {
    '内蒙古自治区': '内蒙古', '广西壮族自治区': '广西', '西藏自治区': '西藏',
    '宁夏回族自治区': '宁夏', '新疆维吾尔自治区': '新疆',
    '香港特别行政区': '香港', '澳门特别行政区': '澳门'
  };
  var draft = { name: '', phone: '', prov: '', city: '', dist: '', detail: '', agreed: false };
  var areaPick = { prov: '', city: '', dist: '' };

  function loadDraft() {
    var saved = HPE.address() || {};
    draft.name = saved.name || '';
    draft.phone = saved.phone || '';
    draft.prov = saved.prov || '';
    draft.city = saved.city || '';
    draft.dist = saved.dist || '';
    draft.detail = saved.detail || '';
    draft.agreed = !!saved.agreed;
  }
  function stashDraft() {
    HPE.setAddress({
      name: draft.name, phone: draft.phone,
      prov: draft.prov, city: draft.city, dist: draft.dist,
      detail: draft.detail, agreed: draft.agreed
    });
  }

  function paintAddress() {
    var name = $('#b2Name'), phone = $('#b2Phone'), detail = $('#b2Detail'), area = $('#b2AreaText');
    if (name && name.value !== draft.name) name.value = draft.name;
    if (phone && phone.value !== draft.phone) phone.value = draft.phone;
    if (detail && detail.value !== draft.detail) detail.value = draft.detail;
    if (area) {
      var full = draft.prov && draft.city && draft.dist;
      area.textContent = full ? (draft.prov + ' ' + draft.city + ' ' + draft.dist) : '请选择省 / 市 / 区';
      area.classList.toggle('is-on', !!full);
    }
    $('#b2CheckOn').hidden = !draft.agreed;
    $('#b2CheckOff').hidden = draft.agreed;
    paintWhen();
  }
  var ROOT = document.querySelector('.spa-page[data-spa-page="address"]');
  function paintWhen() {
    $$('[data-when]', ROOT).forEach(function (el) {
      var key = el.getAttribute('data-when');
      var show = key === 'agreed' ? draft.agreed : (key === 'unagreed' ? !draft.agreed : true);
      if (show) el.removeAttribute('hidden'); else el.setAttribute('hidden', 'hidden');
    });
  }

  function rowsHTML(list, empty, short) {
    if (!list.length) return '<div class="b2-area-row is-empty">' + empty + '</div>';
    return list.map(function (n) {
      var label = short && AREA_SHORT[n] ? AREA_SHORT[n] : n;
      return '<div class="b2-area-row" data-v="' + n + '">' + label + '</div>';
    }).join('');
  }
  function renderProv() { $('#b2ProvList').innerHTML = rowsHTML(Object.keys(AREA), '暂无数据', true); }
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
  function openArea() {
    areaPick = { prov: draft.prov, city: draft.city, dist: draft.dist };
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
  function openSheet(id) {
    var s = document.getElementById(id);
    if (s) s.classList.add('is-open');
    $('.b2-app').classList.add('b2-is-locked');
  }
  function closeSheets() {
    $$('.b2-sheet').forEach(function (s) { s.classList.remove('is-open'); });
    $('.b2-app').classList.remove('b2-is-locked');
  }

  function bindAreaColumns() {
    HPE.on($('#b2ProvList'), 'click', function (e) {
      var row = e.target.closest ? e.target.closest('.b2-area-row') : null;
      if (!row || row.classList.contains('is-empty')) return;
      areaPick.prov = row.getAttribute('data-v');
      areaPick.city = ''; areaPick.dist = '';
      markColumn('Prov', areaPick.prov);
      renderCity(areaPick.prov);
      renderDist(areaPick.prov, '');
      HPE.sfx('tap');
    });
    HPE.on($('#b2CityList'), 'click', function (e) {
      var row = e.target.closest ? e.target.closest('.b2-area-row') : null;
      if (!row || row.classList.contains('is-empty')) return;
      areaPick.city = row.getAttribute('data-v');
      areaPick.dist = '';
      markColumn('City', areaPick.city);
      renderDist(areaPick.prov, areaPick.city);
      HPE.sfx('tap');
    });
    HPE.on($('#b2DistList'), 'click', function (e) {
      var row = e.target.closest ? e.target.closest('.b2-area-row') : null;
      if (!row || row.classList.contains('is-empty')) return;
      areaPick.dist = row.getAttribute('data-v');
      markColumn('Dist', areaPick.dist);
      HPE.sfx('tap');
    });
  }

  var savingAddr = false;
  function saveAddress() {
    if (savingAddr) return;
    var n = ($('#b2Name').value || '').trim();
    var p = ($('#b2Phone').value || '').trim();
    var d = ($('#b2Detail').value || '').trim();
    if (!n) { HPE.toast('请输入收件人姓名'); $('#b2Name').focus(); return; }
    if (!/^1[3-9]\d{9}$/.test(p)) { HPE.toast('请输入正确的手机号码'); $('#b2Phone').focus(); return; }
    if (!draft.prov || !draft.city || !draft.dist) { HPE.toast('请选择所在地区'); return; }
    if (!d) { HPE.toast('请填写详细地址'); $('#b2Detail').focus(); return; }
    savingAddr = true;
    HPE.api('/api/h5/profile', {
      method: 'PUT',
      body: { name: n, phone: p, province: draft.prov, city: draft.city, district: draft.dist, address: d }
    }).then(function (u) {
      draft.name = n; draft.phone = p; draft.detail = d; draft.agreed = true;
      stashDraft();
      var cur = HPE.user() || {};
      cur.name = (u && u.name) || n;
      if (u && u.openid) cur.openid = u.openid;
      HPE.setUser(cur);
      savingAddr = false;
      HPE.sfx('ok');
      HPE.toast('信息已保存');
      window.setTimeout(function () { HPE.go('home.html'); }, 900);
    }).catch(function (e) {
      savingAddr = false;
      HPE.toast(e && e.message ? e.message : '保存失败');
    });
  }

  var bound = false;
  function boot() {
    if (!HPE.requireLogin()) return;
    HPE.initAudio('home');
    HPE.setupDevLogout();
    loadDraft();
    paintAddress();
    /* 拉服务端已存信息回填（覆盖本地旧草稿） */
    HPE.restoreSession().then(function () { loadDraft(); paintAddress(); });
    if (bound) return;
    bound = true;

    var name = $('#b2Name'), phone = $('#b2Phone'), detail = $('#b2Detail');
    HPE.on(name, 'input', function () { draft.name = name.value; stashDraft(); });
    HPE.on(phone, 'input', function () {
      draft.phone = phone.value.replace(/\D/g, '').slice(0, 11);
      if (phone.value !== draft.phone) phone.value = draft.phone;
      stashDraft();
    });
    HPE.on(detail, 'input', function () { draft.detail = detail.value; stashDraft(); });
    bindAreaColumns();

    HPE.bindActions({
      home: function () { HPE.go('home.html'); },
      area: function () { openArea(); openSheet('b2SheetArea'); HPE.sfx('open'); },
      'area-cancel': function () { closeSheets(); },
      'area-ok': function () {
        if (!areaPick.prov || !areaPick.city || !areaPick.dist) { HPE.toast('请选择完整的省 / 市 / 区'); return; }
        draft.prov = areaPick.prov; draft.city = areaPick.city; draft.dist = areaPick.dist;
        stashDraft(); paintAddress();
        closeSheets();
        HPE.sfx('ok');
      },
      notice: function () { openSheet('b2SheetNotice'); HPE.sfx('open'); },
      'notice-close': function () { closeSheets(); },
      privacy: function () { window.open('https://www.hpe.com/cn/zh/legal/privacy.html', '_blank'); },
      agree: function () {
        draft.agreed = !draft.agreed;
        stashDraft();
        paintAddress();
      },
      save: saveAddress
    }, {
      home: 'close', area: '', notice: '', 'notice-close': 'close', privacy: '', 'area-cancel': 'close', 'area-ok': 'ok', save: ''
    });
  }

  HPE.page('address', { enter: boot });
})();
