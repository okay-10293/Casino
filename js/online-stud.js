/* 7포커(세븐 카드 스터드) 엔진. 온라인 방(방장 브라우저)과 혼자 하기(봇)가 같이 쓴다.
   네트워크와 UI를 모르고 콜백만 호출한다. 카드는 {r: 2..14, s: 0..3}(0♠ 1♥ 2♦ 3♣), 최대 6명.

   규칙
   - 판이 시작되면 모두 앤티(기본 판돈)를 내고 3장을 받는다: 비공개 2장 + 공개 1장.
   - 이어서 공개 1장씩 3번(4·5·6번째), 마지막 7번째는 비공개. 카드를 받을 때마다 베팅해서 베팅은 5번이다.
   - 매 라운드 "공개된 카드가 제일 센 사람(보스)"부터 시계 방향으로 베팅한다. 보스가 같으면 ♠ > ◆ > ♥ > ♣.
   - 팟 리밋: 한 번에 걸 수 있는 최대는 (지금 팟 + 맞추는 금액)까지. 최소는 삥(처음)/따당(앞 베팅만큼 더).
   - 마지막에 7장 중 가장 센 5장(홀덤과 같은 족보)으로 겨룬다. 사이드팟 지원.
   opt.manual: true면 판이 끝난 뒤 next()를 불러야 다음 판이 시작된다(혼자 하기용). */
