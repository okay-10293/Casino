// node test/leverage.test.js — 레버리지(2배/3배 롱): 수익/손실이 배율만큼, 청산, 접속 안 한 동안의 경로 판정, 수수료, 저장, 리셋. (npm i --no-save jsdom)
const { openPage } = require('./jsdom-page');
const errs = [];
const dom = openPage('#coins', errs);
const w = dom.window, d = w.document, sleep = ms => new Promise(r => setTimeout(r, ms));
const bal = () => Number(d.querySelector('#balance').textContent.replace(/,/g, ''));
const q = s => d.querySelector(s);
const msg = () => q('#g-coins [data-msg]').textContent;
const type = v => { q('#g-coins [data-amount]').value = String(v); q('#g-coins [data-amount]').dispatchEvent(new w.Event('input', { bubbles: true })); };
const pick = id => q('#g-coins [data-coin=' + id + ']').click();
const lev = n => q('#g-coins [data-lev-host] [data-v="' + n + '"]').click();
const go = () => q('#g-coins [data-go]').click();
const open = (id, n, margin) => { pick(id); lev(n); type(margin); go(); };
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
const FEE = 0.001, SAT = 1e8, T0 = Date.UTC(2026, 10, 28, 12, 0, 0), H = 3600000, S30 = 30000;
const CC = () => w.CasinoCoins, P = (id, t) => CC().priceAt(id, t);

