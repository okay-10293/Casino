// node test/bust-prompt.test.js — 온라인에서 칩이 다 떨어지면 "방을 나갈까요 / 지갑에서 더 충전할까요" 창이 뜨고,
// 방을 나가지 않고 충전해서 이어 하거나, 나가도 지갑이 그대로인지 본다. 블랙잭 대결과 홀덤 둘 다. (npm i --no-save jsdom)
// 덱을 고정해서(방장의 Casino.Cards.shuffled를 갈아 끼움) 손님이 항상 지게 만든다.
const { openPage, sleep } = require('./jsdom-page');
const errs = [], fails = [];
const check = (cond, msg) => { if (!cond) { fails.push(msg); console.log('  ✗', msg); } else console.log('  ✓', msg); };
async function waitFor(fn, ms = 25000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) return true; await sleep(100); } return false; }
function join(name) {
  const dom = openPage('#online', errs); const d = dom.window.document;
  d.querySelector('#player-name').value = name; d.querySelector('#player-name').dispatchEvent(new dom.window.Event('change'));
  d.querySelector('.modal [data-close]').click();
  return { d, w: dom.window, bal: () => Number(d.querySelector('#balance').textContent.replace(/,/g, '')) };
}
const setV = (P, el, v) => { el.value = v; el.dispatchEvent(new P.w.Event('input')); };   // 입력창은 input 이벤트로 값을 읽는다
const R = { A: 14, K: 13, Q: 12, J: 11 };
const filler = () => Array.from({ length: 40 }, () => ({ r: 2, s: 1 }));
const deckOf = cs => () => filler().concat(cs.map(([r, s]) => ({ r: R[r] || r, s })).reverse());   // 앞에 적은 카드부터 뽑힌다
const modalOf = P => P.d.querySelector('#g-online .bust-box') && P.d.querySelector('#g-online .bust-box').closest('.modal');
const shown = P => { const m = modalOf(P); return !!m && !m.hidden; };

