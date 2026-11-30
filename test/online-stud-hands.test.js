// node test/online-stud-hands.test.js — 방장 1 + 손님 1. 비공개 카드 메시지가 유실돼도(처음 2장 / 마지막 7번째 카드) 손님이 다시 받아와야 한다. (npm i --no-save jsdom)
const { openPage, sleep } = require('./jsdom-page');
const errs = [];
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
async function join(name) {
  const dom = openPage('#online', errs), d = dom.window.document;
  d.querySelector('#player-name').value = name; d.querySelector('#player-name').dispatchEvent(new dom.window.Event('change'));
  d.querySelector('.modal [data-close]') && d.querySelector('.modal [data-close]').click();
  return { d, w: dom.window };
}
const until = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (fn()) return true; } catch (e) {} await sleep(80); } return false; };
const mine = P => [...P.d.querySelectorAll('#g-online .seat-me .hand .card.dn')].filter(c => !c.classList.contains('back')).length;
const msg = P => P.d.querySelector('#g-online [data-msg]').textContent;
const callAll = Ps => Ps.forEach(P => { const c = P.d.querySelector('#g-online [data-a=call]'); if (c) c.click(); });

(async () => {
  const H = await join('방장'), G = await join('철수');
  H.w.__dropHand = 1;                                          // 방장이 보내는 첫 비공개 카드 메시지를 유실시킨다
  H.d.querySelector('#on-game').value = 'stud';
  H.d.querySelector('#g-online [data-create]').click();
  await until(() => H.d.querySelector('[data-code]').textContent);
  G.d.querySelector('#on-code').value = H.d.querySelector('[data-code]').textContent;
  G.d.querySelector('#g-online [data-join]').click();
  check('손님 입장', await until(() => !G.d.querySelector('#g-online [data-table]').hidden));

  // 1) 처음 2장 유실 → 다시 요청해서 받는다
  let got2 = false; const t1 = Date.now();
  while (Date.now() - t1 < 15000 && !got2) { callAll([H, G]); if (mine(G) >= 2 && /카드/.test(msg(G))) got2 = true; await sleep(100); }
  check('첫 비공개 카드 메시지가 유실돼도 손님이 다시 받아 2장을 본다 (유실 남은 횟수 ' + H.w.__dropHand + ')', got2 && H.w.__dropHand === 0);

  // 2) 마지막 7번째 카드 유실 → 3장이 되도록 다시 요청한다
  let tested = false, got3 = false, hands = 0, lastResolved = false;
  const t2 = Date.now();
  while (Date.now() - t2 < 90000 && !got3 && hands < 6) {
    if (!tested && /6번째 카드/.test(msg(H)) && !/다이/.test(G.d.querySelector('#g-online .seat-me .pnote').textContent)) { H.w.__dropHand = 1; tested = true; }
    callAll([H, G]);
    if (tested && mine(G) >= 3) got3 = true;
    const resolved = !!H.d.querySelector('#g-online .pnote.res');
    if (resolved && !lastResolved) { hands++; if (!tested || !got3) tested = false; }   // 이 판에서 못 시험했으면 다음 판에서
    lastResolved = resolved;
    await sleep(100);
  }
  check('7번째 비공개 카드 메시지를 실제로 유실시켰고(남은 유실 횟수 ' + H.w.__dropHand + '), 손님이 3장째를 다시 받는다', got3 && H.w.__dropHand === 0);
  console.log(errs.length ? 'ERRORS ' + JSON.stringify(errs) : '   no page errors');
  check('페이지 오류 없음', !errs.length);
  console.log(fails ? 'online-stud-hands FAIL' : 'online-stud-hands OK');
  process.exit(fails ? 1 : 0);
})();
