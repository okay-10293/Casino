/* 노동: 게임머니가 바닥났을 때(또는 그냥) 일해서 버는 탭.
   한 번에 하나의 일만 할 수 있고, 일이 끝나면 번 돈이 지갑에 들어온다. */
(function () {
  'use strict';
  var C = Casino;
  var root = document.getElementById('g-work');
  var DEST = ['서울', '부산', '제주'];

  var JOBS = [
    {
      id: 'flyer', icon: '📄', name: '전단지 돌리기', secs: 10, label: '최대 500,000',
      desc: '10초 동안 버튼을 최대한 많이 눌러. 한 번에 5,000원.',
      pay: function (s) { return Math.min(500000, s.n * 5000); },
      build: function (s, body) {
        body.innerHTML =
          '<button type="button" class="primary work-big" data-tap>전단지 주기 📄</button>' +
          '<div class="work-count"><b data-c>0</b>장 · <b data-p>0</b>원</div>';
        var c = body.querySelector('[data-c]'), p = body.querySelector('[data-p]');
        var tapBtn = body.querySelector('[data-tap]'), sawPointer = false, lastKey = 0;
        function tap() {
          if (s.done) return;
          s.n++; c.textContent = s.n; p.textContent = C.fmt(JOBS[0].pay(s));
        }
        // 연타가 씹히지 않게: click(손가락을 뗄 때, 브라우저가 합치거나 버림) 대신 누르는 순간에 센다.
        tapBtn.addEventListener('pointerdown', function (e) {       // 마우스/터치/펜, 여러 손가락도 각각
          if (e.button > 0) return;
          sawPointer = true; tap();
        });
        tapBtn.addEventListener('click', function () {              // 위에서 이미 센 클릭은 건너뜀 (프로그램/보조기기 클릭만 센다)
          if (sawPointer) { sawPointer = false; return; }
          if (Date.now() - lastKey < 400) return;
          tap();
        });
        function isTapKey(e) { return e.key === ' ' || e.key === 'Enter' || e.code === 'Space'; }
        function onKeyDown(e) {                                      // 스페이스/엔터 연타: 누르는 순간 센다 (누르고 있는 건 무시)
          if (!isTapKey(e) || e.ctrlKey || e.metaKey || e.altKey) return;
          var t = e.target, tag = t && t.tagName;
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
          e.preventDefault();                                        // 포커스된 버튼의 중복 클릭/스크롤 방지
          if (e.repeat) return;
          lastKey = Date.now(); tap();
        }
        function onKeyUp(e) { if (isTapKey(e)) e.preventDefault(); } // Firefox: 스페이스 keyup이 클릭을 만드는 것 방지
        document.addEventListener('keydown', onKeyDown);
        document.addEventListener('keyup', onKeyUp);
        s.cleanup = function () { document.removeEventListener('keydown', onKeyDown); document.removeEventListener('keyup', onKeyUp); };
      }
    },
    {
      id: 'sort', icon: '📦', name: '택배 분류', secs: 15, label: '최대 1,000,000',
      desc: '상자에 적힌 지역 버튼을 눌러 분류해. 맞힐 때마다 40,000원, 틀리면 잠깐 멈춰.',
      pay: function (s) { return Math.min(1000000, s.n * 40000); },
      build: function (s, body) {
        body.innerHTML =
          '<div class="parcel">📦<b data-dest></b></div>' +
          '<div class="dest">' + DEST.map(function (d, i) {
            return '<button type="button" data-d="' + i + '">' + d + '</button>';
          }).join('') + '</div>' +
          '<div class="work-count"><b data-c>0</b>개 · <b data-p>0</b>원</div>';
        var destEl = body.querySelector('[data-dest]'), c = body.querySelector('[data-c]'), p = body.querySelector('[data-p]');
        var btns = body.querySelectorAll('[data-d]');
        function next() { s.want = C.rand(DEST.length); destEl.textContent = DEST[s.want]; }
        function lock(on) { btns.forEach(function (b) { b.disabled = on; }); }
        next();
        body.querySelector('.dest').addEventListener('click', function (e) {
          var b = e.target.closest('[data-d]'); if (!b || s.done || b.disabled) return;
          if (Number(b.dataset.d) === s.want) {
            s.n++; c.textContent = s.n; p.textContent = C.fmt(JOBS[1].pay(s)); next();
          } else {
            destEl.textContent = '앗!'; lock(true);
            setTimeout(function () { if (!s.done) { lock(false); next(); } }, 600);
          }
        });
      }
    },
    {
      id: 'cashier', icon: '🧾', name: '편의점 계산', secs: 20, label: '최대 1,000,000',
      desc: '손님이 낸 돈에서 물건값을 뺀 거스름돈을 골라. 맞힐 때마다 60,000원, 틀리면 잠깐 멈춰.',
      pay: function (s) { return Math.min(1000000, s.n * 60000); },
      build: function (s, body) {
        body.innerHTML =
          '<div class=\"parcel\">🧾<b data-q></b></div>' +
          '<div class=\"dest\" data-opts></div>' +
          '<div class=\"work-count\"><b data-c>0</b>명 · <b data-p>0</b>원</div>';
        var qEl = body.querySelector('[data-q]'), optsEl = body.querySelector('[data-opts]');
        var c = body.querySelector('[data-c]'), p = body.querySelector('[data-p]');
        function next() {
          var price = (12 + C.rand(180)) * 100;                                   // 1,200 ~ 19,100원
          var bills = [5000, 10000, 20000, 50000].filter(function (b) { return b > price; });
          var paid = bills[C.rand(bills.length)], change = paid - price;
          var opts = [change], deltas = [-1000, 1000, -500, 500, -100, 100, -5000, 5000, -10000, 10000], tries = 0;
          while (opts.length < 3 && tries++ < 80) {                               // 틀린 보기는 정답에서 조금 벗어난 양수
            var v = change + deltas[C.rand(deltas.length)];
            if (v > 0 && opts.indexOf(v) < 0) opts.push(v);
          }
          for (var i = opts.length - 1; i > 0; i--) { var j = C.rand(i + 1), t = opts[i]; opts[i] = opts[j]; opts[j] = t; }
          s.want = change;
          qEl.setAttribute('data-price', price); qEl.setAttribute('data-paid', paid);
          qEl.innerHTML = '물건값 ' + C.fmt(price) + '원<br>받은 돈 ' + C.fmt(paid) + '원';
          optsEl.innerHTML = opts.map(function (v) { return '<button type=\"button\" data-v=\"' + v + '\">' + C.fmt(v) + '</button>'; }).join('');
        }
        function lock(on) { optsEl.querySelectorAll('button').forEach(function (b) { b.disabled = on; }); }
        next();
        optsEl.addEventListener('click', function (e) {
          var b = e.target.closest('[data-v]'); if (!b || s.done || b.disabled) return;
          if (Number(b.dataset.v) === s.want) {
            s.n++; c.textContent = s.n; p.textContent = C.fmt(JOBS[2].pay(s)); next();
          } else {
            qEl.textContent = '앗, 거스름돈이 틀렸어!'; lock(true);
            setTimeout(function () { if (!s.done) next(); }, 600);
          }
        });
      }
    },
    {
      id: 'clean', icon: '🧹', name: '청소', secs: 20, label: '400,000',
      desc: '가만히 기다리면 끝나. 대신 보수가 적어. 끝까지 해야 받아.',
      pay: function (s, finished) { return finished ? 400000 : 0; },
      build: function (s, body) {
        body.innerHTML = '<div class="parcel">🧹<b>바닥을 닦는 중…</b></div>';
      }
    }
  ];

  root.innerHTML =
    '<div class="panel work-panel" data-list>' +
    '<h2>노동</h2>' +
    '<p class="rule">돈이 바닥나도 괜찮아. 일하면 게임머니가 들어와.</p>' +
    '<div class="jobs">' + JOBS.map(function (j) {
      return '<button type="button" class="job" data-job="' + j.id + '">' +
        '<span class="ji">' + j.icon + '</span>' +
        '<span><b>' + j.name + '</b><small>' + j.desc + '</small></span>' +
        '<span class="jp">' + j.label + '<small>' + j.secs + '초</small></span></button>';
    }).join('') + '</div>' +
    '<div class="msg" data-result></div>' +
    '<div class="work-total">이번에 번 돈 <b data-earned>0</b></div></div>' +
    '<div class="felt work-felt" data-stage hidden>' +
    '<div class="work-head"><b data-jname></b><span class="timer" data-left></span></div>' +
    '<div class="work-bar"><i data-bar></i></div>' +
    '<div class="work-body" data-body></div>' +
    '<div class="actions"><button type="button" class="ghost" data-quit>그만두기</button></div></div>';

  var q = function (s) { return root.querySelector(s); };
  var listEl = q('[data-list]'), stageEl = q('[data-stage]'), bodyEl = q('[data-body]');
  var barEl = q('[data-bar]'), leftEl = q('[data-left]'), resultEl = q('[data-result]'), earnedEl = q('[data-earned]');
  var cur = null, earned = 0, lockUntil = 0, lockTimer = null;
  var END_LOCK_MS = 1200;     // 시간이 끝난 직후엔 새 일을 못 시작한다 (연타하던 손이 시작 버튼을 눌러버리는 것 방지)

  function lockJobs(ms) {
    var btns = root.querySelectorAll('[data-job]');
    lockUntil = Date.now() + ms;
    btns.forEach(function (b) { b.disabled = true; });
    clearTimeout(lockTimer);
    lockTimer = setTimeout(function () { btns.forEach(function (b) { b.disabled = false; }); }, ms);
  }

  function begin(job) {
    if (cur || Date.now() < lockUntil) return;
    var now = Date.now();
    cur = { job: job, end: now + job.secs * 1000, n: 0, want: 0, done: false, timer: null };
    resultEl.textContent = '';
    listEl.hidden = true; stageEl.hidden = false;
    q('[data-jname]').textContent = job.icon + ' ' + job.name;
    barEl.style.width = '0%';
    job.build(cur, bodyEl);
    cur.timer = setInterval(tick, 100);
    tick();
  }

  function tick() {
    if (!cur) return;
    var total = cur.job.secs * 1000, left = cur.end - Date.now();
    if (left <= 0) return finish(true);
    barEl.style.width = Math.min(100, (1 - left / total) * 100) + '%';
    leftEl.textContent = Math.ceil(left / 1000) + '초';
  }

  function finish(finished) {
    if (!cur) return;
    var job = cur.job, pay = job.pay(cur, finished);
    cur.done = true; clearInterval(cur.timer); if (cur.cleanup) cur.cleanup(); cur = null;
    stageEl.hidden = true; listEl.hidden = false; bodyEl.innerHTML = '';
    if (finished) { lockJobs(END_LOCK_MS); if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); }
    if (pay > 0) {
      C.add(pay); earned += pay; earnedEl.textContent = C.fmt(earned);
      resultEl.textContent = (finished ? '수고했어! ' : '중간에 그만뒀어. ') + C.fmt(pay) + '원을 받았어';
      resultEl.classList.add('win');
      C.toast('+' + C.fmt(pay) + ' 벌었어');
    } else {
      resultEl.textContent = finished ? '이번엔 한 푼도 못 벌었어' : '중간에 그만둬서 못 받았어';
      resultEl.classList.remove('win');
    }
  }

  root.querySelector('.jobs').addEventListener('click', function (e) {
    var b = e.target.closest('[data-job]'); if (!b) return;
    JOBS.forEach(function (j) { if (j.id === b.dataset.job) begin(j); });
  });
  q('[data-quit]').addEventListener('click', function () { finish(false); });
})();
