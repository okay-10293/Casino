// node test/online-blackjack.test.js — 온라인 블랙잭 대결 엔진(딜러 없음): 정해진 덱으로 정산 규칙을 확인하고, 무작위로 많이 돌려 칩이 새거나 사라지지 않는지 본다.
const assert = require('assert');
const { createEngine } = require('../js/online-blackjack.js');

const R = { A: 14, K: 13, Q: 12, J: 11 };
const card = (x, s = 0) => ({ r: R[x] || Number(x), s });
// 앞에서부터 뽑히는 순서로 적는다 (엔진은 pop()으로 뽑으므로 맨 뒤에 뒤집어 둔다). 그 아래는 채움 카드(2).
// 첫 판 딜 순서: 플레이어 순서대로 두 장씩 (a a b b c c ...). 그다음 히트/더블로 뽑는 카드가 이어진다.
const stacked = (...cs) => () => Array.from({ length: 40 }, () => card(2, 1)).concat(cs.map(c => card(c)).reverse());
const MIN = 10000;

function make(shuffled, opt = {}) {
  let snap = null; const waiters = [], priv = {};
  const eng = createEngine(Object.assign({
    shuffled, minBet: MIN, turnMs: 5000, betMs: 5000, betweenMs: 1e9, dealMs: 0,
    sleep: ms => (ms > 1e6 ? new Promise(() => {}) : Promise.resolve()),
    onPrivate: (id, cards, no) => { priv[id] = { cards, no }; },
    onState: s => { snap = s; waiters.slice().forEach(w => w(s)); }
  }, opt));
  const until = (pred, ms = 3000) => new Promise((res, rej) => {
    if (snap && pred(snap)) return res(snap);
    const t = setTimeout(() => rej(new Error('시간 초과: ' + JSON.stringify(snap && { phase: snap.phase, toAct: snap.toAct, msg: snap.msg }))), ms);
    const w = s => { if (pred(s)) { clearTimeout(t); waiters.splice(waiters.indexOf(w), 1); res(s); } };
    waiters.push(w);
  });
  return { eng, until, priv, get snap() { return snap; } };
}

// 한 판: 모두 베팅 → 차례대로 정해둔 행동 → 정산까지. 시작 순서는 1판이라 입장 순서 그대로.
async function round(deck, players, bets, moves, opt) {
  const g = make(deck, opt);
  players.forEach(([id, stack]) => assert(g.eng.addPlayer(id, id, stack).ok));
  await g.until(s => s.phase === 'betting');
  players.forEach(([id], i) => assert(g.eng.action(id, { type: 'bet', amount: bets[i] })));
  const idx = {};
  for (;;) {
    const s = await g.until(x => x.phase === 'between' || (x.phase === 'playing' && x.toAct));
    if (s.phase !== 'playing') break;
    const id = s.toAct; idx[id] = idx[id] || 0;
    const m = (moves[id] || [])[idx[id]++] || 'stand';
    const n0 = s.seats.find(q => q.id === id).n;
    assert(g.eng.action(id, { type: m }));
    await g.until(x => x.toAct !== id || x.seats.find(q => q.id === id).n !== n0 || x.phase !== 'playing');
  }
  const s = await g.until(x => x.phase === 'between');
  g.eng.stop();
  return Object.assign(s, { _g: g });
}
const stackOf = (s, id) => s.seats.find(x => x.id === id).stack;
const resultOf = (s, id) => s.seats.find(x => x.id === id).result;
const total = s => s.seats.reduce((t, x) => t + x.stack, 0);

