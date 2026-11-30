/* 온라인 블랙잭 대결 엔진 (방장 브라우저에서 돈다). 딜러 없이 친구끼리 겨룬다. 2~6명.
   베팅 시간 → 한 명씩 차례로 카드 받기/멈추기/2배 → 한꺼번에 공개 → 정산.
   - 21을 넘기지 않은 사람 중 합이 가장 큰 사람이 판돈을 가져간다. 블랙잭(처음 두 장이 21)은 일반 21보다 세다.
   - 동점이면 판돈을 나눠 갖는다. 모두 21을 넘으면 베팅금을 돌려받는다.
   - 베팅이 서로 달라도 공평하게: 판돈을 베팅 단계별로 쪼개서(포커의 사이드 팟과 같은 방식), 자기 베팅 이상은 따갈 수도 잃을 수도 없다.
   - 카드는 비공개다. 처음 한 장만 모두에게 보이고 나머지는 정산 때 공개된다. 내 카드는 onPrivate로 나에게만 보낸다.
   - 시작 순서는 판마다 한 칸씩 돌아간다(마지막에 하는 쪽이 늘 유리하지 않게). 카드는 공정하게 섞고 확률 보정은 없다. */
(function (root) {
  'use strict';

  function score(h) {
    var t = 0, a = 0;
    h.forEach(function (c) { if (c.r === 14) { a++; t += 11; } else t += Math.min(c.r, 10); });
    while (t > 21 && a) { t -= 10; a--; }
    return t;
  }
  function isBJ(h) { return h.length === 2 && score(h) === 21; }

  function createEngine(opt) {
    var MIN = opt.minBet || 10000, STEP = Math.max(1, Math.floor(MIN / 10)), MAX = opt.maxSeats || 6;
    var sleep = opt.sleep || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var betMs = opt.betMs || 20000, turnMs = opt.turnMs || 25000;
    var betweenMs = opt.betweenMs == null ? 6000 : opt.betweenMs;
    var shuffled = opt.shuffled;

    var seats = [], deck = [], reveal = false;
    var phase = 'waiting', toAct = null, deadline = 0, round = 0;
    var WAIT_MSG = '상대를 기다리는 중이에요 (2명 이상 칩이 있어야 시작해요)';
    var msg = WAIT_MSG, logs = [];
    var finishAct = null, betWaiter = null, running = false, stopped = false;

    function say(t) { logs.push(t); if (logs.length > 8) logs.shift(); }
    function find(id) { for (var i = 0; i < seats.length; i++) if (seats[i].id === id) return seats[i]; return null; }
    function draw() { if (deck.length < 12) deck = shuffled(); return deck.pop(); }
    function rankOf(s) { return s.state === 'bj' ? 100 : score(s.hand); }
    function pubState(s) { return (!reveal && s.state === 'bj') ? 'stood' : s.state; }   // 블랙잭은 공개 전까지 숨긴다
    function priv(s) { if (opt.onPrivate) opt.onPrivate(s.id, s.hand.slice(), round); }
    function pot() { return seats.reduce(function (t, s) { return t + (s.bet || 0); }, 0); }
    function active() { return seats.filter(function (s) { return !s.left; }); }

    function snapshot() {
      return {
        game: 'blackjack', mode: 'duel', phase: phase, round: round, toAct: toAct, deadline: deadline, msg: msg, logs: logs.slice(),
        minBet: MIN, handNo: round, reveal: reveal, pot: pot(),
        seats: seats.map(function (s) {
          return {
            id: s.id, name: s.name, stack: s.stack, bet: s.bet, n: s.hand.length,
            cards: s.hand.map(function (c, i) { return (reveal || i === 0) ? c : null; }),   // 공개 전에는 첫 장만
            total: reveal && s.hand.length ? score(s.hand) : 0,
            state: pubState(s), result: s.result, left: s.left, inRound: s.inRound
          };
        })
      };
    }
    function emit() { if (opt.onState) opt.onState(snapshot()); }

    function addPlayer(id, name, stack) {
      var s = find(id);
      if (s) { s.left = false; s.name = name; emit(); kick(); return { ok: true, stack: s.stack, rejoin: true }; }
      if (active().length >= MAX) return { ok: false, reason: '자리가 꽉 찼어요' };
      if (!(stack >= MIN)) return { ok: false, reason: '이 방은 블랙잭이라 바이인이 최소 ' + MIN + ' 필요해요' };
      seats.push({ id: id, name: name, stack: Math.floor(stack), bet: 0, hand: [], state: phase === 'betting' ? 'idle' : 'out', result: '', left: false, inRound: false, doubled: false, forfeit: false, pay: 0 });
      say(name + ' 입장'); emit(); kick();
      return { ok: true, stack: Math.floor(stack) };
    }
    function removePlayer(id) {
      var s = find(id); if (!s || s.left) return;
      s.left = true; say(s.name + ' 퇴장');
      if (s.inRound && phase === 'playing') {
        s.forfeit = true;                      // 판 도중에 나가면 그 판 베팅은 포기 (판돈에 남는다)
        if (toAct === id && finishAct) finishAct('stand');
      } else if (phase === 'betting' && s.bet === 0) {
        seats = seats.filter(function (x) { return x !== s; });
      }
      checkAllBet(); emit();
    }
    function rebuy(id, amount) {
      var s = find(id);
      var inPlay = s && s.inRound && phase === 'playing';
      if (!s || s.left || s.stack >= MIN || inPlay || !(amount >= MIN)) return { ok: false, reason: '지금은 추가 바이인이 안 돼요' };
      s.stack += Math.floor(amount);
      if (phase === 'betting') s.state = 'idle';
      say(s.name + ' 칩 충전'); emit(); kick();
      return { ok: true, stack: s.stack };
    }

    function checkAllBet() {
      if (phase !== 'betting' || !betWaiter) return;
      var open = seats.filter(function (s) { return !s.left && s.state === 'idle'; });
      var bet = seats.filter(function (s) { return !s.left && s.state === 'bet'; });
      if (open.length === 0 && bet.length > 0) betWaiter();
    }

    function action(id, a) {
      if (!a) return false;
      var s = find(id); if (!s) return false;
      if (a.type === 'bet') {
        if (phase !== 'betting' || s.state !== 'idle' || s.left) return false;
        var amt = Math.floor(Number(a.amount) / STEP) * STEP;
        if (!isFinite(amt)) return false;
        amt = Math.max(MIN, Math.min(amt, s.stack));
        s.stack -= amt; s.bet = amt; s.state = 'bet';
        say(s.name + ' 베팅 ' + amt);
        emit(); checkAllBet(); return true;
      }
      if ((a.type === 'hit' || a.type === 'stand' || a.type === 'double') && toAct === id && finishAct) {
        finishAct(a.type); return true;
      }
      return false;
    }

    function getAction(s) {
      return new Promise(function (resolve) {
        var done = false, timer;
        function fin(x) { if (done) return; done = true; clearTimeout(timer); finishAct = null; toAct = null; resolve(x); }
        toAct = s.id; deadline = Date.now() + turnMs; finishAct = fin;
        timer = setTimeout(function () { fin('stand'); }, turnMs);
        if (s.left || stopped) fin('stand'); else emit();
      });
    }

    async function bettingPhase() {
      phase = 'betting'; reveal = false; round++; toAct = null;
      seats.forEach(function (s) {
        s.hand = []; s.bet = 0; s.doubled = false; s.result = ''; s.inRound = false; s.forfeit = false; s.pay = 0;
        s.state = s.stack >= MIN ? 'idle' : 'out';
      });
      msg = '베팅해주세요'; deadline = Date.now() + betMs; emit();
      await new Promise(function (res) {
        var t = setTimeout(res, betMs);
        betWaiter = function () { clearTimeout(t); res(); };
      });
      betWaiter = null;
    }

    // 정산: 베팅 단계(레벨)마다 판돈을 쪼개서, 그 단계까지 건 사람 중 가장 센 사람(들)이 가져간다
    function settle(players) {
      var levels = [];
      players.forEach(function (p) { p.pay = 0; if (p.bet > 0 && levels.indexOf(p.bet) < 0) levels.push(p.bet); });
      levels.sort(function (a, b) { return a - b; });
      var prev = 0;
      levels.forEach(function (L) {
        var contrib = players.filter(function (p) { return p.bet >= L; });
        var amount = (L - prev) * contrib.length; prev = L;
        var elig = contrib.filter(function (p) { return !p.forfeit && (p.state === 'stood' || p.state === 'bj'); });
        var recv;
        if (elig.length) {
          var best = Math.max.apply(null, elig.map(rankOf));
          recv = elig.filter(function (p) { return rankOf(p) === best; });
        } else recv = contrib.filter(function (p) { return !p.forfeit; });   // 다 21을 넘었으면 돌려받는다
        if (!recv.length) return;
        var share = Math.floor(amount / recv.length), rem = amount - share * recv.length;
        recv.forEach(function (p, i) { p.pay += share + (i === 0 ? rem : 0); });
      });
      var parts = [];
      players.forEach(function (s) {
        var net = s.pay - s.bet, text;
        if (s.forfeit) text = '나감 -' + s.bet;
        else if (net > 0) text = (s.state === 'bj' ? '블랙잭 승리 +' : '승리 +') + net;
        else if (s.state === 'bust') text = net < 0 ? '21 넘음 -' + (-net) : '21 넘음 · 무승부';
        else if (net < 0) text = '패배 -' + (-net);
        else text = '무승부';
        s.stack += s.pay; s.result = text; parts.push(s.name + ' ' + (s.state === 'bust' ? '' : score(s.hand) + ' · ') + text);
      });
      return parts;
    }

    async function playRound(players) {
      phase = 'playing'; deadline = 0;
      players.forEach(function (s) { s.inRound = true; s.state = 'playing'; });
      players.forEach(function (s) { s.hand = [draw(), draw()]; if (isBJ(s.hand)) s.state = 'bj'; });
      msg = '카드를 나눴어요. 첫 장만 보여요'; emit();
      players.forEach(priv);
      await sleep(opt.dealMs == null ? 700 : opt.dealMs);
      var k = (round - 1) % players.length;                       // 시작 순서가 판마다 한 칸씩 돈다
      var order = players.slice(k).concat(players.slice(0, k));
      for (var i = 0; i < order.length && !stopped; i++) {
        var s = order[i];
        while (s.state === 'playing' && !stopped) {
          msg = s.name + ' 차례';
          var a = await getAction(s);
          if (a === 'hit') s.hand.push(draw());
          else if (a === 'double' && s.hand.length === 2 && s.stack >= s.bet) { s.stack -= s.bet; s.bet *= 2; s.doubled = true; s.hand.push(draw()); say(s.name + ' 2배'); }
          else { s.state = 'stood'; continue; }
          priv(s);
          var t = score(s.hand);
          if (t > 21) { s.state = 'bust'; say(s.name + ' 21 넘음'); }
          else if (t === 21 || a === 'double') s.state = 'stood';
          emit();
        }
      }
      // 공개 + 정산
      reveal = true; toAct = null;
      var parts = settle(players);
      msg = parts.join(' / '); say(msg);
      phase = 'between'; emit();
    }

    async function loop() {
      if (running) return; running = true;
      try {
        while (!stopped) {
          seats = seats.filter(function (s) { return !s.left; });
          if (seats.filter(function (s) { return s.stack >= MIN; }).length < 2) {
            phase = 'waiting'; reveal = false; toAct = null; deadline = 0;
            seats.forEach(function (s) { s.hand = []; s.bet = 0; s.state = 'out'; s.inRound = false; });
            msg = WAIT_MSG; emit(); return;
          }
          await bettingPhase();
          if (stopped) break;
          // 베팅한 사람. 베팅하고 나간 사람은 판돈만 남기고 포기 처리
          var players = seats.filter(function (s) { return s.state === 'bet'; });
          players.forEach(function (s) { if (s.left) s.forfeit = true; });
          if (players.filter(function (s) { return !s.left; }).length < 2) {
            players.forEach(function (s) { s.stack += s.bet; s.bet = 0; });
            msg = '겨룰 상대가 없어서 이번 판은 취소했어요. 베팅금은 돌려드려요'; emit(); await sleep(1500); continue;
          }
          await playRound(players);
          await sleep(betweenMs);
        }
      } finally { running = false; }
    }
    function kick() { if (!running && !stopped) loop(); }

    return {
      addPlayer: addPlayer, removePlayer: removePlayer, rebuy: rebuy, action: action,
      snapshot: snapshot, kick: kick, privateFor: function () { return null; },
      stop: function () { stopped = true; if (finishAct) finishAct('stand'); if (betWaiter) betWaiter(); },
      _seats: function () { return seats; }
    };
  }

  var api = { createEngine: createEngine, score: score };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OnlineBlackjack = api;
})(typeof window !== 'undefined' ? window : this);
