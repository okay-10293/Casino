// node test/online-stud-ui.test.js — 방장 1 + 손님 2가 실제 화면으로 7포커 방을 만들고 두 판을 친다. (npm i --no-save jsdom)
// 확인: 남의 비공개 카드는 안 보임 / 내 비공개 카드는 보임 / 공개 카드는 모든 화면에서 같음 / 쇼다운 공개 / 칩 보존
const { openPage, sleep } = require('./jsdom-page');
const errs = [];
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };

async function join(name) {
  const dom = openPage('#online', errs), d = dom.window.document;
  d.querySelector('#player-name').value = name;
  d.querySelector('#player-name').dispatchEvent(new dom.window.Event('change'));
  d.querySelector('.modal [data-close]') && d.querySelector('.modal [data-close]').click();
  return { name, d, w: dom.window, bal: () => Number(d.querySelector('#balance').textContent.replace(/,/g, '')) };
}
const until = async (fn, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (fn()) return true; } catch (e) {} await sleep(80); } return false; };
const on = (P, s) => P.d.querySelector('#g-online ' + s), onAll = (P, s) => [...P.d.querySelectorAll('#g-online ' + s)];
const cardText = c => c.textContent;
// 한 화면의 좌석별 카드: { 이름: { up:[..], faces:n(앞면 비공개), backs:n(뒷면 비공개), folded } }
function seatsOf(P) {
  const out = {};
  onAll(P, '.pseat').forEach(s => {
    const name = s.querySelector('.pn').textContent.replace(' (나)', '');
    const cs = [...s.querySelectorAll('.hand .card')];
    out[name] = {
      up: cs.filter(c => !c.classList.contains('dn')).map(cardText),
      faces: cs.filter(c => c.classList.contains('dn') && !c.classList.contains('back')).length,
      backs: cs.filter(c => c.classList.contains('dn') && c.classList.contains('back')).length,
      folded: s.classList.contains('folded'), mine: s.classList.contains('me'), res: !!s.querySelector('.pnote.res')
    };
  });
  return out;
}