// 시작 시각 s에서 id를 n배로 열었다고 치고, 조건에 맞는 시각을 찾는다 (청산이 먼저 오면 그 경로는 버린다)
function scenario(id, n, kind) {
  for (let k = 0; k < 200; k++) {
    const s = T0 + k * H, e = P(id, s), liqP = e * (1 - 1 / n);
    let t = s;
    for (; t <= s + 36 * H; t += S30) {
      const p = P(id, t);
      if (p <= liqP) { if (kind === 'liq') return { s, e, t }; if (kind === 'rec') { for (let t2 = t + 600000; t2 <= s + 60 * H; t2 += S30) if (P(id, t2) >= e) return { s, e, t, t2 }; } break; }
      if (kind === 'up' && p >= e * 1.10) return { s, e, t };
      if (kind === 'down' && p <= e * 0.90 && p >= e * 0.88) return { s, e, t };
    }
  }
  return null;
}
(async () => {
  await sleep(50);
  const start = bal();
  check('시작 잔액 1,000,000', start === 1000000);

  // ---- 화면: 배율 선택 ----
  pick('OKC');
  check('현물 모드에선 사기/팔기 보임', !q('#g-coins .seg [data-v=buy]').parentElement.hidden);
  lev(3);
  check('레버리지 모드에선 사기/팔기 숨김 + 버튼 문구', q('#g-coins .seg [data-v=buy]').parentElement.hidden && q('#g-coins [data-go]').textContent === '3배로 열기');
  check('레버리지 설명(청산) 표시', !q('#g-coins [data-lev-rule]').hidden && /청산/.test(q('#g-coins [data-lev-rule]').textContent));

  // ---- 3배 수익 ----
  const up = scenario('OKC', 3, 'up'); check('시나리오: 오르는 구간 찾음', !!up);
  CC().setTime(up.s);
  const p0 = P('OKC', up.s), M = 100000, fee0 = Math.floor(M * 3 * FEE);
  type(500); go();
  check('증거금 최소 미만은 거절', bal() === start && /최소/.test(msg()));
  type(start); go();
  check('수수료까지 못 내면 거절', bal() === start && /부족/.test(msg()));
  type(M); go();
  check('3배 열기: 증거금+수수료 차감(' + M + ' + ' + fee0 + ')', bal() === start - M - fee0);
  const pos = CC().pos('OKC');
  check('포지션 기록: 3배, 규모 = 증거금×3, 진입가', pos && pos.lev === 3 && pos.margin === M && pos.entry === p0 && pos.units === Math.floor(M * 3 / p0 * SAT));
  check('포지션 카드 표시 + 열기 버튼 비활성', !q('#g-coins [data-pos]').hidden && q('#g-coins [data-go]').disabled && /이미/.test(q('#g-coins [data-hint]').textContent));
  const liqP = Math.round(p0 * (2 / 3));
  check('청산가 표시 = 진입가의 2/3', q('#g-coins [data-pos-liq]').textContent.startsWith(liqP.toLocaleString('ko-KR')));
  go();
  check('같은 코인에 두 번째 포지션은 거절', bal() === start - M - fee0 && CC().pos('OKC').margin === M);
  check('위쪽 총 평가금액에 증거금이 반영됨(방금 연 상태)', q('#g-coins [data-t-val]').textContent === M.toLocaleString('ko-KR'));

  CC().setTime(up.t);
  const p1 = P('OKC', up.t), r = p1 / p0 - 1;
  const equityPct = (Number(q('#g-coins [data-pos-val]').textContent.replace(/,/g, '')) - M) / M;
  check('가격 ' + (r * 100).toFixed(1) + '% 상승 → 포지션 손익 ' + (equityPct * 100).toFixed(1) + '% (= 3배)', r >= 0.10 && Math.abs(equityPct - 3 * r) < 0.002);
  check('이익이면 초록(up)', q('#g-coins [data-pos-pl]').classList.contains('up'));
  const before = bal();
  q('#g-coins [data-close]').click();
  const eq1 = M + pos.units / SAT * (p1 - p0), pay1 = Math.floor(eq1 - Math.floor(pos.units / SAT * p1 * FEE));
  check('정리: 평가금액 − 수수료를 받음', bal() === before + pay1 && pay1 > M * 1.25);
  check('정리 후 포지션 없음 + 카드 숨김', CC().pos('OKC') === null && q('#g-coins [data-pos]').hidden);

  // ---- 3배 손실 (청산은 안 되는 하락) ----
  const dn = scenario('OKC', 3, 'down'); check('시나리오: 10~12% 하락 구간 찾음', !!dn);
  CC().setTime(dn.s); const b2 = bal(); open('OKC', 3, 200000);
  CC().setTime(dn.t);
  const p2 = P('OKC', dn.t), rd = p2 / dn.e - 1;
  const lossPct = (Number(q('#g-coins [data-pos-val]').textContent.replace(/,/g, '')) - 200000) / 200000;
  check('가격 ' + (rd * 100).toFixed(1) + '% 하락 → 포지션 손익 ' + (lossPct * 100).toFixed(1) + '% (= 3배, 청산 안 됨)', CC().pos('OKC') !== null && Math.abs(lossPct - 3 * rd) < 0.002 && q('#g-coins [data-pos-pl]').classList.contains('down'));
  q('#g-coins [data-close]').click();
  const back = bal() - (b2 - 200000 - Math.floor(600000 * FEE));
  check('손실 정리: 증거금의 55~75%만 돌려받음(10%대 하락의 3배 손실, ' + back.toLocaleString('ko-KR') + ')', back > 200000 * 0.55 && back < 200000 * 0.75);

  // ---- 청산 ----
  const lq = scenario('CHK', 3, 'liq'); check('시나리오: 청산 구간 찾음', !!lq);
  CC().setTime(lq.s); const b3 = bal(); open('CHK', 3, 150000);
  const afterOpen = bal();
  CC().setTime(lq.t);
  check('청산가에 닿으면 포지션 사라짐', CC().pos('CHK') === null && q('#g-coins [data-pos]').hidden);
  check('청산: 증거금 못 돌려받음 + 빚 없음', bal() === afterOpen && bal() === b3 - 150000 - Math.floor(450000 * FEE));
  check('청산 안내 문구', /청산/.test(msg()));

  // ---- 접속 안 한 동안 청산 (폭락 후 회복해도 청산) ----
  const rc = scenario('LUN', 3, 'rec'); check('시나리오: 폭락 후 회복 구간 찾음', !!rc && P('LUN', rc.t2) >= rc.e);
  CC().setTime(rc.s); open('LUN', 3, 100000);
  const aOpen = bal();
  CC().setTime(rc.t2);   // 폭락 구간을 건너뛰고 회복된 시각으로 바로 이동
  check('지금 가격은 진입가 이상인데도, 그 사이 폭락했으니 청산됨', P('LUN', rc.t2) >= rc.e && CC().pos('LUN') === null && bal() === aOpen);

  // ---- 2배: 청산선은 -50% ----
  let two = null;
  for (let k = 0; k < 200 && !two; k++) { const s = T0 + k * H, e = P('PNY', s); let mn = e, tm = s; for (let t = s; t <= s + 24 * H; t += S30) { const p = P('PNY', t); if (p < mn) { mn = p; tm = t; } } if (mn <= e * 0.62 && mn >= e * 0.55) two = { s, e, tm }; }
  check('시나리오: 38~45% 하락(3배면 청산, 2배는 생존)', !!two);
  CC().setTime(two.s); open('PNY', 2, 100000);
  CC().setTime(two.tm);
  const pp = CC().pos('PNY');
  check('2배는 같은 하락에서 살아남음 (손실 약 ' + (((P('PNY', two.tm) / two.e) - 1) * 200).toFixed(0) + '%)', pp !== null && pp.lev === 2);
  q('#g-coins [data-close]').click();
  check('2배 정리 완료', CC().pos('PNY') === null);

  // ---- 비트코인 레버리지 (실시간 시세) ----
  CC().setTime(null); CC().setBtcUsd(100000);
  open('BTC', 2, 200000);
  check('비트코인 2배 열기', CC().pos('BTC') && CC().pos('BTC').lev === 2);
  CC().setBtcUsd(110000);
  check('비트코인 +10% → 2배 포지션 +20%', Math.abs((Number(q('#g-coins [data-pos-val]').textContent.replace(/,/g, '')) - 200000) / 200000 - 0.2) < 0.002);
  CC().setBtcUsd(40000);
  check('비트코인 -60% → 청산', CC().pos('BTC') === null);

  // ---- 리셋 / 저장 ----
  CC().setBtcUsd(100000); open('OKC', 3, 100000);
  const saved = JSON.parse(w.localStorage.getItem('okay-casino-coins-v1'));
  check('저장소에 포지션 기록', saved._lev && saved._lev.OKC && saved._lev.OKC.lev === 3);
  q('#reset-btn').click(); q('#reset-btn').click();
  check('리셋: 게임머니 복구 + 포지션 삭제', bal() === 1000000 && CC().pos('OKC') === null && Object.keys(JSON.parse(w.localStorage.getItem('okay-casino-coins-v1'))._lev).length === 0);

  // ---- 다시 열었을 때: 저장된 포지션 복원 / 접속 안 한 동안 청산 / 망가진 값 무시 ----
  const now = Date.now(), pNow = P('OKC', now);
  const mk = (entry, extra) => JSON.stringify(Object.assign({ OKC: { sats: 0, cost: 0 }, _lev: { OKC: Object.assign({ lev: 3, margin: 50000, units: Math.floor(150000 / entry * SAT), entry, t: now - 1000, last: now - 1000 }, extra) } }));
  const ok = openPage('#coins', errs, { 'okay-casino-coins-v1': mk(pNow) }); await sleep(50);
  check('다시 열면 포지션이 복원됨', ok.window.CasinoCoins.pos('OKC') && ok.window.CasinoCoins.pos('OKC').margin === 50000);
  const dead = openPage('#coins', errs, { 'okay-casino-coins-v1': mk(pNow * 2) }); await sleep(50);   // 진입가가 지금의 2배 → 이미 -50%: 3배면 청산
  check('다시 열었더니 이미 청산가 아래면 바로 청산 처리', dead.window.CasinoCoins.pos('OKC') === null);
  const bad = openPage('#coins', errs, { 'okay-casino-coins-v1': mk(pNow, { lev: 5 }) }); await sleep(50);
  check('망가진 포지션(5배)은 무시', bad.window.CasinoCoins.pos('OKC') === null);
  const neg = openPage('#coins', errs, { 'okay-casino-coins-v1': mk(pNow, { margin: -10 }) }); await sleep(50);
  check('음수 증거금은 무시', neg.window.CasinoCoins.pos('OKC') === null);

  check('페이지 오류 없음', !errs.length); if (errs.length) console.log(errs);
  process.exit(fails ? 1 : 0);
})();