(async () => {
  // 가장 높은 합이 판돈을 가져간다: a=19(10,9), b=18(10,8) → a +10000
  let s = await round(stacked(10, 9, 10, 8), [['a', 100000], ['b', 100000]], [MIN, MIN], {});
  assert.strictEqual(stackOf(s, 'a'), 110000); assert.strictEqual(stackOf(s, 'b'), 90000);
  assert.match(resultOf(s, 'a'), /승리 \+10000/); assert.match(resultOf(s, 'b'), /패배 -10000/); console.log('높은 합이 판돈을 가져감 OK');

  // 딜러가 없다: 스냅샷에 dealer가 없고, 칩 합계는 그대로
  assert.strictEqual(s.dealer, undefined); assert.strictEqual(total(s), 200000); console.log('딜러 없음 + 칩 합계 보존 OK');

  // 동점이면 판돈을 나눈다: 둘 다 18 → 돌려받음
  s = await round(stacked(10, 8, 9, 9), [['a', 100000], ['b', 100000]], [MIN, MIN], {});
  assert.strictEqual(stackOf(s, 'a'), 100000); assert.strictEqual(stackOf(s, 'b'), 100000); assert.match(resultOf(s, 'a'), /무승부/); console.log('동점은 나눠 가짐 OK');

  // 3명 동점 + 나머지: 홀수 칩은 첫 사람에게 (a,b,c 모두 20 → 3명 베팅 합 30000 → 각 10000)
  s = await round(stacked(10, 'K', 'Q', 'J', 10, 'Q'), [['a', 100000], ['b', 100000], ['c', 100000]], [MIN, MIN, MIN], {});
  assert.deepStrictEqual([stackOf(s, 'a'), stackOf(s, 'b'), stackOf(s, 'c')], [100000, 100000, 100000]); console.log('3명 동점 OK');

  // 블랙잭은 일반 21보다 세다: a = A+K(블랙잭), b = 7+7 → 히트해서 7 = 21
  s = await round(stacked('A', 'K', 7, 7, 7), [['a', 100000], ['b', 100000]], [MIN, MIN], { b: ['hit'] });
  assert.strictEqual(stackOf(s, 'a'), 110000); assert.match(resultOf(s, 'a'), /블랙잭 승리/); assert.strictEqual(stackOf(s, 'b'), 90000); console.log('블랙잭 > 일반 21 OK');

  // 두 명 다 블랙잭이면 나눠 가짐
  s = await round(stacked('A', 'K', 'A', 'Q'), [['a', 100000], ['b', 100000]], [MIN, MIN], {});
  assert.strictEqual(stackOf(s, 'a'), 100000); assert.strictEqual(stackOf(s, 'b'), 100000); console.log('블랙잭끼리 무승부 OK');

  // 21을 넘으면 진다 (16에서 히트 → K). 상대는 12 멈춤이어도 이김
  s = await round(stacked(10, 6, 10, 2, 'K'), [['a', 100000], ['b', 100000]], [MIN, MIN], { a: ['hit'] });
  assert.strictEqual(s.seats[0].state, 'bust'); assert.strictEqual(stackOf(s, 'a'), 90000); assert.strictEqual(stackOf(s, 'b'), 110000); assert.match(resultOf(s, 'a'), /21 넘음 -10000/); console.log('버스트 패배 OK');

  // 모두 21을 넘으면 베팅금을 돌려받는다
  s = await round(stacked(10, 6, 10, 6, 'K', 'K'), [['a', 100000], ['b', 100000]], [MIN, MIN], { a: ['hit'], b: ['hit'] });
  assert.strictEqual(stackOf(s, 'a'), 100000); assert.strictEqual(stackOf(s, 'b'), 100000); assert.match(resultOf(s, 'a'), /무승부/); console.log('모두 버스트면 돌려받음 OK');

  // 더블: a 11(5,6) → 2배 → 10 = 21. b 20. a 베팅 20000 → 이기면 +10000만 (b의 베팅이 10000이므로 그 이상은 못 따고, 내 더블 베팅 초과분은 돌려받음)
  s = await round(stacked(5, 6, 10, 'K', 10), [['a', 100000], ['b', 100000]], [MIN, MIN], { a: ['double'] });
  assert.strictEqual(stackOf(s, 'a'), 110000, '더블 + 상대 베팅 한도'); assert.strictEqual(stackOf(s, 'b'), 90000); console.log('더블/베팅 한도(사이드 팟) OK');

  // 베팅이 다르면: a 30000으로 19, b 10000으로 18, c 20000으로 20 → c가 20000 레벨까지 이김
  //   레벨1(10000×3=30000): c 승 / 레벨2(10000×2 = a,c 20000): c 승 / 레벨3(a만 10000): a 돌려받음
  s = await round(stacked(10, 9, 10, 8, 10, 'K'), [['a', 100000], ['b', 100000], ['c', 100000]], [3 * MIN, MIN, 2 * MIN], {});
  assert.strictEqual(stackOf(s, 'c'), 100000 - 20000 + 50000, 'c가 레벨1+2 판돈'); assert.strictEqual(stackOf(s, 'b'), 90000);
  assert.strictEqual(stackOf(s, 'a'), 100000 - 30000 + 10000 /*돌려받은 초과분*/, 'a는 초과 베팅을 돌려받고 나머지 20000을 잃음'); assert.strictEqual(total(s), 300000); console.log('베팅이 다를 때 사이드 팟 OK');

  // 카드 비공개: 진행 중에는 남의 카드는 첫 장만 보이고 나머지는 null, 내 카드는 onPrivate로만 온다. 정산 후 모두 공개
  { const g = make(stacked(10, 9, 10, 8));
    g.eng.addPlayer('a', 'a', 100000); g.eng.addPlayer('b', 'b', 100000);
    await g.until(x => x.phase === 'betting'); g.eng.action('a', { type: 'bet', amount: MIN }); g.eng.action('b', { type: 'bet', amount: MIN });
    const mid = await g.until(x => x.phase === 'playing' && x.toAct === 'a');
    mid.seats.forEach(p => { assert.strictEqual(p.cards.length, 2); assert(p.cards[0] && p.cards[0].r, '첫 장은 공개'); assert.strictEqual(p.cards[1], null, '둘째 장은 비공개'); assert.strictEqual(p.total, 0, '합계도 비공개'); });
    assert.strictEqual(mid.reveal, false);
    assert.deepStrictEqual(g.priv.a.cards.map(c => c.r), [10, 9], '내 카드는 나에게만'); assert.deepStrictEqual(g.priv.b.cards.map(c => c.r), [10, 8]); assert.strictEqual(g.priv.a.no, mid.round);
    g.eng.action('a', { type: 'hit' }); await g.until(x => x.seats[0].n === 3); assert.strictEqual(g.priv.a.cards.length, 3, '히트한 카드도 나에게만 전달');
    g.eng.action('a', { type: 'stand' }); await g.until(x => x.toAct === 'b'); g.eng.action('b', { type: 'stand' });
    const end = await g.until(x => x.phase === 'between');
    assert(end.reveal && end.seats.every(p => p.cards.every(c => c && c.r) && p.total > 0), '정산 때 모두 공개'); g.eng.stop(); console.log('카드 비공개/공개 OK'); }

  // 블랙잭 여부도 공개 전에는 숨긴다 (남에게는 "멈춤"으로만 보인다)
  { const g = make(stacked('A', 'K', 10, 8));
    g.eng.addPlayer('a', 'a', 100000); g.eng.addPlayer('b', 'b', 100000);
    await g.until(x => x.phase === 'betting'); g.eng.action('a', { type: 'bet', amount: MIN }); g.eng.action('b', { type: 'bet', amount: MIN });
    const mid = await g.until(x => x.phase === 'playing' && x.toAct === 'b');
    assert.strictEqual(mid.seats[0].state, 'stood', '블랙잭은 공개 전에 "멈춤"으로 보임'); g.eng.stop(); console.log('블랙잭 비공개 OK'); }

  // 시작 순서는 판마다 돌아간다 (1판 a 먼저, 2판 b 먼저)
  { const g = make(stacked(10, 9, 10, 8), { betweenMs: 0, sleep: () => Promise.resolve() });
    g.eng.addPlayer('a', 'a', 100000); g.eng.addPlayer('b', 'b', 100000);
    const first = []; 
    for (let r = 1; r <= 2; r++) {
      await g.until(x => x.phase === 'betting' && x.round === r); g.eng.action('a', { type: 'bet', amount: MIN }); g.eng.action('b', { type: 'bet', amount: MIN });
      const t = await g.until(x => x.phase === 'playing' && x.toAct); first.push(t.toAct);
      g.eng.action(t.toAct, { type: 'stand' }); const t2 = await g.until(x => x.toAct && x.toAct !== t.toAct); g.eng.action(t2.toAct, { type: 'stand' });
      await g.until(x => x.phase === 'between');
    }
    g.eng.stop(); assert.deepStrictEqual(first, ['a', 'b'], '시작 순서 회전: ' + first); console.log('시작 순서 회전 OK'); }

  // 혼자서는 시작하지 않는다 (2명 이상 칩이 있어야 함). 한 명이 더 들어오면 시작
  { const g = make(stacked(10, 9, 10, 8));
    g.eng.addPlayer('a', 'a', 100000);
    const w = await g.until(x => x.phase === 'waiting'); assert.match(w.msg, /상대/);
    g.eng.addPlayer('b', 'b', 100000); await g.until(x => x.phase === 'betting'); g.eng.stop(); console.log('2명 미만이면 대기 OK'); }

  // 한 명만 베팅하면 그 판은 취소하고 베팅금을 돌려준다
  { const g = make(stacked(10, 9, 10, 8), { betMs: 60 });
    g.eng.addPlayer('a', 'a', 100000); g.eng.addPlayer('b', 'b', 100000);
    await g.until(x => x.phase === 'betting'); g.eng.action('a', { type: 'bet', amount: MIN });
    const c = await g.until(x => /취소/.test(x.msg)); assert.strictEqual(stackOf(c, 'a'), 100000, '혼자 건 베팅금은 돌려받는다'); g.eng.stop(); console.log('혼자 베팅하면 취소 OK'); }

  // 입장 제한: 최소 바이인, 자리, 베팅 검증
  { const g = make(stacked(10, 8, 10, 8));
    assert.strictEqual(g.eng.addPlayer('x', 'x', MIN - 1).ok, false, '최소 바이인 미만 거절');
    for (let i = 0; i < 6; i++) assert(g.eng.addPlayer('p' + i, 'p' + i, 50000).ok);
    assert.strictEqual(g.eng.addPlayer('p7', 'p7', 50000).ok, false, '7번째 거절');
    await g.until(x => x.phase === 'betting');
    assert.strictEqual(g.eng.action('p0', { type: 'bet', amount: NaN }), false);
    assert.strictEqual(g.eng.action('p0', { type: 'hit' }), false, '베팅 중 행동 불가');
    assert(g.eng.action('p0', { type: 'bet', amount: 10 ** 9 })); assert.strictEqual(stackOf(g.snap, 'p0'), 0, '가진 만큼만 건다');
    assert.strictEqual(g.eng.action('p0', { type: 'bet', amount: MIN }), false, '이중 베팅 불가');
    g.eng.stop(); console.log('입장/베팅 검증 OK'); }

  // 판 도중 나가면 그 판 베팅은 판돈에 남는다 (이긴 사람이 가져감). 칩 합계는 그대로
  { const g = make(stacked(10, 9, 10, 8, 10, 7));
    ['a', 'b', 'c'].forEach(id => g.eng.addPlayer(id, id, 100000));
    await g.until(x => x.phase === 'betting'); ['a', 'b', 'c'].forEach(id => g.eng.action(id, { type: 'bet', amount: MIN }));
    await g.until(x => x.toAct === 'a'); g.eng.removePlayer('a');              // a는 19로 제일 셌지만 나갔다
    await g.until(x => x.toAct === 'b'); g.eng.action('b', { type: 'stand' });
    await g.until(x => x.toAct === 'c'); g.eng.action('c', { type: 'stand' });
    const e = await g.until(x => x.phase === 'between');
    assert.strictEqual(stackOf(e, 'a'), 90000, '나간 사람은 돌려받지 못함'); assert.strictEqual(stackOf(e, 'b'), 120000, '남은 중 가장 센 b가 판돈을 가져감'); assert.strictEqual(stackOf(e, 'c'), 90000);
    assert.strictEqual(total(e), 300000); g.eng.stop(); console.log('중도 퇴장 처리 OK'); }

  // 칩 충전(리바이): 칩이 최소 베팅보다 적을 때만, 판 도중엔 안 됨
  { const g = make(stacked(10, 9, 10, 8));
    g.eng.addPlayer('a', 'a', 100000); g.eng.addPlayer('b', 'b', 15000);
    await g.until(x => x.phase === 'betting');
    assert.strictEqual(g.eng.rebuy('a', 50000).ok, false, '칩이 있으면 충전 불가');
    g.eng.action('a', { type: 'bet', amount: MIN }); g.eng.action('b', { type: 'bet', amount: 15000 });
    await g.until(x => x.phase === 'playing' && x.toAct); assert.strictEqual(g.eng.rebuy('b', 50000).ok, false, '판 도중 충전 불가');
    g.eng.stop(); console.log('충전 제한 OK'); }

  // 무작위 4명 × 많은 판: 칩이 음수/NaN이 되거나 새거나 사라지지 않는다
  { const deck = () => { const d = []; for (let s = 0; s < 4; s++) for (let r = 2; r <= 14; r++) d.push({ r, s }); for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; } return d; };
    let rounds = 0, snap = null, injected = 0, mismatches = 0;
    const eng = createEngine({ shuffled: deck, minBet: MIN, turnMs: 5000, betMs: 5000, betweenMs: 0, dealMs: 0, sleep: () => Promise.resolve(), onState: x => { snap = x; if (x.phase === 'between') rounds++; } });
    ['a', 'b', 'c', 'd'].forEach((id, i) => { const v = [50000, 100000, 30000, 200000][i]; injected += v; eng.addPlayer(id, id, v); });
    let guard = 0, lastTotal = null;
    while (rounds < 150 && guard++ < 300000) {
      await new Promise(r => setImmediate(r));
      if (!snap) continue;
      snap.seats.forEach(p => { assert(Number.isInteger(p.stack) && p.stack >= 0 && p.bet >= 0, '칩 이상: ' + JSON.stringify(p)); });
      const inPlay = snap.seats.reduce((t, p) => t + p.stack + (snap.phase === 'between' ? 0 : p.bet), 0);
      if (snap.phase === 'between') { const t = snap.seats.reduce((x, p) => x + p.stack, 0); if (t !== injected) mismatches++; }
      if (snap.phase === 'waiting' || snap.phase === 'between') snap.seats.forEach(p => { if (p.stack < MIN) { if (eng.rebuy(p.id, 50000).ok) injected += 50000; } });
      if (snap.phase === 'betting') snap.seats.forEach(p => { if (p.state === 'idle') eng.action(p.id, { type: 'bet', amount: MIN * (1 + Math.floor(Math.random() * 5)) }); });
      if (snap.toAct) eng.action(snap.toAct, { type: ['hit', 'stand', 'double'][Math.floor(Math.random() * 3)] });
      eng.action('nobody', { type: 'hit' }); eng.action('a', { type: 'bogus' });
    }
    eng.stop(); assert(rounds >= 100, '진행된 판 수 ' + rounds); assert.strictEqual(mismatches, 0, '칩 합계가 어긋난 판 ' + mismatches);
    console.log('무작위 ' + rounds + '판 OK (칩 합계 보존)'); }
  console.log('online-blackjack OK');
})().catch(e => { console.error(e); process.exit(1); });
