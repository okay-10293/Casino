// node test/claim.test.js — 운영자 보너스: 서버가 금액을 주면 한 번만 지갑에 들어간다. (npm i --no-save jsdom)
const { openPage, sleep } = require('./jsdom-page');
const errs = [];
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
(async () => {
  const dom = openPage('#blackjack', errs);
  const w = dom.window, d = w.document;
  const bal = () => Number(d.querySelector('#balance').textContent.replace(/,/g, ''));
  let pending = 800000000, calls = 0;
  w.CasinoSB.rpc = function (name, args) {
    if (name === 'casino_claim') { calls++; const n = pending; pending = 0; return Promise.resolve({ data: n, error: null }); }
    return Promise.resolve({ data: null, error: null });
  };
  const start = bal();
  await sleep(1800);
  check('보너스 +8억이 지갑에 들어감', bal() === start + 800000000);
  check('알림이 뜸', /보너스/.test(d.querySelector('#toast').textContent));
  check('저장소에도 반영', JSON.parse(w.localStorage.getItem('okay-casino-v1')).money === start + 800000000);
  check('18억 이상도 최고 기록에 반영', JSON.parse(w.localStorage.getItem('okay-casino-v1')).peak >= start + 800000000);
  pending = 0; const c0 = calls;
  await sleep(100);
  check('두 번째로는 안 들어옴(서버가 0을 줌)', bal() === start + 800000000);
  check('리셋 버튼 없음', !d.querySelector('#reset-btn'));
  check('페이지 오류 없음', !errs.length); if (errs.length) console.log(errs);
  process.exit(fails ? 1 : 0);
})();
