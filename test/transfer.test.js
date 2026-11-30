// node test/transfer.test.js — 송금: 선물하기, 빌려주기(제안/수락/거절/취소/갚기/이자), 연결이 끊겼을 때 다시 보내기. (npm i --no-save jsdom)
// 서버는 supabase/transfers.sql 과 같은 규칙으로 동작하는 메모리 가짜를 쓴다. 두 계정(앨리스/밥)을 각각 다른 브라우저 탭으로 연다.
const { openPage, sleep } = require('./jsdom-page');
const errs = [];
let fails = 0; const check = (n, c) => { console.log(c ? 'OK  ' : 'FAIL', n); if (!c) fails++; };
const HOUR = 3600000;

/* ---------------- 가짜 서버 (transfers.sql 과 같은 규칙) ---------------- */
const A_ID = '00000000-0000-4000-8000-0000000000a1', B_ID = '00000000-0000-4000-8000-0000000000b2';
const S = {
  offset: 0, now() { return Date.now() + this.offset; },
  accounts: { alice: { id: A_ID, username: 'alice', name: '앨리스' }, bob: { id: B_ID, username: 'bob', name: '밥' } },
  credits: [], loans: [], nextLoan: 1, calls: 0,
  netDown: false,            // true면 요청이 아예 안 감
  lostReply: 0,              // n이면 다음 n번은 서버가 처리하고도 응답이 유실됨
};
const bad = m => ({ data: null, error: { message: m, code: 'P0001' } });
const byId = id => Object.values(S.accounts).find(a => a.id === id);
const byName = u => S.accounts[String(u).trim().toLowerCase()];
const hours = l => Math.floor((S.now() - l.accepted_at) / HOUR) + 1;
function owed(l) {
  if (l.status !== 'active') return { interest: 0, total: 0 };
  const h = Math.max(hours(l) - l.hours_billed, 0), per = Math.floor(l.principal_left * l.rate_bp / 10000);
  const interest = l.interest_owed + per * h; return { interest, total: l.principal_left + interest };
}
const lj = l => { const o = owed(l); return { id: l.id, lender: l.lender_name, borrower: l.borrower_name, principal: l.principal, rate_bp: l.rate_bp, status: l.status, principal_left: l.principal_left, interest: o.interest, total: o.total }; };
function put(to, amount, kind, note, req) {
  if (amount <= 0) return;
  if (req && S.credits.some(c => c.req === req && c.kind === kind && c.to === to)) return;
  S.credits.push({ to, amount, kind, note, req, collected: false });
}
const rpcs = {
  casino_lookup: a => { const t = byName(a.p_username); return { data: t ? { username: t.username, name: t.name } : null, error: null }; },
  casino_gift(a) {
    if (!(a.p_amount >= 1)) return bad('bad amount');
    const me = byId(a.p_player_id), t = byName(a.p_to);
    if (!t) return bad('no such user'); if (t.id === me.id) return bad('self');
    put(t.id, a.p_amount, 'gift', me.name + '님이 선물을 보냈어', a.p_req);
    return { data: { ok: true, to: t.name }, error: null };
  },
  casino_loan_offer(a) {
    if (!(a.p_amount >= 1)) return bad('bad amount'); if (!(a.p_rate_bp >= 1 && a.p_rate_bp <= 10000)) return bad('bad rate');
    const me = byId(a.p_player_id), t = byName(a.p_to);
    if (!t) return bad('no such user'); if (t.id === me.id) return bad('self');
    const dup = S.loans.find(l => l.req === a.p_req); if (dup) return { data: lj(dup), error: null };
    if (S.loans.filter(l => l.lender_id === me.id && l.borrower_id === t.id && l.status === 'offered').length >= 3) return bad('too many offers');
    const l = { id: S.nextLoan++, req: a.p_req, lender_id: me.id, lender_name: me.name, borrower_id: t.id, borrower_name: t.name, principal: a.p_amount, rate_bp: a.p_rate_bp, principal_left: a.p_amount, interest_owed: 0, hours_billed: 0, status: 'offered', created_at: S.now(), accepted_at: null };
    S.loans.push(l); return { data: lj(l), error: null };
  },
  casino_loan_cancel(a) {
    const l = S.loans.find(x => x.id === a.p_loan_id && x.lender_id === a.p_player_id); if (!l) return bad('no loan');
    if (l.status === 'offered') { l.status = 'cancelled'; put(l.lender_id, l.principal, 'refund', l.borrower_name + '님께 한 제안을 취소해서 돌려받았어', 'c' + l.id); }
    return { data: lj(l), error: null };
  },
  casino_loan_answer(a) {
    const l = S.loans.find(x => x.id === a.p_loan_id && x.borrower_id === a.p_player_id); if (!l) return bad('no loan');
    if (l.status !== 'offered') return { data: lj(l), error: null };
    if (l.created_at < S.now() - 24 * HOUR) { l.status = 'expired'; put(l.lender_id, l.principal, 'refund', '만료', 'e' + l.id); return { data: lj(l), error: null }; }
    if (a.p_accept) { l.status = 'active'; l.accepted_at = S.now(); put(l.borrower_id, l.principal, 'loan_in', l.lender_name + '님에게 빌렸어', 'a' + l.id); }
    else { l.status = 'rejected'; put(l.lender_id, l.principal, 'refund', l.borrower_name + '님이 빌리기를 거절해서 돌려받았어', 'r' + l.id); }
    return { data: lj(l), error: null };
  },
  casino_loan_repay(a) {
    if (!(a.p_amount >= 1)) return bad('bad amount');
    if (S.credits.some(c => c.req === a.p_req && c.kind === 'repay')) return { data: Object.assign(lj(S.loans.find(x => x.id === a.p_loan_id)), { paid: 0, dup: true }), error: null };
    const l = S.loans.find(x => x.id === a.p_loan_id && x.borrower_id === a.p_player_id); if (!l) return bad('no loan');
    if (l.status !== 'active') return bad('not active');
    const h = Math.max(hours(l) - l.hours_billed, 0), per = Math.floor(l.principal_left * l.rate_bp / 10000);
    l.interest_owed += per * h; l.hours_billed += h;
    const pay = Math.min(a.p_amount, l.principal_left + l.interest_owed), toInt = Math.min(pay, l.interest_owed), toPri = pay - toInt;
    l.interest_owed -= toInt; l.principal_left -= toPri;
    if (l.principal_left === 0 && l.interest_owed === 0) l.status = 'repaid';
    put(l.lender_id, pay, 'repay', l.borrower_name + '님이 ' + pay + ' 갚았어', a.p_req);
    if (a.p_amount > pay) put(a.p_player_id, a.p_amount - pay, 'refund', '갚을 돈보다 많이 보낸 만큼 돌려받았어', a.p_req);
    return { data: Object.assign(lj(l), { paid: pay }), error: null };
  },
  casino_loans_mine(a) {
    S.loans.filter(l => l.status === 'offered' && l.created_at < S.now() - 24 * HOUR && (l.lender_id === a.p_player_id || l.borrower_id === a.p_player_id))
      .forEach(l => { l.status = 'expired'; put(l.lender_id, l.principal, 'refund', l.borrower_name + '님이 24시간 안에 답하지 않아 돌려받았어', 'e' + l.id); });
    return { data: S.loans.filter(l => l.lender_id === a.p_player_id || l.borrower_id === a.p_player_id).sort((x, y) => y.id - x.id).map(l => Object.assign(lj(l), { mine: l.lender_id === a.p_player_id ? 'lender' : 'borrower' })), error: null };
  },
  casino_collect(a) {
    const got = S.credits.filter(c => c.to === a.p_player_id && !c.collected); got.forEach(c => { c.collected = true; });
    return { data: got.map(c => ({ kind: c.kind, amount: c.amount, note: c.note })), error: null };
  }
};
function serverFor() {
  return (name, args) => {
    S.calls++;
    if (S.netDown) return Promise.reject(new Error('Failed to fetch'));
    const f = rpcs[name]; if (!f) return Promise.resolve({ data: null, error: null });
    const res = f(args || {});
    if (S.lostReply > 0 && /gift|offer|repay/.test(name) && !res.error) { S.lostReply--; return Promise.reject(new Error('Failed to fetch')); }  // 서버는 처리했는데 응답이 안 옴
    return Promise.resolve(res);
  };
}