async function scenario(label, game, deck, hostBuyin, guestBuyin, playUntil) {
  console.log('■', label);
  const H = join('방장'), G = join('철수');
  H.w.Casino.Cards.shuffled = deck;
  H.d.querySelector('#on-game').value = game;
  setV(H, H.d.querySelector('#g-online [data-buyin] input'), hostBuyin);
  H.d.querySelector('#g-online [data-create]').click();
  await waitFor(() => H.d.querySelector('[data-code]').textContent);
  G.d.querySelector('#on-code').value = H.d.querySelector('[data-code]').textContent;
  setV(G, G.d.querySelector('#g-online [data-buyin] input'), guestBuyin);
  G.d.querySelector('#g-online [data-join]').click();
  check(await waitFor(() => !G.d.querySelector('#g-online [data-table]').hidden), '손님이 입장했다');
  const g0 = G.bal(); check(g0 === 1000000 - guestBuyin, '입장하면 바이인만큼 지갑에서 빠진다 (' + g0 + ')');

  const drive = async cond => {       // 방장/손님이 자기 차례에 정해진 행동을 한다
    const t0 = Date.now();
    while (Date.now() - t0 < 40000 && !cond()) { playUntil(H, G); await sleep(120); }
    return cond();
  };
  // ── 1번째 파산: 창이 뜬다
  check(await drive(() => shown(G)), '칩이 다 떨어지면 손님에게 "방을 나갈까요 / 충전할까요" 창이 뜬다');
  const m = modalOf(G);
  check(/칩이 다 떨어졌어요/.test(m.textContent) && /방을 나갈까요/.test(m.textContent), '창에 질문이 적혀 있다');
  check(/방 나가기/.test(m.textContent) && /충전하고 계속하기/.test(m.textContent), '"방 나가기"와 "충전하고 계속하기" 선택지가 있다');
  check(new RegExp(G.bal().toLocaleString('ko-KR')).test(m.querySelector('[data-bwallet]').textContent), '지갑 잔액이 표시된다');
  check(!shown(H), '방장에게는 창이 안 뜬다');

  // 닫으면 구경 모드: 안내와 "칩 충전하기" 버튼이 남고, 누르면 창이 다시 뜬다
  m.querySelector('[data-bclose]').click();
  check(!shown(G), '"잠깐 구경할게요"로 창을 닫을 수 있다');
  await sleep(1800);
  check(!shown(G), '닫은 뒤에 저절로 다시 뜨지 않는다');
  const reopen = [...G.d.querySelectorAll('#g-online [data-ctrl] button')].find(b => /칩 충전하기/.test(b.textContent));
  check(!!reopen, '컨트롤 영역에 "칩 충전하기" 버튼이 남아 있다');
  reopen.click(); check(shown(G), '"칩 충전하기"를 누르면 창이 다시 뜬다');

  // 너무 적게 / 너무 많이 충전하려 하면 거절
  const input = m.querySelector('.buyin-pick input');
  setV(G, input, 100); m.querySelector('[data-bcharge]').click();
  check(shown(G) && G.bal() === g0, '최소 금액 미만이면 충전되지 않는다');

  // 충전: 방을 나가지 않고 지갑에서 가져온다
  setV(G, input, guestBuyin); m.querySelector('[data-bcharge]').click();
  check(await waitFor(() => !shown(G) && G.bal() === g0 - guestBuyin, 8000), '충전하면 창이 닫히고 지갑에서 ' + guestBuyin + '이 빠진다 (' + G.bal() + ')');
  check(!G.d.querySelector('#g-online [data-table]').hidden, '방에 그대로 남아 있다');

  // ── 2번째 파산: 이번엔 방 나가기
  check(await drive(() => shown(G)), '충전해서 다시 해도 또 떨어지면 창이 다시 뜬다');
  const before = G.bal();
  modalOf(G).querySelector('[data-bleave]').click();
  check(await waitFor(() => !G.d.querySelector('#g-online [data-lobby]').hidden && G.d.querySelector('#g-online [data-table]').hidden, 8000), '"방 나가기"를 누르면 로비로 돌아간다');
  check(G.bal() === before, '나가도 지갑은 그대로다 (' + before + ' → ' + G.bal() + ')');
  check(!shown(G), '창이 닫혀 있다');
  // 방장은 남은 칩을 들고 나온다
  await waitFor(() => { const b = [...H.d.querySelectorAll('#g-online [data-ctrl] button')].find(x => /나가기/.test(x.textContent)); if (b) { b.click(); return true; } return false; }, 8000);
  await waitFor(() => !H.d.querySelector('#g-online [data-lobby]').hidden, 8000);
  const total = H.bal() + G.bal();
  check(total === 2000000, '두 사람 지갑 합계가 그대로다 (' + total + ')');
}

(async () => {
  // 블랙잭 대결: 방장 10+K=20 / 손님 10+2=12 → 손님은 멈추기만 해도 진다. 2판 모두 같은 카드.
  const bjCards = [[10, 0], ['K', 1], [10, 2], [2, 3], [10, 0], ['K', 1], [10, 2], [2, 3]];
  const click = (P, sel) => { const b = P.d.querySelector('#g-online ' + sel); if (b && !b.disabled) { b.click(); return true; } return false; };
  await scenario('블랙잭 대결', 'blackjack', deckOf(bjCards), 300000, 10000, (H, G) => {
    click(H, '[data-ok]'); click(G, '[data-ok]');
    click(H, '[data-a=stand]'); click(G, '[data-a=stand]');
  });
  // 홀덤: 방장 A♠A♥ / 손님 2♣7♦ / 보드 K♦ 9♣ 6♠ 4♥ J♦ → 방장 승. 손님은 최소 바이인(블라인드만큼)이라 올인된다
  const hdCards = [['A', 0], ['A', 1], [2, 3], [7, 2], ['K', 2], [9, 3], [6, 0], [4, 1], ['J', 2]];
  await scenario('텍사스 홀덤', 'holdem', deckOf(hdCards), 300000, 2000, (H, G) => {
    click(H, '[data-a=call]'); click(G, '[data-a=call]');
  });

  console.log(errs.length ? 'ERRORS ' + JSON.stringify(errs) : 'no page errors');
  const ok = !fails.length && !errs.length;
  console.log(ok ? 'bust-prompt OK' : 'bust-prompt FAIL: ' + fails.join(' / '));
  process.exit(ok ? 0 : 1);
})();
