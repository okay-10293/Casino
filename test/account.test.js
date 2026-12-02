// node test/account.test.js — 로그인/회원가입/저장 (npm i --no-save jsdom)
// 가짜 서버(casino_signup/login/save/load)를 끼워서: 로그인 전엔 게임이 잠겨 있고, 가입/로그인하면 열리고, 돈·코인이 저장되고 복원되는지 본다.
const { openPage, sleep } = require('./jsdom-page');
const assert = require('assert');

const accounts = {};   // username -> { pass, player_id, name, money, peak, save }
function hookRpc(w) {
  w.CasinoSB.rpc = function (name, a) {
    const ok = d => Promise.resolve({ data: d, error: null }), bad = m => Promise.resolve({ data: null, error: { message: m } });
    if (name === 'casino_signup') {
      if (!/^[a-z0-9_가-힣]{2,12}$/.test(a.p_username)) return bad('bad username');
      if (a.p_password.length < 4) return bad('bad password');
      if (accounts[a.p_username]) return bad('username taken');
      if (Object.values(accounts).some(x => x.player_id === a.p_player_id)) return bad('already linked');
      accounts[a.p_username] = { pass: a.p_password, player_id: a.p_player_id, name: a.p_name, money: a.p_money, peak: a.p_money, save: null };
      const x = accounts[a.p_username]; return ok({ username: a.p_username, player_id: x.player_id, name: x.name, money: x.money, peak: x.peak });
    }
    if (name === 'casino_login') {
      const x = accounts[a.p_username];
      if (!x || x.pass !== a.p_password) return ok({ error: 'bad login' });
      return ok({ username: a.p_username, player_id: x.player_id, name: x.name, money: x.money, peak: x.peak });
    }
    if (name === 'casino_secret') {
      const x = accounts[a.p_username];
      if (!x || x.pass !== a.p_password) return ok({ error: 'bad login' });
      return ok({ secret: x.secret = x.secret || ('00000000-0000-4000-8000-' + String(Object.keys(accounts).indexOf(a.p_username) + 1).padStart(12, '0')) });
    }
    if (name === 'casino_save') { Object.values(accounts).forEach(x => { if (x.player_id === a.p_player_id) x.save = a.p_data; }); return ok(null); }
    if (name === 'casino_load') { const x = Object.values(accounts).find(x => x.player_id === a.p_player_id); return ok(x ? x.save : null); }
    return ok(null);
  };
}
async function loadPage(errs, seed) {
  const dom = openPage('', errs, seed); const w = dom.window;
  hookRpc(w);   // 로그인 창은 클릭할 때 w.CasinoSB.rpc 를 부르므로 지금 갈아 끼워도 된다
  await sleep(100); return w;
}
async function fillAndGo(w, mode, u, p) {
  const box = w.document.getElementById('auth');
  box.querySelector('[data-m=' + mode + ']').click();
  box.querySelector('[data-u]').value = u; box.querySelector('[data-p]').value = p;
  box.querySelector('[data-go]').click(); await sleep(150);
  return box.querySelector('[data-err]').textContent;
}

