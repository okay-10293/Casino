/* 송금: 선물하기 / 빌려주기(이자는 빌려주는 사람이 정함, 빌리는 사람이 수락/거절) / 내 대출.
   - 돈은 계정끼리 서버(supabase/transfers.sql)의 우편함을 거쳐 간다. 보내는 쪽은 지갑에서 먼저 빼고, 받는 쪽은 접속해 있으면 10초 안에 지갑에 들어온다.
   - 보낸 요청이 네트워크 때문에 확실하지 않으면 localStorage에 남겨두고(요청 번호 포함) 확실해질 때까지 다시 보낸다. 서버는 같은 요청 번호를 한 번만 처리한다.
   - 서버가 거절하면(없는 아이디 등) 뺐던 돈을 지갑에 돌려놓는다. */
(function () {
  'use strict';
  var C = Casino, sb = window.CasinoSB;
  var root = document.getElementById('g-transfer');
  if (!root || !(window.CasinoAuth && CasinoAuth.ready)) return;
  var ME = C.playerId(), MY_NAME = CasinoAuth.username;
  var PEND_KEY = 'okay-casino-xfer-v1';
  var COLLECT_MS = 10000, LOANS_MS = 15000, RETRY_MS = 5000;

  function jget(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function jset(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function newId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, function (c) { return (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16); });
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function pct(bp) { return (bp / 100) + '%'; }
  function perHour(principal, bp) { return Math.floor(principal * bp / 10000); }

  var ERR = {
    'bad amount': '금액이 올바르지 않아.',
    'bad rate': '이자는 한 시간에 0.01% ~ 100% 사이로 정해줘.',
    'no account': '계정을 찾지 못했어. 다시 로그인해봐.',
    'no such user': '그런 아이디가 없어. 아이디를 다시 확인해줘.',
    'self': '내 계정에는 보낼 수 없어.',
    'too many offers': '이 사람에게 답을 기다리는 제안이 이미 3개야. 답을 받은 뒤에 보내줘.',
    'no loan': '그 대출을 찾지 못했어.',
    'not active': '이미 끝난 대출이야.',
    'funds': '게임머니가 모자라.'
  };
  function errText(code) { return ERR[code] || '처리하지 못했어. 잠시 뒤에 다시 해봐.'; }
  var DEFINITE = /^(bad amount|bad rate|no account|no such user|self|too many offers|no loan|not active)$/;

  if (!sb) { root.appendChild(el('p', 'rule', '서버에 연결하지 못했어. 새로고침해봐.')); return; }

  /* ====================== 보낸 요청 큐 (돈이 나가는 요청만) ====================== */
  var busy = {}, retryTimer = null;
  function loadPend() { var l = jget(PEND_KEY); return Array.isArray(l) ? l : []; }
  function removeOp(req) { jset(PEND_KEY, loadPend().filter(function (o) { return o.req !== req; })); }

  // → { ok, data } | { fail: 서버 오류 코드 } | { retry: true }
  function call(rpc, args) {
    return sb.rpc(rpc, args).then(function (r) {
      if (!r.error) return { ok: true, data: r.data };
      var m = String(r.error.message || '');
      if (DEFINITE.test(m)) return { fail: m };
      return { retry: true };
    }, function () { return { retry: true }; });
  }

  function settle(op) {
    if (busy[op.req]) return Promise.resolve({ pending: true });
    busy[op.req] = true;
    return call(op.rpc, op.args).then(function (res) {
      busy[op.req] = false;
      if (res.retry) { scheduleRetry(); return { pending: true }; }
      removeOp(op.req);
      if (res.fail) C.add(op.amount);                   // 서버가 받아주지 않았으니 뺐던 돈을 돌려놓는다
      return res;
    });
  }
  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = setInterval(drain, RETRY_MS);
  }
  function drain() {
    var mine = loadPend().filter(function (o) { return o.who === ME; });
    if (!mine.length) { clearInterval(retryTimer); retryTimer = null; return; }
    mine.forEach(function (op) {
      settle(op).then(function (res) {
        if (res.ok) { C.toast('보낸 요청이 처리됐어'); refreshLoans(); }
        else if (res.fail) { C.toast(errText(res.fail) + ' 돈은 돌려놨어.'); }
      });
    });
  }

  // 지갑에서 먼저 빼고 보낸다. args.p_req 가 요청 번호.
  function spend(rpc, args, amount) {
    if (!(amount >= 1)) return Promise.resolve({ fail: 'bad amount' });
    if (amount > C.money()) return Promise.resolve({ fail: 'funds' });
    var op = { req: args.p_req, rpc: rpc, args: args, amount: amount, who: ME };
    var l = loadPend(); l.push(op); jset(PEND_KEY, l);   // 먼저 적어두고
    C.add(-amount);                                      // 지갑에서 뺀다
    return settle(op);
  }

  /* ====================== 화면 ====================== */
  root.innerHTML =
    '<div class="panel xfer-panel">' +
      '<h2>송금</h2>' +
      '<p class="rule">다른 계정에 게임머니를 선물하거나 빌려줘. 받는 사람이 접속해 있으면 10초 안에 들어가.</p>' +
      '<div data-seg></div>' +
      '<div data-pane="gift"></div><div data-pane="loan"></div><div data-pane="list"></div>' +
    '</div>' +
    '<div class="panel xfer-panel"><div class="bet-line"><span>받은 내역</span></div><ul class="xfer-log" data-log></ul><p class="rule" data-lognote>아직 받은 게 없어.</p></div>';

  var seg = C.segmented([{ value: 'gift', label: '선물하기' }, { value: 'loan', label: '빌려주기' }, { value: 'list', label: '내 대출' }], 'gift');
  root.querySelector('[data-seg]').appendChild(seg);
  var panes = {};
  ['gift', 'loan', 'list'].forEach(function (k) { panes[k] = root.querySelector('[data-pane="' + k + '"]'); });
  function showPane() { Object.keys(panes).forEach(function (k) { panes[k].hidden = k !== seg.value; }); if (seg.value === 'list') refreshLoans(); }
  seg.addEventListener('change', showPane);

  var logEl = root.querySelector('[data-log]'), logNote = root.querySelector('[data-lognote]');
  function addLog(text) {
    logNote.hidden = true;
    var li = el('li', null, text); logEl.insertBefore(li, logEl.firstChild);
    while (logEl.children.length > 10) logEl.removeChild(logEl.lastChild);
  }

  /* ---- 보내기 폼 (선물/대출 제안 공통) ---- */
  function buildForm(kind) {
    var isLoan = kind === 'loan';
    var pane = panes[kind];
    pane.className = 'xfer-form';
    pane.innerHTML =
      '<p class="rule" data-intro></p>' +
      '<label class="xfer-f">받는 사람 아이디<input data-user maxlength="12" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="next" placeholder="상대의 로그인 아이디"></label>' +
      '<label class="xfer-f">금액<input data-amt type="number" inputmode="numeric" min="1" step="1" enterkeyhint="done" placeholder="0"></label>' +
      '<div class="xfer-chips"><button type="button" data-add="100000" class="ghost">+10만</button><button type="button" data-add="1000000" class="ghost">+100만</button><button type="button" data-add="10000000" class="ghost">+1000만</button><button type="button" data-all class="ghost">전부</button></div>' +
      (isLoan ? '<label class="xfer-f">시간당 이자 (%)<input data-rate type="number" inputmode="decimal" min="0.01" max="100" step="0.01" enterkeyhint="done" placeholder="예: 1 (한 시간에 1%)"></label>' +
                '<p class="rule" data-preview></p>' : '') +
      '<p class="auth-err" data-err role="alert"></p>' +
      '<button type="button" class="primary" data-send>' + (isLoan ? '빌려주기 제안하기' : '선물 보내기') + '</button>' +
      '<div class="msg" data-msg></div>';
    var q = function (s) { return pane.querySelector(s); };
    q('[data-intro]').textContent = isLoan
      ? '빌려줄 돈은 제안하는 순간 내 지갑에서 빠져나가. 상대가 받으면 바로 들어가고, 거절하거나 24시간 안에 답이 없으면 돌려받아. 이자는 1시간마다 남은 원금 × 이자율이 붙어(시작한 시간도 1시간으로 계산).'
      : '선물한 돈은 돌려받을 수 없어. 보내기 전에 아이디를 꼭 확인해.';
    var userEl = q('[data-user]'), amtEl = q('[data-amt]'), errEl = q('[data-err]'), sendBtn = q('[data-send]'), msgEl = q('[data-msg]');
    var rateEl = q('[data-rate]'), prevEl = q('[data-preview]');
    var armed = null, armTimer = null, inflight = false;

    function disarm() { armed = null; clearTimeout(armTimer); sendBtn.textContent = isLoan ? '빌려주기 제안하기' : '선물 보내기'; }
    function amount() { return Math.floor(Number(amtEl.value)); }
    function rateBp() { return Math.round(Number(rateEl.value) * 100); }
    function updatePreview() {
      if (!isLoan) return;
      var a = amount(), bp = rateBp();
      if (a >= 1 && bp >= 1 && bp <= 10000) {
        var h = perHour(a, bp);
        prevEl.textContent = '1시간마다 ' + C.fmt(h) + ' 이자 (하루 24시간이면 ' + C.fmt(h * 24) + ')' + (h < 1 ? ' — 금액이 작아서 이자가 0이야. 금액을 늘려줘.' : '');
      } else prevEl.textContent = '';
    }
    [userEl, amtEl, rateEl].forEach(function (e) { if (e) e.addEventListener('input', function () { disarm(); errEl.textContent = ''; updatePreview(); }); });
    q('.xfer-chips').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      disarm();
      if (b.dataset.all != null) amtEl.value = C.money();
      else amtEl.value = Math.min(C.money(), (amount() || 0) + Number(b.dataset.add));
      updatePreview();
    });

    function reset() { amtEl.value = ''; if (rateEl) rateEl.value = ''; updatePreview(); }

    sendBtn.addEventListener('click', function () {
      if (inflight) return;
      msgEl.textContent = ''; msgEl.classList.remove('win');
      var to = userEl.value.trim().toLowerCase(), a = amount(), bp = isLoan ? rateBp() : 0;
      if (!to) { errEl.textContent = '받는 사람 아이디를 적어줘.'; return; }
      if (to === String(MY_NAME).toLowerCase()) { errEl.textContent = errText('self'); return; }
      if (!(a >= 1)) { errEl.textContent = '금액을 적어줘.'; return; }
      if (a > C.money()) { errEl.textContent = errText('funds'); return; }
      if (isLoan && !(bp >= 1 && bp <= 10000)) { errEl.textContent = errText('bad rate'); return; }
      if (isLoan && perHour(a, bp) < 1) { errEl.textContent = '금액이 작아서 이자가 0이야. 금액이나 이자를 올려줘.'; return; }
      errEl.textContent = '';
      var key = to + '|' + a + '|' + bp;
      if (armed !== key) {                      // 첫 번째 누름: 상대 확인 + 한 번 더 확인
        inflight = true; sendBtn.disabled = true;
        sb.rpc('casino_lookup', { p_username: to }).then(function (r) {
          inflight = false; sendBtn.disabled = false;
          if (r.error) { errEl.textContent = '서버에 연결하지 못했어. 잠시 뒤에 다시 해봐.'; return; }
          if (!r.data) { errEl.textContent = errText('no such user'); return; }
          armed = key;
          var nm = r.data.name === r.data.username ? r.data.username : r.data.name + ' (' + r.data.username + ')';
          sendBtn.textContent = nm + '님에게 ' + C.fmt(a) + (isLoan ? ' 빌려주기, 한 번 더' : ' 보내기, 한 번 더');
          armTimer = setTimeout(disarm, 5000);
        }, function () { inflight = false; sendBtn.disabled = false; errEl.textContent = '서버에 연결하지 못했어. 잠시 뒤에 다시 해봐.'; });
        return;
      }
      disarm(); inflight = true; sendBtn.disabled = true;
      var p = isLoan
        ? spend('casino_loan_offer', { p_player_id: ME, p_to: to, p_amount: a, p_rate_bp: bp, p_req: newId() }, a)
        : spend('casino_gift', { p_player_id: ME, p_to: to, p_amount: a, p_req: newId() }, a);
      p.then(function (res) {
        inflight = false; sendBtn.disabled = false;
        if (res.fail) { errEl.textContent = errText(res.fail); return; }
        reset();
        if (res.pending) { msgEl.textContent = '연결이 불안정해서 보내는 중이야. 연결되면 자동으로 보내져.'; return; }
        msgEl.classList.add('win');
        if (isLoan) { msgEl.textContent = (res.data && res.data.borrower ? res.data.borrower : to) + '님에게 제안을 보냈어. 답을 기다려.'; refreshLoans(); }
        else { msgEl.textContent = (res.data && res.data.to ? res.data.to : to) + '님에게 ' + C.fmt(a) + ' 선물했어'; C.toast('선물을 보냈어'); }
      });
    });
    pane._reset = reset;
  }
  buildForm('gift'); buildForm('loan');

  /* ---- 내 대출 목록 ---- */
  var listPane = panes.list;
  listPane.className = 'xfer-form';
  var loansBox = el('div', 'loans'), loansNote = el('p', 'rule', '불러오는 중…');
  var refreshBtn = el('button', 'ghost', '새로고침'); refreshBtn.type = 'button';
  listPane.appendChild(refreshBtn); listPane.appendChild(loansNote); listPane.appendChild(loansBox);
  var drafts = {}, armedAccept = null, armedTimer = null, lastLoans = [], seenOffers = null;

  var STATUS = { offered: '답을 기다리는 중', active: '진행 중', repaid: '다 갚음', rejected: '거절됨', cancelled: '취소됨', expired: '만료됨' };

  function loanCard(l) {
    var lender = l.mine === 'lender';
    var card = el('div', 'loan ' + l.status);
    var head = el('div', 'loan-head');
    head.appendChild(el('b', null, lender ? '→ ' + l.borrower + '에게 빌려줌' : '← ' + l.lender + '에게 빌림'));
    head.appendChild(el('span', 'chip ' + l.status, STATUS[l.status] || l.status));
    card.appendChild(head);
    var ph = perHour(l.principal_left > 0 ? l.principal_left : l.principal, l.rate_bp);
    var lines = el('div', 'loan-lines');
    function row(k, v, cls) { var r = el('div', 'loan-row'); r.appendChild(el('span', null, k)); r.appendChild(el('b', cls || null, v)); lines.appendChild(r); }
    row('원금', C.fmt(l.principal));
    row('이자', pct(l.rate_bp) + ' / 시간 (약 ' + C.fmt(ph) + ')');
    if (l.status === 'active') {
      row(lender ? '받을 돈 (지금까지)' : '갚을 돈 (지금까지)', C.fmt(l.total), 'owe');
      row('└ 남은 원금 + 이자', C.fmt(l.principal_left) + ' + ' + C.fmt(l.interest));
    }
    card.appendChild(lines);

    if (l.status === 'offered' && !lender) {
      card.appendChild(el('p', 'rule', '받으면 지금부터 이자가 붙어. 첫 1시간치는 바로 붙어. 안 받으면 거절해.'));
      var acts = el('div', 'actions');
      var yes = el('button', 'primary', '빌리기'); yes.type = 'button';
      var no = el('button', null, '거절'); no.type = 'button';
      if (armedAccept === l.id) yes.textContent = '정말 빌릴래? 한 번 더';
      yes.addEventListener('click', function () {
        if (armedAccept !== l.id) {
          armedAccept = l.id; yes.textContent = '정말 빌릴래? 한 번 더';
          clearTimeout(armedTimer); armedTimer = setTimeout(function () { armedAccept = null; yes.textContent = '빌리기'; }, 4000);
          return;
        }
        armedAccept = null; clearTimeout(armedTimer); answer(l, true, yes, no);
      });
      no.addEventListener('click', function () { armedAccept = null; answer(l, false, yes, no); });
      acts.appendChild(yes); acts.appendChild(no); card.appendChild(acts);
    } else if (l.status === 'offered' && lender) {
      card.appendChild(el('p', 'rule', '원금은 내 지갑에서 빠져 있어. 취소하면 돌려받아. 상대가 24시간 안에 답하지 않아도 돌려받아.'));
      var c = el('button', null, '제안 취소'); c.type = 'button';
      c.addEventListener('click', function () {
        c.disabled = true;
        sb.rpc('casino_loan_cancel', { p_player_id: ME, p_loan_id: l.id }).then(function (r) {
          if (r.error) { C.toast(errText(String(r.error.message || ''))); c.disabled = false; return; }
          C.toast('제안을 취소했어. 돈은 곧 돌아와'); collect(); refreshLoans();
        }, function () { C.toast('서버에 연결하지 못했어'); c.disabled = false; });
      });
      card.appendChild(c);
    } else if (l.status === 'active' && !lender) {
      var wrap = el('div', 'xfer-repay');
      var inp = el('input'); inp.type = 'number'; inp.inputMode = 'numeric'; inp.min = '1'; inp.placeholder = '갚을 금액';
      inp.setAttribute('aria-label', '갚을 금액'); inp.setAttribute('enterkeyhint', 'done');
      if (drafts[l.id] != null) inp.value = drafts[l.id];
      inp.addEventListener('input', function () { drafts[l.id] = inp.value; });
      var part = el('button', null, '갚기'); part.type = 'button';
      var full = el('button', 'primary', '전부 갚기'); full.type = 'button';
      wrap.appendChild(inp); wrap.appendChild(part); wrap.appendChild(full); card.appendChild(wrap);
      card.appendChild(el('p', 'rule', '이자부터 갚고 남는 돈이 원금을 줄여. 일부만 갚아도 돼.'));
      part.addEventListener('click', function () { repay(l, Math.floor(Number(inp.value)), part, full, inp); });
      full.addEventListener('click', function () {
        // 지금 갚을 돈 + 한 시간치 이자 여유(남는 돈은 서버가 돌려줘). 그래야 시각이 바뀌어도 한 번에 끝난다.
        var want = l.total + perHour(l.principal_left, l.rate_bp);
        repay(l, Math.min(want, C.money()), part, full, inp);
      });
    }
    return card;
  }

  function answer(l, accept, yes, no) {
    yes.disabled = true; no.disabled = true;
    sb.rpc('casino_loan_answer', { p_player_id: ME, p_loan_id: l.id, p_accept: accept }).then(function (r) {
      if (r.error) { C.toast(errText(String(r.error.message || ''))); yes.disabled = false; no.disabled = false; return; }
      var s = r.data && r.data.status;
      if (s === 'active') { C.toast('빌렸어. ' + C.fmt(l.principal) + '이 곧 들어와'); collect(); }
      else if (s === 'rejected') C.toast('거절했어');
      else if (s === 'expired') C.toast('제안이 만료됐어');
      else C.toast('이미 처리된 제안이야');
      refreshLoans();
    }, function () { C.toast('서버에 연결하지 못했어'); yes.disabled = false; no.disabled = false; });
  }

  function repay(l, amt, part, full, inp) {
    if (!(amt >= 1)) { C.toast('갚을 금액을 적어줘'); return; }
    if (amt > C.money()) { C.toast(errText('funds')); return; }
    part.disabled = true; full.disabled = true;
    spend('casino_loan_repay', { p_player_id: ME, p_loan_id: l.id, p_amount: amt, p_req: newId() }, amt).then(function (res) {
      part.disabled = false; full.disabled = false;
      if (res.fail) { C.toast(errText(res.fail)); return; }
      delete drafts[l.id]; if (inp) inp.value = '';
      if (res.pending) { C.toast('연결이 불안정해서 갚는 중이야. 연결되면 자동으로 처리돼'); return; }
      var d = res.data || {};
      C.toast(d.status === 'repaid' ? '다 갚았어!' : C.fmt(d.paid || 0) + ' 갚았어');
      collect(); refreshLoans();
    });
  }

  function renderLoans(list) {
    lastLoans = list;
    loansBox.innerHTML = '';
    loansNote.hidden = list.length > 0;
    if (!list.length) loansNote.textContent = '아직 대출이 없어. "빌려주기"에서 제안하면 여기에 나와.';
    var order = { offered: 0, active: 1 };
    list.slice().sort(function (a, b) {
      var oa = order[a.status] != null ? order[a.status] : 2, ob = order[b.status] != null ? order[b.status] : 2;
      return oa - ob || b.id - a.id;
    }).forEach(function (l) { loansBox.appendChild(loanCard(l)); });
  }

  function refreshLoans() {
    return sb.rpc('casino_loans_mine', { p_player_id: ME }).then(function (r) {
      if (r.error || !Array.isArray(r.data)) { if (seg.value === 'list') loansNote.textContent = '대출 내역을 불러오지 못했어.'; return; }
      var list = r.data;
      // 받은 제안 알림 + 탭 표시
      var offers = list.filter(function (l) { return l.mine === 'borrower' && l.status === 'offered'; });
      var ids = {}; offers.forEach(function (l) { ids[l.id] = true; });
      if (seenOffers) {
        var fresh = offers.filter(function (l) { return !seenOffers[l.id]; });
        if (fresh.length) C.toast(fresh[0].lender + '님이 ' + C.fmt(fresh[0].principal) + ' 빌려주겠대. 송금 탭에서 확인해봐' + (fresh.length > 1 ? ' (외 ' + (fresh.length - 1) + '건)' : ''));
      } else if (offers.length) C.toast('빌려주겠다는 제안이 ' + offers.length + '건 있어. 송금 탭에서 확인해봐');
      seenOffers = ids;
      setBadge(offers.length);
      // 입력 중이면 화면을 다시 그리지 않는다 (지우면 쓰던 숫자가 사라짐)
      var a = document.activeElement;
      if (seg.value === 'list' && !(a && loansBox.contains(a) && a.tagName === 'INPUT')) renderLoans(list);
      else lastLoans = list;
    }, function () {});
  }
  refreshBtn.addEventListener('click', refreshLoans);

  function setBadge(n) {
    var tab = document.querySelector('#tabs [data-tab="transfer"]'); if (!tab) return;
    var b = tab.querySelector('.badge');
    if (n > 0) { if (!b) { b = el('span', 'badge'); tab.appendChild(b); } b.textContent = n; }
    else if (b) tab.removeChild(b);
  }

  /* ====================== 우편함: 받은 돈 지갑에 넣기 ====================== */
  var collecting = false;
  function collect() {
    if (collecting) return Promise.resolve();
    collecting = true;
    return sb.rpc('casino_collect', { p_player_id: ME }).then(function (r) {
      collecting = false;
      if (r.error || !Array.isArray(r.data) || !r.data.length) return;
      var sum = 0;
      r.data.forEach(function (it) {
        var n = Math.floor(Number(it.amount)) || 0; if (n <= 0) return;
        sum += n; addLog('+' + C.fmt(n) + ' · ' + (it.note || '받은 돈'));
      });
      if (sum > 0) {
        C.add(sum);
        C.toast(r.data.length === 1 && r.data[0].note ? r.data[0].note + ' +' + C.fmt(sum) : '받은 돈 +' + C.fmt(sum) + ' (' + r.data.length + '건)');
        if (r.data.some(function (it) { return it.kind === 'repay' || it.kind === 'loan_in' || it.kind === 'refund'; })) refreshLoans();
      }
    }, function () { collecting = false; });
  }

  showPane();
  setTimeout(function () { drain(); collect(); refreshLoans(); }, 1500);
  setInterval(collect, COLLECT_MS);
  setInterval(refreshLoans, LOANS_MS);
  document.addEventListener('casino:tab', function (e) { if (e.detail === 'transfer') { collect(); refreshLoans(); } });
  window.CasinoTransfer = { collect: collect, refresh: refreshLoans, drain: drain };
})();
