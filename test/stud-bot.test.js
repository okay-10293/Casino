// node test/stud-bot.test.js — 7포커 봇: 패 세기 순서, 봇끼리 200판(칩 보존, 너무 안 붙거나 항상 끝까지 가지 않는지)
const assert = require('assert');
const { createEngine } = require('../js/online-stud.js');
const Bot = require('../js/stud-bot.js');
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
const K = (r, s) => ({ r, s });
const snapOf = (ups) => ({ boss: null, pot: 6000, currentBet: 0, minRaise: 2000, seats: ups.map((u, i) => ({ id: 's' + i, folded: false, inHand: true, bet: 0, stack: 100000, up: u })) });
const str = (down, up, others = []) => Bot.strength(down.concat(up), snapOf([up].concat(others)), 's0');

// 3번째 카드: 페어 > 같은 무늬 3장 > 하이카드, 높은 페어 > 낮은 페어
const pairA = str([K(14, 0), K(14, 1)], [K(5, 2)]), pair3 = str([K(3, 0), K(3, 1)], [K(9, 2)]);
const suited = str([K(9, 0), K(5, 0)], [K(12, 0)]), junk = str([K(9, 0), K(5, 1)], [K(12, 2)]), highA = str([K(14, 0), K(5, 1)], [K(13, 2)]);
check('A 페어 > 3 페어', pairA > pair3);
check('페어 > 같은 무늬 3장 > 잡패', pair3 > suited && suited > junk);
check('A·K 하이가 잡패보다는 강함', highA > junk);
check('트리플 > 투페어 > 페어 (4장)', str([K(7, 0), K(7, 1)], [K(7, 2), K(2, 3)]) > str([K(7, 0), K(2, 1)], [K(7, 2), K(2, 3)]) && str([K(7, 0), K(2, 1)], [K(7, 2), K(2, 3)]) > str([K(7, 0), K(9, 1)], [K(7, 2), K(2, 3)]));
// 5장째: 플러시 드로우가 있으면 같은 패라도 더 높게 평가
const noDraw = str([K(9, 0), K(4, 1)], [K(12, 2), K(2, 3), K(7, 1)]), fd = str([K(9, 0), K(4, 0)], [K(12, 0), K(2, 0), K(7, 1)]);
check('5장째 4장 같은 무늬(플러시 드로우)는 보너스', fd > noDraw);
check('완성된 플러시(7장) > 페어', str([K(9, 0), K(4, 0), K(2, 0)], [K(12, 0), K(8, 0), K(7, 1), K(3, 2)]) > str([K(9, 0), K(4, 1), K(2, 2)], [K(9, 1), K(8, 3), K(7, 1), K(3, 2)]));
check('상대가 공개 페어를 들고 있으면 약한 패는 조금 더 조심', str([K(9, 0), K(5, 1)], [K(12, 2)], [[K(14, 0), K(14, 1)]]) < junk);
check('강한 패는 상대 페어에 위축되지 않음', str([K(14, 0), K(14, 1)], [K(14, 2), K(3, 3)], [[K(9, 0), K(9, 1)]]) === str([K(14, 0), K(14, 1)], [K(14, 2), K(3, 3)]));

// 결정: 항상 올바른 형식, 아무도 안 걸었을 땐 폴드하지 않음(체크는 공짜)
let bad = 0, folds = 0, N = 4000;
for (let i = 0; i < N; i++) {
  const d = Bot.decide(snapOf([[K(2 + (i % 13), i % 4)], [K(14, 0)]]), 's0', [K(3, 1), K(8, 2)]);
  if (!['fold', 'call', 'raise'].includes(d.type) || (d.type === 'raise' && !(d.to > 0))) bad++;
  if (d.type === 'fold') folds++;
}
check('체크가 공짜일 땐 절대 폴드하지 않고 형식이 항상 올바름', bad === 0 && folds === 0);
const facing = { pot: 8000, currentBet: 6000, minRaise: 4000, seats: [{ id: 's0', folded: false, inHand: true, bet: 0, stack: 100000, up: [K(2, 3)] }, { id: 's1', folded: false, inHand: true, bet: 6000, stack: 50000, up: [K(14, 0)] }] };
let f = 0, rr = 0; for (let i = 0; i < 2000; i++) { if (Bot.decide(facing, 's0', [K(4, 1), K(9, 2)]).type === 'fold') f++; if (Bot.decide(facing, 's0', [K(2, 0), K(2, 1)]).type === 'raise') rr++; }
check('큰 베팅 앞에서 잡패는 대부분 폴드 (' + (f / 20).toFixed(0) + '%)', f / 2000 > 0.6);

/* ---------- 봇 4명이 200판 ---------- */
function shuffled() { const d = []; for (let s = 0; s < 4; s++) for (let r = 2; r <= 14; r++) d.push({ r, s }); for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return d; }
(async () => {
  let snap = null, hands = 0, showdowns = 0, folded = 0, seen5 = 0, actions = 0, rejected = 0, raises = 0, calls = 0;
  const eng = createEngine({ shuffled, turnMs: 5000, betweenMs: 0, dealMs: 0, streetMs: 0, startMs: 1, sleep: () => Promise.resolve(), manual: false,
    onState: s => {
      snap = s;
      if (s.phase === 'between') { hands++; const shown = s.seats.filter(x => x.down).length; if (shown > 1) showdowns++; if (s.street >= 5) seen5++; }
    } });
  for (let i = 0; i < 4; i++) eng.addPlayer('b' + i, 'B' + i, 200000);
  let expected = 800000, guard = 0, lastHands = 0;
  while (hands < 200 && guard++ < 400000) {
    await new Promise(r => setImmediate(r));
    if (!snap) continue;
    if (snap.phase === 'between' || snap.phase === 'waiting') eng._seats().forEach(p => { const before = p.stack; if (before < 20000 && p.total === 0 && eng.refill(p.id, 200000)) expected += 200000 - before; });
    if (snap.toAct) {
      const id = snap.toAct, pv = eng.privateFor(id);
      const d = Bot.decide(snap, id, pv ? pv.cards : []);
      if (d.type === 'raise') raises++; else if (d.type === 'call') calls++;
      if (!eng.action(id, d)) rejected++; actions++;
    }
    const total = eng._seats().reduce((a, s) => a + s.stack + s.total, 0);
    if (total !== expected) { console.log('칩 불일치', total, expected); fails++; break; }
  }
  eng.stop();
  const sd = showdowns / hands;
  console.log(`   봇 4명 ${hands}판: 행동 ${actions}회 (콜/체크 ${calls}, 레이즈 ${raises}), 쇼다운 ${(sd * 100).toFixed(0)}%, 5번째 카드 이상까지 간 판 ${(seen5 / hands * 100).toFixed(0)}%`);
  console.log('   판 수', hands, '거절된 행동', rejected, '마지막 상태', snap && snap.phase);
  check('봇끼리 200판: 칩 보존, 엔진이 거절한 행동 없음', hands >= 200 && rejected === 0);
  check('쇼다운까지 가는 판이 15%~85% (너무 안 붙거나 항상 끝까지 가지 않음)', sd >= 0.15 && sd <= 0.85);
  check('레이즈도 하고 콜도 함', raises > 50 && calls > 200);
  console.log(fails ? 'stud-bot FAIL' : 'stud-bot OK');
  process.exit(fails ? 1 : 0);
})();
