/* 코인: 게임머니로 코인을 사고파는 모의 투자 탭. (모든 코인의 변동폭은 VOL_MULT = 5배)
   - 비트코인: Coinbase 공개 시세(읽기 전용)를 10초마다 가져온다. 연결이 안 되면 시뮬레이션 가격.
   - 오케이코인/루나코인/치킨코인/거북코인: 우리끼리 만든 가짜 코인. 시세는 "지금 시각"만으로 계산하는 식이라
     서버 없이도 접속한 모두에게 같은 가격이 보이고, 지난 1시간 그래프도 바로 그려진다.
   - 레버리지: 코인마다 2배/3배 롱 포지션을 하나 열 수 있다. 수익도 손실도 배율만큼 커지고, 가격이 진입가에서 1/배율만큼
     떨어지면 청산(증거금 전부 손실, 빚은 없음). 가상 코인은 시세가 시각 계산식이라 접속 안 한 동안의 경로도 되짚어 판정한다.
   전부 가짜 게임머니라 실제 코인/돈과 아무 관련 없고, 입출금도 없다. */
(function () {
  'use strict';
  var C = Casino;
  var root = document.getElementById('g-coins');
  var KEY = 'okay-casino-coins-v1', OLD_KEY = 'okay-casino-btc-v1';
  var RATE = 1400;            // 비트코인: 1달러 = 게임머니 1,400
  var FEE = 0.001;            // 사고팔 때 수수료 0.1%
  var SAT = 100000000;        // 1코인 = 1억 단위 (정수로 들고 있어서 소수점 오차가 없다)
  var POLL = 10000, TICK = 5000, MAXPTS = 60, STEP = 60000, LSTEP = 30000;
  var FEED = 'https://api.coinbase.com/v2/prices/BTC-USD/spot';
  var VOL_MULT = 5;           // 모든 코인의 변동폭 배수 (가상 코인은 vol/mag, 비트코인은 처음 본 가격 대비 변동)
  var btcAnchor = 0;          // 비트코인: 처음 본 실제 가격(USD). 이 가격 대비 오르내림을 VOL_MULT배로 키워서 보여준다

  /* base: 기준 가격(게임머니), vol: 변동폭, ep: 급등/급락 판정 주기(ms, 코인마다 다름), ev: 주기마다 급등/급락이 터질 확률, mag: 급변 크기, crash: 급변이 급락일 확률 */
  var COINS = [
    { id: 'BTC', name: '비트코인', icon: '₿', real: true },
    { id: 'EUN', name: '은혁코인', icon: '👑', keep: true, base: 120000, vol: 0.9, ep: 1800000, ev: 0.07, mag: 0.4, crash: 0.4, desc: '한 번에 중간 정도로 움직여. 값이 비싸서 한 방이 커.' },
    { id: 'PNY', name: '푼돈코인', icon: '🪙', base: 45, vol: 1.6, ep: 600000, ev: 0.04, mag: 0.6, crash: 0.5, desc: '한 번에 크게 출렁여. 몇십 원짜리라 눈 깜짝하면 뒤집혀.' },
    { id: 'CHK', name: '치킨코인', icon: '🍗', base: 180, vol: 1.8, ep: 900000, ev: 0.075, mag: 0.6, crash: 0.5, desc: '한 번에 제일 크게 출렁여. 정신 못 차려.' },
    { id: 'RMN', name: '라면코인', icon: '🍜', base: 950, vol: 0.4, ep: 1800000, ev: 0.04, mag: 0.25, crash: 0.5, desc: '한 번에 작게 움직여. 서민 코인.' },
    { id: 'LUN', name: '루나코인', icon: '🌙', base: 3500, vol: 1.3, ep: 1800000, ev: 0.1, mag: 0.5, crash: 0.6, desc: '한 번에 크게 움직여. 올라도 내려도 시원시원해.' },
    { id: 'RBT', name: '달토끼코인', icon: '🐰', base: 7200, vol: 1.0, ep: 1200000, ev: 0.067, mag: 0.5, crash: 0.45, desc: '한 번에 중간 정도로 움직여. 깡충깡충.' },
    { id: 'OKC', name: '오케이코인', icon: '🆗', keep: true, base: 25000, vol: 0.7, ep: 1800000, ev: 0.03, mag: 0.25, crash: 0.5, desc: '한 번에 중간보다 조금 작게 움직여. 우리 카지노 대표 코인.' },
    { id: 'TTL', name: '거북코인', icon: '🐢', keep: true, base: 60000, vol: 0.15, ep: 1800000, ev: 0, mag: 0, crash: 0, desc: '한 번에 거의 안 움직여. 큰돈은 안 되지만 덜 무서워.' },
    { id: 'BLT', name: '번개코인', icon: '⚡', base: 280000, vol: 1.5, ep: 1800000, ev: 0.08, mag: 0.35, crash: 0.5, desc: '한 번에 크게 움직여. 번쩍 하는 순간에 확 변해.' },
    { id: 'DIA', name: '다이아코인', icon: '💎', keep: true, base: 2500000, vol: 0.3, ep: 1800000, ev: 0.02, mag: 0.2, crash: 0.5, desc: '한 번에 작게 움직여. 제일 비싸고 묵직해. 한 개가 250만 원쯤.' }
  ];
  var byId = {};          // 칸(slot) id -> 지금 상장돼 있는 코인 (상장폐지되면 새 코인으로 바뀐다)
  COINS.forEach(function (c) { c.slot = c.id; c.tk = c.id; c.gen = 0; c.listed = 0; byId[c.id] = c; });

  /* ---------- 가짜 코인 시세: 같은 시각이면 누구에게나 같은 값 ---------- */
  function hash(s, n) {
    var h = Math.imul((n | 0) ^ (s | 0), 0x9E3779B1);
    h ^= h >>> 15; h = Math.imul(h, 0x85EBCA6B); h ^= h >>> 13; h = Math.imul(h, 0xC2B2AE35); h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  function seedOf(str) { var s = 7; for (var i = 0; i < str.length; i++) s = Math.imul(s, 31) + str.charCodeAt(i) | 0; return s; }
  function noise(s, x) {                         // -1 ~ 1, 부드럽게 이어지는 값
    var i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
    var a = hash(s, i), b = hash(s, i + 1);
    return (a + (b - a) * u) * 2 - 1;
  }
  /* 시세 = 브라운 운동(무작위 걷기)을 시각에서 바로 계산한 값. 한 번 오르면 다음에 어느 쪽으로 갈지 아무도 몰라야 해서
     "이미 오른 만큼 되돌린다 / 계속 오른다" 같은 경향이 없게 만들었다. 구간(BLOCK_S초)의 양 끝을 0으로 묶은 브리지 두 개를
     엇갈리게 섞어서 값이 한없이 멀어지지 않고, 어느 시각이든 O(17)번 계산으로 나온다. */
  var SPEED = 2;               // 시세가 움직이는 속도 배수
  var SIG = 0.00118;           // 시뮬레이션 1초당 변동 크기(√초 기준, vol 1 코인)
  var BLEV = 17, BLOCK_S = 131072;   // 2^17 시뮬레이션 초 (실제 약 18시간)
  var EPOCH = 1800000;
  function gauss(s, key) {
    var u = Math.max(1e-9, hash(s, key)), v = hash(s ^ 0x5bd1e995, key);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(6.283185307179586 * v);
  }
  function bridge(s, x) {      // x: 시뮬레이션 초. 구간 [0, BLOCK_S]에서 양 끝이 0인 브라운 브리지의 x 지점 값
    var a = 0, b = 0, lo = 0, len = BLOCK_S, idx = 0, lv = BLEV, m, half;
    while (len > 1) {
      half = len / 2;
      m = (a + b) / 2 + gauss(s, idx * 32 + lv) * SIG * Math.sqrt(len) / 2;
      if (x < lo + half) { b = m; idx = idx * 2; } else { a = m; lo += half; idx = idx * 2 + 1; }
      len = half; lv--;
    }
    return a + (b - a) * (x - lo) / len;
  }
  function walk(s, t) {
    var x = t * SPEED / 1000, k = Math.floor(x / BLOCK_S), u = (x - k * BLOCK_S) / BLOCK_S;
    var k2 = Math.floor((x - BLOCK_S / 2) / BLOCK_S), u2 = (x - BLOCK_S / 2 - k2 * BLOCK_S) / BLOCK_S;
    var w = Math.sin(Math.PI * u); w *= w;
    return w * bridge(s + k * 7919, u * BLOCK_S) + (1 - w) * bridge(s + 31337 + k2 * 7919, u2 * BLOCK_S);
  }
  function priceAt(c, t) {
    var s = c.seed !== undefined ? c.seed : seedOf(c.id), lp = walk(s, t) * c.vol * VOL_MULT, j;
    if (c.ev > 0) {                              // 급등/급락: 15초 만에 확 움직이고, 아주 천천히(주기의 4배 시간에 걸쳐) 돌아온다
      var EP = c.ep || EPOCH, RP = 15000, DC = EP * 4, e = Math.floor(t / EP);
      for (j = e - 20; j <= e; j++) {
        if (hash(s + 991, j) >= c.ev) continue;
        var dt = t - j * EP, shape = dt < RP ? dt / RP : Math.exp(-(dt - RP) / DC);
        lp += (hash(s + 17, j) < c.crash ? -1 : 1) * c.mag * VOL_MULT * shape;
      }
    }
    return Math.max(1, Math.round(c.base * Math.exp(lp)));
  }

  /* ---------- 상장폐지: 시각만으로 정해지니까 서버 없이도 모두에게 같은 때 같은 코인이 폐지된다 ----------
     5분마다 가격을 보고, 상장가(base)의 2% 이하(최소 1원)로 떨어져 있으면 그 코인은 상장폐지.
     폐지된 자리에는 이름/티커/성격이 무작위인 새 코인이 상장한다. 비트코인과 마스코트 코인(`keep: true`: 은혁·오케이·거북·다이아)은 폐지되지 않는다. */
  var DELIST_FROM = Date.UTC(2026, 11, 2, 12, 0, 0), GRID = 300000, MIN_AGE = 1800000, DELIST_AT = 0.3;
  var SYL = ['별', '달', '콩', '밤', '솜', '구름', '딸기', '호랑', '곰', '바람', '돌', '불', '꿀', '감자', '고래', '부엉', '쿠', '뽀', '라', '미', '네', '토', '핑', '둥', '몽', '초', '하', '마', '두부', '떡', '파', '오리', '냥', '멍', '삐', '찹쌀'];
  var ICONS = ['🐶', '🐱', '🦊', '🐼', '🐸', '🦄', '🍀', '🌈', '🍩', '🍕', '🚀', '🎈', '🔮', '🧸', '🍑', '🥑', '🌵', '🛸', '🎲', '🧊', '🔥', '🌊', '🍄', '🦉'];
  function makeCoin(slot, gen) {
    var sd = seedOf(slot) + gen * 104729, r = function (n) { return hash(sd, n); };
    var name = SYL[Math.floor(r(1) * SYL.length)] + SYL[Math.floor(r(2) * SYL.length)] + (r(3) < 0.4 ? SYL[Math.floor(r(4) * SYL.length)] : '') + '코인';
    var tk = ''; for (var i = 0; i < 3; i++) tk += String.fromCharCode(65 + Math.floor(r(10 + i) * 26));
    var ep = 600000 * (1 + Math.floor(r(21) * 3));
    var vol = Math.exp(Math.log(0.15) + r(7) * (Math.log(1.8) - Math.log(0.15)));
    var cc = { id: slot, slot: slot, tk: tk, gen: gen, seed: sd | 0, name: name, icon: ICONS[Math.floor(r(5) * ICONS.length)],
      base: Math.round(Math.exp(Math.log(100) + r(6) * (Math.log(3000000) - Math.log(100)))),
      vol: vol, ep: ep, ev: Math.min(0.3, r(8) * 0.15 * ep / 1800000), mag: 0.2 + r(9) * 0.4, crash: 0.4 + r(20) * 0.2,
      desc: '', listed: 0 };
    cc.desc = '새로 상장한 코인. ' + (vol < 0.5 ? '한 번에 작게 움직여.' : vol > 1.1 ? '한 번에 크게 출렁여.' : '한 번에 중간 정도로 움직여.') + ' 너무 떨어지면 상장폐지돼.';
    return cc;
  }
  var SEG = {};         // slot -> [{ coin, from, to, scan }]
  function segsOf(slot, t) {
    var a = SEG[slot];
    if (!a) a = SEG[slot] = [{ coin: byId0[slot], from: -Infinity, to: Infinity, scan: DELIST_FROM }];
    var last = a[a.length - 1];
    while (last.scan + GRID <= t) {
      last.scan += GRID;
      var age0 = Math.max(last.from, DELIST_FROM);
      if (!last.coin.keep && last.scan - age0 >= MIN_AGE && priceAt(last.coin, last.scan) <= Math.max(1, last.coin.base * DELIST_AT)) {
        last.to = last.scan;
        var nc = makeCoin(slot, last.coin.gen + 1); nc.listed = last.scan;
        last = { coin: nc, from: last.scan, to: Infinity, scan: last.scan };
        a.push(last);
      }
    }
    return a;
  }
  var byId0 = {};
  COINS.forEach(function (c) { byId0[c.id] = c; });
  function coinAt(slot, t) {
    var a = segsOf(slot, t);
    for (var i = a.length - 1; i >= 0; i--) if (t >= a[i].from) return a[i].coin;
    return a[0].coin;
  }

  /* ---------- 내 보유 (코인별 단위 수, 투자원금) ---------- */
  var W = {};
  COINS.forEach(function (c) { W[c.id] = { sats: 0, cost: 0, gen: 0 }; });
  function okEntry(x) { return x && x.sats >= 0 && x.cost >= 0 && isFinite(x.sats) && isFinite(x.cost); }
  var L = {};           // 레버리지 포지션: id -> { lev, margin, units, entry, t, last }
  function okPos(x) {
    return x && (x.lev === 2 || x.lev === 3) && x.margin > 0 && x.units > 0 && x.entry > 0 && isFinite(x.margin) && isFinite(x.units) && isFinite(x.entry) && isFinite(x.t) && isFinite(x.last);
  }
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && s._btcAnchor > 0 && isFinite(s._btcAnchor)) btcAnchor = s._btcAnchor;
      if (s) COINS.forEach(function (c) {
        if (okEntry(s[c.id])) W[c.id] = { sats: Math.floor(s[c.id].sats), cost: Math.floor(s[c.id].cost), gen: s[c.id].gen | 0 };
        if (s._lev && okPos(s._lev[c.id])) { var x = s._lev[c.id]; L[c.id] = { lev: x.lev, margin: Math.floor(x.margin), units: Math.floor(x.units), entry: x.entry, t: x.t, last: x.last, gen: x.gen | 0 }; }
      });
      else {                                      // 예전 비트코인 탭 저장값을 가져온다
        var o = JSON.parse(localStorage.getItem(OLD_KEY));
        if (okEntry(o)) W.BTC = { sats: Math.floor(o.sats), cost: Math.floor(o.cost) };
      }
    } catch (e) {}
  }
  function save() {
    try {
      var o = { _lev: L };
      if (btcAnchor > 0) o._btcAnchor = btcAnchor;
      COINS.forEach(function (c) { o[c.id] = W[c.id]; });
      localStorage.setItem(KEY, JSON.stringify(o));
    } catch (e) {}
  }
  load();

  /* ---------- 시세 상태 ---------- */
  var M = {};           // id -> { price, hist, start, usd, live }
  COINS.forEach(function (c) { M[c.id] = { price: 0, hist: [], start: 0, usd: 0, live: false }; });
  var fakeNow = null, manualBtc = false, timer = null, tickN = 0, sel = 'BTC';
  function now() { return fakeNow === null ? Date.now() : fakeNow; }

  var notes = [], booted = false;
  function note(text) { notes.push(text); flushNotes(); }
  function flushNotes() {
    if (!booted) return;
    while (notes.length) { var n = notes.shift(); C.toast(n); say(n, false); }
  }
  // 지금 시각에 상장돼 있는 코인으로 맞추고, 폐지된 코인의 보유량/포지션은 없앤다
  function genName(slot, gen) { var a = SEG[slot]; return (a && a[gen] ? a[gen].coin : byId0[slot]).name; }
  function syncGens(t) {
    var changed = false;
    COINS.forEach(function (k) {
      if (k.real) return;
      var nc = coinAt(k.id, t), old = byId[k.id];
      if (nc !== old) byId[k.id] = nc;
      var w = W[k.id], x = L[k.id];
      if (w.sats > 0 && w.gen !== nc.gen) {
        note('📉 ' + genName(k.id, w.gen) + '이 상장폐지됐어. 보유하던 ' + fmtAmt(w.sats) + '개가 사라졌어. (' + nc.name + ' 새로 상장)');
        w.sats = 0; w.cost = 0; changed = true;
      }
      if (w.sats === 0 && w.gen !== nc.gen) { w.gen = nc.gen; changed = true; }
      if (x && x.gen !== nc.gen) {
        delete L[k.id];
        note('📉 ' + genName(k.id, x.gen) + ' ' + x.lev + '배 포지션이 상장폐지로 사라졌어 (증거금 −' + C.fmt(x.margin) + ')');
        changed = true;
      }
    });
    if (changed) save();
  }
  function refreshVirtual() {
    var t = now();
    syncGens(t);
    COINS.forEach(function (k) {
      if (k.real) return;
      var c = byId[k.id], m = M[k.id], h = [];
      for (var i = MAXPTS - 1; i >= 0; i--) { var tt = t - i * STEP; if (tt >= c.listed) h.push(priceAt(c, tt)); }
      if (!h.length) h.push(priceAt(c, t));
      m.hist = h; m.start = h[0]; m.price = h[h.length - 1];
    });
  }
  function setBtc(v, isLive) {
    var m = M.BTC;
    if (!btcAnchor && isLive) { btcAnchor = v; save(); }       // 처음 본 진짜 가격을 기준으로 삼는다 (그 순간엔 가격이 그대로라 이어서 보임)
    var shown = btcAnchor ? btcAnchor * Math.pow(v / btcAnchor, VOL_MULT) : v;
    m.usd = v; m.price = Math.max(1, Math.round(shown * RATE)); m.live = !!isLive;
    if (!m.start) m.start = m.price;
    m.hist.push(m.price); if (m.hist.length > MAXPTS) m.hist.shift();
  }
  function fetchUsd() {
    return fetch(FEED, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('feed'); return r.json();
    }).then(function (j) {
      var v = parseFloat(j && j.data && j.data.amount);
      if (!(v > 1000 && v < 10000000)) throw new Error('feed');
      return v;
    });
  }
  function pollBtc() {
    if (manualBtc) return;
    Promise.resolve().then(fetchUsd).then(
      function (v) { if (!manualBtc) { setBtc(v, true); checkAll(); render(); } },
      function () { if (!manualBtc) { setBtc((M.BTC.usd || 95000) * (1 + (C.rand(2001) - 1000) / 1000000), false); checkAll(); render(); } });
  }
  function tick() { refreshVirtual(); checkAll(); tickN++; pollBtc(); render(); }
  function startTicking() { if (timer) return; tickN = 0; tick(); timer = setInterval(tick, TICK); }
  function stopTicking() { clearInterval(timer); timer = null; }
  document.addEventListener('casino:tab', function (e) { if (e.detail === 'coins') startTicking(); else stopTicking(); });
  refreshVirtual();

  /* ---------- 거래 계산 ---------- */
  function buyQuote(p, spend) { return Math.floor(spend * (1 - FEE) / p * SAT); }                // 받는 단위
  function sellQuote(p, u) { return Math.floor(u / SAT * p * (1 - FEE)); }                       // 받는 게임머니
  function holdValue(id) { return M[id].price ? Math.floor(W[id].sats / SAT * M[id].price) : 0; }
  function fmtAmt(u) { return (u / SAT).toFixed(8); }
  function sign(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + C.fmt(Math.abs(n)); }
  function pct(a, b) { return b > 0 ? (a / b * 100) : 0; }
  function pctText(p) { return (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toFixed(2) + '%'; }
  function res(ok, text) { return { ok: ok, text: text }; }

  function buy(id, spend) {
    var c = byId[id], p = M[id].price; spend = Math.floor(spend);
    if (!p) return res(false, '시세를 불러오는 중이야');
    if (!(spend >= 1)) return res(false, '살 금액을 입력해줘');
    if (spend > C.money()) return res(false, '게임머니가 부족해');
    var got = buyQuote(p, spend);
    if (got < 1) return res(false, '너무 적은 금액이야');
    C.add(-spend);
    W[id].sats += got; W[id].cost += spend; W[id].gen = c.gen; save();
    return res(true, c.icon + ' ' + c.name + ' ' + fmtAmt(got) + ' 샀어 (−' + C.fmt(spend) + ')');
  }
  function sell(id, u) {
    var c = byId[id], p = M[id].price, w = W[id];
    u = Math.min(Math.floor(u), w.sats);
    if (!p) return res(false, '시세를 불러오는 중이야');
    if (!(u >= 1)) return res(false, w.sats ? '팔 금액을 입력해줘' : '팔 ' + c.name + '이 없어');
    var pay = sellQuote(p, u);
    var costOut = u >= w.sats ? w.cost : Math.round(w.cost * u / w.sats);
    w.sats -= u; w.cost = w.sats ? Math.max(0, w.cost - costOut) : 0; save();
    C.add(pay);
    return res(true, c.icon + ' ' + c.name + ' ' + fmtAmt(u) + ' 팔았어 (+' + C.fmt(pay) + ')');
  }

  /* ---------- 레버리지 ---------- */
  function levEquity(id, p) { var x = L[id]; return x ? x.margin + x.units / SAT * (p - x.entry) : 0; }       // 증거금 + 평가손익
  function liqPrice(x) { return Math.round(x.entry * (1 - 1 / x.lev)); }                                      // 이 가격 이하면 청산
  function maxMargin(lev) { return Math.max(0, Math.floor(C.money() / (1 + lev * FEE))); }                     // 수수료까지 낼 수 있는 최대 증거금
  function levValue(id) { var p = M[id].price; return L[id] && p ? Math.max(0, Math.floor(levEquity(id, p))) : 0; }

  function openLev(id, lev, margin) {
    var c = byId[id], p = M[id].price; margin = Math.floor(margin);
    if (!p) return res(false, '시세를 불러오는 중이야');
    if (L[id]) return res(false, '이 코인엔 이미 레버리지 포지션이 있어. 먼저 정리해줘');
    if (!(margin >= 1)) return res(false, '증거금을 입력해줘');
    var notional = margin * lev, fee = Math.floor(notional * FEE);
    if (margin + fee > C.money()) return res(false, '게임머니가 부족해 (수수료 ' + C.fmt(fee) + ' 포함)');
    var units = Math.floor(notional / p * SAT);
    if (units < 1) return res(false, '너무 적은 금액이야');
    C.add(-(margin + fee));
    L[id] = { lev: lev, margin: margin, units: units, entry: p, t: now(), last: now(), gen: c.gen }; save();
    return res(true, c.icon + ' ' + c.name + ' ' + lev + '배 포지션 열었어 (증거금 −' + C.fmt(margin) + ', 수수료 −' + C.fmt(fee) + ')');
  }
  function closeLev(id) {
    var x = L[id], c = byId[id], p = M[id].price;
    if (!x) return res(false, '정리할 포지션이 없어');
    if (!p) return res(false, '시세를 불러오는 중이야');
    var fee = Math.floor(x.units / SAT * p * FEE);
    var pay = Math.max(0, Math.floor(levEquity(id, p) - fee));
    delete L[id]; save();
    if (pay > 0) C.add(pay);
    return res(true, c.icon + ' ' + c.name + ' ' + x.lev + '배 정리 (' + C.fmt(x.margin) + ' → ' + C.fmt(pay) + ', 손익 ' + sign(pay - x.margin) + ')');
  }
  // 청산 검사: 가격이 청산가에 닿았는지. 가상 코인은 마지막으로 본 때부터 지금까지의 경로를 30초 간격으로 훑는다.
  function checkLiq(id) {
    var x = L[id]; if (!x) return false;
    var c = byId[id], dead = false, end = now(), t;
    if (c.real) { var p = M.BTC.price; dead = !!p && levEquity(id, p) <= 0; }
    else {
      for (t = x.last; ; t += LSTEP) {
        if (t > end) t = end;
        if (levEquity(id, priceAt(c, t)) <= 0) { dead = true; break; }
        if (t >= end) break;
      }
      x.last = end;
    }
    if (!dead) return false;
    delete L[id]; save();
    var text = '💥 ' + c.name + ' ' + x.lev + '배 포지션이 청산됐어 (증거금 −' + C.fmt(x.margin) + ')';
    C.toast(text); say(text, false);
    return true;
  }
  function checkAll() { var any = false; COINS.forEach(function (c) { if (L[c.id]) { any = true; checkLiq(c.id); } }); if (any) save(); }

  /* ---------- 화면 ---------- */
  root.innerHTML =
    '<div class="panel coin-market">' +
    '<div class="btc-head"><h2>코인</h2><span class="btc-badge" data-total-badge>모의 투자</span></div>' +
    '<p class="rule" data-news hidden></p>' +
    '<div class="btc-hold"><div><small>코인 총 평가금액</small><b data-t-val>0</b></div><div><small>총 손익</small><b data-t-pl>0</b></div></div>' +
    '<div class="coin-list">' + COINS.map(function (c) {
      return '<button type="button" class="coin-row" data-coin="' + c.id + '"><span class="ci" data-ic>' + c.icon + '</span>' +
        '<span class="cn"><b data-nm>' + c.name + '</b><small data-sub></small></span>' +
        '<span class="cp"><b data-p>—</b><small data-c></small></span></button>';
    }).join('') + '</div></div>' +
    '<div class="panel btc-panel">' +
    '<div class="btc-head"><h2 data-name></h2><span class="btc-badge" data-badge></span></div>' +
    '<p class="rule coin-desc" data-desc></p>' +
    '<div class="btc-price"><b data-price>—</b><small data-usd></small></div>' +
    '<div class="btc-change" data-change></div>' +
    '<svg class="btc-chart" data-chart viewBox="0 0 300 80" preserveAspectRatio="none" role="img" aria-label="가격 그래프"><polyline fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points=""></polyline></svg>' +
    '<div class="btc-hold">' +
    '<div><small>보유</small><b data-sats></b></div><div><small>평가금액</small><b data-val>0</b></div>' +
    '<div><small>투자원금</small><b data-cost>0</b></div><div><small>손익</small><b data-pl>0</b></div></div>' +
    '<div class="lev-pos" data-pos hidden><b data-pos-title></b>' +
    '<div class="btc-hold"><div><small>증거금</small><b data-pos-margin></b></div><div><small>평가금액</small><b data-pos-val></b></div>' +
    '<div><small>손익</small><b data-pos-pl></b></div><div><small>청산가 (이 가격 이하면 전부 잃어)</small><b data-pos-liq></b></div></div>' +
    '<button type="button" class="primary" data-close>정리하기</button></div>' +
    '<div class="btc-trade" data-lev-host></div>' +
    '<div class="btc-trade" data-mode-host></div>' +
    '<div class="btc-quick"><button type="button" data-p="10">10%</button><button type="button" data-p="25">25%</button>' +
    '<button type="button" data-p="50">50%</button><button type="button" data-p="100">전부</button></div>' +
    '<div class="btc-row"><input type="number" inputmode="numeric" min="0" step="1" data-amount aria-label="금액" enterkeyhint="done">' +
    '<button type="button" class="primary" data-go>사기</button></div>' +
    '<small class="rule" data-hint></small>' +
    '<div class="msg" data-msg></div>' +
    '<p class="rule" data-lev-rule hidden>레버리지는 오르면 배율만큼 더 벌고, 내리면 배율만큼 더 잃어. 가격이 진입가에서 1/배율(2배는 −50%, 3배는 −33%)만큼 떨어지면 청산돼서 증거금을 전부 잃어. 그래도 빚은 안 져. 코인마다 포지션은 하나씩이고, 열고 닫을 때 수수료(규모의 0.1%)가 붙어.</p>' +
    '<p class="rule">가짜 게임머니로 하는 모의 투자야. 실제 코인/돈과 관련 없고 입출금도 없어. 수수료는 사고팔 때 각각 0.1%. 보유한 코인은 랭킹 잔액에 들어가지 않아. 가상 코인은 우리끼리 만든 가짜 코인이라 접속한 모두에게 같은 시세가 보여. 가격이 상장가의 20% 아래로 떨어지면 상장폐지돼서 보유량과 레버리지 포지션이 전부 사라지고, 그 자리에 이름이 무작위인 새 코인이 상장해. 비트코인은 폐지되지 않아. 거래 금액에 최소/최대 제한은 없어.</p>' +
    '</div>';

  var q = function (s) { return root.querySelector(s); };
  var rows = {};
  root.querySelectorAll('.coin-row').forEach(function (r) { rows[r.dataset.coin] = r; });
  var mode = C.segmented([{ value: 'buy', label: '사기' }, { value: 'sell', label: '팔기' }], 'buy');
  q('[data-mode-host]').appendChild(mode);
  var levSeg = C.segmented([{ value: '1', label: '현물' }, { value: '2', label: '레버리지 2배' }, { value: '3', label: '레버리지 3배' }], '1');
  q('[data-lev-host]').appendChild(levSeg);
  var amountEl = q('[data-amount]'), goEl = q('[data-go]'), hintEl = q('[data-hint]'), msgEl = q('[data-msg]');
  var allSell = false;   // "전부"를 눌렀으면 반올림 없이 보유 전량을 판다

  function changeOf(id) { var m = M[id]; return m.price && m.start ? pct(m.price - m.start, m.start) : 0; }
  function upDown(el, n) { el.classList.toggle('up', n > 0); el.classList.toggle('down', n < 0); }

  function render() {
    var c = byId[sel], m = M[sel], w = W[sel], buying = mode.value === 'buy', p = m.price, lv = Number(levSeg.value), pos = L[sel];
    var totVal = 0, totCost = 0;
    COINS.forEach(function (k) {
      var r = rows[k.id], mk = M[k.id], v = holdValue(k.id), ch = changeOf(k.id), lp = L[k.id];
      totVal += v + levValue(k.id); totCost += W[k.id].cost + (lp ? lp.margin : 0);
      var kc = byId[k.id];
      r.classList.toggle('on', k.id === sel);
      r.querySelector('[data-ic]').textContent = kc.icon; r.querySelector('[data-nm]').textContent = kc.name;
      r.querySelector('[data-p]').textContent = mk.price ? C.fmt(mk.price) : '—';
      var cEl = r.querySelector('[data-c]'); cEl.textContent = mk.price ? pctText(ch) : ''; upDown(cEl, ch);
      r.querySelector('[data-sub]').textContent = kc.tk + (!k.real && kc.gen > 0 && now() - kc.listed < 21600000 ? ' · NEW' : '') + (W[k.id].sats ? ' · 보유 ' + C.fmt(v) : '') + (lp ? ' · ' + lp.lev + '배 포지션' : '');
    });
    var news = [], tn = now();
    COINS.forEach(function (k) { var a = SEG[k.id] || []; for (var i = 1; i < a.length; i++) if (a[i].from <= tn && tn - a[i].from < 21600000) news.push('📢 ' + a[i - 1].coin.name + '(' + a[i - 1].coin.tk + ') 상장폐지 → ' + a[i].coin.name + '(' + a[i].coin.tk + ') 상장'); });
    var newsEl = q('[data-news]'); newsEl.hidden = !news.length; newsEl.textContent = news.join(' / ');
    var tpl = totVal - totCost, tplEl = q('[data-t-pl]');
    q('[data-t-val]').textContent = C.fmt(totVal);
    tplEl.textContent = totCost ? sign(tpl) + ' (' + pctText(pct(tpl, totCost)) + ')' : '0'; upDown(tplEl, totCost ? tpl : 0);

    q('[data-name]').textContent = c.icon + ' ' + c.name;
    q('[data-badge]').textContent = c.real ? (!p ? '시세 불러오는 중…' : m.live ? '실시간 · Coinbase' : '시뮬레이션 (실시간 연결 안 됨)') : '가상 코인 · 모두 같은 시세' + (c.gen > 0 ? ' · 새로 상장' : '');
    q('[data-badge]').classList.toggle('sim', c.real && !!p && !m.live);
    q('[data-desc]').textContent = c.real ? '진짜 비트코인 시세를 따라가. 1달러 = 게임머니 1,400.' : c.desc;
    q('[data-price]').textContent = p ? '1 ' + c.tk + ' = ' + C.fmt(p) : '—';
    q('[data-usd]').textContent = c.real && p ? '실제 $' + m.usd.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' · 변동 ' + VOL_MULT + '배' : '';
    var ch = changeOf(sel), chEl = q('[data-change]');
    chEl.textContent = p ? (c.real ? '이 화면 연 뒤로 ' : now() - c.listed < 3600000 && c.gen > 0 ? '상장 뒤로 ' : '1시간 전보다 ') + pctText(ch) : '';
    chEl.className = 'btc-change ' + (ch > 0 ? 'up' : ch < 0 ? 'down' : '');
    drawChart(m);
    var val = holdValue(sel), pl = val - w.cost, plEl = q('[data-pl]');
    q('[data-sats]').textContent = fmtAmt(w.sats) + ' ' + c.tk;
    q('[data-val]').textContent = C.fmt(val);
    q('[data-cost]').textContent = C.fmt(w.cost);
    plEl.textContent = w.cost ? sign(pl) + ' (' + pctText(pct(pl, w.cost)) + ')' : '0';
    plEl.className = pl > 0 ? 'up' : pl < 0 ? 'down' : '';
    // 레버리지 포지션 카드
    var posEl = q('[data-pos]');
    posEl.hidden = !pos;
    if (pos && p) {
      var eq = Math.max(0, Math.floor(levEquity(sel, p))), ppl = eq - pos.margin, pplEl = q('[data-pos-pl]');
      q('[data-pos-title]').textContent = c.icon + ' ' + c.name + ' ' + pos.lev + '배 포지션 · 진입가 ' + C.fmt(pos.entry);
      q('[data-pos-margin]').textContent = C.fmt(pos.margin);
      q('[data-pos-val]').textContent = C.fmt(eq);
      pplEl.textContent = sign(ppl) + ' (' + pctText(pct(ppl, pos.margin)) + ')'; pplEl.className = ppl > 0 ? 'up' : ppl < 0 ? 'down' : '';
      q('[data-pos-liq]').textContent = C.fmt(liqPrice(pos)) + ' (' + pctText(pct(liqPrice(pos) - p, p)) + ')';
    }
    mode.hidden = lv > 1;
    q('[data-lev-rule]').hidden = lv === 1 && !pos;
    var a = Math.floor(Number(amountEl.value)) || 0;
    if (lv > 1) {
      goEl.textContent = lv + '배로 열기';
      goEl.disabled = !p || !!pos;
      amountEl.setAttribute('aria-label', '증거금');
      if (!p) hintEl.textContent = '';
      else if (pos) hintEl.textContent = '이 코인엔 이미 포지션이 있어. 위에서 먼저 정리해줘';
      else if (a >= 1) hintEl.textContent = '규모 ' + C.fmt(a * lv) + ' (' + lv + '배) · 수수료 ' + C.fmt(Math.floor(a * lv * FEE)) + ' · 청산가 ' + C.fmt(Math.round(p * (1 - 1 / lv))) + ' (' + pctText(-100 / lv) + ')';
      else hintEl.textContent = '넣을 증거금을 입력해';
      return;
    }
    goEl.textContent = buying ? '사기' : '팔기';
    goEl.disabled = !p;
    amountEl.setAttribute('aria-label', buying ? '살 금액' : '팔 금액');
    if (!p) hintEl.textContent = '';
    else if (buying) hintEl.textContent = a >= 1 ? '≈ ' + fmtAmt(buyQuote(p, Math.min(a, C.money()))) + ' ' + c.tk + ' (수수료 포함, 보유 게임머니 ' + C.fmt(C.money()) + ')' : '살 금액을 입력해';
    else hintEl.textContent = w.sats ? (a >= 1 || allSell ? '≈ ' + C.fmt(sellQuote(p, allSell ? w.sats : Math.min(w.sats, Math.round(a / p * SAT)))) + ' 받아 (수수료 포함)' : '팔 금액을 입력해') : '팔 ' + c.name + '이 없어';
  }

  function drawChart(m) {
    var line = q('[data-chart] polyline'), h = m.hist;
    if (h.length < 2) { line.setAttribute('points', ''); return; }
    var lo = Math.min.apply(null, h), hi = Math.max.apply(null, h), span = hi - lo || 1;
    line.setAttribute('points', h.map(function (p, i) {
      return ((MAXPTS - h.length + i) / (MAXPTS - 1) * 300).toFixed(1) + ',' + (74 - (p - lo) / span * 68).toFixed(1);
    }).join(' '));
    line.setAttribute('class', h[h.length - 1] >= h[0] ? 'up' : 'down');
  }

  function say(text, good) { msgEl.textContent = text; msgEl.classList.toggle('win', !!good); }
  function pick(id) { sel = id; allSell = false; amountEl.value = ''; say(''); render(); }

  root.querySelector('.coin-list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-coin]'); if (b) pick(b.dataset.coin);
  });
  mode.addEventListener('change', function () { allSell = false; amountEl.value = ''; say(''); render(); });
  levSeg.addEventListener('change', function () { allSell = false; amountEl.value = ''; say(''); render(); });
  amountEl.addEventListener('input', function () { allSell = false; render(); });
  q('.btc-quick').addEventListener('click', function (e) {
    var b = e.target.closest('[data-p]'); if (!b) return;
    var p = Number(b.dataset.p) / 100, lv = Number(levSeg.value);
    if (lv > 1) amountEl.value = Math.floor(maxMargin(lv) * p);
    else if (mode.value === 'buy') amountEl.value = Math.floor(C.money() * p);
    else { allSell = p === 1; amountEl.value = Math.floor(holdValue(sel) * p); }
    render();
  });
  goEl.addEventListener('click', function () {
    refreshVirtual();                                   // 누른 순간의 가격으로 거래한다
    checkAll();                                         // 그 사이 청산됐으면 먼저 처리
    var p = M[sel].price, r, lv = Number(levSeg.value);
    if (lv > 1) r = openLev(sel, lv, Number(amountEl.value));
    else if (mode.value === 'buy') r = buy(sel, Number(amountEl.value));
    else r = sell(sel, allSell ? W[sel].sats : Math.round(Number(amountEl.value) / p * SAT));
    say(r.text, r.ok); if (r.ok) { C.toast(r.text); amountEl.value = ''; allSell = false; }
    render();
  });

  q('[data-close]').addEventListener('click', function () {
    refreshVirtual(); checkAll();
    var r = closeLev(sel);
    if (r.ok || !L[sel]) { say(r.ok ? r.text : msgEl.textContent, r.ok); if (r.ok) C.toast(r.text); }
    render();
  });

  C.onChange(render);
  checkAll();     // 접속 안 한 동안 청산됐는지 확인
  render();
  booted = true; flushNotes();

  // 테스트용: 비트코인 시세/현재 시각을 직접 정한다 (정하면 자동 갱신은 그 값을 덮어쓰지 않는다)
  window.CasinoCoins = {
    setBtcUsd: function (v) { manualBtc = true; setBtc(v, true); checkAll(); render(); },
    setTime: function (t) { fakeNow = t; refreshVirtual(); checkAll(); render(); },
    priceAt: function (id, t) { return priceAt(coinAt(id, t), t); },
    coinAt: function (id, t) { var c = coinAt(id, t); return { name: c.name, tk: c.tk, gen: c.gen, base: c.base, listed: c.listed }; },
    pos: function (id) { return L[id] ? JSON.parse(JSON.stringify(L[id])) : null; },
    state: function (id) { return { sats: W[id].sats, cost: W[id].cost, price: M[id].price }; }
  };
})();
