/* 계정: 로그인/회원가입 화면, 서버 저장, 로그아웃.
   - 로그인하지 않으면 게임 화면 대신 로그인 창만 보인다 (Casino.start()가 불리지 않는다).
   - 게임머니/이름/최고기록/설정 + 코인 보유량/레버리지 포지션을 서버(casino_accounts.save_data)에 저장한다.
   - 로그인하면 서버 값을 이 기기의 localStorage에 써 넣고 새로고침해서, 나머지 코드는 평소처럼 localStorage에서 읽는다.
   - 서버 함수: casino_signup / casino_login (비밀번호는 서버에서 bcrypt 해시로만 보관), casino_save / casino_load. */
(function () {
  'use strict';
  var SESSION_KEY = 'okay-casino-session';
  var STATE_KEY = 'okay-casino-v1';          // core.js 지갑
  var COINS_KEY = 'okay-casino-coins-v1';    // coins.js 보유량/포지션
  var START = 1000000;
  var sb = window.CasinoSB;
  var ID_RE = /^[0-9a-f-]{36}$/;

  function jget(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
  function jset(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function newId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, function (c) { return (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16); });
  }

  var session = jget(SESSION_KEY);
  if (!session || typeof session.username !== 'string' || !ID_RE.test(session.player_id || '')) session = null;
  // secret: 송금/대출 요청을 인증하는 개인 비밀키. 비밀번호로 로그인할 때만 받는다 (예전에 로그인한 세션에는 없어서 다시 로그인해야 한다)
  window.CasinoAuth = { ready: !!session, username: session ? session.username : null, secret: session && ID_RE.test(session.secret || '') ? session.secret : null };

  /* ====================== 로그인 한 상태: 저장 + 로그아웃 ====================== */
  function loggedIn() {
    var C = Casino;
    var who = document.getElementById('account-name'), out = document.getElementById('logout-btn');
    if (who) who.textContent = session.username;

    var lastSent = null, timer = null, inflight = null;
    function payload() { return { state: jget(STATE_KEY), coins: jget(COINS_KEY) }; }
    function flush() {
      var p = payload(), str = JSON.stringify(p);
      if (!p.state || str === lastSent) return Promise.resolve(true);
      if (!sb) return Promise.resolve(false);
      var run = function () {
        return sb.rpc('casino_save', { p_player_id: session.player_id, p_data: p }).then(function (r) {
          if (r.error) return false;
          lastSent = str; return true;
        }, function () { return false; });
      };
      inflight = (inflight || Promise.resolve()).then(run);
      return inflight;
    }
    function later(ms) { clearTimeout(timer); timer = setTimeout(flush, ms); }
    C.onChange(function () { later(3000); });
    setInterval(flush, 15000);                         // 코인처럼 지갑 변화 없이 바뀐 값도 챙긴다
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
    window.addEventListener('pagehide', flush);
    setTimeout(flush, 1500);

    // 운영자 보너스(casino_claim)가 있으면 한 번만 받아서 지갑에 넣는다 (접속 중이면 15초 안에 들어옴)
    function claim() {
      if (!sb) return;
      sb.rpc('casino_claim', { p_player_id: session.player_id }).then(function (r) {
        var n = r && !r.error ? Number(r.data) : 0;
        if (n > 0) { C.add(n); C.toast('보너스 +' + C.fmt(n) + ' 지급됐어'); }
      }, function () {});
    }
    setTimeout(claim, 1200); setInterval(claim, 15000);

    var armed = false, armTimer;
    if (out) out.addEventListener('click', function () {
      if (!armed) {
        armed = true; out.textContent = '한 번 더';
        armTimer = setTimeout(function () { armed = false; out.textContent = '로그아웃'; }, 2500);
        return;
      }
      clearTimeout(armTimer); armed = false; out.disabled = true; out.textContent = '저장 중…';
      Promise.race([flush(), new Promise(function (r) { setTimeout(function () { r(false); }, 6000); })]).then(function (ok) {
        if (!ok) { out.disabled = false; out.textContent = '로그아웃'; C.toast('저장하지 못했어. 인터넷을 확인하고 다시 눌러줘'); return; }
        try { localStorage.removeItem(SESSION_KEY); localStorage.removeItem(STATE_KEY); localStorage.removeItem(COINS_KEY); } catch (e) {}
        location.reload();
      });
    });
    window.CasinoAuth.flush = flush;
  }

  if (session) { loggedIn(); return; }

  /* ====================== 로그인 안 한 상태: 잠금 화면 ====================== */
  document.documentElement.classList.add('locked');
  var box = document.createElement('div');
  box.id = 'auth'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', '로그인');
  box.innerHTML =
    '<div class="auth-card">' +
      '<div class="brand">OKAY<span>CASINO</span></div>' +
      '<p class="rule" style="margin:0">로그인해야 이용할 수 있어. 게임머니와 코인은 계정에 저장돼서 다른 기기에서도 이어서 할 수 있어.</p>' +
      '<div class="seg" data-mode role="radiogroup"><button type="button" data-m="login" class="on" role="radio" aria-checked="true">로그인</button><button type="button" data-m="signup" role="radio" aria-checked="false">회원가입</button></div>' +
      '<label class="auth-f">아이디<input data-u maxlength="12" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="next" placeholder="한글/영문/숫자/_ 2~12자"></label>' +
      '<label class="auth-f">비밀번호<input data-p type="password" maxlength="72" autocomplete="current-password" enterkeyhint="go" placeholder="4자 이상"></label>' +
      '<p class="auth-err" data-err role="alert"></p>' +
      '<button type="button" class="primary" data-go>로그인</button>' +
      '<p class="rule" style="margin:0" data-hint></p>' +
    '</div>';
  document.body.appendChild(box);

  var mode = 'login';
  var uEl = box.querySelector('[data-u]'), pEl = box.querySelector('[data-p]'), errEl = box.querySelector('[data-err]');
  var go = box.querySelector('[data-go]'), hint = box.querySelector('[data-hint]');
  function setMode(m) {
    mode = m;
    box.querySelectorAll('[data-m]').forEach(function (b) { var on = b.dataset.m === m; b.classList.toggle('on', on); b.setAttribute('aria-checked', on ? 'true' : 'false'); });
    go.textContent = m === 'login' ? '로그인' : '가입하고 시작';
    pEl.autocomplete = m === 'login' ? 'current-password' : 'new-password';
    hint.textContent = m === 'signup' ? '이 기기에 이미 있는 게임머니와 코인은 새 계정으로 이어져. 비밀번호를 잊으면 찾을 수 없으니 기억해둬.' : '';
    errEl.textContent = '';
  }
  box.querySelector('[data-mode]').addEventListener('click', function (e) { var b = e.target.closest('[data-m]'); if (b) setMode(b.dataset.m); });
  setMode('login');

  function fail(msg) { errEl.textContent = msg; go.disabled = false; go.textContent = mode === 'login' ? '로그인' : '가입하고 시작'; }
  function errText(e) {
    var m = String((e && (e.message || e.error)) || e || '');
    if (/username taken/.test(m)) return '이미 있는 아이디야. 다른 걸로 해봐.';
    if (/bad username/.test(m)) return '아이디는 한글/영문/숫자/_ 로 2~12자야.';
    if (/bad password/.test(m)) return '비밀번호는 4자 이상이어야 해.';
    if (/locked/.test(m)) return '너무 많이 틀렸어. 1분 뒤에 다시 해봐.';
    if (/bad login/.test(m)) return '아이디나 비밀번호가 틀렸어.';
    return '서버에 연결하지 못했어. 잠시 뒤에 다시 해봐.';
  }
  async function getSecret(u, p) {
    try { var r = await sb.rpc('casino_secret', { p_username: u, p_password: p }); return r && r.data && r.data.secret ? String(r.data.secret) : null; } catch (e) { return null; }
  }
  function enter(acct, state, coins, secret) {
    jset(STATE_KEY, state);
    if (coins) jset(COINS_KEY, coins); else { try { localStorage.removeItem(COINS_KEY); } catch (e) {} }
    jset(SESSION_KEY, { username: acct.username, player_id: acct.player_id, secret: secret || null });
    location.reload();
  }
  function stateFrom(acct, s) {
    var money = Math.max(0, Math.floor(s.money));
    return { v: 2, id: acct.player_id, name: String(s.name || acct.name || acct.username).slice(0, 10), money: money, table: 0, peak: Math.max(money, Math.floor(s.peak || 0)), skip: s.skip === true };
  }

  async function login(u, p) {
    var r = await sb.rpc('casino_login', { p_username: u, p_password: p });
    if (r.error) throw r.error;
    if (!r.data || r.data.error) throw new Error(r.data ? r.data.error : 'login');
    var acct = r.data, secret = await getSecret(u, p);
    var l = await sb.rpc('casino_load', { p_player_id: acct.player_id });
    var blob = (!l.error && l.data && l.data.state) ? l.data : null;
    if (blob) enter(acct, stateFrom(acct, blob.state), blob.coins, secret);
    else enter(acct, stateFrom(acct, { money: acct.money, peak: acct.peak, name: acct.name }), null, secret);
  }
  async function signup(u, p) {
    var local = jget(STATE_KEY), carry = local && typeof local.money === 'number';
    var id = local && ID_RE.test(local.id || '') ? local.id : newId();
    var money = carry ? Math.min(1000000000, Math.max(0, Math.floor(local.money + (local.table || 0))) * (local.v === 2 ? 1 : 100)) : START;
    var name = local && typeof local.name === 'string' && local.name && local.name !== '플레이어' ? local.name.slice(0, 10) : u.slice(0, 10);
    var coins = carry ? jget(COINS_KEY) : null;
    var r = await sb.rpc('casino_signup', { p_username: u, p_password: p, p_player_id: id, p_name: name, p_money: money });
    if (r.error && /already linked/.test(r.error.message || '')) {     // 이 기기 아이디가 다른 계정에 묶여 있으면 새로 시작
      id = newId(); money = START; coins = null;
      r = await sb.rpc('casino_signup', { p_username: u, p_password: p, p_player_id: id, p_name: name, p_money: money });
    }
    if (r.error) throw r.error;
    var acct = r.data, secret = await getSecret(u, p);
    enter(acct, { v: 2, id: acct.player_id, name: name, money: money, table: 0, peak: Math.max(money, carry ? Math.floor(local.peak || 0) : 0), skip: !!(local && local.skip) }, coins, secret);
  }

  async function submit() {
    var u = uEl.value.trim().toLowerCase(), p = pEl.value;
    if (!u || !p) { errEl.textContent = '아이디와 비밀번호를 입력해줘.'; return; }
    if (!sb) { errEl.textContent = '서버에 연결하지 못했어. 새로고침해봐.'; return; }
    errEl.textContent = ''; go.disabled = true; go.textContent = '잠시만…';
    try { if (mode === 'login') await login(u, p); else await signup(u, p); }
    catch (e) { fail(errText(e)); }
  }
  go.addEventListener('click', submit);
  box.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); submit(); } });
  setTimeout(function () { try { uEl.focus(); } catch (e) {} }, 50);
})();
