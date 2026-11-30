// node test/work-tap.test.js — 전단지 연타: 누르는 순간(포인터/키)에 센다. 클릭과 이중 집계 없음. (npm i --no-save jsdom)
const { openPage } = require('./jsdom-page');
const errs = [];
const dom = openPage('#work', errs);
const w = dom.window, d = w.document, q = s => d.querySelector(s);
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
const count = () => Number(q('#g-work [data-c]').textContent);
const ev = (type, init) => { const e = new w.Event(type, { bubbles: true, cancelable: true }); Object.assign(e, init || {}); return e; };
const down = () => q('[data-tap]').dispatchEvent(ev('pointerdown', { button: 0 }));
const click = () => q('[data-tap]').dispatchEvent(ev('click'));
const key = (k, extra) => { const e = ev('keydown', Object.assign({ key: k, code: k === ' ' ? 'Space' : k, repeat: false }, extra)); d.body.dispatchEvent(e); return e; };
(async () => {
  q('[data-job=flyer]').click();
  for (let i = 0; i < 30; i++) down();                       // 클릭 없이 포인터만 빠르게 30번 (클릭이 합쳐져 사라지는 상황)
  check('포인터 30번 → 30장 (click 없이도 셈)', count() === 30);
  down(); click();                                           // 보통 한 번 탭 = pointerdown + click
  check('pointerdown+click은 1장 (이중 집계 없음)', count() === 31);
  click();                                                   // 포인터 없이 온 click(보조기기/프로그램)도 셈
  check('포인터 없는 click은 1장', count() === 32);
  const e = key(' ');
  check('스페이스 keydown → +1, 기본동작 막음', count() === 33 && e.defaultPrevented);
  key('Enter');
  check('엔터 keydown → +1', count() === 34);
  key(' ', { repeat: true });
  check('키 누르고 있기(repeat)는 안 셈', count() === 34);
  key('a');
  check('다른 키는 안 셈', count() === 34);
  key(' '); click();
  check('키 직후 합성 click은 중복 집계 안 함', count() === 35);
  const p = d.createElement('input'); d.body.appendChild(p);
  p.dispatchEvent(ev('keydown', { key: ' ', code: 'Space', repeat: false }));
  check('입력창에서 친 스페이스는 안 셈', count() === 35);
  const before = Number(d.querySelector('#balance').textContent.replace(/,/g, ''));
  q('[data-quit]').click();
  const after = Number(d.querySelector('#balance').textContent.replace(/,/g, ''));
  check('35장 → +175,000', after - before === 175000);
  key(' ');
  check('일 끝난 뒤 키 입력은 무시 (리스너 해제)', Number(d.querySelector('#balance').textContent.replace(/,/g, '')) === after);
  check('페이지 오류 없음', !errs.length); if (errs.length) console.log(errs);
  process.exit(fails ? 1 : 0);
})();
