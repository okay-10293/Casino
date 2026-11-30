// node test/online-action-banner.test.js — 온라인 홀덤: 상대가 체크/콜/레이즈/폴드하면 판 가운데 큰 배너가 떠야 한다. (npm i --no-save jsdom)
const { openPage, sleep } = require('./jsdom-page');
const errs = [];
async function join(name, hash) {
  const dom = openPage(hash, errs);
  const d = dom.window.document;
  d.querySelector('#player-name').value = name;
  d.querySelector('#player-name').dispatchEvent(new dom.window.Event('change'));
  return d;
}
(async () => {
  const H = await join('방장', '#online'), G = await join('철수', '#online');
  H.querySelector('#g-online [data-create]').click();
  for (let i = 0; i < 40 && !H.querySelector('[data-code]').textContent; i++) await sleep(100);
  G.querySelector('#on-code').value = H.querySelector('[data-code]').textContent;
  G.querySelector('#g-online [data-join]').click();
  for (let i = 0; i < 60 && G.querySelector('#g-online [data-table]').hidden; i++) await sleep(100);

  const seen = { G: new Set(), H: new Set() };
  const peek = () => [['G', G], ['H', H]].forEach(([k, d]) => {
    const b = d.querySelector('.act-banner.show');
    if (b) seen[k].add(b.textContent + '|' + b.className.replace(/\s*show\s*/, ' ').trim());
  });
  const press = (d, a) => { const b = d.querySelector('#g-online [data-a=' + a + ']'); if (b) { b.click(); return true; } return false; };
  let raised = false, folded = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 40000) {
    [H, G].forEach((d, i) => {
      if (!raised && press(d, 'raise')) raised = true;           // 한 번은 레이즈
      else if (raised && !folded && d.querySelector('#g-online [data-a=fold]') && d.querySelector('#g-online [data-a=call] small') && /콜/.test(d.querySelector('#g-online [data-a=call] small').textContent)) { press(d, 'fold'); folded = true; }
      else press(d, 'call');
    });
    peek(); await sleep(80);
    const all = [...seen.G, ...seen.H].join(' ');
    if (/레이즈|베팅/.test(all) && /체크/.test(all) && /콜/.test(all) && /폴드/.test(all)) break;
  }
  const all = [...seen.G, ...seen.H].join('\n');
  console.log(all);
  let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
  check('손님 화면에 방장 이름 + 행동 배너', [...seen.G].some(t => /^방장/.test(t)));
  check('방장 화면에 손님 이름 + 행동 배너', [...seen.H].some(t => /^철수/.test(t)));
  check('체크 배너', /체크/.test(all));
  check('콜 배너 (금액 포함)', /콜[\d,]+/.test(all));
  check('레이즈/베팅 배너 (금액 포함)', /(레이즈|베팅)[\d,]+/.test(all));
  check('폴드 배너', /폴드/.test(all));
  check('종류별 색상 클래스', /act-(check|call|raise|fold)/.test(all));
  check('페이지 오류 없음', !errs.length); if (errs.length) console.log(errs);
  process.exit(fails ? 1 : 0);
})();
