/* 7포커 (혼자): 나 + 봇 3명. 규칙은 온라인과 같은 엔진(online-stud.js)을 쓰고, 봇은 stud-bot.js가 판단한다.
   바이인은 지갑에서 빠지고, 일어나면 남은 칩이 지갑으로 돌아온다. */
(function () {
  'use strict';
  var C = Casino;
  var root = document.getElementById('g-stud');
  var ME = 'me', ANTE = 1000, MINBET = 2000, BOT_STACK = 1000000, botStack = BOT_STACK;   // 봇 칩: 기본 100만, 내 바이인이 더 크면 그만큼
  var BOT_NAMES = ['민수', '지훈', '서연'];

  root.innerHTML =
    '<div data-lobby class="lobby panel">' +
    '<h2>7포커</h2>' +
    '<p>혼자 연습하는 판이야. 봇 3명과 한 테이블, 기본 판돈(앤티) ' + ANTE + ', 삥 ' + MINBET + '.<br>친구랑 하려면 위의 <b>친구랑 같이</b> 탭에서 7포커 방을 만들어줘.</p>' +
    '<p>바이인(테이블로 가져가는 칩)은 전 재산의 80%까지 원하는 만큼 가져갈 수 있어. 일어나면 남은 칩이 지갑으로 돌아와.</p>' +
    '<div class="buyins" data-buyins></div><div data-help></div></div>' +
    '<div data-table hidden>' +
    '<div class="felt poker-felt stud-felt">' +
    '<div class="seats-top" data-top></div>' +
    '<div class="board-area"><div class="pot">팟 <b data-pot>0</b></div><div class="msg" data-msg></div></div>' +
    '<div class="seat-me" data-me></div>' +
    '</div>' +
    '<div class="panel hctrl" data-ctrl></div>' +
    '<ul class="log" data-log></ul>' +
    '<div data-ranks></div>' +
    '</div>';

  var q = function (s) { return root.querySelector(s); };
  q('[data-help]').appendChild(StudUI.help());
  q('[data-ranks]').appendChild(C.handTable(StudUI.NOTE));
  q('[data-buyins]').appendChild(C.buyinPicker({ label: '앉기', onPick: sit }).el);
  var lobbyEl = q('[data-lobby]'), tableEl = q('[data-table]');
  var topEl = q('[data-top]'), meEl = q('[data-me]'), potEl = q('[data-pot]');
  var msgEl = q('[data-msg]'), ctrlEl = q('[data-ctrl]'), logEl = q('[data-log]');

  var engine = null, snap = null, myDown = [], myDownNo = 0, botTimer = null, ctrlKey = '';
  function fast() { return !!(window.CasinoStud && window.CasinoStud.fast); }   // 테스트용: 연출 없이 빠르게

  /* ---------- 앉기 / 일어나기 ---------- */
  function sit(buyin) {
    if (engine) return;
    if (buyin < C.minBuyin() || buyin > C.maxBuyin()) return C.toast('바이인은 전 재산의 80%까지야');
    C.add(-buyin); C.setTable(buyin);
    botStack = Math.max(BOT_STACK, buyin);
    snap = null; myDown = []; myDownNo = 0; ctrlKey = '';
    engine = OnlineStud.createEngine({
      shuffled: C.Cards.shuffled, ante: ANTE, minBet: MINBET, manual: true, turnMs: 180000,
      startMs: fast() ? 1 : 50, dealMs: fast() ? 0 : 700, streetMs: fast() ? 0 : 800, maxSeats: 4,
      onState: onState,
      onPrivate: function (id, cards, no) { if (id === ME) { myDown = cards; myDownNo = no; render(); } }
    });
    engine.addPlayer(ME, C.playerName(), buyin);
    BOT_NAMES.forEach(function (n, i) { engine.addPlayer('bot' + i, n, botStack); });
    lobbyEl.hidden = true; tableEl.hidden = false;
  }

  function leave() {
    if (!engine || !snap || snap.phase === 'hand') return;
    var mine = mySeat(), stack = mine ? mine.stack : 0;
    clearTimeout(botTimer); botTimer = null;
    engine.stop(); engine = null; snap = null;
    if (stack > 0) C.add(stack);
    C.setTable(0);
    C.toast(stack > 0 ? C.fmt(stack) + ' 칩을 지갑으로 가져왔어' : '칩이 다 떨어졌어');
    lobbyEl.hidden = false; tableEl.hidden = true;
  }

  function mySeat() { return snap ? snap.seats.filter(function (s) { return s.id === ME; })[0] : null; }

  /* ---------- 엔진 상태 → 화면, 봇 차례 ---------- */
  function onState(s) {
    snap = s;
    var mine = mySeat();
    if (mine) C.setTable(mine.stack);
    if (s.phase === 'between' || s.phase === 'waiting') {      // 칩이 거의 없는 봇은 다시 채워준다
      s.seats.forEach(function (p) { if (p.id !== ME && p.stack < botStack / 10) engine.refill(p.id, botStack); });
    }
    render();
    pump();
  }

  function pump() {
    if (!engine || botTimer || !snap || !snap.toAct || snap.toAct === ME) return;
    var id = snap.toAct, mine = mySeat();
    var delay = fast() ? 0 : (mine && mine.folded ? 180 : 600 + C.rand(600));
    botTimer = setTimeout(function () {
      botTimer = null;
      if (!engine) return;
      var cur = engine.snapshot();
      if (cur.toAct !== id) { snap = cur; return pump(); }
      var pv = engine.privateFor(id);
      engine.action(id, StudBot.decide(cur, id, pv ? pv.cards : []));
    }, delay);
  }

  function act(a) {
    if (!engine) return;
    ctrlEl.innerHTML = ''; ctrlKey = '';
    engine.action(ME, a);
  }

  /* ---------- 그리기 ---------- */
  function render() {
    if (!snap) return;
    var mine = mySeat();
    topEl.innerHTML = ''; meEl.innerHTML = '';
    snap.seats.forEach(function (s) {
      var isMe = s.id === ME;
      (isMe ? meEl : topEl).appendChild(StudUI.seatEl(s, { snap: snap, isMe: isMe, myDown: myDownNo === snap.handNo ? myDown : null, timer: false }));
    });
    var combo = '';
    if (mine && mine.inHand && !mine.folded && snap.phase !== 'waiting') combo = StudUI.comboName((myDownNo === snap.handNo ? myDown : []).concat(mine.up));
    C.markRank(combo);
    potEl.textContent = C.fmt(snap.pot);
    msgEl.textContent = snap.msg;
    logEl.innerHTML = '';
    snap.logs.slice(-6).reverse().forEach(function (t) { var li = document.createElement('li'); li.textContent = t; logEl.appendChild(li); });
    renderControls(mine);
  }

  function renderControls(mine) {
    var myTurn = snap.toAct === ME && mine;
    var key = [snap.handNo, snap.phase, snap.toAct, snap.street, snap.currentBet, mine ? mine.stack : 0].join('|');
    if (key === ctrlKey) return;
    ctrlKey = key; ctrlEl.innerHTML = ''; ctrlEl.onclick = null;
    if (myTurn) return StudUI.betControls(ctrlEl, snap, mine, act);
    if (snap.phase !== 'between' || !mine) return;
    if (mine.stack <= 0) {
      ctrlEl.innerHTML = '<p class="rule">칩이 다 떨어졌어. 로비에서 다시 바이인할 수 있어.</p><div class="actions"><button type="button" class="primary" data-end="leave">로비로</button></div>';
    } else {
      ctrlEl.innerHTML = '<div class="actions"><button type="button" class="primary" data-end="next">다음 판</button><button type="button" data-end="leave">일어나기 (' + C.fmt(mine.stack) + ')</button></div>';
    }
    ctrlEl.onclick = function (e) {
      var b = e.target.closest('[data-end]'); if (!b) return;
      ctrlEl.onclick = null;
      if (b.dataset.end === 'next') { ctrlEl.innerHTML = ''; ctrlKey = ''; engine.next(); } else leave();
    };
  }

  window.CasinoStud = { fast: false };
})();
