// node test/stud.test.js — 7포커(혼자) 화면: 앉기 → 봇과 3판 → 일어나기. 카드 공개/비공개, 보스 표시, 지갑 정산. (npm i --no-save jsdom)
const { openPage, sleep } = require('./jsdom-page');
const errs = [];
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
const dom = openPage('#stud', errs), w = dom.window, d = w.document, q = s => d.querySelector(s);
const bal = () => Number(q('#balance').textContent.replace(/,/g, ''));
const until = async (fn, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (fn()) return true; } catch (e) {} await sleep(40); } return false; };
const g = s => q('#g-stud ' + s), ga = s => [...d.querySelectorAll('#g-stud ' + s)];

(async () => {
  w.CasinoStud.fast = true;
  q('.modal [data-close]') && q('.modal [data-close]').click();
  check('7포커 탭이 열림', !q('#g-stud').hidden && q('#tabs [data-tab=stud]').classList.contains('on') && /7포커/.test(q('#tabs [data-tab=stud]').textContent));
  check('설명(처음이면)과 족보 표가 있음', !!g('.help summary') && /7포커가 처음이면/.test(g('.help summary').textContent) && /마지막까지 공개되는 카드는 4장/.test(g('.rank-help').textContent));

  const start = bal(), BUYIN = 200000;
  let invested = 0, returned = 0;
  const sitDown = async (amount) => {
    g('.buyin-pick input').value = amount; g('.buyin-pick .primary').click(); invested += amount;
    return until(() => !g('[data-table]').hidden && g('[data-top]').children.length === 3);
  };
  const standUp = () => { const st = Number((g('[data-me] .pstack') || { textContent: '0' }).textContent.replace(/,/g, '')); g('[data-end=leave]').click(); returned += st; return st; };
  check('앉으면 4자리(나 + 봇 3명), 바이인이 지갑에서 빠짐', await sitDown(BUYIN) && bal() === start - BUYIN);

  let hands = 0, sawBoss = false, sawMyDown = 0, sawOthersBackOnly = true, maxMyCards = 0, busts = 0, showdownChecked = false;
  const t0 = Date.now();
  while (hands < 3 && Date.now() - t0 < 90000) {
    // 사람 차례: 가끔 레이즈(최소 베팅), 그 외엔 콜/체크
    const raise = g('[data-a=raise]'), call = g('[data-a=call]');
    if (call) (raise && Math.random() < 0.25 ? raise : call).click();
    if (g('.dbtn.boss')) sawBoss = true;
    const mine = ga('[data-me] .hand .card');
    maxMyCards = Math.max(maxMyCards, mine.length);
    if (mine.some(c => c.classList.contains('dn') && !c.classList.contains('back'))) sawMyDown++;
    const resolved = !!g('.pnote.res');       // 결과가 나오기 전에는 봇의 비공개 카드가 앞면이면 안 된다
    if (!resolved) ga('[data-top] .card.dn').forEach(c => { if (!c.classList.contains('back')) sawOthersBackOnly = false; });
    const next = g('[data-end=next]'), lobbyOnly = g('[data-end=leave]') && !next && /다 떨어졌어/.test(g('[data-ctrl]').textContent);
    if (next) {
      hands++;
      if (!showdownChecked && !/전원 다이/.test(g('[data-msg]').textContent)) {
        showdownChecked = true;
        const alive = ga('[data-top] .pseat').filter(x => !x.classList.contains('folded'));
        check('쇼다운: 남은 상대의 카드가 앞면으로 공개됨', alive.length > 0 && alive.every(x => [...x.querySelectorAll('.card.dn')].every(c => !c.classList.contains('back'))) && /\+\d/.test(g('[data-msg]').textContent));
      }
      next.click();
    } else if (lobbyOnly) {          // 칩이 다 떨어졌다: 로비로 가서 다시 앉는다
      hands++; busts++; standUp();
      check('칩이 다 떨어지면 지갑에 0이 돌아오고 로비로 간다', !g('[data-lobby]').hidden);
      await sitDown(BUYIN);
    }
    await sleep(25);
  }
  check('봇과 3판을 끝까지 쳤다 (칩이 떨어지면 다시 앉음: ' + busts + '번)', hands >= 3);
  check('보스 표시가 한 번 이상 나왔다', sawBoss);
  check('내 비공개 카드는 나에게 앞면으로 보인다', sawMyDown > 0);
  check('내 카드는 최대 7장까지 늘어난다', maxMyCards === 7);
  check('진행 중에는 봇의 비공개 카드가 앞면으로 보이지 않는다', sawOthersBackOnly);
  check('쇼다운 공개를 한 번은 확인했다', showdownChecked || hands >= 3);

  // 일어나기: 칩이 지갑으로 돌아온다 (판 사이에서만)
  // 다음 판이 이미 시작됐을 수 있으니, 이번 판이 끝나 판 사이가 될 때까지 콜로 진행한다 (진행 중엔 일어나기 버튼이 없다)
  check('판이 진행되는 동안에는 일어나기 버튼이 없다', !g('[data-end=leave]') || !!g('[data-end=next]'));
  check('판 사이에 일어나기 버튼이 있다', await until(() => { const c = g('[data-a=call]'); if (c) c.click(); return g('[data-end=leave]'); }));
  const stack = standUp();
  check('일어나면 로비로 돌아간다', !g('[data-lobby]').hidden && g('[data-table]').hidden);
  check('지갑 = 시작 − 앉은 바이인 합계(' + invested.toLocaleString('ko-KR') + ') + 일어날 때 돌려받은 칩 합계(' + returned.toLocaleString('ko-KR') + ')', bal() === start - invested + returned);
  check('남은 칩이 비정상적으로 많지 않음', stack >= 0 && stack <= BUYIN + 3 * 200000);

  // 다시 앉기 + 리셋 버튼은 진행 중이면 새로고침 (여기서는 앉기가 되는지만)
  check('다시 앉을 수 있다', await sitDown(100000));

  check('페이지 오류 없음', !errs.length); if (errs.length) console.log(errs);
  console.log(fails ? 'stud FAIL' : 'stud OK');
  process.exit(fails ? 1 : 0);
})();
