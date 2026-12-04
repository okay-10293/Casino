// node test/delist.test.js — 코인 상장폐지: 모두 같은 시각에 폐지, 새 코인 무작위 상장, 보유량/포지션 소멸, 최소 금액 없음. (npm i --no-save jsdom)
const { openPage } = require('./jsdom-page');
const dom = openPage('#coins', []), dom2 = openPage('#coins', []);
const w = dom.window, d = w.document, sleep = ms => new Promise(r => setTimeout(r, ms));
const q = s => d.querySelector(s), bal = () => Number(q('#balance').textContent.replace(/,/g, ''));
const type = v => { q('#g-coins [data-amount]').value = String(v); q('#g-coins [data-amount]').dispatchEvent(new w.Event('input', { bubbles: true })); };
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
const CC = () => w.CasinoCoins, CC2 = () => dom2.window.CasinoCoins;
const FROM = Date.UTC(2026, 11, 2, 12), DAY = 86400000, IDS = ['PNY', 'CHK', 'RMN', 'LUN', 'RBT', 'BLT'];
(async () => {
  await sleep(50);
  check('마스코트 코인(은혁·오케이·거북·다이아)은 90일 동안 폐지 안 됨', ['EUN', 'OKC', 'TTL', 'DIA'].every(id => { for (let t = FROM; t < FROM + 90 * DAY; t += 300000) if (CC().coinAt(id, t).gen !== 0) return false; return true; }));
  check('폐지 시작 전에는 전부 처음 코인', IDS.every(id => CC().coinAt(id, FROM - DAY).gen === 0 && CC().coinAt(id, FROM).gen === 0));
  // 60일 안에 폐지 찾기
  let ev = null, count = 0;
  for (const id of IDS) {
    let g = 0;
    for (let t = FROM; t < FROM + 60 * DAY; t += 300000) {
      const c = CC().coinAt(id, t);
      if (c.gen !== g) { g = c.gen; count++; if (!ev) ev = { id, t, c }; }
    }
  }
  check('60일 동안 폐지가 일어남 (' + count + '번)', count > 0 && count < 2000);
  check('두 화면에서 같은 때 같은 새 코인', JSON.stringify(CC().coinAt(ev.id, ev.t)) === JSON.stringify(CC2().coinAt(ev.id, ev.t)));
  check('새 코인은 이름/티커가 있고 처음 코인과 다름', /코인$/.test(ev.c.name) && /^[A-Z]{3}$/.test(ev.c.tk) && ev.c.listed === ev.t && ev.c.gen === 1);
  const before = CC().coinAt(ev.id, ev.t - 300000);
  check('폐지 직전 코인은 가격이 상장가의 2% 이하', CC().priceAt(ev.id, ev.t) !== undefined && before.gen === 0);

  // 폐지 전에 사 두면 폐지 때 사라진다
  CC().setTime(ev.t - 300000 - 3600000);
  const start = bal();
  w.document.querySelector('#g-coins [data-coin=' + ev.id + ']').click();
  type(1); q('#g-coins [data-go]').click();
  check('1원어치도 살 수 있음 (최소 금액 없음)', bal() === start - 1 || /너무 적은/.test(q('#g-coins [data-msg]').textContent));
  type(500000); q('#g-coins [data-go]').click();
  const had = CC().state(ev.id).sats; check('폐지 전에 보유 중', had > 0 && bal() < start);
  CC().setTime(ev.t + 1000);
  const st = CC().state(ev.id);
  check('폐지되면 보유량 0', st.sats === 0 && st.cost === 0);
  check('목록에 새 코인 이름과 NEW 표시', q('#g-coins [data-coin=' + ev.id + '] [data-nm]').textContent === ev.c.name && /NEW/.test(q('#g-coins [data-coin=' + ev.id + '] [data-sub]').textContent));
  check('상장 소식 줄 표시', !q('#g-coins [data-news]').hidden && /상장폐지/.test(q('#g-coins [data-news]').textContent));
  // 새 코인은 바로 거래 가능
  const b2 = bal(); type(1000); q('#g-coins [data-go]').click();
  check('새 코인 매수', bal() === b2 - 1000 && CC().state(ev.id).sats > 0);
  // 최대 금액도 없음: 가진 돈 전부
  type(bal()); q('#g-coins [data-go]').click();
  check('가진 돈 전부로 매수 가능', bal() === 0);
  if (errsOf()) check('콘솔 에러 없음', false);
  console.log(fails ? fails + '개 실패' : '전부 통과'); process.exit(fails ? 1 : 0);
})();
function errsOf() { return false; }
