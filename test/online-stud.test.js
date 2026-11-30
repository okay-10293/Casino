// node test/online-stud.test.js — 7포커 엔진: 칩 보존, 카드 비공개, 보스 순서, 팟 리밋, 정해진 카드로 정산(사이드팟 포함)
const assert = require('assert');
const Poker = require('../js/poker-eval.js');
const { createEngine, upScore } = require('../js/online-stud.js');
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
const tick = () => new Promise(r => setImmediate(r));
const K = (r, s) => ({ r, s });                      // s: 0♠ 1♥ 2♦ 3♣
function shuffled() {
  const d = []; for (let s = 0; s < 4; s++) for (let r = 2; r <= 14; r++) d.push({ r, s });
  for (let i = d.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
}
const fast = { turnMs: 5000, betweenMs: 0, dealMs: 0, streetMs: 0, startMs: 1, sleep: () => Promise.resolve() };   // startMs: 모두 앉힌 다음 첫 판 시작

/* ---------- 공개 카드 세기 (보스 판정) ---------- */
const cmp = (a, b) => Poker.cmp(upScore(a), upScore(b));
check('에이스 > 킹 (한 장)', cmp([K(14, 3)], [K(13, 0)]) > 0);
check('같은 숫자는 무늬: ♠ > ◆ > ♥ > ♣', cmp([K(9, 0)], [K(9, 2)]) > 0 && cmp([K(9, 2)], [K(9, 1)]) > 0 && cmp([K(9, 1)], [K(9, 3)]) > 0);
check('페어 > 에이스 하이', cmp([K(3, 0), K(3, 1)], [K(14, 0), K(13, 0)]) > 0);
check('투페어 > 페어, 트리플 > 투페어, 포카드 > 트리플', cmp([K(5, 0), K(5, 1), K(8, 0), K(8, 1)], [K(14, 0), K(14, 1), K(2, 0)]) > 0 && cmp([K(4, 0), K(4, 1), K(4, 2)], [K(14, 0), K(14, 1), K(13, 0), K(13, 1)]) > 0 && cmp([K(2, 0), K(2, 1), K(2, 2), K(2, 3)], [K(14, 0), K(14, 1), K(14, 2)]) > 0);
check('높은 페어가 낮은 페어보다 셈 (K페어 > Q페어)', cmp([K(13, 3), K(13, 1), K(2, 0)], [K(12, 0), K(12, 1), K(14, 0)]) > 0);
check('같은 페어 숫자면 무늬로 (A♠A♣ vs A♦A♥: 가장 센 무늬 ♠)', cmp([K(14, 0), K(14, 3)], [K(14, 2), K(14, 1)]) > 0);

/* ---------- 정해진 카드로 한 판 돌려보기 ---------- */
// seq: 나눠주는 순서대로 카드를 적는다. 엔진은 deck.pop()으로 뽑으니 뒤집어서 넘긴다.
function scripted(seq) { let used = false; return () => { const filler = shuffled().filter(c => !seq.some(x => x.r === c.r && x.s === c.s)); return filler.concat(seq.slice().reverse()); }; }
async function playScripted(opts, stacks, seq, decide) {
  let snap = null, between = false, ev = [];
  const eng = createEngine(Object.assign({}, fast, opts, { manual: true, shuffled: scripted(seq), onState: s => { snap = s; if (s.phase === 'between') between = true; } }));
  stacks.forEach((st, i) => assert(eng.addPlayer('p' + i, 'P' + i, st).ok));
  let guard = 0;
  while (!between && guard++ < 20000) {
    await tick();
    if (snap && snap.toAct) { const a = decide(snap); ev.push(snap.toAct + ':' + a.type); eng.action(snap.toAct, a); }
  }
  assert(between, '판이 끝나야 함');
  const seats = eng._seats().map(s => ({ id: s.id, stack: s.stack }));
  const text = snap.msg, logs = snap.logs;
  eng.stop(); return { seats, text, snap, ev, logs };
}
const checkAll = () => ({ type: 'call' });

(async () => {
  // 2인: P0 포카드(에이스) vs P1 약한 패. 전부 체크 → 앤티만 오간다.
  // 딜 순서: P0(비공개2,공개1) P1(비공개2,공개1) 이어서 4·5·6번째 공개(P0,P1 번갈아), 7번째 비공개(P0,P1)
  const seq2 = [K(14, 0), K(14, 1), K(14, 2), K(2, 0), K(7, 1), K(9, 2),   // P0: A A | A   P1: 2 7 | 9
                K(14, 3), K(3, 1), K(5, 0), K(4, 3), K(10, 0), K(12, 1),    // 4번째(P0:A♣ P1:3♥) 5번째(P0:5♠ P1:4♣) 6번째(P0:10♠ P1:Q♥)
                K(2, 2), K(8, 3)];                                          // 7번째 비공개 P0:2♦ P1:8♣
  let r = await playScripted({ ante: 1000 }, [100000, 100000], seq2, checkAll);
  check('쇼다운: 포카드가 이김 (+앤티 1,000 / −1,000)', r.seats[0].stack === 101000 && r.seats[1].stack === 99000 && /포카드/.test(r.text));

  // 보스: 3번째 카드에서 공개 A(P0) vs 9(P1) → P0가 먼저 베팅
  let first3 = null;
  await playScripted({}, [100000, 100000], seq2, s => { if (!first3) first3 = s.toAct + '/' + s.boss; return checkAll(); });
  check('첫 베팅은 공개 카드가 센 P0(보스)부터', first3 === 'p0/p0');

  // 레이즈/폴드: P0가 삥 → P1 다이 → 앤티 + P0는 베팅 돌려받음
  let did = false;
  r = await playScripted({ ante: 1000, minBet: 2000 }, [100000, 100000], seq2, s => {
    if (s.toAct === 'p0' && !did) { did = true; return { type: 'raise', to: 2000 }; }
    if (s.toAct === 'p1') return { type: 'fold' };
    return checkAll();
  });
  check('삥 → 상대 다이: 보스가 판돈(앤티) 획득', r.seats[0].stack === 101000 && r.seats[1].stack === 99000 && /전원 다이/.test(r.text));

  // 팟 리밋: 시작 팟 2,000(앤티 2명) → 삥 이상 최대 2,000. 10억을 걸어도 2,000으로 잘려야 한다.
  let capSeen = null, did2 = false;
  await playScripted({ ante: 1000, minBet: 2000 }, [100000, 100000], seq2, s => {
    if (s.toAct === 'p0' && !did2) { did2 = true; return { type: 'raise', to: 1e9 }; }
    if (s.toAct === 'p1' && capSeen === null) { capSeen = s.currentBet; return { type: 'fold' }; }
    return checkAll();
  });
  check('팟 리밋: 첫 베팅 최대는 팟(2,000)', capSeen === 2000);

  // 올인 쇼트스택: 사이드팟. P0(큰 스택) 투페어, P1(중간) 풀하우스, P2(작은 스택 3,000) 포카드. 전원 올인/콜.
  // P2가 가장 센 패이지만 메인팟(3명×3,000+앤티분)만 먹고, 나머지(사이드팟)는 P1 vs P0 중 센 쪽.
  const seq3 = [K(9, 0), K(9, 1), K(13, 0),  K(5, 0), K(5, 1), K(5, 2),  K(8, 0), K(8, 1), K(8, 2),      // P0: 9 9|K  P1: 5 5|5♦  P2: 8 8|8♦
                K(2, 0), K(6, 3), K(8, 3),  K(3, 1), K(6, 2), K(4, 0),  K(10, 1), K(7, 3), K(11, 2),    // 4번째 P0:2 P1:6♣ P2:8♣ / 5번째 P0:3 P1:6♦ P2:4 / 6번째 P0:10 P1:7 P2:J
                K(13, 1), K(6, 0), K(2, 3)];                                                              // 7번째 P0:K♥ P1:6♠ P2:2♣
  // 최종: P0 = 9 9 K K + 2 3 10 → 투페어(K,9) / P1 = 5 5 5 6 6 6? (5♠5♥ 비공개, 5♦ 공개, 6♣ 6♦ 공개, 6♠ 비공개) → 풀하우스 / P2 = 8 8 8 8 → 포카드
  const stacks = [50000, 20000, 3000];
  r = await playScripted({ ante: 1000, minBet: 2000 }, stacks, seq3, s => {
    const me = s.seats.find(x => x.id === s.toAct);
    return { type: 'raise', to: me.bet + me.stack };       // 매번 올인(팟 리밋이면 가능한 만큼)
  });
  const total = r.seats.reduce((a, s) => a + s.stack, 0);
  check('사이드팟: 칩 합계 보존 (73,000)', total === 73000);
  check('P2(포카드, 스택 3,000)는 올인한 만큼의 메인팟만 정확히 가져감: 3,000 × 3명 = 9,000', r.seats[2].stack === 9000);
  check('P1(풀하우스)이 사이드팟을 먹어 P0보다 많이 가짐', r.seats[1].stack > r.seats[0].stack);
  check("결과 문구에 포카드와 풀하우스가 모두 나옴", /포카드/.test(r.text) && /풀하우스/.test(r.text));

  /* ---------- 무작위 시뮬레이션: 칩 보존, 비공개 카드, 보스 순서, 팟 리밋 ---------- */
  async function sim(label, n, hands) {
    let snap = null, handsDone = 0, expected = 0, leaks = 0, badCards = 0, bossBad = 0, capBad = 0, ok7 = 0, seenStreetFirst = new Set();
    const privates = {};
    const eng = createEngine(Object.assign({}, fast, { shuffled, onState: s => {
      snap = s; if (s.phase === 'between') handsDone++;
      s.seats.forEach(x => { [...x.up, ...(x.down || [])].forEach(c => { if (!c || !(c.r >= 2 && c.r <= 14) || ![0, 1, 2, 3].includes(c.s)) badCards++; }); });
      if (s.phase === 'hand') s.seats.forEach(x => { if (x.down) leaks++; });                       // 진행 중에 남의 비공개 카드가 보이면 안 됨
      if (s.phase === 'between') { const sh = s.seats.filter(x => x.down); if (sh.length === 1 && s.seats.filter(x => x.inHand && !x.folded).length > 1) leaks++; if (sh.length && sh.some(x => x.down.length + x.up.length !== 7)) leaks++; if (sh.length) ok7++; }
    }, onPrivate: (id, cards) => { privates[id] = cards; } }));
    const stacks = [100000, 200000, 500000, 30000, 80000, 150000];
    for (let i = 0; i < n; i++) { assert(eng.addPlayer('p' + i, 'P' + i, stacks[i]).ok); expected += stacks[i]; }
    const total = () => eng._seats().reduce((a, p) => a + p.stack + p.total, 0);
    let guard = 0, lastKey = '', actions = 0;
    while (handsDone < hands && guard++ < 400000) {
      await tick();
      if (!snap) continue;
      if (snap.phase === 'waiting' || snap.phase === 'between') {            // 칩이 바닥난 사람은 리바이해서 계속 돌린다 (총 칩이 그만큼 늘어난다)
        eng._seats().forEach(p => { if (p.stack === 0 && p.total === 0 && eng.rebuy(p.id, 60000).ok) expected += 60000; });
      }
      if (snap.toAct) {
        const me = snap.seats.find(s => s.id === snap.toAct), toCall = snap.currentBet - me.bet, r = Math.random();
        const key = snap.handNo + '/' + snap.street;
        const live = snap.seats.filter(s => s.inHand && !s.folded && !s.allin);
        if (!seenStreetFirst.has(key) && snap.currentBet === 0 && live.length === snap.seats.filter(s => s.inHand && !s.folded).length) { seenStreetFirst.add(key); if (snap.toAct !== snap.boss) bossBad++; }
        const cap = Math.min(me.bet + me.stack, snap.currentBet + snap.pot + toCall), before = { cb: snap.currentBet };
        let a;
        if (r < 0.12 && toCall > 0) a = { type: 'fold' };
        else if (r < 0.35) a = { type: 'raise', to: snap.currentBet + snap.minRaise * (1 + Math.floor(Math.random() * 6)) };
        else if (r < 0.42) a = { type: 'raise', to: 1e9 };
        else a = { type: 'call' };
        eng.action(snap.toAct, a); actions++;
        eng.action('nobody', { type: 'raise', to: 99999 }); eng.action(me.id, { type: 'raise', to: NaN });
        await tick();
        const after = eng._seats().find(s => s.id === me.id);
        if (a.type === 'raise' && after.bet > cap) capBad++;   // 팟 리밋을 넘겨 걸면 안 됨
      }
      assert.strictEqual(total(), expected, label + ': 칩 보존 위반');
    }
    assert(handsDone >= 1, label + ': 진행 안 됨');
    eng.stop();
    check(`${label}: ${handsDone}판, 행동 ${actions}회 — 칩 보존`, true);
    check(`${label}: 이상한 카드 없음 (7장×6명도 덱 충분)`, badCards === 0);
    check(`${label}: 진행 중 남의 비공개 카드 노출 없음, 쇼다운은 7장 공개`, leaks === 0);
    check(`${label}: 매 라운드 첫 베팅은 보스`, bossBad === 0);
    check(`${label}: 팟 리밋 초과 베팅 없음`, capBad === 0);
  }
  await sim('2명', 2, 120);
  await sim('4명', 4, 120);
  await sim('6명(스택 제각각)', 6, 120);

  /* ---------- 입장/퇴장/리바이/수동 진행 ---------- */
  const eng = createEngine(Object.assign({}, fast, { shuffled }));
  for (let i = 0; i < 6; i++) assert(eng.addPlayer('q' + i, 'Q' + i, 100000).ok);
  check('7번째는 거절', eng.addPlayer('q6', 'Q6', 100000).ok === false);
  check('바이인 0은 거절', eng.addPlayer('qx', 'QX', 0).ok === false);
  check('칩이 남아 있으면 리바이 불가', eng.rebuy('q0', 50000).ok === false);
  eng.stop();

  // 수동 진행: 판이 끝나면 next()를 부르기 전까지 다음 판이 시작되지 않는다
  let snapM = null, hn = 0;
  const m = createEngine(Object.assign({}, fast, { manual: true, shuffled, onState: s => { snapM = s; hn = s.handNo; } }));
  m.addPlayer('a', 'A', 50000); m.addPlayer('b', 'B', 50000);
  let g = 0; while ((!snapM || snapM.phase !== 'between') && g++ < 5000) { await tick(); if (snapM && snapM.toAct) m.action(snapM.toAct, { type: 'call' }); }
  const h1 = hn; for (let i = 0; i < 20; i++) await tick();
  check('수동 모드: 판이 끝나면 멈춰 있다', snapM.phase === 'between' && hn === h1);
  check('봇 보충(refill): 판 사이에만, 더 큰 금액일 때만', m.refill('a', 200000) === true && m.refill('a', 10) === false);
  m.next(); g = 0; while (hn === h1 && g++ < 5000) await tick();
  check('next() 뒤에 다음 판이 시작된다', hn === h1 + 1);
  check('진행 중에는 refill 불가', m.refill('a', 999999) === false);
  m.stop();

  // 칩이 바닥나 '대기' 상태가 된 뒤 refill 하면 판이 다시 시작된다 (예전에 refill이 판 진행을 깨우지 않아 멈추던 문제)
  {
    let snapW = null, hnW = 0;
    const e2 = createEngine(Object.assign({}, fast, { shuffled: scripted(seq2), onState: s => { snapW = s; hnW = s.handNo; } }));
    e2.addPlayer('p0', 'P0', 50000); e2.addPlayer('p1', 'P1', 3000);
    let gg = 0;
    while ((!snapW || snapW.handNo < 1 || snapW.phase !== 'waiting') && gg++ < 5000) { await tick(); if (snapW && snapW.toAct) { const me = snapW.seats.find(x => x.id === snapW.toAct); e2.action(snapW.toAct, { type: 'raise', to: me.bet + me.stack }); } }
    check('한 명이 올인으로 져서 칩이 바닥나면 대기 상태가 된다', snapW.phase === 'waiting' && e2._seats().find(x => x.id === 'p1').stack === 0);
    const before = hnW;
    check('refill로 칩을 채우면 새 판이 시작된다', e2.refill('p1', 30000) === true && await (async () => { let k = 0; while (hnW === before && k++ < 2000) await tick(); return hnW === before + 1; })());
    e2.stop();
  }

  // 중간에 나가면 다이 처리(칩은 팟에 남음), privateFor로 내 비공개 카드를 다시 받을 수 있다
  let snapL = null;
  const lv = createEngine(Object.assign({}, fast, { shuffled, onState: s => { snapL = s; } }));
  lv.addPlayer('x', 'X', 60000); lv.addPlayer('y', 'Y', 60000); lv.addPlayer('z', 'Z', 60000);
  while (!snapL || !snapL.toAct) await tick();
  const pf = lv.privateFor('x');
  check('privateFor: 비공개 2장 + 핸드 번호', pf && pf.cards.length === 2 && pf.no === snapL.handNo && lv.privateFor('nobody') === null);
  const tot = () => lv._seats().reduce((a, s) => a + s.stack + s.total, 0);
  const t0 = tot(); lv.removePlayer('y'); await tick();
  check('판 도중 퇴장해도 칩 합계 유지', tot() === t0);
  lv.stop();

  console.log(fails ? `FAIL ${fails}` : 'online-stud OK');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
