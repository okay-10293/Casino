// node test/bank.test.js — 송금·대출 화면: 두 사람(lee=빌려주는 사람, bae=빌리는 사람)이 실제 화면으로 돈 보내기/대출 제안/수락/상환/거절/취소를 한다.
// 서버는 SQL 함수(casino_bank_*)와 같은 규칙의 메모리 가짜 서버: 이자는 수락한 순간부터 6시간마다 남은 빚에 복리. db.t 로 시간을 흘려보낸다. (npm i --no-save jsdom)
const { openPage, sleep } = require('./jsdom-page');
const assert = require('assert');
const errs = [], fails = [];
const check = (cond, msg) => { if (!cond) { fails.push(msg); console.log('  ✗', msg); } else console.log('  ✓', msg); };

const PID = { lee: '00000000-0000-4000-8000-00000000000a', bae: '00000000-0000-4000-8000-00000000000b' };
const SEC = { lee: '00000000-0000-4000-8000-0000000000a1', bae: '00000000-0000-4000-8000-0000000000b1' };
const H6 = 6 * 3600e3;
const db = { mail: [], loans: [], seq: 1, lid: 1, t: 0 };      // t: 가짜 현재 시각(ms)
function accrue(l) {                                              // 6시간 단위 복리 (실제 SQL의 casino__accrue와 같은 계산)
  const k = Math.floor((db.t - l.accAt) / H6);
  if (k <= 0 || l.rate <= 0 || l.balance <= 0) return { balance: l.balance, accAt: l.accAt };
  return { balance: Math.min(Math.floor(l.balance * Math.pow(1 + l.rate / 100, k) + 1e-6), 1e12), accAt: l.accAt + k * H6 };
}
const who = secret => Object.keys(SEC).find(u => SEC[u] === secret);
function server(name, a) {
  const me = who(a.p_secret); if (!me) return { error: 'bad session' };
  const other = u => Object.keys(PID).find(x => x === String(u || '').trim().toLowerCase());
  const amountOk = n => Number.isInteger(n) && n >= 1 && n <= 1e12;
  if (name === 'casino_bank_send') {
    if (!amountOk(a.p_amount)) return { error: 'bad amount' }; const t = other(a.p_to); if (!t) return { error: 'no user' }; if (t === me) return { error: 'self' };
    db.mail.push({ id: db.seq++, to: t, kind: 'gift', amount: a.p_amount, from_name: me, claimed: false }); return { ok: true, to: t };
  }
  if (name === 'casino_bank_offer') {
    if (!amountOk(a.p_amount)) return { error: 'bad amount' }; if (!(a.p_rate >= 0 && a.p_rate <= 100)) return { error: 'bad rate' };
    const t = other(a.p_to); if (!t) return { error: 'no user' }; if (t === me) return { error: 'self' };
    if (db.loans.filter(l => l.lender === me && l.status === 'offered').length >= 10) return { error: 'too many' };
    const l = { id: 'loan-' + db.lid++, lender: me, borrower: t, lender_name: me, borrower_name: t, principal: a.p_amount, rate: a.p_rate, balance: a.p_amount, accAt: 0, repaid: 0, status: 'offered' };
    db.loans.push(l); return { ok: true, id: l.id, to: t };
  }
  const loan = db.loans.find(l => l.id === a.p_loan);
  if (name === 'casino_bank_respond') {
    if (!loan || loan.borrower !== me || loan.status !== 'offered') return { error: 'not available' };
    if (a.p_accept) { loan.status = 'active'; loan.balance = loan.principal; loan.accAt = db.t; db.mail.push({ id: db.seq++, to: me, kind: 'loan_in', amount: loan.principal, from_name: loan.lender_name, claimed: false }); return { ok: true, accepted: true, principal: loan.principal, rate: loan.rate }; }
    loan.status = 'declined'; db.mail.push({ id: db.seq++, to: loan.lender, kind: 'refund', amount: loan.principal, from_name: loan.borrower_name, claimed: false }); return { ok: true, accepted: false };
  }
  if (name === 'casino_bank_cancel') {
    if (!loan || loan.lender !== me || loan.status !== 'offered') return { error: 'not available' };
    loan.status = 'cancelled'; db.mail.push({ id: db.seq++, to: me, kind: 'refund', amount: loan.principal, from_name: '', claimed: false }); return { ok: true };
  }
  if (name === 'casino_bank_repay') {
    if (!loan || loan.borrower !== me || loan.status !== 'active') return { error: 'not available' };
    const ac = accrue(loan), pay = a.p_all ? ac.balance : a.p_amount;
    if (!amountOk(pay) || pay > ac.balance) return { error: 'bad amount', remaining: ac.balance };
    loan.balance = ac.balance - pay; loan.accAt = ac.accAt; loan.repaid += pay; if (loan.balance === 0) loan.status = 'paid';
    db.mail.push({ id: db.seq++, to: loan.lender, kind: 'repay_in', amount: pay, from_name: loan.borrower_name, claimed: false }); return { ok: true, paid: pay, remaining: loan.balance };
  }
  if (name === 'casino_bank_sync') {
    const mail = db.mail.filter(m => m.to === me && !m.claimed); mail.forEach(m => { m.claimed = true; });
    const loans = db.loans.filter(l => l.lender === me || l.borrower === me).map(l => ({ id: l.id, role: l.lender === me ? 'lender' : 'borrower', lender_name: l.lender_name, borrower_name: l.borrower_name, principal: l.principal, rate: l.rate, balance: l.status === 'active' ? accrue(l).balance : l.balance, next_at: l.status === 'active' ? new Date(Date.now() + 3 * 3600e3).toISOString() : null, repaid: l.repaid, status: l.status })).reverse();
    return { mail: mail.map(m => ({ id: m.id, kind: m.kind, amount: m.amount, from_name: m.from_name })), loans };
  }
  return null;
}
function page(user, seedSession) {
  const seed = { 'okay-casino-session': seedSession === undefined ? JSON.stringify({ username: user, player_id: PID[user], secret: SEC[user] }) : seedSession };
  const dom = openPage('#bank', errs, seed); const w = dom.window, d = w.document;
  w.CasinoSB.rpc = (name, a) => Promise.resolve({ data: server(name, a || {}), error: null });
  const P = {
    w, d, user,
    q: s => d.querySelector('#g-bank ' + s),
    bal: () => Number(d.querySelector('#balance').textContent.replace(/,/g, '')),
    toast: () => d.querySelector('#toast').textContent,
    sync: async () => { await w.CasinoAuth.bankSync(); await sleep(30); },
    fill(to, amt, rate) {
      const set = (el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
      set(P.q('[data-to]'), to); set(P.q('[data-amt]'), amt); if (rate !== undefined) set(P.q('[data-rate]'), rate);
    },
    mode(m) { [...P.d.querySelectorAll('#g-bank .seg button')].find(b => b.dataset.v === m).click(); },
    async go(twice = true) { P.q('[data-go]').click(); if (twice) { await sleep(20); P.q('[data-go]').click(); } await sleep(120); },
    text: s => P.q(s).textContent
  };
  return P;
}
const sumBal = (...ps) => ps.reduce((t, p) => t + p.bal(), 0);

(async () => {
  const L = page('lee'), B = page('bae');
  await sleep(100);
  const start = sumBal(L, B), l0 = L.bal(), b0 = B.bal();
  check(!!L.d.querySelector('#tabs [data-tab=bank]'), '송금·대출 탭이 있다');
  check(!L.q('[data-offers-p]') || L.q('[data-offers-p]').hidden, '받은 제안이 없으면 그 칸이 숨겨져 있다');

  console.log('— 입력 검사');
  L.fill('', 5000); await L.go(false); check(/아이디/.test(L.text('[data-msg]')), '아이디가 비면 안내한다');
  L.fill('lee', 5000); await L.go(false); check(/자기 자신/.test(L.text('[data-msg]')), '자기 자신에게는 못 보낸다');
  L.fill('bae', 500); await L.go(false); check(/1,000/.test(L.text('[data-msg]')), '최소 금액 미만이면 안내한다');
  L.fill('bae', l0 + 1); await L.go(false); check(/부족/.test(L.text('[data-msg]')), '지갑보다 많이 보낼 수 없다');
  L.fill('nobody', 5000); await L.go(); check(/그런 아이디가 없어/.test(L.text('[data-msg]')) && L.bal() === l0, '없는 아이디면 서버가 거절하고 돈은 그대로다');

  console.log('— 돈 보내기');
  L.fill('BAE ', 50000); await L.go(false);
  check(/한 번 더/.test(L.q('[data-go]').textContent) && L.bal() === l0, '처음 누르면 확인만 하고 아직 안 보낸다');
  await L.go(false);
  check(L.bal() === l0 - 50000, '두 번째 누르면 내 지갑에서 빠진다');
  check(B.bal() === b0, '받는 사람은 아직 접속(동기화) 전이라 그대로다');
  await B.sync();
  check(B.bal() === b0 + 50000 && /lee.*50,000.*보냈어/.test(B.toast()), '받는 사람이 동기화하면 지갑에 들어오고 알림이 뜬다');
  await B.sync(); check(B.bal() === b0 + 50000, '한 번만 들어온다 (중복 지급 없음)');

  console.log('— 대출 제안');
  L.mode('loan'); L.fill('bae', 100000, 12.5);
  check(/6시간마다 12.5%/.test(L.text('[data-preview]')) && /6시간 뒤 112,500/.test(L.text('[data-preview]')) && /하루 뒤 약 160,000|하루 뒤 약 160,1/.test(L.text('[data-preview]')) && /3일 뒤/.test(L.text('[data-preview]')), '미리보기에 6시간마다 복리로 불어나는 금액(6시간 뒤, 하루 뒤, 3일 뒤)이 계산된다');
  L.fill('bae', 100000, 150); await L.go(false); check(/0~100/.test(L.text('[data-msg]')), '이자율이 100%를 넘으면 안내한다');
  L.fill('bae', 100000, 12.5); await L.go();
  check(L.bal() === l0 - 150000, '제안한 돈은 맡겨져서 내 지갑에서 빠진다');
  check(/제안 중/.test(L.text('[data-credits]')) && /수락을 기다리는/.test(L.text('[data-credits]')), '내 화면에 "제안 중"으로 보인다');
  await B.sync();
  check(!B.q('[data-offers-p]').hidden && /lee/.test(B.text('[data-offers]')) && /100,000/.test(B.text('[data-offers]')) && /6시간마다 12.5% 복리/.test(B.text('[data-offers]')) && /6시간 뒤 112,500/.test(B.text('[data-offers]')), '빌리는 사람에게 제안(금액, 6시간마다 이자율, 불어나는 금액)이 보인다');
  check(B.d.querySelector('#tabs [data-tab=bank] .badge') && B.d.querySelector('#tabs [data-tab=bank] .badge').textContent === '1', '탭에 받은 제안 개수(1)가 표시된다');
  check(/새 대출 제안|대출 제안/.test(B.toast()), '제안이 오면 알림이 뜬다');
  check(B.bal() === b0 + 50000, '수락 전에는 돈이 안 들어온다');

  console.log('— 수락 → 빚');
  [...B.q('[data-offers]').querySelectorAll('button')].find(b => b.textContent === '수락').click(); await sleep(200);
  check(B.bal() === b0 + 150000, '수락하면 대출금이 지갑에 들어온다');
  check(/lee에게/.test(B.text('[data-debts]')) && /100,000/.test(B.text('[data-debts]')) && /빚/.test(B.text('[data-debts]')), '"lee에게 100,000 빚"으로 적힌다 (수락 직후엔 이자가 아직 안 붙음)');
  check(/6시간마다 12.5% 복리/.test(B.text('[data-debts]')) && /다음 이자/.test(B.text('[data-debts]')) && /112,500/.test(B.q('[data-debts] [data-next]').textContent), '이자 방식과 다음 이자 시각/금액이 같이 보인다');
  check(B.text('[data-owe]') === '100,000' && B.q('[data-offers-p]').hidden && !B.d.querySelector('#tabs [data-tab=bank] .badge'), '갚아야 할 돈 합계가 100,000이고 제안 칸/표시는 사라진다');
  await L.sync();
  check(/bae/.test(L.text('[data-credits]')) && /100,000/.test(L.text('[data-credits]')) && /빚 있음/.test(L.text('[data-credits]')), '빌려준 사람 화면에 "bae 님이 나에게 100,000 빚 있음"이 적힌다');
  check(L.text('[data-owed]') === '100,000', '받을 돈 합계가 100,000이다');

  console.log('— 6시간마다 복리');
  db.t += H6 - 60e3; await B.sync(); check(B.text('[data-owe]') === '100,000', '6시간이 안 지났으면 빚은 그대로다');
  db.t += 2 * 60e3; await B.sync(); await L.sync();
  check(B.text('[data-owe]') === '112,500' && /lee에게\s*112,500/.test(B.text('[data-debts]')), '6시간이 지나면 12.5%가 붙어 빚이 112,500이 된다');
  check(L.text('[data-owed]') === '112,500', '빌려준 사람 화면의 받을 돈도 112,500으로 늘어난다');
  await B.sync(); check(B.text('[data-owe]') === '112,500', '여러 번 동기화해도 이자가 중복으로 붙지 않는다');

  console.log('— 상환');
  const inp = B.q('[data-debts] input');
  inp.value = 50000; [...B.q('[data-debts]').querySelectorAll('button')].find(b => b.textContent === '갚기').click(); await sleep(200);
  check(B.bal() === b0 + 100000, '50,000을 갚으면 내 지갑에서 빠진다');
  check(/62,500/.test(B.text('[data-debts]')) && B.text('[data-owe]') === '62,500', '112,500에서 50,000을 갚으면 남은 빚이 62,500으로 줄어든다');
  await L.sync();
  check(L.bal() === l0 - 150000 + 50000 && /62,500/.test(L.text('[data-credits]')), '빌려준 사람은 갚은 돈을 받고 남은 금액이 줄어든다');
  db.t += H6 + 60e3; await B.sync();
  check(B.text('[data-owe]') === '70,312', '남은 빚 62,500에 다시 6시간 복리가 붙어 70,312가 된다 (원래 금액 기준이 아님)');
  const inp2 = B.q('[data-debts] input'); inp2.value = 999999999; [...B.q('[data-debts]').querySelectorAll('button')].find(b => b.textContent === '갚기').click(); await sleep(100);
  check(/남은 빚/.test(B.toast()) && B.bal() === b0 + 100000, '남은 빚보다 많이 갚으려 하면 막는다');
  [...B.q('[data-debts]').querySelectorAll('button')].find(b => b.textContent === '전부').click(); await sleep(200);
  check(B.bal() === b0 + 100000 - 70312 && /다 갚았어/.test(B.toast()), '"전부"로 그 순간의 빚(70,312)을 한 번에 갚는다');
  check(/빚이 없어/.test(B.text('[data-debts]')) && B.text('[data-owe]') === '0' && /다 갚음/.test(B.text('[data-hist]')), '빚이 사라지고 최근 기록에 "다 갚음"이 남는다');
  await L.sync();
  check(L.text('[data-owed]') === '0' && /다 갚음/.test(L.text('[data-hist]')), '빌려준 사람 화면도 정리된다');

  console.log('— 거절 / 취소');
  const lBefore = L.bal();
  L.fill('bae', 30000, 0); await L.go(); check(L.bal() === lBefore - 30000, '제안하면 30,000이 맡겨진다');
  await B.sync(); [...B.q('[data-offers]').querySelectorAll('button')].find(b => b.textContent === '거절').click(); await sleep(200);
  await L.sync(); check(L.bal() === lBefore && /거절/.test(L.text('[data-hist]')), '거절하면 맡긴 돈이 돌아온다');
  L.fill('bae', 40000, 3); await L.go(); check(L.bal() === lBefore - 40000, '또 제안하면 맡겨진다');
  [...L.q('[data-credits]').querySelectorAll('button')].find(b => b.textContent === '제안 취소').click(); await sleep(200);
  await L.sync(); check(L.bal() === lBefore && /취소/.test(L.text('[data-hist]')), '취소하면 맡긴 돈이 돌아온다');
  await B.sync(); check(B.q('[data-offers-p]').hidden, '취소된 제안은 빌리는 사람 화면에서 사라진다');

  console.log('— 돈 보존 / 안전');
  check(sumBal(L, B) === start, '두 사람 지갑 합계가 처음과 같다 (이자는 한쪽에서 다른 쪽으로 옮겨갈 뿐: lee ' + L.bal() + ', bae ' + B.bal() + ')');
  check(L.bal() === l0 - 50000 - 100000 + 50000 + 70312 && B.bal() === b0 + 50000 + 100000 - 50000 - 70312, '이자(총 29,688)는 빌려준 사람이 가져가고 빌린 사람이 낸다');
  db.loans.push({ id: 'evil', lender: 'lee', borrower: 'bae', lender_name: '<img src=x onerror=alert(1)>', borrower_name: 'bae', principal: 1000, rate: 0, balance: 1000, accAt: db.t, repaid: 0, status: 'active' });
  await B.sync(); check(!B.q('[data-debts] img') && /<img/.test(B.text('[data-debts]')), '남이 쓴 이름에 태그가 들어 있어도 글자로만 보인다');

  console.log('— 비밀키 없는 예전 세션');
  const O = page('lee', JSON.stringify({ username: 'lee', player_id: PID.lee }));
  await sleep(80); check(/다시 로그인/.test(O.d.querySelector('#g-bank').textContent) && !O.q('[data-go]'), '비밀키가 없으면 다시 로그인하라고 안내하고 기능은 잠긴다');

  console.log(errs.length ? 'ERRORS ' + JSON.stringify(errs) : 'no page errors');
  const ok = !fails.length && !errs.length;
  console.log(ok ? 'bank OK' : 'bank FAIL: ' + fails.join(' / '));
  process.exit(ok ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
