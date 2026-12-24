/* 排行榜页（我的成绩 + 全部榜单 + 可拖动滚动条） */
(function () {
  'use strict';
  var HPE = window.HPE;
  var $ = HPE.$;
  var $$ = HPE.$$;

  var state = {
    nickname: '好运小羊',
    personalBest: 0,
    myRank: null,
    realBoard: []
  };
  var BOARD_SIZE = 300;
  var rankShown = 0;
  var rankLoading = false;

  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function rootFontPx() { return parseFloat(getComputedStyle(document.documentElement).fontSize) || 100; }

  function boardEntry(index) {
    var real = state.realBoard && state.realBoard[index];
    if (real) return { name: real.nickname || '好运小羊', score: real.best || 0 };
    return null;
  }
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

  function applyLeaderboard(d) {
    if (!d) return;
    state.personalBest = d.my_best || 0;
    state.myRank = d.my_rank || null;
    state.realBoard = (d.list || []).map(function (r) {
      return { nickname: r.nickname || '幸运小羊', best: r.best || 0 };
    });
  }

  function rankRowHTML(index, entry) {
    var rank = index + 1;
    var top = rank <= 3;
    var medal = top
      ? '<img class="rr-medal" src="images/icon-rank.webp" alt=""><span class="rr-medal-num">' + rank + '</span>'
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
    updateRankThumb();
  }
  function loadMoreRank() {
    if (rankLoading) return;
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
    paintStartGates();
  }

  function updateRankThumb() {
    var vp = $('#rankViewport'), thumb = $('#rankThumb'), track = $('.rank-track');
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

  function paintStartGates() {
    var ns = HPE.notStarted(), ed = HPE.ended();
    var btn = $('#c02Start');
    if (!btn) return;
    btn.classList.toggle('is-disabled', ns || ed);
    btn.classList.toggle('btn-grey', ns || ed);
    var lab = btn.querySelector('.btn-label');
    if (lab) lab.textContent = ns ? '游戏尚未开始' : (ed ? '活动已结束' : '开始挑战');
  }

  function initLeaderboard() {
    $('#rankList').innerHTML = '';
    rankShown = 0;
    appendRankRows(50);
    $('#rankViewport').scrollTop = 0;
    updateRankThumb();
    HPE.api('/api/h5/game/leaderboard').then(function (d) {
      applyLeaderboard(d);
      $('#rankList').innerHTML = '';
      rankShown = 0;
      appendRankRows(50);
      refreshMyScore();
      updateRankThumb();
    }).catch(function () { refreshMyScore(); });
  }

  function bindScroll() {
    $('#rankViewport').addEventListener('scroll', function () {
      updateRankThumb();
      var vp = this;
      if (vp.scrollTop + vp.clientHeight >= vp.scrollHeight - 90) loadMoreRank();
    });
    var thumb = $('#rankThumb'), vp = $('#rankViewport');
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
    window.addEventListener('resize', updateRankThumb);
  }

  function boot() {
    if (!HPE.requireLogin()) return;
    HPE.initAudio('result');
    HPE.setupDevLogout();
    var user = HPE.user() || {};
    state.nickname = user.nick || '好运小羊';
    paintStartGates();
    bindScroll();
    initLeaderboard();
    HPE.sfx('rank');

    HPE.loadStatus().then(paintStartGates);
    HPE.api('/api/h5/me').then(function (u) {
      state.nickname = u.nickname || u.name || state.nickname;
      refreshMyScore();
    }).catch(function () { /* ignore */ });

    HPE.on($('#c02Home'), 'click', function () { HPE.go('home.html'); });
    HPE.on($('#c02Start'), 'click', function () {
      if (HPE.notStarted() || HPE.ended()) { HPE.go('rules.html', { tab: 1, from: 'rank' }); return; }
      HPE.go('game.html');
    });
    HPE.on($('#c02Rules'), 'click', function () { HPE.go('rules.html', { tab: 2, from: 'rank' }); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, false);
  else boot();
})();