/* ---------------- 브라우저 탭 열기 ---------------- */
function open(user, id, money, hash) {
  const state = JSON.stringify({ v: 2, id, name: user, money, table: 0, peak: money, skip: true });
  const dom = openPage(hash || '#transfer', errs, { 'okay-casino-session': JSON.stringify({ username: user, player_id: id }), 'okay-casino-v1': state });
  dom.window.CasinoSB.rpc = serverFor();
  const w = dom.window, d = w.document;
  return {
    w, d, q: s => d.querySelector(s),
    bal: () => Number(d.querySelector('#balance').textContent.replace(/,/g, '')),
    type(sel, v) { const e = d.querySelector(sel); e.value = String(v); e.dispatchEvent(new w.Event('input', { bubbles: true })); },
    click(sel) { d.querySelector(sel).click(); },
    toast: () => d.querySelector('#toast').textContent,
  };
}
const total = (...pages) => pages.reduce((s, p) => s + p.bal(), 0) + S.credits.filter(c => !c.collected).reduce((s, c) => s + c.amount, 0) + S.loans.filter(l => l.status === 'offered').reduce((s, l) => s + l.principal, 0);

// 한 번 누르면 상대 확인, 한 번 더 누르면 전송
async function send(p, pane, user, amt, rate) {
  p.type(`[data-pane=${pane}] [data-user]`, user); p.type(`[data-pane=${pane}] [data-amt]`, amt);
  if (rate != null) p.type(`[data-pane=${pane}] [data-rate]`, rate);
  p.click(`[data-pane=${pane}] [data-send]`); await sleep(30);
  const armedText = p.q(`[data-pane=${pane}] [data-send]`).textContent;
  p.click(`[data-pane=${pane}] [data-send]`); await sleep(60);
  return armedText;
}
const tab = (p, v) => { p.q(`[data-pane] `); [...p.d.querySelectorAll('#g-transfer .seg button')].find(b => b.dataset.v === v).click(); };