(function (root) {
  'use strict';
  var Poker = (typeof require !== 'undefined' && typeof module !== 'undefined') ? require('./poker-eval.js') : root.Poker;

  var SUIT_POWER = [4, 2, 3, 1];   // s(0♠ 1♥ 2♦ 3♣) → 한국식 세기 ♠ > ◆ > ♥ > ♣
  var STREET_NAMES = ['', '', '', '3번째 카드', '4번째 카드', '5번째 카드', '6번째 카드', '마지막 7번째 카드'];

  // 공개된 카드 1~4장의 세기. [종류, 숫자들(센 그룹 순), 가장 센 그룹 중 최고 무늬]. 사전식 비교(Poker.cmp)
  function upScore(cards) {
    var counts = {};
    cards.forEach(function (c) { counts[c.r] = (counts[c.r] || 0) + 1; });
    var groups = Object.keys(counts).map(function (k) { return [+k, counts[k]]; })
      .sort(function (a, b) { return b[1] - a[1] || b[0] - a[0]; });
    if (!groups.length) return [0];
    var cat = groups[0][1] >= 4 ? 7 : groups[0][1] === 3 ? 3 : (groups[0][1] === 2 && groups[1] && groups[1][1] === 2) ? 2 : groups[0][1] === 2 ? 1 : 0;
    var suit = 0;
    cards.forEach(function (c) { if (c.r === groups[0][0]) suit = Math.max(suit, SUIT_POWER[c.s]); });
    return [cat].concat(groups.map(function (g) { return g[0]; }), [suit]);
  }

  function createEngine(opt) {
    var ANTE = opt.ante == null ? 1000 : opt.ante, MINBET = opt.minBet || 2000, MAX = opt.maxSeats || 6;
    var sleep = opt.sleep || function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
    var turnMs = opt.turnMs || 30000;
    var betweenMs = opt.betweenMs == null ? 6000 : opt.betweenMs, manual = !!opt.manual;
    var shuffled = opt.shuffled;

    var seats = [], hand = [], deck = [], street = 0, phase = 'waiting', toAct = null, deadline = 0, boss = null;
    var currentBet = 0, minRaise = MINBET;
    var msg = '플레이어를 기다리는 중 (2명 이상 필요)', logs = [], handNo = 0;
    var finishAct = null, running = false, stopped = false, nextWaiter = null;

    function pot() { return seats.reduce(function (s, p) { return s + p.total; }, 0); }
    function canAct(p) { return !p.folded && !p.allin; }
    // 화면 가운데 큰 글씨로 띄울 마지막 행동 (actSeq가 바뀔 때마다 새 행동)
    var actSeq = 0, lastAct = null;
    function announce(p, kind, word, amount) { actSeq++; lastAct = { name: p.name, kind: kind, word: word, amount: amount || 0 }; }
    function say(t) { logs.push(t); if (logs.length > 8) logs.shift(); }
    function find(id) { for (var i = 0; i < seats.length; i++) if (seats[i].id === id) return seats[i]; return null; }
    // 이 사람이 이번에 걸 수 있는 가장 큰 "총 베팅액" (팟 리밋, 칩이 모자라면 올인까지)
    function capTo(p) { return Math.min(p.bet + p.stack, currentBet + pot() + (currentBet - p.bet)); }

    function snapshot() {
      return {
        game: 'stud', phase: phase, handNo: handNo, street: street, streetName: STREET_NAMES[street] || '',
        pot: pot(), currentBet: currentBet, minRaise: minRaise, toAct: toAct, deadline: deadline,
        boss: boss ? boss.id : null, ante: ANTE, minBet: MINBET, msg: msg, logs: logs.slice(), actSeq: actSeq, lastAct: lastAct,
        seats: seats.map(function (s) {
          return {
            id: s.id, name: s.name, stack: s.stack, bet: s.bet, folded: s.folded, allin: s.allin,
            inHand: s.inHand, left: s.left, up: s.up.slice(), downCount: s.down.length,
            down: s.show ? s.down.slice() : null, result: s.result
          };
        })
      };
    }
    function emit() { if (opt.onState) opt.onState(snapshot()); }
    function sendPrivate(p) { if (opt.onPrivate) opt.onPrivate(p.id, p.down.slice(), handNo); }
    // 본인에게만 보여줄 비공개 카드 (재전송 요청/봇 판단용)
    function privateFor(id) {
      var s = find(id);
      return s && s.inHand && s.down.length ? { cards: s.down.slice(), no: handNo } : null;
    }

    /* ---------- 참가/퇴장 ---------- */
    function addPlayer(id, name, stack) {
      var s = find(id);
      if (s) { s.left = false; s.name = name; emit(); kick(); return { ok: true, stack: s.stack, rejoin: true }; }
      if (seats.filter(function (x) { return !x.left; }).length >= MAX) return { ok: false, reason: '자리가 꽉 찼어요' };
      if (!(stack > 0)) return { ok: false, reason: '바이인이 필요해요' };
      seats.push({ id: id, name: name, stack: Math.floor(stack), down: [], up: [], bet: 0, total: 0, folded: true, allin: false, left: false, show: false, result: '', inHand: false });
      say(name + ' 입장'); emit(); kick();
      return { ok: true, stack: Math.floor(stack) };
    }
    function removePlayer(id) {
      var s = find(id); if (!s || s.left) return;
      s.left = true; say(s.name + ' 퇴장');
      if (phase === 'hand' && s.inHand) {
        s.folded = true;                                   // 나간 사람은 즉시 다이 (칩은 팟에 남는다)
        if (toAct === id && finishAct) finishAct({ type: 'fold' });
      } else { seats = seats.filter(function (x) { return x !== s; }); }
      emit();
    }
    function rebuy(id, amount) {
      var s = find(id);
      if (!s || s.left || s.stack > 0 || !(amount > 0) || (phase === 'hand' && s.inHand)) return { ok: false, reason: '지금은 추가 바이인이 안 돼요' };
      s.stack = Math.floor(amount); say(s.name + ' 리바이'); emit(); kick();
      return { ok: true, stack: s.stack };
    }
    // 혼자 하기: 칩이 얼마 안 남은 봇을 판 사이에 다시 채운다
    function refill(id, amount) {
      var s = find(id);
      if (!s || s.left || phase === 'hand' || !(amount > s.stack)) return false;
      s.stack = Math.floor(amount); emit(); kick(); return true;
    }

    /* ---------- 행동 ---------- */
    function action(id, a) {
      if (toAct !== id || !finishAct) return false;
      var p = find(id); if (!p || !a) return false;
      if (a.type === 'fold') { finishAct({ type: 'fold' }); return true; }
      if (a.type === 'raise') {
        var to = Math.floor(Number(a.to)), maxTo = capTo(p);
        if (!isFinite(to) || maxTo <= currentBet) { finishAct({ type: 'call' }); return true; }
        var minTo = Math.min(currentBet + minRaise, maxTo);
        finishAct({ type: 'raise', to: Math.max(minTo, Math.min(maxTo, to)) }); return true;
      }
      finishAct({ type: 'call' }); return true;
    }
    function getAction(p) {
      return new Promise(function (resolve) {
        var done = false, timer;
        function fin(x) {
          if (done) return; done = true; clearTimeout(timer);
          finishAct = null; toAct = null; resolve(x);
        }
        toAct = p.id; deadline = Date.now() + turnMs; finishAct = fin;
        timer = setTimeout(function () { fin(currentBet - p.bet > 0 ? { type: 'fold' } : { type: 'call' }); }, turnMs);
        if (p.left || stopped) fin({ type: 'fold' }); else emit();
      });
    }

    function post(p, amt) {
      var a = Math.max(0, Math.min(amt, p.stack));
      p.stack -= a; p.bet += a; p.total += a;
      if (p.stack === 0) p.allin = true;
      return a;
    }

    async function betRound(start) {
      var n = hand.length, i = start;
      var pending = new Set(hand.filter(canAct));
      while (!stopped) {
        var alive = hand.filter(function (p) { return !p.folded; });
        if (alive.length <= 1) return;
        var actable = hand.filter(canAct);
        if (actable.length === 0) return;
        if (actable.length === 1 && actable[0].bet >= currentBet) return;
        if (pending.size === 0) return;
        var p = null;
        for (var k = 0; k < n; k++) {
          var c = hand[(i + k) % n];
          if (pending.has(c)) { p = c; i = (i + k) % n; break; }
        }
        if (!p) return;
        pending.delete(p);
        var a = await getAction(p);
        var prev = currentBet;
        if (a.type === 'fold') { p.folded = true; say(p.name + ' 다이'); announce(p, 'fold', '다이'); }
        else if (a.type === 'call') {
          var paid = post(p, currentBet - p.bet);
          say(p.name + (paid === 0 ? ' 체크' : ' 콜 ' + paid + (p.allin ? ' (올인)' : '')));
          if (paid === 0) announce(p, 'check', '체크'); else announce(p, p.allin ? 'allin' : 'call', p.allin ? '올인' : '콜', paid);
        } else {
          post(p, Math.min(a.to, p.bet + p.stack) - p.bet);
          if (p.bet > prev) {
            minRaise = Math.max(minRaise, p.bet - prev); currentBet = p.bet;
            pending = new Set(hand.filter(function (x) { return canAct(x) && x !== p; }));
            say(p.name + (prev === 0 ? (p.bet <= MINBET ? ' 삥 ' : ' 베팅 ') : ' 레이즈 ') + p.bet + (p.allin ? ' (올인)' : ''));   // 삥은 최소 베팅일 때만
            announce(p, p.allin ? 'allin' : 'raise', p.allin ? '올인' : (prev === 0 ? (p.bet <= MINBET ? '삥' : '베팅') : '레이즈'), p.bet);
          } else { say(p.name + ' 콜 (올인)'); announce(p, 'allin', '올인', p.bet); }
        }
        emit();
        i = (i + 1) % n;
      }
    }

    // 공개 카드가 제일 센 사람(다이 안 한 사람 중). 이 사람부터 베팅한다.
    function bossOf() {
      var top = null, topScore = null;
      hand.forEach(function (p) {
        if (p.folded) return;
        var sc = upScore(p.up);
        if (!top || Poker.cmp(sc, topScore) > 0) { top = p; topScore = sc; }
      });
      return top;
    }

    function buildPots() {
      var levels = Array.from(new Set(hand.map(function (p) { return p.total; }).filter(function (t) { return t > 0; })))
        .sort(function (a, b) { return a - b; });
      var prev = 0, pots = [], carry = 0;
      levels.forEach(function (lv) {
        var amt = carry;
        hand.forEach(function (p) { amt += Math.max(0, Math.min(p.total, lv) - prev); });
        var elig = hand.filter(function (p) { return !p.folded && p.total >= lv; });
        if (!elig.length) carry = amt; else { pots.push({ amt: amt, elig: elig }); carry = 0; }
        prev = lv;
      });
      if (carry > 0 && pots.length) pots[pots.length - 1].amt += carry;
      return pots;
    }

    function settle() {
      var alive = hand.filter(function (p) { return !p.folded; });
      var won = new Map(), total = pot(), text;
      if (alive.length === 1) {
        alive[0].stack += total; won.set(alive[0], total);
        text = alive[0].name + ' 승리 (전원 다이) +' + total;
      } else {
        alive.forEach(function (p) { p.show = true; p.score = Poker.best(p.down.concat(p.up)); });
        buildPots().forEach(function (pt) {
          var top = pt.elig.reduce(function (b, p) { return !b || Poker.cmp(p.score, b) > 0 ? p.score : b; }, null);
          var ws = pt.elig.filter(function (p) { return Poker.cmp(p.score, top) === 0; });
          var share = Math.floor(pt.amt / ws.length), rem = pt.amt - share * ws.length;
          ws.forEach(function (p, i) {
            var g = share + (i === 0 ? rem : 0);
            p.stack += g; won.set(p, (won.get(p) || 0) + g);
          });
        });
        var parts = [];
        won.forEach(function (v, p) { parts.push(p.name + ' ' + Poker.name(p.score) + ' +' + v); });
        text = parts.join(' / ');
      }
      won.forEach(function (v, p) { p.result = '+' + v; });
      hand.forEach(function (p) { p.bet = 0; p.total = 0; });
      msg = text; say(text);
    }

    async function playHand(elig) {
      handNo++; deck = shuffled(); hand = elig; phase = 'hand'; boss = null;
      seats.forEach(function (s) {
        var inH = elig.indexOf(s) >= 0;
        s.down = []; s.up = []; s.bet = 0; s.total = 0; s.folded = !inH; s.allin = false; s.show = false; s.result = ''; s.inHand = inH;
      });
      // 앤티: bet이 아니라 팟(total)에만 들어간다
      hand.forEach(function (p) {
        var a = Math.min(ANTE, p.stack); p.stack -= a; p.total += a;
        if (p.stack === 0) p.allin = true;
      });
      hand.forEach(function (p) { p.down.push(deck.pop(), deck.pop()); p.up.push(deck.pop()); sendPrivate(p); });
      street = 3; currentBet = 0; minRaise = MINBET;
      boss = bossOf();
      msg = '새 판 #' + handNo + ' · ' + STREET_NAMES[street];
      say('모두 기본 판돈 ' + ANTE + ' · 보스 ' + boss.name);
      emit();
      await sleep(opt.dealMs == null ? 700 : opt.dealMs);
      for (;;) {
        hand.forEach(function (p) { p.bet = 0; });
        currentBet = 0; minRaise = MINBET; boss = bossOf();
        if (boss && hand.filter(function (p) { return !p.folded; }).length > 1) { msg = STREET_NAMES[street] + ' · 보스 ' + boss.name; emit(); await betRound(hand.indexOf(boss)); }
        if (stopped || street >= 7 || hand.filter(function (p) { return !p.folded; }).length <= 1) break;
        street++;
        hand.forEach(function (p) {
          if (p.folded) return;
          if (street === 7) { p.down.push(deck.pop()); sendPrivate(p); } else p.up.push(deck.pop());
        });
        boss = bossOf(); msg = STREET_NAMES[street] + ' · 보스 ' + (boss ? boss.name : ''); emit();
        await sleep(opt.streetMs == null ? 800 : opt.streetMs);
      }
      if (!stopped) settle();
      phase = 'between'; toAct = null; emit();
    }

    var started = false;
    async function loop() {
      if (running) return; running = true;
      try {
        // opt.startMs: 첫 판을 시작하기 전에 잠깐 기다려, 거의 동시에 들어오는 사람도 첫 판에 같이 앉힌다 (기본 0 = 바로 시작)
        if (!started && opt.startMs) { started = true; await sleep(opt.startMs); }
        started = true;
        while (!stopped) {
          seats = seats.filter(function (s) { return !s.left; });
          var elig = seats.filter(function (s) { return s.stack > 0; });
          if (elig.length < 2) {
            phase = 'waiting'; hand = []; toAct = null; street = 0; boss = null;
            seats.forEach(function (s) { s.show = false; s.down = []; s.up = []; s.bet = 0; s.total = 0; s.inHand = false; });
            msg = '플레이어를 기다리는 중 (2명 이상 필요)'; emit(); return;
          }
          await playHand(elig);
          if (stopped) break;
          if (manual) await new Promise(function (res) { nextWaiter = res; });
          else await sleep(betweenMs);
          nextWaiter = null;
        }
      } finally { running = false; }
    }
    function kick() { if (!running && !stopped) loop(); }

    return {
      addPlayer: addPlayer, removePlayer: removePlayer, rebuy: rebuy, refill: refill, action: action,
      snapshot: snapshot, privateFor: privateFor, kick: kick,
      next: function () { if (nextWaiter) { var r = nextWaiter; nextWaiter = null; r(); } },
      stop: function () { stopped = true; if (finishAct) finishAct({ type: 'fold' }); if (nextWaiter) { var r = nextWaiter; nextWaiter = null; r(); } },
      _seats: function () { return seats; }
    };
  }

  var api = { createEngine: createEngine, upScore: upScore, SUIT_POWER: SUIT_POWER, STREET_NAMES: STREET_NAMES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OnlineStud = api;
})(typeof window !== 'undefined' ? window : this);
