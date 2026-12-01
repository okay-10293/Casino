/* 송금·대출: 다른 사람에게 돈을 주거나 빌려준다.
   - 돈 보내기: 받는 사람이 접속하면 자동으로 지갑에 들어간다.
   - 빌려주기: 빌려주는 사람이 금액과 이자율(%)을 정해 제안 → 빌리는 사람이 수락하면 빚이 된다.
     이자는 수락한 순간부터 6시간마다 남은 빚에 이자율만큼 복리로 붙는다 (서버가 계산해서 sync 때 현재 빚을 내려준다).
     제안한 돈은 수락/거절/취소될 때까지 맡겨져 있고(지갑에서 빠짐), 거절/취소되면 돌아온다.
   - 빚은 나눠서 갚을 수 있고(갚은 만큼 줄고, 줄어든 빚에 다시 이자가 붙는다), 갚은 돈은 빌려준 사람에게 간다. 강제로 받아내는 기능은 없다(친구 사이의 약속).
   - 돈은 서버 우편함(casino_mail)을 거쳐 전달되고, 모든 요청은 로그인할 때 받은 개인 비밀키(CasinoAuth.secret)로 인증한다. */
(function () {
  'use strict';
  var C = Casino, sb = window.CasinoSB, A = window.CasinoAuth;
  var root = document.getElementById('g-bank');
  if (!root || !A || !A.ready) return;           // 로그인 전에는 아무것도 하지 않는다
  var MIN = 1000;

  if (!sb || !A.secret) {
    root.innerHTML = '<div class="panel"><h2>송금·대출</h2><p class="rule">' +
      (!sb ? '서버에 연결하지 못했어. 새로고침해봐.' : '송금·대출은 안전을 위해 비밀키가 필요해. 한 번 로그아웃했다가 다시 로그인하면 쓸 수 있어.') + '</p></div>';
    return;
  }
  var secret = A.secret;

  root.innerHTML =
    '<div class="panel bank-sum"><div class="bank-sums">' +
    '<div><small>내 지갑</small><b data-wallet>0</b></div>' +
    '<div><small>갚아야 할 돈</small><b data-owe class="neg">0</b></div>' +
    '<div><small>받을 돈</small><b data-owed class="pos">0</b></div></div></div>' +
    '<div class="panel"><h2>보내기</h2>' +
    '<div data-mode-slot></div>' +
    '<div class="field"><span>받는 사람 아이디</span><input class="txt" data-to maxlength="12" placeholder="로그인 아이디" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="next"></div>' +
    '<div class="field"><span>금액</span><input class="txt" data-amt type="number" inputmode="numeric" min="' + MIN + '" step="1000" placeholder="최소 ' + C.fmt(MIN) + '" enterkeyhint="done"></div>' +
    '<div class="field" data-rate-f hidden><span>이자율 (6시간마다 %, 복리)</span><input class="txt" data-rate type="number" inputmode="decimal" min="0" max="100" step="0.5" value="5" enterkeyhint="done"></div>' +
    '<p class="rule" data-preview></p>' +
    '<div class="actions"><button type="button" class="primary" data-go>돈 보내기</button></div>' +
    '<p class="rule bank-msg" data-msg role="status"></p></div>' +
    '<div class="panel" data-offers-p hidden><h2>받은 대출 제안</h2><div data-offers></div></div>' +
    '<div class="panel"><h2>내 빚</h2><div data-debts></div></div>' +
    '<div class="panel"><h2>빌려준 돈</h2><div data-credits></div></div>' +
    '<div class="panel" data-hist-p hidden><h2>최근 기록 <small>(3일)</small></h2><div data-hist></div></div>' +
    '<p class="rule">전부 가짜 게임머니야. 이자는 수락한 순간부터 6시간마다 남은 빚에 복리로 붙어서 시간이 지날수록 불어나. 빚은 나눠서 갚을 수 있고, 안 갚아도 강제로 가져가진 않아. 친구 사이의 약속이야.</p>';

  var q = function (s) { return root.querySelector(s); };
  var modeSeg = C.segmented([{ value: 'gift', label: '돈 보내기' }, { value: 'loan', label: '빌려주기' }], 'gift');
  q('[data-mode-slot]').appendChild(modeSeg);
  var toEl = q('[data-to]'), amtEl = q('[data-amt]'), rateEl = q('[data-rate]'), rateF = q('[data-rate-f]');
  var goBtn = q('[data-go]'), msgEl = q('[data-msg]'), prevEl = q('[data-preview]');

  var loans = [], busy = false, armed = null, armTimer = null;
  function setMsg(t) { msgEl.textContent = t || ''; }
  function num(v) { var n = Number(v); return isFinite(n) ? n : NaN; }
  var PERIOD = 6 * 3600 * 1000;      // 이자는 6시간마다, 남은 빚에 복리로
  function grow(amt, rate, periods) { return Math.floor(amt * Math.pow(1 + Math.round(rate * 10) / 10 / 100, periods) + 1e-6); }
  function growText(amt, rate) { return '6시간 뒤 ' + C.fmt(grow(amt, rate, 1)) + ' · 하루 뒤 약 ' + C.fmt(grow(amt, rate, 4)) + ' · 3일 뒤 약 ' + C.fmt(grow(amt, rate, 12)); }
  function untilText(iso) {
    var ms = Date.parse(iso) - Date.now(); if (!isFinite(ms)) return '';
    if (ms <= 0) return '곧';
    var m = Math.ceil(ms / 60000), h = Math.floor(m / 60); m = m % 60;
    return (h ? h + '시간 ' : '') + (m || !h ? m + '분 ' : '') + '뒤';
  }

  var ERR = {
    'no user': '그런 아이디가 없어. 상대가 쓰는 로그인 아이디를 확인해줘.',
    'self': '자기 자신에게는 보낼 수 없어.',
    'bad amount': '금액이 올바르지 않아.',
    'bad rate': '이자율은 0~100% 사이여야 해.',
    'too many': '수락을 기다리는 제안이 너무 많아. 최대 10개야.',
    'too many to one': '한 사람에게는 수락을 기다리는 제안을 3개까지만 보낼 수 있어.',
    'bad session': '로그인 정보가 맞지 않아. 로그아웃했다가 다시 로그인해줘.',
    'not available': '이미 처리됐거나 할 수 없는 요청이야.'
  };
  var errText = function (e) { return ERR[e] || '요청하지 못했어. 잠시 뒤에 다시 해봐.'; };
  async function call(name, args) {
    try {
      var r = await sb.rpc(name, Object.assign({ p_secret: secret }, args));
      if (r.error || !r.data) return { error: 'net' };
      return r.data;
    } catch (e) { return { error: 'net' }; }
  }

  /* ---------- 보내기 ---------- */
  function readForm() {
    var mode = modeSeg.value, to = toEl.value.trim().toLowerCase(), amt = Math.floor(num(amtEl.value)), rate = num(rateEl.value);
    return { mode: mode, to: to, amt: amt, rate: rate };
  }
  function check(f) {
    if (!f.to) return '받는 사람 아이디를 적어줘.';
    if (f.to === String(A.username).toLowerCase()) return '자기 자신에게는 보낼 수 없어.';
    if (!(f.amt >= MIN)) return '금액은 ' + C.fmt(MIN) + ' 이상이어야 해.';
    if (f.amt > C.money()) return '지갑에 돈이 부족해. 지갑에 ' + C.fmt(C.money()) + ' 있어.';
    if (f.mode === 'loan' && !(f.rate >= 0 && f.rate <= 100)) return '이자율은 0~100% 사이로 적어줘.';
    return '';
  }
  function updatePreview() {
    var f = readForm();
    var loan = f.mode === 'loan';
    rateF.hidden = !loan;
    goBtn.textContent = loan ? '대출 제안 보내기' : '돈 보내기';
    if (loan && f.amt >= MIN && f.rate >= 0 && f.rate <= 100) {
      prevEl.textContent = '상대가 수락하면 ' + C.fmt(f.amt) + '을 받고, 그 순간부터 6시간마다 ' + (Math.round(f.rate * 10) / 10) + '%씩 복리로 불어나. 갚을 돈: ' + growText(f.amt, f.rate) + '. 제안한 돈은 수락/거절될 때까지 맡겨져.';
    } else if (!loan && f.amt >= MIN) {
      prevEl.textContent = (f.to || '상대') + '에게 ' + C.fmt(f.amt) + '을 그냥 줘. 돌려받을 수 없어.';
    } else prevEl.textContent = loan ? '빌려줄 금액과 이자율을 정하면 갚을 돈이 계산돼.' : '';
    disarm();
  }
  function disarm() { armed = null; clearTimeout(armTimer); updateGoLabel(); }
  function updateGoLabel() { var loan = modeSeg.value === 'loan'; goBtn.textContent = armed ? '한 번 더 누르면 보내요' : (loan ? '대출 제안 보내기' : '돈 보내기'); }

  async function submit() {
    if (busy) return;
    var f = readForm(), bad = check(f);
    if (bad) { setMsg(bad); disarm(); return; }
    if (!armed) {                                   // 실수 방지: 두 번 눌러야 보낸다
      armed = JSON.stringify(f); updateGoLabel(); setMsg('');
      clearTimeout(armTimer); armTimer = setTimeout(disarm, 3500); return;
    }
    if (armed !== JSON.stringify(f)) { disarm(); return; }
    disarm(); busy = true; goBtn.disabled = true; setMsg('보내는 중…');
    var r = f.mode === 'gift' ? await call('casino_bank_send', { p_to: f.to, p_amount: f.amt })
                              : await call('casino_bank_offer', { p_to: f.to, p_amount: f.amt, p_rate: Math.round(f.rate * 10) / 10 });
    busy = false; goBtn.disabled = false;
    if (r.error) { setMsg(r.error === 'net' ? '서버에 연결하지 못했어. 돈은 그대로야.' : errText(r.error)); return; }
    C.add(-f.amt);                                   // 서버가 받아들인 뒤에만 내 지갑에서 뺀다
    if (f.mode === 'gift') { setMsg(r.to + '에게 ' + C.fmt(f.amt) + '을 보냈어.'); C.toast(r.to + '에게 ' + C.fmt(f.amt) + ' 보냈어'); }
    else { setMsg(r.to + '에게 ' + C.fmt(f.amt) + ' 대출 제안을 보냈어. 수락하면 그 순간부터 6시간마다 ' + (Math.round(f.rate * 10) / 10) + '% 복리로 불어나.'); C.toast('대출 제안을 보냈어'); }
    amtEl.value = '';
    updatePreview(); sync();
  }
  modeSeg.addEventListener('change', updatePreview);
  [toEl, amtEl, rateEl].forEach(function (e) { e.addEventListener('input', updatePreview); });
  goBtn.addEventListener('click', submit);
  [toEl, amtEl, rateEl].forEach(function (e) { e.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); submit(); } }); });

  /* ---------- 목록 그리기 (남이 쓴 글자는 전부 textContent로만 넣는다) ---------- */
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function line(parts) {            // [['text'], ['name', 'b']] 식으로 굵은 글씨를 섞는다
    var d = el('div', 'lr-main');
    parts.forEach(function (p) { d.appendChild(p[1] ? el(p[1], p[2] || null, p[0]) : document.createTextNode(p[0])); });
    return d;
  }
  function rem(l) { return Math.max(0, Math.floor(Number(l.balance))); }        // 지금 시점의 빚 (서버가 이자까지 계산해서 준다)
  function rateText(l) { return '6시간마다 ' + Number(l.rate) + '% 복리'; }
  function detail(l) { return '원금 ' + C.fmt(l.principal) + ' · ' + rateText(l); }
  function nextSpan(l) {            // 다음 이자 시각. 동기화할 때마다 남은 시간을 갱신한다
    var sp = el('small', 'lr-sub'); sp.setAttribute('data-next', l.next_at || ''); sp.setAttribute('data-bal', rem(l)); sp.setAttribute('data-rate', Number(l.rate)); return sp;
  }
  function updateNext() {
    root.querySelectorAll('[data-next]').forEach(function (sp) {
      var at = sp.getAttribute('data-next'); if (!at) { sp.textContent = ''; return; }
      var b = Number(sp.getAttribute('data-bal')), r = Number(sp.getAttribute('data-rate'));
      sp.textContent = r > 0 ? '다음 이자 ' + untilText(at) + ' → ' + C.fmt(grow(b, r, 1)) : '이자 없음 (0%)';
    });
  }
  function empty(box, t) { box.appendChild(el('p', 'rule', t)); }

  function btn(label, cls, fn) {
    var b = el('button', cls || '', label); b.type = 'button';
    b.addEventListener('click', function () { if (b.disabled) return; b.disabled = true; Promise.resolve(fn()).then(function () { b.disabled = false; }, function () { b.disabled = false; }); });
    return b;
  }
  async function respond(l, accept) {
    var r = await call('casino_bank_respond', { p_loan: l.id, p_accept: accept });
    if (r.error) { C.toast(r.error === 'net' ? '서버에 연결하지 못했어' : errText(r.error)); return sync(); }
    C.toast(accept ? C.fmt(r.principal) + '을 빌렸어. 지금부터 6시간마다 ' + Number(r.rate) + '% 복리야' : '제안을 거절했어');
    return sync();
  }
  async function cancel(l) {
    var r = await call('casino_bank_cancel', { p_loan: l.id });
    if (r.error) { C.toast(r.error === 'net' ? '서버에 연결하지 못했어' : errText(r.error)); return sync(); }
    C.toast('제안을 취소했어. 맡긴 돈이 돌아와'); return sync();
  }
  async function repay(l, amt, all) {
    var left = rem(l);
    if (!all && !(amt >= 1)) { C.toast('갚을 금액을 적어줘'); return; }
    if (!all && amt > left) { C.toast('남은 빚은 ' + C.fmt(left) + '이야 (이자가 붙어서 더 늘 수 있어)'); return; }
    if (amt > C.money()) { C.toast('지갑에 돈이 부족해. 지갑에 ' + C.fmt(C.money()) + ' 있어'); return; }
    var r = await call('casino_bank_repay', all ? { p_loan: l.id, p_amount: 0, p_all: true } : { p_loan: l.id, p_amount: amt });
    if (r.error) { C.toast(r.error === 'net' ? '서버에 연결하지 못했어. 돈은 그대로야' : errText(r.error)); return sync(); }
    var paid = Number(r.paid || amt);
    C.add(-Math.min(paid, Math.max(0, Math.floor(C.money()))));    // 전부 갚는 중에 이자가 막 붙어서 지갑보다 커져도 음수가 되지 않게
    C.toast(l.lender_name + '에게 ' + C.fmt(paid) + ' 갚았어' + (r.remaining === 0 ? '. 빚을 다 갚았어!' : ' (남은 빚 ' + C.fmt(r.remaining) + ')'));
    return sync();
  }

  var lastSig = '';
  function render() {
    var offers = [], debts = [], credits = [], hist = [];
    loans.forEach(function (l) {
      if (l.status === 'offered') (l.role === 'borrower' ? offers : credits).push(l);
      else if (l.status === 'active') (l.role === 'borrower' ? debts : credits).push(l);
      else hist.push(l);
    });
    var owe = 0, owed = 0;
    debts.forEach(function (l) { owe += rem(l); });
    credits.forEach(function (l) { if (l.status === 'active') owed += rem(l); });
    q('[data-owe]').textContent = C.fmt(owe); q('[data-owed]').textContent = C.fmt(owed);
    setBadge(offers.length);

    var sig = JSON.stringify(loans);
    if (sig === lastSig) { updateNext(); return; }
    lastSig = sig;                                  // 바뀐 게 없으면 다시 그리지 않는다 (입력 중인 값을 지우지 않게)

    var ob = q('[data-offers]'); ob.innerHTML = ''; q('[data-offers-p]').hidden = !offers.length;
    offers.forEach(function (l) {
      var row = el('div', 'loan-row');
      row.appendChild(line([[l.lender_name, 'b'], [' 님이 ', null], [C.fmt(l.principal), 'b'], ['을 빌려주겠대', null]]));
      row.appendChild(el('small', 'lr-sub', '수락한 순간부터 ' + rateText(l) + ' · ' + growText(l.principal, l.rate)));
      var acts = el('div', 'actions');
      acts.appendChild(btn('수락', 'primary', function () { return respond(l, true); }));
      acts.appendChild(btn('거절', '', function () { return respond(l, false); }));
      row.appendChild(acts); ob.appendChild(row);
    });

    var db = q('[data-debts]'); db.innerHTML = '';
    if (!debts.length) empty(db, '빚이 없어.');
    debts.forEach(function (l) {
      var row = el('div', 'loan-row');
      row.appendChild(line([[l.lender_name, 'b'], ['에게 ', null], [C.fmt(rem(l)), 'b', 'neg'], [' 빚', null]]));
      row.appendChild(el('small', 'lr-sub', detail(l) + (Number(l.repaid) ? ' · 지금까지 ' + C.fmt(l.repaid) + ' 갚음' : '')));
      row.appendChild(nextSpan(l));
      var acts = el('div', 'actions repay');
      var inp = el('input', 'txt'); inp.type = 'number'; inp.inputMode = 'numeric'; inp.min = 1; inp.step = 1000;
      inp.value = Math.min(rem(l), Math.max(0, Math.floor(C.money()))) || ''; inp.setAttribute('aria-label', '갚을 금액');
      acts.appendChild(inp);
      acts.appendChild(btn('갚기', 'primary', function () { return repay(l, Math.floor(num(inp.value)), false); }));
      acts.appendChild(btn('전부', '', function () { return repay(l, rem(l), true); }));
      row.appendChild(acts); db.appendChild(row);
    });

    var cb = q('[data-credits]'); cb.innerHTML = '';
    if (!credits.length) empty(cb, '빌려준 돈이 없어.');
    credits.forEach(function (l) {
      var row = el('div', 'loan-row');
      if (l.status === 'offered') {
        row.appendChild(line([[l.borrower_name, 'b'], ['에게 ', null], [C.fmt(l.principal), 'b'], [' 제안 중', null]]));
        row.appendChild(el('small', 'lr-sub', rateText(l) + ' · 수락을 기다리는 중 · 맡긴 돈은 취소하면 돌아와'));
        var acts = el('div', 'actions'); acts.appendChild(btn('제안 취소', '', function () { return cancel(l); })); row.appendChild(acts);
      } else {
        row.appendChild(line([[l.borrower_name, 'b'], [' 님이 나에게 ', null], [C.fmt(rem(l)), 'b', 'pos'], [' 빚 있음', null]]));
        row.appendChild(el('small', 'lr-sub', detail(l) + (Number(l.repaid) ? ' · 지금까지 ' + C.fmt(l.repaid) + ' 받음' : '')));
        row.appendChild(nextSpan(l));
      }
      cb.appendChild(row);
    });
    updateNext();

    var hb = q('[data-hist]'); hb.innerHTML = ''; q('[data-hist-p]').hidden = !hist.length;
    hist.forEach(function (l) {
      var mine = l.role === 'lender', who = mine ? l.borrower_name : l.lender_name;
      var t = l.status === 'paid' ? (mine ? who + ' 님이 ' + C.fmt(l.repaid) + '을 다 갚음 (원금 ' + C.fmt(l.principal) + ')' : who + '에게 ' + C.fmt(l.repaid) + '을 다 갚음 (원금 ' + C.fmt(l.principal) + ')')
        : l.status === 'declined' ? (mine ? who + ' 님이 ' + C.fmt(l.principal) + ' 제안을 거절함' : who + ' 님의 ' + C.fmt(l.principal) + ' 제안을 거절함')
        : (mine ? who + '에게 한 ' + C.fmt(l.principal) + ' 제안을 취소함' : who + ' 님이 ' + C.fmt(l.principal) + ' 제안을 취소함');
      hb.appendChild(el('p', 'rule hist-row', t));
    });
  }

  /* ---------- 탭 표시 (받은 제안 개수) ---------- */
  function setBadge(n) {
    var b = document.querySelector('#tabs [data-tab="bank"]'); if (!b) return;
    var s = b.querySelector('.badge');
    if (n > 0) { if (!s) { s = el('span', 'badge'); b.appendChild(s); } s.textContent = n; b.setAttribute('aria-label', '송금·대출, 받은 대출 제안 ' + n + '개'); }
    else { if (s) s.remove(); b.removeAttribute('aria-label'); }
  }

  /* ---------- 서버와 맞추기: 우편함(받은 돈)을 비우고 대출 목록을 가져온다 ---------- */
  var syncing = false, knownOffers = null;
  var MAIL = {
    gift: function (m) { return m.from_name + ' 님이 ' + C.fmt(m.amount) + '을 보냈어'; },
    loan_in: function (m) { return m.from_name + ' 님이 ' + C.fmt(m.amount) + '을 빌려줬어 (빚)'; },
    repay_in: function (m) { return m.from_name + ' 님이 ' + C.fmt(m.amount) + '을 갚았어'; },
    refund: function (m) { return '맡긴 ' + C.fmt(m.amount) + '이 돌아왔어' + (m.from_name ? ' (' + m.from_name + ' 거절)' : ''); }
  };
  async function sync() {
    if (syncing) return; syncing = true;
    try {
      var r = await call('casino_bank_sync', {});
      if (r.error) return;
      var mail = Array.isArray(r.mail) ? r.mail : [];
      var sum = 0, msgs = [];
      mail.forEach(function (m) {
        var a = Math.floor(Number(m.amount));
        if (!(a > 0) || !MAIL[m.kind]) return;
        sum += a; msgs.push(MAIL[m.kind](Object.assign({}, m, { amount: a, from_name: String(m.from_name || '').slice(0, 12) })));
      });
      if (sum > 0) { C.add(sum); C.toast(msgs.length === 1 ? msgs[0] : msgs.length + '건, 합계 ' + C.fmt(sum) + '이 지갑에 들어왔어'); }
      loans = Array.isArray(r.loans) ? r.loans : [];
      var offerIds = loans.filter(function (l) { return l.status === 'offered' && l.role === 'borrower'; }).map(function (l) { return l.id; });
      if (knownOffers === null) {
        if (offerIds.length && !sum) C.toast('받은 대출 제안이 ' + offerIds.length + '개 있어. 송금·대출 탭에서 확인해줘');
      } else if (!sum && offerIds.some(function (id) { return knownOffers.indexOf(id) < 0; })) C.toast('새 대출 제안이 왔어. 송금·대출 탭에서 확인해줘');
      knownOffers = offerIds;
      render();
    } finally { syncing = false; }
  }

  function wallet() { q('[data-wallet]').textContent = C.fmt(C.money()); }
  C.onChange(wallet); wallet();
  document.addEventListener('casino:tab', function (e) { if (e.detail === 'bank') { wallet(); sync(); } });
  setTimeout(sync, 1500); setInterval(sync, 10000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') sync(); });
  updatePreview(); render();
  A.bankSync = sync;
})();
