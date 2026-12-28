/* Разминка — первая версия. Без фреймворков, всё локально. */
(function () {
  'use strict';

  /* ============ утилиты ============ */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

  function shuffle(a) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  const pick = (a, n) => shuffle(a).slice(0, n);
  const iso = d => d.toISOString().slice(0, 10);
  const today = () => iso(new Date());
  const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return iso(d); };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function normInv(p) {
    p = clamp(p, 0.005, 0.995);
    const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
    const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    const pl = 0.02425;
    let q, r;
    if (p < pl) {
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - pl) {
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }

  /* ============ состояние ============ */
  const KEY = 'razminka.v1';

  function blank() {
    return { v: 1, created: Date.now(), days: {}, attempts: [], settings: { mix: 10 }, seen: {} };
  }
  function loadState() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      const s = JSON.parse(raw);
      const b = blank();
      b.created = s.created || b.created;
      b.days = s.days || {};
      b.attempts = s.attempts || [];
      b.settings = Object.assign(b.settings, s.settings || {});
      b.seen = s.seen || {};
      return b;
    } catch (e) { return blank(); }
  }
  let S = loadState();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} }

  function dayMap(d) {
    d = d || today();
    if (!S.days[d]) S.days[d] = { mood: null, done: [], mix: null };
    return S.days[d];
  }

  /* ============ игры ============ */
  const GAMES = {
    memory:   { title: 'Память',      sub: 'запомнить и узнать', domain: 'memory',    tier: '★', icon: '▤', start: startMemory },
    reaction: { title: 'Реакция',     sub: 'скорость',           domain: 'speed',     tier: '★', icon: '⚡', start: startReaction },
    chgk:     { title: 'ЧГК',         sub: 'вопрос на минуту',   domain: 'reasoning', tier: '○', icon: '?', start: startChgk },
    own:      { title: 'Своя игра',   sub: 'выбери тему',        domain: 'knowledge', tier: '○', icon: '▦', start: startOwn },
    assoc:    { title: 'Ассоциации',  sub: 'найди связи',        domain: 'language',  tier: '○', icon: '≈', start: startAssoc },
    odd:      { title: 'Лишнее',      sub: 'что не подходит',    domain: 'logic',     tier: '★', icon: '⊘', start: startOdd }
  };
  const DOMAIN_NAMES = {
    memory: 'память', speed: 'скорость', reasoning: 'рассуждение',
    knowledge: 'знания', language: 'речь', logic: 'логика'
  };
  const MIX_PRESETS = { 5: 2, 10: 4, 15: 6 };

  /* ============ микс ============ */
  function mixCount() { return MIX_PRESETS[S.settings.mix] || 4; }

  function domainStats() {
    const sum = {}, n = {};
    S.attempts.forEach(a => {
      if (typeof a.acc !== 'number') return;
      sum[a.domain] = (sum[a.domain] || 0) + a.acc;
      n[a.domain] = (n[a.domain] || 0) + 1;
    });
    const out = {};
    Object.keys(sum).forEach(d => { out[d] = sum[d] / n[d]; });
    return out;
  }
  function weakestDomain() {
    const ds = domainStats();
    let best = null, bv = 2;
    Object.keys(ds).forEach(d => { if (ds[d] < bv) { bv = ds[d]; best = d; } });
    return best;
  }
  function buildMix() {
    const n = mixCount();
    const weak = weakestDomain();
    const prev = (S.days[yesterday()] && S.days[yesterday()].mix) || [];
    const scored = Object.keys(GAMES).map(id => {
      let s = Math.random();
      if (GAMES[id].tier === '★') s += 0.55;
      if (weak && GAMES[id].domain === weak) s += 1.3;
      if (prev.indexOf(id) < 0) s += 0.45;
      return { id, s };
    }).sort((a, b) => b.s - a.s).slice(0, n).map(x => x.id);

    if (!scored.some(id => GAMES[id].tier === '★')) {
      scored[0] = pick(['memory', 'reaction', 'odd'], 1)[0];
    }
    return shuffle(scored);
  }
  function mixReason() {
    const w = weakestDomain();
    if (w) return 'Сегодня больше «' + DOMAIN_NAMES[w] + '»: она просела за последние сессии.';
    return 'Пока данных мало — знакомимся с разными задачами.';
  }

  /* ============ экраны ============ */
  const screenEl = $('#screen');

  function top() { try { window.scrollTo(0, 0); } catch (e) {} }

  function render(html) {
    screenEl.innerHTML = html;
    top();
  }

  function setTab(t) {
    $$('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  }
  function go(tab) {
    document.body.classList.remove('playing');
    if (tab === 'progress') renderProgress();
    else if (tab === 'more') renderMore();
    else renderToday();
    setTab(tab);
    top();
  }

  function greeting() {
    const h = new Date().getHours();
    if (h < 5) return 'Доброй ночи';
    if (h < 12) return 'Доброе утро';
    if (h < 18) return 'Добрый день';
    return 'Добрый вечер';
  }
  function prettyDate() {
    try {
      return new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    } catch (e) { return today(); }
  }

  function streakDays() {
    let n = 0;
    const d = new Date();
    if (!(S.days[iso(d)] && S.days[iso(d)].done.length)) d.setDate(d.getDate() - 1);
    while (true) {
      const k = iso(d);
      if (S.days[k] && S.days[k].done.length) { n++; d.setDate(d.getDate() - 1); }
      else break;
    }
    return n;
  }
  function streakBars(n) {
    let out = '';
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const k = iso(d);
      const on = S.days[k] && S.days[k].done.length ? ' on' : '';
      out += '<i class="' + on.trim() + '"></i>';
    }
    return out;
  }
  function streakText(n) {
    if (n === 0) return 'Серия начнётся сегодня.';
    if (n === 1) return 'Один день подряд. Хорошее начало.';
    return n + ' дней подряд.';
  }

  function renderIntro() {
    document.body.classList.remove('playing');
    render(
      '<h1>Разминка</h1>' +
      '<p class="muted">Пять минут в день для ясной головы.</p>' +
      '<div class="card">' +
        '<p><b>Что внутри.</b> Память, ЧГК, «Своя игра», реакция, ассоциации и «лишнее». Каждый день — короткий микс.</p>' +
        '<p><b>Что показывает.</b> Как вы справляетесь сегодня и что изменилось за месяц.</p>' +
        '<p style="margin-bottom:0"><b>Чего не обещает.</b> Мы не лечим память и не защищаем от деменции. Мы помогаем замечать, как вы думаете.</p>' +
      '</div>' +
      '<button class="btn" id="go" style="margin-top:18px">Начать</button>' +
      '<p class="footer-note">Это не медицинское приложение и не диагностика. Если вас беспокоит память — обратитесь к врачу.</p>'
    );
    $('#go').onclick = () => go('today');
    setTab('today');
  }

  function renderToday() {
    const d = dayMap();
    if (!d.mix || !d.mix.length) { d.mix = buildMix(); save(); }
    const mix = d.mix;
    const streak = streakDays();

    let html = '';
    html += '<div class="hello">' + greeting() + '</div>';
    html += '<div class="date">' + prettyDate() + ' · ' + S.settings.mix + ' минут</div>';

    html += '<div class="card checkin"><div class="q">Как голова сегодня?</div><div class="chips" id="mood">';
    ['тяжело', 'так себе', 'нормально', 'ясно', 'отлично'].forEach((t, i) => {
      html += '<button class="chip' + (d.mood === i ? ' on' : '') + '" data-m="' + i + '">' + t + '</button>';
    });
    html += '</div></div>';

    html += '<div class="mix-head"><h2>Микс на сегодня</h2><span class="tiny">' +
      (d.done.length ? d.done.length + ' из ' + mix.length : '') + '</span></div>';
    html += '<p class="why">' + mixReason() + '</p>';

    mix.forEach(id => {
      const g = GAMES[id];
      const done = d.done.indexOf(id) >= 0 ? ' ✓' : '';
      html += '<div class="game-card"><div class="game-icon">' + g.icon + '</div>' +
        '<div class="game-main"><div class="game-title">' + g.title + done + '</div>' +
        '<div class="game-sub">' + g.sub + '</div></div>' +
        '<div class="game-tag">' + g.tier + '</div></div>';
    });

    html += '<button class="btn" id="start">' + (d.done.length ? 'Продолжить' : 'Начать') + '</button>';
    html += '<div class="streak" title="последние 14 дней">' + streakBars(14) + '</div>';
    html += '<p class="tiny" style="margin-top:8px">' + streakText(streak) + '</p>';
    html += '<p class="footer-note">Не диагноз и не лечение. Одна из привычек — вместе с прогулкой, сном и давлением.</p>';

    render(html);

    $$('#mood .chip').forEach(b => {
      b.onclick = () => {
        d.mood = +b.dataset.m;
        save();
        $$('#mood .chip').forEach(x => x.classList.toggle('on', x === b));
      };
    });
    $('#start').onclick = () => startSession(mix);
  }

  /* ============ сессия ============ */
  let sess = null;

  function startSession(ids) {
    sess = { ids: ids.slice(), i: 0, res: [] };
    document.body.classList.add('playing');
    nextGame();
  }
  function nextGame() {
    if (!sess || sess.i >= sess.ids.length) { finishSession(); return; }
    const id = sess.ids[sess.i];
    GAMES[id].start(res => onDone(id, res));
  }
  function onDone(id, res) {
    const g = GAMES[id];
    S.attempts.push({
      ts: Date.now(), game: id, domain: g.domain,
      score: res.score, acc: typeof res.acc === 'number' ? res.acc : 0,
      m: res.metrics || {}, sec: res.seconds || 0
    });
    const d = dayMap();
    if (d.done.indexOf(id) < 0) d.done.push(id);
    save();
    sess.res.push({ id, res });
    sess.i++;
    showInter(id, res);
  }

  function prevAcc(game) {
    const arr = S.attempts.filter(a => a.game === game).slice(0, -1);
    if (!arr.length) return null;
    return arr.reduce((s, a) => s + (a.acc || 0), 0) / arr.length;
  }

  function showInter(id, res) {
    const g = GAMES[id];
    const prev = prevAcc(id);
    let delta = '';
    if (prev !== null) {
      const diff = Math.round((res.acc - prev) * 100);
      delta = '<div class="delta">' + (diff >= 0 ? '+' : '') + diff + ' п.п. к вашей средней</div>';
    } else {
      delta = '<div class="delta">первый результат — теперь есть с чем сравнивать</div>';
    }
    const last = sess.i >= sess.ids.length;
    render(
      '<div class="result-card">' +
        '<div class="pill">' + g.title + '</div>' +
        '<div class="big">' + res.score + '</div>' +
        '<div class="muted">' + (res.note || '') + '</div>' +
        delta +
      '</div>' +
      '<button class="btn" id="next">' + (last ? 'Итог' : 'Дальше') + '</button>'
    );
    $('#next').onclick = () => nextGame();
    top();
  }

  function finishSession() {
    const done = sess ? sess.res.length : 0;
    const total = sess ? sess.ids.length : 0;
    document.body.classList.remove('playing');
    let html = '<h1>Готово</h1><p class="muted">' + done + ' из ' + total + ' задач. Это уже тренировка.</p>';
    (sess ? sess.res : []).forEach(x => {
      const g = GAMES[x.id];
      html += '<div class="metric"><span class="name">' + g.title + '</span><span class="val">' + x.res.score + '</span></div>';
    });
    html += '<button class="btn" id="home" style="margin-top:18px">На сегодня всё</button>';
    html += '<p class="footer-note">Возвращайтесь завтра — серия важнее рекордов.</p>';
    render(html);
    $('#home').onclick = () => { sess = null; go('today'); };
    setTab('today');
    top();
  }

  /* ============ игра: память ============ */
  function startMemory(done) {
    const targets = pick(window.Q.words, 12);
    const lures = pick(window.Q.words.filter(w => targets.indexOf(w) < 0), 12);
    const chosen = {};
    const t0 = performance.now();
    let left = 8;

    render(
      '<div class="game"><div class="game-head"><span>Память</span><span id="tmr">8</span></div>' +
      '<p class="lead">Запомните 12 слов. Через 8 секунд нужно узнать их среди других.</p>' +
      '<div class="word-grid">' + targets.map(w => '<span>' + w + '</span>').join('') + '</div></div>'
    );

    const iv = setInterval(() => {
      left--;
      const t = $('#tmr');
      if (t) t.textContent = left;
      if (left <= 0) { clearInterval(iv); phaseTwo(); }
    }, 1000);

    function phaseTwo() {
      const all = shuffle(targets.concat(lures));
      render(
        '<div class="game"><div class="game-head"><span>Память</span><span id="cnt">0 / 12</span></div>' +
        '<p class="lead">Отметьте слова, которые были.</p>' +
        '<div class="word-grid selectable" id="grid">' +
        all.map(w => '<button data-w="' + w + '">' + w + '</button>').join('') +
        '</div>' +
        '<button class="btn" id="fin" style="margin-top:18px">Готово</button></div>'
      );
      const grid = $('#grid');
      grid.addEventListener('click', e => {
        const b = e.target.closest('button[data-w]');
        if (!b) return;
        const w = b.dataset.w;
        if (chosen[w]) { delete chosen[w]; b.classList.remove('on'); }
        else { chosen[w] = 1; b.classList.add('on'); }
        const c = Object.keys(chosen).filter(x => targets.indexOf(x) >= 0).length;
        $('#cnt').textContent = c + ' / 12';
      });
      $('#fin').onclick = () => {
        const picked = Object.keys(chosen);
        const hits = picked.filter(w => targets.indexOf(w) >= 0).length;
        const fa = picked.filter(w => targets.indexOf(w) < 0).length;
        const hr = (hits + 0.5) / 12.5, fr = (fa + 0.5) / 12.5;
        const dp = Math.round((normInv(hr) - normInv(fr)) * 100) / 100;
        done({
          score: hits + '/12', acc: hits / 12,
          note: 'узнано ' + hits + ' из 12, ложных ' + fa,
          metrics: { hits, fa, dprime: dp },
          seconds: Math.round((performance.now() - t0) / 1000)
        });
      };
    }
  }

  /* ============ игра: реакция ============ */
  function startReaction(done) {
    const N = 10;
    let trial = 0, state = 'idle', t0 = 0, timer = null;
    const rts = [];
    let fails = 0;

    render(
      '<div class="game"><div class="game-head"><span>Реакция</span><span id="cnt">1 / ' + N + '</span></div>' +
      '<p class="lead">Нажмите, как только круг станет зелёным. Не спешите заранее.</p>' +
      '<div class="pad" id="pad"><div class="pad-inner" id="inner">Приготовьтесь</div></div></div>'
    );
    const pad = $('#pad'), inner = $('#inner');

    function next() {
      if (trial >= N) return finish();
      trial++;
      $('#cnt').textContent = trial + ' / ' + N;
      state = 'wait';
      pad.className = 'pad wait';
      inner.textContent = 'Ждите…';
      timer = setTimeout(() => {
        state = 'go';
        pad.className = 'pad go';
        inner.textContent = 'ЖМИ';
        t0 = performance.now();
      }, 900 + Math.random() * 2200);
    }

    pad.addEventListener('pointerdown', () => {
      if (state === 'wait') {
        fails++;
        clearTimeout(timer);
        state = 'idle';
        pad.className = 'pad bad';
        inner.textContent = 'Рано';
        setTimeout(next, 800);
        return;
      }
      if (state === 'go') {
        const rt = performance.now() - t0;
        rts.push(rt);
        state = 'idle';
        pad.className = 'pad';
        inner.textContent = Math.round(rt) + ' мс';
        setTimeout(next, 600);
      }
    });

    function finish() {
      const sorted = rts.slice().sort((a, b) => a - b);
      const med = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
      const mean = rts.reduce((s, x) => s + x, 0) / (rts.length || 1);
      const sd = Math.sqrt(rts.reduce((s, x) => s + (x - mean) * (x - mean), 0) / (rts.length || 1));
      done({
        score: Math.round(med),
        acc: clamp(1 - (med - 250) / 600, 0, 1),
        note: 'медиана ' + Math.round(med) + ' мс, разброс ' + Math.round(sd) + ' мс, фальстартов ' + fails,
        metrics: { median: Math.round(med), sd: Math.round(sd), fails, trials: rts.length },
        seconds: 0
      });
    }

    next();
  }

  /* ============ игра: ЧГК ============ */
  function takeItems(pool, n, key) {
    let seen = S.seen[key] || [];
    let free = pool.map((_, i) => i).filter(i => seen.indexOf(i) < 0);
    if (free.length < n) { seen = []; free = pool.map((_, i) => i); }
    const chosen = pick(free, n);
    S.seen[key] = seen.concat(chosen);
    save();
    return chosen.map(i => pool[i]);
  }

  function startChgk(done) {
    const qs = takeItems(window.Q.chgk, 5, 'chgk');
    let i = 0, correct = 0;

    function round() {
      if (i >= qs.length) {
        done({
          score: correct + '/5', acc: correct / 5,
          note: 'верных ответов ' + correct + ' из 5',
          metrics: { correct }, seconds: 0
        });
        return;
      }
      const q = qs[i];
      const opts = q.o.map((t, k) => ({ t, k }));
      render(
        '<div class="game"><div class="game-head"><span>ЧГК · ' + q.cat + '</span><span>' + (i + 1) + ' / 5</span></div>' +
        '<div class="timerbar"><i id="bar"></i></div>' +
        '<div class="q-card">' + q.q + '</div>' +
        '<div class="answers" id="ans">' +
        opts.map(o => '<button class="answer" data-k="' + o.k + '">' + o.t + '</button>').join('') +
        '</div></div>'
      );
      let left = 60;
      const bar = $('#bar');
      const iv = setInterval(() => {
        left--;
        if (bar) bar.style.width = Math.max(0, (left / 60) * 100) + '%';
        if (left <= 0) { clearInterval(iv); answer(-1); }
      }, 1000);

      function answer(k) {
        clearInterval(iv);
        $$('#ans .answer').forEach(b => {
          const bk = +b.dataset.k;
          if (bk === q.c) b.classList.add('correct');
          if (bk === k && k !== q.c) b.classList.add('wrong');
          b.onclick = null;
        });
        if (k === q.c) correct++;
        setTimeout(() => { i++; round(); }, 800);
      }
      $$('#ans .answer').forEach(b => { b.onclick = () => answer(+b.dataset.k); });
    }
    round();
  }

  /* ============ игра: Своя игра ============ */
  function startOwn(done) {
    const themes = window.Q.own.themes;
    const used = {};
    let picksLeft = 4, score = 0, possible = 0;

    function board() {
      let html = '<div class="game"><div class="game-head"><span>Своя игра</span><span>' +
        (4 - picksLeft) + ' / 4</span></div>' +
        '<p class="lead">Выберите четыре клетки. Стоимость — очки за верный ответ.</p>' +
        '<div class="board">';
      themes.forEach(t => { html += '<div class="bhead">' + t.name + '</div>'; });
      for (let v = 0; v < 8; v++) {
        themes.forEach((t, ti) => {
          const key = ti + '-' + v;
          const item = t.items[v];
          html += '<button class="cell' + (used[key] ? ' done' : '') + '" data-k="' + key + '">' + (item ? item.v : '') + '</button>';
        });
      }
      html += '</div></div>';
      render(html);
      $$('.cell').forEach(b => {
        b.onclick = () => {
          const key = b.dataset.k;
          if (used[key]) return;
          const parts = key.split('-');
          const item = themes[+parts[0]].items[+parts[1]];
          if (!item) return;
          used[key] = 1;
          ask(item);
        };
      });
    }

    function ask(item) {
      possible += item.v;
      const opts = item.o.map((t, k) => ({ t, k }));
      render(
        '<div class="game"><div class="game-head"><span>За ' + item.v + '</span><span>' + score + ' очков</span></div>' +
        '<div class="q-card">' + item.q + '</div>' +
        '<div class="answers" id="ans">' +
        opts.map(o => '<button class="answer" data-k="' + o.k + '">' + o.t + '</button>').join('') +
        '</div></div>'
      );
      let locked = false;
      $$('#ans .answer').forEach(b => {
        b.onclick = () => {
          if (locked) return;
          locked = true;
          const k = +b.dataset.k;
          $$('#ans .answer').forEach(x => {
            const xk = +x.dataset.k;
            if (xk === item.c) x.classList.add('correct');
            if (xk === k && k !== item.c) x.classList.add('wrong');
          });
          if (k === item.c) score += item.v;
          picksLeft--;
          setTimeout(() => { if (picksLeft > 0) board(); else finish(); }, 900);
        };
      });
    }

    function finish() {
      done({
        score: score, acc: possible ? score / possible : 0,
        note: 'набрано ' + score + ' из ' + possible + ' возможных очков',
        metrics: { score, possible }, seconds: 0
      });
    }

    board();
  }

  /* ============ игра: ассоциации ============ */
  function startAssoc(done) {
    const items = pick(window.Q.assoc, 6);
    let i = 0, score = 0, picks = {};

    function round() {
      if (i >= items.length) {
        done({
          score: score + '/18', acc: score / 18,
          note: 'верных связей ' + score + ' из 18',
          metrics: { correct: score }, seconds: 0
        });
        return;
      }
      const it = items[i];
      picks = {};
      const all = shuffle(it.right.concat(it.wrong));
      render(
        '<div class="game"><div class="game-head"><span>Ассоциации</span><span>' + (i + 1) + ' / 6</span></div>' +
        '<p class="lead">Выберите три слова, связанные с «' + it.word + '».</p>' +
        '<div class="chips sel" id="chips">' +
        all.map(w => '<button class="chip" data-w="' + w + '">' + w + '</button>').join('') +
        '</div>' +
        '<button class="btn" id="chk" style="margin-top:20px" disabled>Проверить</button></div>'
      );
      const chk = $('#chk');
      let locked = false;
      $('#chips').addEventListener('click', e => {
        if (locked) return;
        const b = e.target.closest('.chip');
        if (!b) return;
        const w = b.dataset.w;
        if (picks[w]) { delete picks[w]; b.classList.remove('on'); }
        else if (Object.keys(picks).length < 3) { picks[w] = 1; b.classList.add('on'); }
        chk.disabled = Object.keys(picks).length !== 3;
      });
      chk.onclick = () => {
        if (locked) return;
        locked = true;
        const chosen = Object.keys(picks);
        const good = chosen.filter(w => it.right.indexOf(w) >= 0).length;
        score += good;
        $$('#chips .chip').forEach(b => {
          if (it.right.indexOf(b.dataset.w) >= 0) b.classList.add('on');
          b.onclick = null;
        });
        i++;
        setTimeout(round, 900);
      };
    }
    round();
  }

  /* ============ игра: лишнее ============ */
  function startOdd(done) {
    const items = pick(window.Q.odd, 6);
    let i = 0, score = 0, t0 = performance.now();

    function round() {
      if (i >= items.length) {
        done({
          score: score + '/6', acc: score / 6,
          note: 'верно ' + score + ' из 6 за ' + Math.round((performance.now() - t0) / 1000) + ' с',
          metrics: { correct: score }, seconds: Math.round((performance.now() - t0) / 1000)
        });
        return;
      }
      const it = items[i];
      render(
        '<div class="game"><div class="game-head"><span>Лишнее</span><span>' + (i + 1) + ' / 6</span></div>' +
        '<p class="lead">Что здесь не подходит?</p>' +
        '<div class="answers" id="ans">' +
        it.items.map((w, k) => '<button class="answer" data-k="' + k + '">' + w + '</button>').join('') +
        '</div><div id="fb"></div></div>'
      );
      let locked = false;
      $$('#ans .answer').forEach(b => {
        b.onclick = () => {
          if (locked) return;
          locked = true;
          const k = +b.dataset.k;
          if (k === it.c) {
            score++;
            b.classList.add('correct');
            $('#fb').innerHTML = '<div class="fb ok">' + it.why + '</div>';
          } else {
            b.classList.add('wrong');
            $$('#ans .answer')[it.c].classList.add('correct');
            $('#fb').innerHTML = '<div class="fb no">Лишнее — ' + it.items[it.c] + '. ' + it.why + '</div>';
          }
          i++;
          setTimeout(round, 950);
        };
      });
    }
    round();
  }

  /* ============ прогресс ============ */
  function sparkline(vals, w, h) {
    w = w || 130; h = h || 34;
    if (vals.length < 2) return '<span class="tiny">мало данных</span>';
    const min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    const span = (max - min) || 1;
    const pts = vals.map((v, i) => {
      const x = i * (w / (vals.length - 1));
      const y = h - 4 - ((v - min) / span) * (h - 8);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    return '<svg class="spark" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">' +
      '<polyline fill="none" stroke="#C0392B" stroke-width="2" points="' + pts + '"/></svg>';
  }

  function renderProgress() {
    const days = Object.keys(S.days).sort();
    const attempts = S.attempts;
    let html = '<h1>Прогресс</h1>';
    html += '<p class="muted">' + (attempts.length ? 'Собрано ' + attempts.length + ' попыток за ' + days.length + ' дн.' : 'Пока пусто. Сыграйте первую сессию.') + '</p>';

    if (attempts.length) {
      const ds = domainStats();
      html += '<h2>По областям</h2><div class="card">';
      Object.keys(ds).forEach(d => {
        const arr = attempts.filter(a => a.domain === d).slice(-10).map(a => a.acc || 0);
        html += '<div class="metric"><span class="name">' + DOMAIN_NAMES[d] + '</span>' +
          '<span class="val">' + Math.round(ds[d] * 100) + '%</span></div>' +
          '<div style="padding-bottom:10px">' + sparkline(arr) + '</div>';
      });
      html += '</div>';

      html += '<h2>Последние результаты</h2><div class="card">';
      attempts.slice(-8).reverse().forEach(a => {
        const g = GAMES[a.game];
        const d = new Date(a.ts);
        html += '<div class="metric"><span class="name">' + g.title +
          ' <span class="tiny">' + d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }) + '</span></span>' +
          '<span class="val">' + a.score + '</span></div>';
      });
      html += '</div>';

      html += '<h2>Календарь</h2><div class="card"><div class="cal">';
      for (let i = 27; i >= 0; i--) {
        const dd = new Date(); dd.setDate(dd.getDate() - i);
        const k = iso(dd);
        const day = S.days[k];
        const cls = day && day.done.length >= (day.mix ? day.mix.length : 1) ? ' on' : (day && day.done.length ? ' part' : '');
        html += '<i class="' + cls.trim() + '"></i>';
      }
      html += '</div><p class="tiny" style="margin-top:10px">Последние 28 дней. Тёмный — сессия целиком.</p></div>';
    }

    html += '<p class="footer-note">Проценты — это ваша собственная точность в этом типе задач, а не сравнение с другими людьми. Не диагноз.</p>';
    render(html);
  }

  /* ============ ещё ============ */
  function renderMore() {
    let html = '<h1>Ещё</h1>';
    html += '<h2>Длина микса</h2><div class="card"><div class="chips" id="len">';
    [5, 10, 15].forEach(m => {
      html += '<button class="chip' + (S.settings.mix === m ? ' on' : '') + '" data-m="' + m + '">' + m + ' минут</button>';
    });
    html += '</div><p class="tiny" style="margin:10px 0 0">5 минут — 2 задачи, 10 — 4, 15 — все шесть.</p></div>';

    html += '<h2>Как это работает</h2><div class="card">' +
      '<p><b>Микс</b> собирается под то, что просело, и под то, что вы сами считаете слабым. Но не только: 40 % времени — на сильное и новое, чтобы не жить в одних провалах.</p>' +
      '<p><b>«Реши иначе»</b> появится в следующих версиях: одна задача — несколько способов решения.</p>' +
      '<p style="margin-bottom:0"><b>Сопровождение.</b> Раз в неделю приложение будет присылать разбор: что выросло, что просело и почему.</p></div>';

    html += '<h2>Честно о границах</h2><div class="card">' +
      '<p>ВОЗ относит когнитивные тренировки к условной рекомендации с низкой достоверностью: польза малая и вероятная, вреда нет. Эффект на когнитивные функции — около 0,25 стандартного отклонения.</p>' +
      '<p style="margin-bottom:0">Мы не обещаем повысить IQ, вылечить память или защитить от деменции. Мы помогаем замечать, как вы думаете, и держать привычку.</p></div>';

    html += '<h2>Данные</h2><div class="card">' +
      '<p class="small">Всё хранится только на этом устройстве. Никаких аккаунтов и отправки наружу.</p>' +
      '<button class="btn ghost small" id="reset">Сбросить все данные</button></div>';

    html += '<p class="footer-note">Разминка · версия 0.1 · не медицинское приложение</p>';
    render(html);

    $$('#len .chip').forEach(b => {
      b.onclick = () => {
        S.settings.mix = +b.dataset.m;
        const d = dayMap();
        d.mix = null;
        save();
        renderMore();
      };
    });
    $('#reset').onclick = () => {
      if (confirm('Удалить все результаты? Это необратимо.')) {
        S = blank();
        save();
        go('today');
      }
    };
  }

  /* ============ запуск ============ */
  $$('#tabbar button').forEach(b => { b.onclick = () => go(b.dataset.tab); });

  if (!S.attempts.length && !Object.keys(S.days).length) renderIntro();
  else go('today');
})();
