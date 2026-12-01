// node test/work-cashier.test.js — 노동 "편의점 계산": 거스름돈 보기 3개 중 정답 하나, 맞히면 +60,000, 틀리면 잠깐 잠김, 상한 1,000,000. (npm i --no-save jsdom)
const { openPage } = require('./jsdom-page');
const errs = [];
const dom = openPage('#work', errs);
const d = dom.window.document, sleep = ms => new Promise(r => setTimeout(r, ms));
const bal = () => Number(d.querySelector('#balance').textContent.replace(/,/g, ''));
const q = s => d.querySelector(s);
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
const qa = () => { const e = q('#g-work [data-q]'); return { price: Number(e.dataset.price), paid: Number(e.dataset.paid), opts: [...d.querySelectorAll('[data-opts] [data-v]')].map(b => Number(b.dataset.v)) }; };
const click = v => q('[data-opts] [data-v="' + v + '"]').click();

(async () => {
  check('목록에 편의점 계산이 있다', !!q('[data-job=cashier]') && /편의점 계산/.test(q('[data-job=cashier]').textContent) && /20초/.test(q('[data-job=cashier]').textContent));
  const start = bal();
  q('[data-job=cashier]').click();
  check('일하는 화면으로 전환', !q('[data-stage]').hidden && /편의점/.test(q('[data-jname]').textContent));

  // 문제 150개: 보기는 서로 다른 양수 3개이고, 정답(받은 돈 − 물건값)이 정확히 하나 들어 있다
  let ok = true, seenPaid = new Set(), n = 0;
  for (let i = 0; i < 150; i++) {
    const { price, paid, opts } = qa(), ans = paid - price;
    if (!(price >= 1200 && price <= 19100 && price % 100 === 0 && paid > price)) ok = false;
    if (opts.length !== 3 || new Set(opts).size !== 3 || opts.some(v => !(v > 0))) ok = false;
    if (opts.filter(v => v === ans).length !== 1) ok = false;
    if (![5000, 10000, 20000, 50000].includes(paid)) ok = false;
    seenPaid.add(paid); click(ans); n++;
    if (q('[data-job=cashier]') && q('[data-stage]').hidden) break;
  }
  check('문제 150개 모두 정상 (보기 3개 서로 다름·양수, 정답 하나, 지폐 종류)', ok);
  check('여러 종류의 지폐가 나온다', seenPaid.size >= 3);
  q('[data-quit]').click();
  check('150문제 맞히면 상한 1,000,000', bal() === start + 1000000);

  // 맞게 3번 + 틀리게 1번 → 잠깐 잠기고 풀림, +180,000
  const before = bal(); q('[data-job=cashier]').click();
  await sleep(1300);
  for (let i = 0; i < 3; i++) { const { price, paid } = qa(); click(paid - price); }
  check('맞힌 수와 번 돈이 표시된다', q('#g-work [data-c]').textContent === '3' && q('#g-work [data-p]').textContent === '180,000');
  const { price, paid, opts } = qa(), wrong = opts.find(v => v !== paid - price);
  click(wrong);
  check('틀리면 안내가 뜨고 버튼이 잠긴다', /틀렸어/.test(q('#g-work [data-q]').textContent) && [...d.querySelectorAll('[data-opts] button')].every(b => b.disabled));
  click(paid - price);   // 잠긴 동안 눌러도 반응 없음
  check('잠긴 동안은 점수가 안 오른다', q('#g-work [data-c]').textContent === '3');
  await sleep(700);
  check('잠깐 뒤 새 문제가 나오고 버튼이 풀린다', [...d.querySelectorAll('[data-opts] button')].every(b => !b.disabled) && /물건값/.test(q('#g-work [data-q]').textContent));
  q('[data-quit]').click();
  check('3문제 → +180,000', bal() === before + 180000);
  check('결과 메시지', /180,000/.test(q('[data-result]').textContent));

  // 20초가 지나면 자동으로 끝나고 지급
  const b2 = bal(); q('[data-job=cashier]').click(); await sleep(1300);
  for (let i = 0; i < 2; i++) { const { price, paid } = qa(); click(paid - price); }
  await sleep(20300);
  check('20초 뒤 자동 종료 → +120,000', bal() === b2 + 120000 && !q('[data-list]').hidden);

  check('페이지 오류 없음', !errs.length); if (errs.length) console.log(errs);
  process.exit(fails ? 1 : 0);
})();