(async () => {
  const A = open('alice', A_ID, 10000000), B = open('bob', B_ID, 1000000);
  await sleep(100);
  const sum0 = total(A, B);
  check('송금 탭이 열림', !A.q('#g-transfer').hidden && A.q('#tabs [data-tab=transfer]').classList.contains('on'));

  /* ----- 선물하기 ----- */
  let armed = await send(A, 'gift', 'bob', 1000000);
  check('한 번 더 누르라는 확인 문구에 상대 이름과 금액이 보임', /밥/.test(armed) && /1,000,000/.test(armed));
  check('보낸 사람 지갑에서 즉시 빠짐 (10,000,000 → 9,000,000)', A.bal() === 9000000);
  check('받는 사람은 아직 안 받음', B.bal() === 1000000);
  await B.w.CasinoTransfer.collect();
  check('받는 사람 지갑에 들어옴 (+1,000,000)', B.bal() === 2000000);
  check('받은 사람에게 알림', /선물/.test(B.toast()));
  check('받은 내역에 한 줄 생김', B.d.querySelectorAll('[data-log] li').length === 1);
  await B.w.CasinoTransfer.collect();
  check('두 번 받아지지 않음', B.bal() === 2000000);
  check('선물 후 돈의 총량 그대로', total(A, B) === sum0);

  await send(A, 'gift', 'nobody', 500000);
  check('없는 아이디: 오류 문구', /그런 아이디가 없어/.test(A.q('[data-pane=gift] [data-err]').textContent));
  check('없는 아이디: 지갑 그대로', A.bal() === 9000000);
  A.type('[data-pane=gift] [data-user]', 'alice'); A.type('[data-pane=gift] [data-amt]', 1000); A.click('[data-pane=gift] [data-send]'); await sleep(30);
  check('나에게는 못 보냄', /내 계정/.test(A.q('[data-pane=gift] [data-err]').textContent) && A.bal() === 9000000);
  A.type('[data-pane=gift] [data-user]', 'bob'); A.type('[data-pane=gift] [data-amt]', 99999999999); A.click('[data-pane=gift] [data-send]'); await sleep(30);
  check('가진 돈보다 많이는 못 보냄', /모자라/.test(A.q('[data-pane=gift] [data-err]').textContent) && A.bal() === 9000000);

  /* ----- 빌려주기: 거절 ----- */
  tab(A, 'loan');
  A.type('[data-pane=loan] [data-amt]', 2000000); A.type('[data-pane=loan] [data-rate]', 1.5);
  check('미리보기: 시간당 이자 30,000 / 하루 720,000', /30,000/.test(A.q('[data-pane=loan] [data-preview]').textContent) && /720,000/.test(A.q('[data-pane=loan] [data-preview]').textContent));
  armed = await send(A, 'loan', 'bob', 2000000, 1.5);
  check('제안 확인 문구', /밥/.test(armed) && /2,000,000/.test(armed));
  check('빌려줄 돈이 지갑에서 빠짐(에스크로) 9,000,000 → 7,000,000', A.bal() === 7000000);
  check('돈의 총량 그대로(에스크로 포함)', total(A, B) === sum0);

  await B.w.CasinoTransfer.refresh(); tab(B, 'list'); await B.w.CasinoTransfer.refresh();
  check('빌리는 사람 탭에 빨간 숫자 1', B.q('#tabs [data-tab=transfer] .badge') && B.q('#tabs [data-tab=transfer] .badge').textContent === '1');
  check('제안 카드: 빌리기/거절 버튼', B.d.querySelectorAll('.loan.offered .actions button').length === 2);
  check('제안 카드에 이자율 1.5%', /1\.5% \/ 시간/.test(B.q('.loan.offered').textContent));
  check('빌려주는 사람은 취소 버튼만', (await A.w.CasinoTransfer.refresh(), tab(A, 'list'), await A.w.CasinoTransfer.refresh(), [...A.d.querySelectorAll('.loan.offered button')].map(b => b.textContent).join() === '제안 취소'));

  B.d.querySelectorAll('.loan.offered .actions button')[1].click(); await sleep(60);
  check('거절하면 상태가 거절됨', S.loans[0].status === 'rejected');
  await A.w.CasinoTransfer.collect();
  check('거절되면 원금이 돌아옴 7,000,000 → 9,000,000', A.bal() === 9000000);
  check('거절 후 돈의 총량 그대로', total(A, B) === sum0);
  check('거절된 뒤 밥 지갑은 그대로', B.bal() === 2000000);

  /* ----- 빌려주기: 취소 ----- */
  tab(A, 'loan'); await send(A, 'loan', 'bob', 500000, 2);
  check('취소용 제안: 지갑에서 빠짐', A.bal() === 8500000);
  tab(A, 'list'); await A.w.CasinoTransfer.refresh();
  A.q('.loan.offered button').click(); await sleep(60);
  await A.w.CasinoTransfer.collect();
  check('제안을 취소하면 돌려받음', A.bal() === 9000000 && S.loans[1].status === 'cancelled');

  /* ----- 빌려주기: 수락, 이자, 갚기 ----- */
  tab(A, 'loan'); await send(A, 'loan', 'bob', 2000000, 1.5);
  check('새 제안 에스크로', A.bal() === 7000000);
  await B.w.CasinoTransfer.refresh();
  let yes = B.q('.loan.offered .actions button.primary');
  yes.click();
  check('빌리기는 한 번 더 눌러야 함', S.loans[2].status === 'offered' && /한 번 더/.test(B.q('.loan.offered .actions button.primary').textContent));
  B.q('.loan.offered .actions button.primary').click(); await sleep(60);
  check('수락하면 진행 중', S.loans[2].status === 'active');
  await B.w.CasinoTransfer.collect();
  check('빌린 돈이 들어옴 2,000,000 → 4,000,000', B.bal() === 4000000);
  await B.w.CasinoTransfer.refresh();
  const card = B.q('.loan.active');
  check('진행 중 카드: 받자마자 첫 1시간 이자 30,000 → 갚을 돈 2,030,000', card && /2,030,000/.test(card.textContent));
  tab(A, 'list'); await A.w.CasinoTransfer.refresh();
  check('빌려준 사람도 받을 돈이 보임', /2,030,000/.test(A.q('.loan.active').textContent));

  S.offset += 2.5 * HOUR;       // 2시간 30분 뒤 → 3번째 시간 (시작한 시간 포함) → 이자 3시간치 90,000
  await B.w.CasinoTransfer.refresh();
  check('2시간 30분 뒤 이자 3시간치 → 갚을 돈 2,090,000', /2,090,000/.test(B.q('.loan.active').textContent));

  B.type('.loan.active .xfer-repay input', 100000);
  B.d.querySelectorAll('.loan.active .xfer-repay button')[0].click(); await sleep(60);
  check('일부 갚기: 지갑에서 100,000 빠짐', B.bal() === 3900000);
  check('이자부터 갚음: 이자 0 안 됨(90,000 → 이자 먼저 정산, 10,000 원금)', S.loans[2].interest_owed === 0 && S.loans[2].principal_left === 1990000);
  await A.w.CasinoTransfer.collect();
  check('빌려준 사람에게 100,000 입금', A.bal() === 7100000);

  await B.w.CasinoTransfer.refresh();
  B.q('.loan.active .xfer-repay button.primary').click(); await sleep(80);
  check('전부 갚기 → 다 갚음', S.loans[2].status === 'repaid');
  await A.w.CasinoTransfer.collect(); await B.w.CasinoTransfer.collect();   // 여유로 보낸 돈은 돌려받음
  check('빌린 쪽: 원금+이자 정확히 낸 만큼만 빠짐 (남는 돈 환불)', B.bal() === 4000000 - 2000000 - 90000);
  check('빌려준 쪽: 원금 + 이자 90,000 이익 (9,000,000 + 90,000)', A.bal() === 9090000);
  check('대출이 끝난 뒤 돈의 총량 그대로', total(A, B) === sum0);
  await B.w.CasinoTransfer.refresh();
  check('끝난 대출은 "다 갚음"으로 보임', /다 갚음/.test(B.q('.loan.repaid').textContent));

  /* ----- 24시간 지난 제안은 만료되고 돌려받음 ----- */
  tab(A, 'loan'); await send(A, 'loan', 'bob', 1000000, 1);
  const before = A.bal();
  S.offset += 25 * HOUR;
  await A.w.CasinoTransfer.refresh(); await A.w.CasinoTransfer.collect();
  check('24시간 뒤 답이 없으면 만료 + 환불', S.loans[3].status === 'expired' && A.bal() === before + 1000000);

  /* ----- 연결이 끊겼을 때 ----- */
  const base = A.bal(), bBase = B.bal();
  S.lostReply = 1;                       // 서버는 받았는데 응답이 유실되는 최악의 경우
  tab(A, 'gift'); await send(A, 'gift', 'bob', 300000);
  check('응답이 유실돼도 지갑에서는 빠져 있음', A.bal() === base - 300000);
  check('큐에 남아 있음', JSON.parse(A.w.localStorage.getItem('okay-casino-xfer-v1')).length === 1);
  A.w.CasinoTransfer.drain(); await sleep(60);       // 같은 요청 번호로 다시 보냄
  check('다시 보내도 선물은 한 번만 (서버가 중복 무시)', S.credits.filter(c => c.kind === 'gift' && c.amount === 300000).length === 1);
  check('큐가 비워짐', JSON.parse(A.w.localStorage.getItem('okay-casino-xfer-v1')).length === 0);
  check('지갑은 한 번만 빠짐', A.bal() === base - 300000);
  await B.w.CasinoTransfer.collect();
  check('받는 사람도 한 번만 받음', B.bal() === bBase + 300000);

  // 인터넷이 완전히 끊긴 채로는 상대 확인 단계에서 막혀서 돈이 안 빠진다
  S.netDown = true;
  const b1 = A.bal();
  A.type('[data-pane=gift] [data-user]', 'bob'); A.type('[data-pane=gift] [data-amt]', 100000);
  A.click('[data-pane=gift] [data-send]'); await sleep(40);
  check('완전히 끊겨 있으면 확인 단계에서 막히고 돈은 그대로', /연결하지 못했어/.test(A.q('[data-pane=gift] [data-err]').textContent) && A.bal() === b1);
  // 확인은 됐는데 보내는 순간 끊긴 경우
  S.netDown = false;
  A.click('[data-pane=gift] [data-send]'); await sleep(40);          // 확인 성공 → 한 번 더 문구
  S.netDown = true;
  A.click('[data-pane=gift] [data-send]'); await sleep(60);          // 전송 순간 끊김
  const b2 = b1;
  check('전송 중 끊기면 "보내는 중"으로 남고 지갑에서는 빠짐', A.bal() === b2 - 100000 && /불안정/.test(A.q('[data-pane=gift] [data-msg]').textContent));
  check('큐에 남아 있음', JSON.parse(A.w.localStorage.getItem('okay-casino-xfer-v1')).length === 1);
  S.netDown = false; A.w.CasinoTransfer.drain(); await sleep(60);
  await B.w.CasinoTransfer.collect();
  check('연결되면 자동으로 전달됨', B.bal() === bBase + 400000 && A.bal() === b2 - 100000);
  check('전달 뒤 큐가 비워짐', JSON.parse(A.w.localStorage.getItem('okay-casino-xfer-v1')).length === 0);

  check('끝까지 돈의 총량 그대로', total(A, B) === sum0);
  check('페이지 오류 없음', !errs.length); if (errs.length) console.log(errs);
  process.exit(fails ? 1 : 0);
})();
