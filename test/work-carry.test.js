// node test/work-carry.test.js — 노동 "짐 나르기": 버튼을 누르고 있는 동안만 1초에 30,000원씩 쌓이고, 떼면 멈춘다. 상한 600,000. 약 25초 (npm i --no-save jsdom)
const { openPage } = require('./jsdom-page');
const errs = [];
const dom = openPage('#work', errs);
const w = dom.window, d = w.document, sleep = ms => new Promise(r => setTimeout(r, ms));
const bal = () => Number(d.querySelector('#balance').textContent.replace(/,/g, ''));
const q = s => d.querySelector(s);
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
const ev = (t, o) => q('[data-hold]').dispatchEvent(Object.assign(new w.Event(t, { bubbles: true, cancelable: true }), o || {}));
const shown = () => Number(q('#g-work [data-p]').textContent.replace(/,/g, ''));
const near = (v, target, tol) => Math.abs(v - target) <= tol;

(async () => {
  check('목록에 짐 나르기가 있다', !!q('[data-job=carry]') && /짐 나르기/.test(q('[data-job=carry]').textContent) && /20초/.test(q('[data-job=carry]').textContent));
  check('머리 쓰는 편의점 계산은 없다', !q('[data-job=cashier]'));
  const start = bal();

  // 안 누르면 안 쌓인다
  q('[data-job=carry]').click();
  check('일하는 화면으로 전환', !q('[data-stage]').hidden && /짐 나르기/.test(q('[data-jname]').textContent));
  await sleep(600); check('누르지 않으면 0원', shown() === 0);

  // 2초 누르고 있기 → 약 60,000
  ev('pointerdown', { button: 0 }); check('누르는 동안 버튼이 눌린 모양', q('[data-hold]').classList.contains('holding'));
  await sleep(2000); ev('pointerup');
  await sleep(150);
  check('2초 누르면 약 60,000원이 쌓인다 (표시 ' + shown() + ')', near(shown(), 60000, 8000));
  const mid = shown();

  // 손을 떼면 멈춘다
  await sleep(1000); check('손을 떼고 1초 기다려도 더 안 쌓인다', shown() === mid);
  check('눌림 표시도 풀린다', !q('[data-hold]').classList.contains('holding'));

  // 손가락이 버튼 밖으로 나가거나 취소되면 멈춘다 (pointerleave / pointercancel)
  ev('pointerdown', { button: 0 }); await sleep(500); ev('pointerleave'); await sleep(900);
  const afterLeave = shown(); await sleep(700);
  check('손가락이 버튼 밖으로 나가면 멈춘다', shown() === afterLeave && afterLeave > mid);
  ev('pointerdown', { button: 0 }); await sleep(500); ev('pointercancel'); await sleep(700);
  const afterCancel = shown(); await sleep(500);
  check('터치가 취소되면 멈춘다', shown() === afterCancel && afterCancel > afterLeave);

  // 오른쪽 클릭은 세지 않는다, 키보드(스페이스)로도 누를 수 있다
  const before = shown(); ev('pointerdown', { button: 2 }); await sleep(600); ev('pointerup');
  check('오른쪽 버튼은 안 쌓인다', shown() === before);
  q('[data-hold]').dispatchEvent(new w.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })); await sleep(600);
  q('[data-hold]').dispatchEvent(new w.KeyboardEvent('keyup', { key: ' ', bubbles: true, cancelable: true })); await sleep(150);
  check('스페이스로도 누를 수 있다', shown() > before + 10000);

  // 누르고 있는 채로 그만두면 그때까지 쌓인 만큼 받는다
  ev('pointerdown', { button: 0 }); await sleep(1000);
  const got = bal(); q('[data-quit]').click();
  const paid = bal() - start;
  check('누르는 중에 그만둬도 쌓인 만큼 받는다 (' + paid + ')', paid > 120000 && paid % 1000 === 0 && /원을 받았어/.test(q('[data-result]').textContent));
  check('그만둔 뒤에는 더 안 오른다', (await sleep(800), bal() === start + paid));

  // 20초 내내 누르고 있으면 자동 종료 + 상한 600,000
  await sleep(1300);
  const b2 = bal(); q('[data-job=carry]').click(); ev('pointerdown', { button: 0 });
  await sleep(20500);
  const gain = bal() - b2;
  check('20초 내내 누르면 자동 종료, 약 600,000 (' + gain + ')', !q('[data-list]').hidden && gain >= 585000 && gain <= 600000);
  check('끝난 뒤 총 번 돈 표시', q('[data-earned]').textContent === (paid + gain).toLocaleString('ko-KR'));
  check('페이지 오류 없음', !errs.length); if (errs.length) console.log(errs);
  process.exit(fails ? 1 : 0);
})();
