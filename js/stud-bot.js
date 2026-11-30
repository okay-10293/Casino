/* 7포커 봇의 판단. 내 카드(비공개 + 공개)와 상대들의 공개 카드, 팟/베팅 상황을 보고 행동 하나를 고른다.
   decide(snap, myId, myDown, random) → { type: 'fold' | 'call' | 'raise', to? } (raise의 to는 엔진이 알아서 범위에 맞춰 잘라준다) */
(function (root) {
  'use strict';
  var req = typeof require !== 'undefined' && typeof module !== 'undefined';
  var P = req ? require('./poker-eval.js') : root.Poker;
  var S = req ? require('./online-stud.js') : root.OnlineStud;

  // 5장 이상 만들어진 패의 기본 세기 (하이카드 ~ 스트레이트 플러시)
  var MADE = [0.2, 0.5, 0.68, 0.8, 0.86, 0.9, 0.95, 0.98, 1];

  function groups(cards) {
    var c = {};
    cards.forEach(function (x) { c[x.r] = (c[x.r] || 0) + 1; });
    return Object.keys(c).map(function (k) { return [+k, c[k]]; }).sort(function (a, b) { return b[1] - a[1] || b[0] - a[0]; });
  }
  function maxSuit(cards) {
    var c = [0, 0, 0, 0];
    cards.forEach(function (x) { c[x.s]++; });
    return Math.max.apply(null, c);
  }
  // 연속 4장(스트레이트 드로우)인지: 서로 다른 숫자 중 4장이 폭 4 안에 있는가 (A는 1로도 본다)
  function straightDraw(cards) {
    var set = {};
    cards.forEach(function (x) { set[x.r] = 1; if (x.r === 14) set[1] = 1; });
    for (var lo = 1; lo <= 10; lo++) {
      var n = 0;
      for (var r = lo; r < lo + 5; r++) if (set[r]) n++;
      if (n >= 4) return true;
    }
    return false;
  }

  // 내 패의 세기 0~1
  function strength(cards, snap, myId) {
    var n = cards.length, g = groups(cards), s;
    var hi = Math.max.apply(null, cards.map(function (c) { return c.r; }));
    if (n >= 5) {
      var sc = P.best(cards);
      s = MADE[sc[0]] + (sc[0] <= 1 ? (sc[1] - 2) / 12 * 0.12 : 0);
      if (n < 7 && sc[0] < 4) {                                   // 아직 카드가 더 온다: 드로우 보너스
        if (maxSuit(cards) >= 4) s += n === 5 ? 0.14 : 0.08;
        else if (straightDraw(cards)) s += n === 5 ? 0.07 : 0.04;
      }
    } else {                                                      // 3~4장: 아직 족보가 안 만들어졌다
      if (g[0][1] >= 4) s = 0.97;
      else if (g[0][1] === 3) s = 0.86;
      else if (g[0][1] === 2 && g[1] && g[1][1] === 2) s = 0.72;
      else if (g[0][1] === 2) s = 0.46 + (g[0][0] - 2) / 12 * 0.2;
      else s = 0.1 + (hi - 2) / 12 * 0.16;
      if (g[0][1] === 1) {
        var ms = maxSuit(cards);
        if (ms >= 3) s += n === 3 ? 0.1 : 0.14;                   // 같은 무늬가 모이는 중
        if (straightDraw(cards)) s += 0.05;
      }
    }
    // 상대의 공개 카드가 무서우면 조금 조심한다 (페어 이상이 보이는 상대 수)
    var scary = 0;
    snap.seats.forEach(function (o) {
      if (o.id === myId || o.folded || !o.inHand || !o.up.length) return;
      if (S.upScore(o.up)[0] >= 1) scary++;
    });
    if (s < 0.75) s -= Math.min(0.1, scary * 0.04);
    return Math.max(0, Math.min(1, s));
  }

  function decide(snap, myId, myDown, random) {
    random = random || Math.random;
    var me = snap.seats.filter(function (x) { return x.id === myId; })[0];
    var cards = (myDown || []).concat(me ? me.up : []);
    var str = strength(cards, snap, myId), r = random();
    var toCall = snap.currentBet - (me ? me.bet : 0), pot = snap.pot;
    var raiseTo = function (frac) {
      var to = snap.currentBet + Math.max(snap.minRaise, Math.round((pot + toCall) * frac / 1000) * 1000);
      return { type: 'raise', to: to };
    };
    if (toCall <= 0) {                                            // 아무도 안 걸었다: 강하면 걸고 아니면 체크
      var isBoss = snap.boss === myId;                            // 보스는 삥으로 여는 게 보통이라 조금 더 적극적
      if (str > 0.66 && r < 0.8) return raiseTo(0.4 + random() * 0.5);
      if (str > 0.46 && r < (isBoss ? 0.6 : 0.4)) return raiseTo(0.3 + random() * 0.2);
      if (r < (isBoss ? 0.28 : 0.08)) return raiseTo(0.25);      // 약해도 가끔 건다 (블러프/삥)
      return { type: 'call' };
    }
    var odds = toCall / (pot + toCall);
    if (me && toCall >= me.stack && str < 0.8 && r < 0.6) return { type: 'fold' };
    if (str < odds * 0.9 + 0.1 && r < 0.88) return { type: 'fold' };
    if (str > 0.8 && r < 0.6) return raiseTo(0.5 + random() * 0.5);
    if (str > 0.6 && r < 0.28) return raiseTo(0.5);
    return { type: 'call' };
  }

  var api = { decide: decide, strength: strength };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StudBot = api;
})(typeof window !== 'undefined' ? window : this);