(async () => {
  const H = await join('방장'), G1 = await join('철수'), G2 = await join('영희');
  const all = [H, G1, G2], start = all.map(P => P.bal());

  // 대기실 안내에 7포커 설명이 있고, 게임 선택에 7포커가 있다
  check('방 만들기 게임 선택에 7포커가 있다', !!H.d.querySelector('#on-game [data-v=stud]') && /7포커/.test(H.d.querySelector('#on-game [data-v=stud]').textContent));
  check('대기실 도움말에 7포커 설명이 있다', /7포커가 처음이면/.test(H.d.querySelector('#g-online [data-help]').textContent));

  H.d.querySelector('#on-game').value = 'stud';
  H.d.querySelector('#g-online [data-title]').value = '7포커방';
  H.d.querySelector('#g-online [data-create]').click();
  check('방이 만들어짐', await until(() => on(H, '[data-code]').textContent));
  check('방 화면: 게임 이름 7포커, 족보 표에 7포커 설명, 가운데 공용 카드 영역은 숨김', /7포커/.test(on(H, '[data-gamename]').textContent) && /마지막까지 공개되는 카드는 4장/.test(on(H, '[data-ranks]').textContent) && on(H, '[data-board]').hidden);
  check('구경하는 사람의 대기실 목록에 "7포커"로 표시', await until(() => onAll(G1, '[data-rooms] .room').some(r => /7포커방/.test(r.textContent) && /· 7포커 ·/.test(r.textContent))));
  const code = on(H, '[data-code]').textContent;
  for (const P of [G1, G2]) { on(P, '#on-code').value = code; P.d.querySelector('.buyin-pick input').value = 300000; on(P, '[data-join]').click(); }
  H.d.querySelector('.buyin-pick input').value = 300000;
  check('손님 둘이 코드로 입장', await until(() => all.every(P => !on(P, '[data-table]').hidden)));
  check('손님 화면에도 7포커 방으로 보임', all.every(P => /7포커/.test(on(P, '[data-gamename]').textContent)));

  // 두 판을 친다
  let hands = 0, sawSitOut = false, wasResolved = false, sawMyFaces = 0, leakCount = 0, checkedEnd = 0, raised = 0, sawBoss = 0, maxCards = 0;
  const t0 = Date.now();
  while (hands < 2 && Date.now() - t0 < 120000) {
    for (const P of all) {
      const call = on(P, '[data-a=call]');
      if (call) { const rs = on(P, '[data-ctrl] [data-set]'); if (rs && Math.random() < 0.25) { rs.click(); on(P, '[data-a=raise]').click(); raised++; } else call.click(); }
      if (on(P, '.dbtn.boss')) sawBoss++;
    }
    if (onAll(H, '.pseat').some(x => /다음 판부터/.test(x.textContent))) sawSitOut = true;
    const views = all.map(seatsOf);
    // 진행 중(아직 결과 없음)에는 남의 비공개 카드가 앞면으로 보이면 안 되고, 내 것은 앞면으로 보인다
    views.forEach((v, i) => {
      const resolved = Object.values(v).some(s => s.res);
      Object.entries(v).forEach(([name, s]) => {
        if (!s.mine && !resolved && s.faces > 0) leakCount++;
        if (s.mine && s.faces >= 2) sawMyFaces++;
        maxCards = Math.max(maxCards, s.up.length + s.faces + s.backs);
      });
    });
    const resolvedAll = views.every(v => Object.values(v).some(s => s.res));
    if (resolvedAll && !wasResolved) {
      wasResolved = true; hands++;
      await sleep(400);                                    // 마지막 상태가 모든 화면에 도착할 시간
      const vs = all.map(seatsOf);
      const names = Object.keys(vs[0]);
      check('판 ' + hands + ': 세 화면 모두 같은 3명이 보임', vs.every(v => Object.keys(v).sort().join() === names.slice().sort().join()) && names.length === 3);
      check('판 ' + hands + ': 모든 화면에서 각자의 공개 카드가 같음', names.every(n => vs.every(v => v[n].up.join() === vs[0][n].up.join())));
      const alive = names.filter(n => !vs[0][n].folded && vs[0][n].up.length > 0);   // 중간 입장해서 이번 판 카드를 못 받은 사람은 제외
      const everyoneFolded = /전원 다이/.test(on(H, '[data-msg]').textContent);
      if (!everyoneFolded && alive.length > 1) {
        const okShow = alive.every(n => vs.every(v => v[n].up.length === 4 && v[n].faces === 3 && v[n].backs === 0));
        check('판 ' + hands + ': 쇼다운 — 남은 사람은 모든 화면에서 7장(공개 4 + 비공개 3 앞면)이 보임', okShow);
        if (!okShow) { console.log('   디버그 alive=', alive, '\n', JSON.stringify(vs.map(v => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, [x.up.length, x.faces, x.backs, x.folded ? 'F' : '', x.res ? 'R' : ''].join('/')])))), '\n   msg=', on(H, '[data-msg]').textContent); }
        checkedEnd++;
      } else console.log('   (판 ' + hands + ': 전원 다이로 끝나 쇼다운 확인은 건너뜀)');
      if (hands === 1) check('중간에 들어온 사람(카드 없음)은 판이 진행되는 동안 "다음 판부터"로 표시됐다', !names.some(n => vs[0][n].up.length === 0) || sawSitOut);
      check('판 ' + hands + ': 결과 문구가 방장·손님 화면에서 같음', on(H, '[data-msg]').textContent === on(G1, '[data-msg]').textContent && on(G1, '[data-msg]').textContent === on(G2, '[data-msg]').textContent);
    }
    if (!resolvedAll) wasResolved = false;
    await sleep(80);
  }
  check('두 판을 끝까지 쳤다', hands >= 2);
  check('진행 중 남의 비공개 카드가 앞면으로 보인 적이 없다', leakCount === 0);
  check('내 비공개 카드는 내 화면에 앞면으로 보인다', sawMyFaces > 0);
  check('카드는 최대 7장까지 늘어난다', maxCards === 7);
  check('보스 표시가 나왔다', sawBoss > 0);
  console.log('   레이즈 시도', raised, '회, 쇼다운 확인', checkedEnd, '판');

  // 퇴장: 손님 둘 → 방장. 칩이 새로 생기거나 사라지지 않아야 한다 (포커는 칩 이동만 있다)
  for (const P of [G1, G2]) {
    check(P.name + ': 판 사이에 나가기 버튼', await until(() => { const b = on(P, '[data-ctrl] .actions button:last-child'); return b && /나가기/.test(b.textContent); }, 20000));
    on(P, '[data-ctrl] .actions button:last-child').click();
    check(P.name + ': 로비로 돌아감', await until(() => !on(P, '[data-lobby]').hidden));
  }
  await until(() => { const b = on(H, '[data-ctrl] .actions button:last-child'); if (b && /나가기/.test(b.textContent)) { b.click(); return true; } return false; }, 30000);
  check('방장도 로비로', await until(() => !on(H, '[data-lobby]').hidden));
  const end = all.map(P => P.bal());
  console.log('   지갑', start, '→', end);
  check('칩 보존: 세 사람 지갑 합계가 그대로', end.reduce((a, b) => a + b, 0) === start.reduce((a, b) => a + b, 0));

  check('페이지 오류 없음', !errs.length); if (errs.length) console.log(errs);
  console.log(fails ? 'online-stud-ui FAIL' : 'online-stud-ui OK');
  process.exit(fails ? 1 : 0);
})();
