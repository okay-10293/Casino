/* 7포커 화면 도우미. 혼자 하기(stud.js)와 온라인(online.js)이 같이 쓴다.
   - seatEl: 좌석 하나 (공개 카드는 모두에게, 비공개 카드는 나에게만/쇼다운에서만 앞면)
   - betControls: 내 차례의 다이/체크·콜/베팅(삥·따당·쿼터·하프·풀) 버튼
   - comboName: 지금 내 카드로 만들어진 족보 이름 */
(function () {
  'use strict';
  var C = Casino, P = Poker;

  var NOTE = '카드 7장 중 가장 센 5장으로 겨뤄. 같은 족보면 숫자가 높은 쪽이 이겨. 마지막까지 공개되는 카드는 4장뿐이고, 나머지 3장은 나만 알아.';

  function help() {
    var d = document.createElement('details'); d.className = 'help';
    d.innerHTML = '<summary>7포커가 처음이면</summary><ul>' +
      '<li>한 판에 카드를 <b>7장</b> 받아. 7장 중 <b>제일 센 5장 조합</b>으로 겨뤄 (족보는 홀덤과 같아).</li>' +
      '<li>처음에 <b>3장</b>(남한테 안 보이는 2장 + 보이는 1장)을 받고, 그다음 <b>보이는 카드</b>를 한 장씩 3번, 마지막 7번째 카드는 <b>안 보이게</b> 받아.</li>' +
      '<li>카드를 받을 때마다 베팅해서, 한 판에 베팅이 5번 있어. 시작할 때 모두 기본 판돈(앤티)을 내.</li>' +
      '<li><b>보스</b>: 보이는 카드가 제일 센 사람이야. 매 라운드 보스부터 베팅을 시작해. 보스가 같으면 ♠ > ◆ > ♥ > ♣ 순서야.</li>' +
      '<li><b>삥</b>: 처음 거는 최소 베팅. <b>따당</b>: 앞 사람이 건 만큼 더 올리기. <b>쿼터·하프·풀</b>: 팟의 1/4·1/2·전부. 한 번에 팟 이상은 못 걸어.</li>' +
      '<li><b>체크</b>는 칩을 안 내고 넘기기, <b>콜</b>은 상대가 건 만큼 맞추기, <b>다이</b>는 이번 판 포기야. 낸 칩은 돌려받지 못해.</li>' +
      '<li>남들 보이는 카드를 잘 봐. 같은 무늬나 페어가 보이면 그 사람이 무슨 패를 노리는지 알 수 있어.</li></ul>';
    return d;
  }

  // 3~7장으로 지금 만들어진 족보 이름
  function comboName(cards) {
    if (!cards || !cards.length) return '';
    if (cards.length >= 5) return P.name(P.best(cards));
    var c = {};
    cards.forEach(function (x) { c[x.r] = (c[x.r] || 0) + 1; });
    var counts = Object.keys(c).map(function (k) { return c[k]; }).sort(function (a, b) { return b - a; });
    if (counts[0] >= 4) return '포카드';
    if (counts[0] === 3) return '트리플';
    if (counts[0] === 2 && counts[1] === 2) return '투페어';
    if (counts[0] === 2) return '원페어';
    return '하이카드';
  }

  function faceEl(card, down) {
    var el = C.Cards.el(card);
    if (down) el.classList.add('dn');          // 비공개였던 카드는 모서리에 표시
    return el;
  }

  // s: 스냅샷의 좌석. ctx: { snap, isMe, myDown (내 비공개 카드 배열 또는 null), timer }
  function seatEl(s, ctx) {
    var snap = ctx.snap, d = document.createElement('div');
    d.className = 'pseat' + ((s.folded && s.inHand) || (!s.inHand && snap.phase === 'hand') ? ' folded' : '') + (snap.toAct === s.id ? ' acting' : '') + (ctx.isMe ? ' me' : '') + (s.left ? ' folded' : '');
    var head = document.createElement('div'); head.className = 'ph';
    var nm = document.createElement('span'); nm.className = 'pn'; nm.textContent = s.name + (ctx.isMe ? ' (나)' : '');
    head.appendChild(nm);
    if (snap.boss === s.id && snap.phase === 'hand' && !s.folded) { var b = document.createElement('i'); b.className = 'dbtn boss'; b.textContent = '보스'; head.appendChild(b); }
    d.appendChild(head);
    var st = document.createElement('div'); st.className = 'pstack'; st.textContent = C.fmt(s.stack); d.appendChild(st);

    var cards = document.createElement('div'); cards.className = 'hand small stud';
    var mineDown = ctx.isMe && ctx.myDown && ctx.myDown.length && s.inHand ? ctx.myDown : null;
    if (mineDown) mineDown.forEach(function (c) { cards.appendChild(faceEl(c, true)); });
    else if (s.down) s.down.forEach(function (c) { cards.appendChild(faceEl(c, true)); });
    else for (var i = 0; i < s.downCount; i++) { var bk = C.Cards.el(null, true); bk.classList.add('dn'); cards.appendChild(bk); }
    s.up.forEach(function (c) { cards.appendChild(faceEl(c, false)); });
    d.appendChild(cards);

    var note = document.createElement('div'); note.className = 'pnote';
    var t = [];
    if (s.left) t.push('나감'); else if (s.folded && s.inHand) t.push('다이'); else if (!s.inHand && snap.phase === 'hand') t.push('다음 판부터'); else if (s.allin) t.push('올인');
    if (s.bet && !s.folded) t.push('베팅 ' + C.fmt(s.bet));
    note.textContent = t.join(' · ');
    if (s.result) { note.textContent = s.result; note.classList.add('res'); }
    if (snap.toAct === s.id && ctx.timer) { var tm = document.createElement('span'); tm.className = 'timer'; tm.setAttribute('data-timer', ''); note.appendChild(document.createTextNode(' ')); note.appendChild(tm); }
    d.appendChild(note);

    if (ctx.isMe && s.inHand && !s.folded) {
      var name = comboName((mineDown || []).concat(s.up));
      if (name) { var cb = document.createElement('div'); cb.className = 'pcombo'; cb.textContent = '내 족보: ' + name; d.appendChild(cb); }
    }
    return d;
  }

  // 내 차례 컨트롤. onAct({type, to?})
  function betControls(ctrlEl, snap, mine, onAct) {
    var toCall = Math.min(snap.currentBet - mine.bet, mine.stack);
    var maxTo = Math.min(mine.bet + mine.stack, snap.currentBet + snap.pot + (snap.currentBet - mine.bet));   // 팟 리밋
    var minTo = Math.min(snap.currentBet + snap.minRaise, maxTo);
    var canRaise = maxTo > snap.currentBet;
    var clamp = function (v) { return Math.max(minTo, Math.min(maxTo, v)); };
    var frac = function (f) { return clamp(snap.currentBet + Math.round((snap.pot + toCall) * f / 1000) * 1000); };
    var allIn = maxTo === mine.bet + mine.stack;
    var presets = [], seen = {};
    [[snap.currentBet === 0 ? '삥' : '따당', minTo], ['쿼터', frac(0.25)], ['하프', frac(0.5)], [allIn ? '올인' : '풀', maxTo]].forEach(function (p) {
      if (!seen[p[1]]) { seen[p[1]] = 1; presets.push(p); }
    });
    ctrlEl.innerHTML =
      '<div class="actions"><button type="button" data-a="fold">다이<small>포기</small></button>' +
      '<button type="button" class="primary" data-a="call">' + (toCall === 0 ? '체크<small>넘기기</small>' : '콜 ' + C.fmt(toCall) + '<small>맞추기</small>') + '</button>' +
      (canRaise ? '<button type="button" class="primary" data-a="raise">' + (snap.currentBet === 0 ? '베팅' : '레이즈') + ' <b data-rv>' + C.fmt(minTo) + '</b></button>' : '') + '</div>' +
      (canRaise ? '<div class="raise-row"><input type="range" data-range min="' + minTo + '" max="' + maxTo + '" step="1" value="' + minTo + '" aria-label="베팅 금액">' +
        '<div class="presets">' + presets.map(function (p) { return '<button type="button" data-set="' + p[1] + '">' + p[0] + '</button>'; }).join('') + '</div></div>' : '');
    var range = ctrlEl.querySelector('[data-range]'), rv = ctrlEl.querySelector('[data-rv]');
    if (range) range.addEventListener('input', function () { rv.textContent = C.fmt(Number(range.value)); });
    ctrlEl.onclick = function (e) {
      var b = e.target.closest('button'); if (!b) return;
      if (b.dataset.set && range) { range.value = b.dataset.set; rv.textContent = C.fmt(Number(range.value)); return; }
      var a = b.dataset.a; if (!a) return;
      ctrlEl.onclick = null;
      if (a === 'fold') onAct({ type: 'fold' });
      else if (a === 'call') onAct({ type: 'call' });
      else onAct({ type: 'raise', to: Number(range.value) });
    };
  }

  window.StudUI = { NOTE: NOTE, help: help, comboName: comboName, seatEl: seatEl, betControls: betControls };
})();