(async () => {
  const errs = [];

  // 1) 로그아웃 상태: 로그인 창만 보이고 게임은 시작되지 않는다
  let w = await loadPage(errs, { 'okay-casino-session': null });
  assert(w.document.getElementById('auth'), '로그인 창이 있어야 함');
  assert(w.document.documentElement.classList.contains('locked'), '잠금 클래스');
  assert.strictEqual(w.CasinoAuth.ready, false);
  assert.strictEqual(w.document.getElementById('balance').textContent, '0', '게임이 시작되면 안 됨');
  assert(!w.document.querySelector('.modal'), '로그인 전에는 패치노트도 안 뜸');
  console.log('OK 로그인 전 잠금');

  // 2) 입력 검증/없는 계정
  assert(/입력/.test(await fillAndGo(w, 'login', '', '')), '빈 입력');
  assert(/틀렸/.test(await fillAndGo(w, 'login', 'nobody', 'abcd')), '없는 계정');
  assert(/2~12/.test(await fillAndGo(w, 'signup', 'a', 'abcd')), '짧은 아이디');
  assert(/4자/.test(await fillAndGo(w, 'signup', 'okname', 'ab')), '짧은 비밀번호');
  console.log('OK 입력 오류 메시지');

  // 3) 이 기기에 있던 돈/코인이 가입으로 이어진다
  const coins = { BTC: { sats: 500, cost: 700 }, _lev: {} };
  w = await loadPage(errs, { 'okay-casino-session': null, 'okay-casino-v1': JSON.stringify({ v: 2, id: '11111111-1111-4111-8111-111111111111', name: '은혁', money: 2500000, table: 0, peak: 3000000, skip: true }), 'okay-casino-coins-v1': JSON.stringify(coins) });
  const err = await fillAndGo(w, 'signup', 'eunhyuk', 'pw1234');
  assert.strictEqual(err, '', err);
  const acc = accounts.eunhyuk;
  assert(acc && acc.player_id === '11111111-1111-4111-8111-111111111111', '이 기기 id로 가입');
  assert.strictEqual(acc.money, 2500000);
  const ses = JSON.parse(w.localStorage.getItem('okay-casino-session'));
  assert.strictEqual(ses.username, 'eunhyuk');
  assert(/^[0-9a-f-]{36}$/.test(ses.secret || ''), '가입하면 송금·대출용 비밀키도 세션에 저장된다');
  console.log('OK 가입 + 기존 진행 이어받기');

  // 4) 같은 아이디 재가입 거부 / 틀린 비밀번호
  w = await loadPage(errs, { 'okay-casino-session': null });
  assert(/이미 있는/.test(await fillAndGo(w, 'signup', 'eunhyuk', 'zzzz')), '중복 아이디');
  assert(/틀렸/.test(await fillAndGo(w, 'login', 'eunhyuk', 'wrong')), '틀린 비밀번호');
  console.log('OK 중복 아이디/틀린 비밀번호');

  // 5) 로그인한 상태로 게임을 하면 서버에 저장되고, 다른 기기에서 로그인하면 그대로 복원된다
  w = await loadPage(errs, { 'okay-casino-session': JSON.stringify({ username: 'eunhyuk', player_id: acc.player_id }), 'okay-casino-v1': JSON.stringify({ v: 2, id: acc.player_id, name: '은혁', money: 2500000, table: 0, peak: 3000000, skip: true }), 'okay-casino-coins-v1': JSON.stringify(coins) });
  assert(!w.document.getElementById('auth'), '로그인 상태에선 로그인 창이 없음');
  assert.strictEqual(w.document.getElementById('account-name').textContent, 'eunhyuk');
  w.Casino.add(777000);   // 돈이 바뀌면 3초 뒤 저장
  await sleep(3400);
  assert(acc.save && acc.save.state.money === 3277000, '돈 저장: ' + JSON.stringify(acc.save && acc.save.state));
  assert.strictEqual(acc.save.coins.BTC.sats, coins.BTC.sats, '코인 저장'); assert.strictEqual(acc.save.coins.BTC.cost, coins.BTC.cost, '코인 저장');
  console.log('OK 변경 후 자동 저장');

  w = await loadPage(errs, { 'okay-casino-session': null });   // 새 기기(빈 저장소)
  assert.strictEqual(await fillAndGo(w, 'login', 'eunhyuk', 'pw1234'), '');
  assert(/^[0-9a-f-]{36}$/.test(JSON.parse(w.localStorage.getItem('okay-casino-session')).secret || ''), '로그인하면 비밀키를 받아 저장한다');
  assert.strictEqual(w.CasinoAuth.secret, null, '새로고침 전(로그인 창 상태)에는 아직 비밀키가 노출되지 않는다');
  const st = JSON.parse(w.localStorage.getItem('okay-casino-v1')), cn = JSON.parse(w.localStorage.getItem('okay-casino-coins-v1'));
  assert.strictEqual(st.money, 3277000); assert.strictEqual(st.id, acc.player_id); assert.strictEqual(st.skip, true);
  assert.strictEqual(cn.BTC.sats, coins.BTC.sats); assert.strictEqual(cn.BTC.cost, coins.BTC.cost);
  console.log('OK 새 기기 로그인 복원');

  // 6) 로그아웃: 저장하고 세션/지갑을 지운다 (버튼 두 번)
  w = await loadPage(errs, { 'okay-casino-session': JSON.stringify({ username: 'eunhyuk', player_id: acc.player_id }), 'okay-casino-v1': JSON.stringify({ v: 2, id: acc.player_id, name: '은혁', money: 1, table: 0, peak: 3277000, skip: false }) });
  const out = w.document.getElementById('logout-btn');
  out.click(); assert.strictEqual(out.textContent, '한 번 더'); out.click(); await sleep(300);
  assert.strictEqual(w.localStorage.getItem('okay-casino-session'), null);
  assert.strictEqual(w.localStorage.getItem('okay-casino-v1'), null);
  assert.strictEqual(acc.save.state.money, 1, '로그아웃 전에 마지막 값 저장');
  console.log('OK 로그아웃');

  const real = errs.filter(e => !/navigation|reload/i.test(String(e)));   // jsdom은 location.reload()를 지원하지 않아 알림만 남긴다
  assert.strictEqual(real.length, 0, '페이지 오류: ' + real.join('\n'));
  console.log('전부 통과');
  process.exit(0);
})().catch(e => { console.error('FAIL', e); process.exit(1); });
