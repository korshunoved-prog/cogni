/* Разминка v0.2 «Честный ритуал».
   Без фреймворков. Основное хранилище — локальная SQLite (sql.js + IndexedDB),
   временный fallback — localStorage. */
(function () {
  'use strict';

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
  const iso = d => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  };
  const today = () => iso(new Date());
  const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return iso(d); };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const uid = p => p + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);

  const KEY = 'razminka.v1';
  const LEGACY_IMPORTED = 'razminka.v1.imported';
  const APP_VERSION = '0.2';
  const MIX_PRESETS = { 5: 2, 10: 5, 15: 6 };

  let Q = null;
  let S = null;
  let DB = null;
  let sess = null;
  let screenEl = null;

  const CATEGORY_NAMES = {
    memory: 'Память',
    attention: 'Внимание и скорость',
    executive: 'Исполнительные функции и логика',
    language: 'Язык и речь',
    spatial: 'Пространство и моторика',
    metacognition: 'Метакогниция',
    daily: 'Повседневные задачи',
    knowledge: 'Знания и досуг'
  };

  const GAMES = {
    memory:     { title: 'Память',                sub: 'запомнить и узнать',                 category: 'memory',         tier: '★', icon: '▤', start: startMemory },
    memori:     { title: 'Memori',                sub: 'найти восемь пар',                   category: 'memory',         tier: '○', icon: '◫', start: startMemori },
    reaction:   { title: 'Реакция',               sub: 'простая реакция',                    category: 'attention',      tier: '★', icon: '⚡', start: startReaction },
    snake:      { title: 'Змейка',                sub: 'обычное и реверсивное управление',   category: 'attention',      tier: '◇', icon: '〜', start: startSnake },
    odd:        { title: 'Лишнее',                sub: 'что не подходит',                    category: 'executive',      tier: '★', icon: '⊘', start: startOdd },
    assoc:      { title: 'Ассоциации',            sub: 'найди связи',                        category: 'language',       tier: '○', icon: '≈', start: startAssoc },
    rotation:   { title: 'Мысленное вращение',    sub: 'найти поворот фигуры',               category: 'spatial',        tier: '★', icon: '◆', start: startRotation },
    confidence: { title: 'Ставка на уверенность', sub: 'ответ и оценка уверенности',         category: 'metacognition',  tier: '★', icon: '◉', start: startConfidence },
    shopping:   { title: 'Покупки с бюджетом',    sub: 'составить корзину',                  category: 'daily',          tier: '○', icon: '▣', start: startShopping },
    chgk:       { title: 'Викторина',             sub: 'вопрос на минуту',                   category: 'knowledge',      tier: '○', icon: '?', start: startChgk },
    own:        { title: 'Темы',                  sub: 'выбери тему',                        category: 'knowledge',      tier: '○', icon: '▦', start: startOwn }
  };

  /* ============ состояние и контент ============ */
  function blankState() {
    return {
      v: 2,
      created: Date.now(),
      days: {},
      attempts: [],
      settings: { mix: 10, theme: 'warm', fontScale: 100 },
      seen: {}
    };
  }

  function normalizeState(s) {
    const b = blankState();
    if (!s || typeof s !== 'object') return b;
    b.created = s.created || b.created;
    b.days = (s.days && typeof s.days === 'object') ? s.days : {};
    b.attempts = Array.isArray(s.attempts) ? s.attempts : [];
    b.settings = Object.assign(b.settings, s.settings || {});
    if (![5, 10, 15].includes(Number(b.settings.mix))) b.settings.mix = 10;
    if (!['warm', 'contrast'].includes(b.settings.theme)) b.settings.theme = 'warm';
    if (![100, 115, 130, 150].includes(Number(b.settings.fontScale))) b.settings.fontScale = 100;
    b.settings.fontScale = Number(b.settings.fontScale);
    b.seen = (s.seen && typeof s.seen === 'object') ? s.seen : {};
    return b;
  }

  function ensureContentIds(content) {
    if (!content) return content;
    ['chgk', 'assoc', 'odd'].forEach(key => {
      if (Array.isArray(content[key])) {
        content[key].forEach((it, i) => {
          if (!it.id) it.id = key + '-' + String(i + 1).padStart(3, '0');
        });
      }
    });
    if (content.own && Array.isArray(content.own.themes)) {
      let n = 0;
      content.own.themes.forEach(t => {
        (t.items || []).forEach(it => {
          n++;
          if (!it.id) it.id = 'own-' + String(n).padStart(3, '0');
        });
      });
    }
    if (!Array.isArray(content.words)) content.words = [];
    if (!Array.isArray(content.wordItems)) {
      content.wordItems = content.words.map((w, i) => ({ id: 'word-' + String(i + 1).padStart(3, '0'), word: w }));
    }
    return content;
  }

  function ownItems(content) {
    const out = [];
    if (content && content.own && Array.isArray(content.own.themes)) {
      content.own.themes.forEach(t => (t.items || []).forEach(it => out.push(it)));
    }
    return out;
  }

  function categoryOf(gameId) {
    return (GAMES[gameId] && GAMES[gameId].category) || null;
  }

  function migrateV1(old) {
    const b = blankState();
    if (!old || typeof old !== 'object') return b;
    b.created = old.created || b.created;
    const days = old.days || {};
    Object.keys(days).forEach(day => {
      const d = days[day] || {};
      const mix = Array.isArray(d.mix) ? d.mix.slice() : [];
      const n = mix.length;
      const minutes = n === 2 ? 5 : (n >= 6 ? 15 : 10);
      const done = Array.isArray(d.done) ? d.done.slice() : [];
      b.days[day] = {
        mood: d.mood == null ? null : d.mood,
        sleep: d.sleep == null ? null : d.sleep,
        energy: d.energy == null ? null : d.energy,
        done: done,
        mix: mix,
        minutes: minutes,
        completed: !!(d.completed || (mix.length && done.length >= mix.length)),
        sessionStatus: mix.length && done.length >= mix.length ? 'completed' : (done.length ? 'in_progress' : 'planned'),
        sessionStartedAt: d.sessionStartedAt || null,
        sessionFinishedAt: d.sessionFinishedAt || null,
        reason: d.reason || ''
      };
    });
    if (old.settings && [5, 10, 15].includes(Number(old.settings.mix))) b.settings.mix = Number(old.settings.mix);
    if (old.settings && ['warm', 'contrast'].includes(old.settings.theme)) b.settings.theme = old.settings.theme;
    if (old.settings && [100, 115, 130, 150].includes(Number(old.settings.fontScale))) b.settings.fontScale = Number(old.settings.fontScale);
    (old.attempts || []).forEach((a, i) => {
      const game = a.game;
      const g = GAMES[game] || {};
      const metrics = Object.assign({}, a.m || {});
      const isReaction = game === 'reaction';
      const isMemory = game === 'memory';
      const acc = (isReaction || isMemory) ? null : (typeof a.acc === 'number' ? a.acc : null);
      const median = isReaction && a.m && typeof a.m.median === 'number' ? a.m.median : null;
      b.attempts.push({
        id: 'legacy-' + i + '-' + (a.ts || 0),
        ts: a.ts || Date.now(),
        game: game,
        category: g.category || null,
        score: a.score,
        acc: acc,
        medianRtMs: median,
        metrics: metrics,
        sec: a.sec || 0,
        day: iso(new Date(a.ts || Date.now())),
        contentItemId: null
      });
    });
    const oldSeen = old.seen || {};
    Object.keys(oldSeen).forEach(key => {
      if (!Array.isArray(oldSeen[key])) return;
      const pool = key === 'own' ? ownItems(Q) : (Q ? Q[key] : null);
      if (!Array.isArray(pool)) return;
      const ids = oldSeen[key].map(i => pool[i] && pool[i].id).filter(Boolean);
      if (ids.length) b.seen[key] = ids;
    });
    return b;
  }

  function readLegacyState() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== 'object') return null;
      if (obj.v === 2) return normalizeState(obj);
      return migrateV1(obj);
    } catch (e) {
      return null;
    }
  }

  function save() {
    if (DB) {
      DB.saveState(S).catch(e => {
        console.warn('Не удалось сохранить в SQLite:', e && e.message ? e.message : e);
        showToast('Не удалось сохранить данные. Они остались в памяти до перезапуска.');
      });
    } else {
      try {
        localStorage.setItem(KEY, JSON.stringify(S));
      } catch (e) {
        showToast('Не удалось сохранить данные. Проверьте свободное место.');
      }
    }
  }

  function dayMap(d) {
    d = d || today();
    if (!S.days[d]) S.days[d] = { mood: null, sleep: null, energy: null, done: [], mix: null };
    const day = S.days[d];
    if (!Array.isArray(day.done)) day.done = [];
    if (!Array.isArray(day.mix)) day.mix = null;
    return day;
  }

  /* ============ внешний вид ============ */
  function applyAppearance() {
    const root = document.documentElement;
    if (root) {
      root.setAttribute('data-theme', (S.settings.theme === 'contrast') ? 'contrast' : 'warm');
      root.style.setProperty('--font-scale', String((S.settings.fontScale || 100) / 100));
    }
  }

  function safeTabSet(tab) {
    $$('#tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  }

  function showToast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 4200);
  }

  function top() { try { window.scrollTo(0, 0); } catch (e) {} }
  function render(html) {
    if (!screenEl) screenEl = $('#screen');
    screenEl.innerHTML = html;
    top();
  }
  function go(tab) {
    document.body.classList.remove('playing');
    safeTabSet(tab);
    if (tab === 'progress') renderProgress();
    else if (tab === 'more') renderMore();
    else renderToday();
    top();
  }

  /* ============ микс ============ */
  function mixCount() { return MIX_PRESETS[S.settings.mix] || 5; }

  function lastGameTimes() {
    const out = {};
    (S.attempts || []).forEach(a => {
      const t = Number(a.ts) || 0;
      if (!out[a.game] || t > out[a.game]) out[a.game] = t;
    });
    return out;
  }

  function lastCategoryTimes(gamesLast) {
    const out = {};
    Object.keys(GAMES).forEach(id => {
      const cat = GAMES[id].category;
      const t = gamesLast[id] || 0;
      if (!out[cat] || t > out[cat]) out[cat] = t;
    });
    return out;
  }

  function sameSet(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    const x = a.slice().sort().join('|');
    const y = b.slice().sort().join('|');
    return x === y;
  }

  function buildMix(opts) {
    opts = opts || {};
    const n = opts.short ? 2 : mixCount();
    const gamesLast = lastGameTimes();
    const catLast = lastCategoryTimes(gamesLast);
    const prev = (S.days[yesterday()] && S.days[yesterday()].mix) || [];
    const avoid = opts.avoidSet || null;
    const cats = Object.keys(CATEGORY_NAMES);
    const byCat = {};
    Object.keys(GAMES).forEach(id => {
      const c = GAMES[id].category;
      (byCat[c] || (byCat[c] = [])).push(id);
    });

    let best = null;
    for (let attempt = 0; attempt < 60; attempt++) {
      const catOrder = cats.slice().sort((a, b) => {
        const da = catLast[a] || 0, db = catLast[b] || 0;
        if (da !== db) return da - db;
        return Math.random() - 0.5;
      });
      const chosenCats = catOrder.slice(0, n);
      let ids = chosenCats.map(cat => {
        const candidates = (byCat[cat] || []).slice().sort((a, b) => {
          const da = gamesLast[a] || 0, db = gamesLast[b] || 0;
          if (da !== db) return da - db;
          return Math.random() - 0.5;
        });
        const fresh = candidates.filter(id => !avoid || avoid.indexOf(id) < 0);
        return (fresh[0] || candidates[0]);
      }).filter(Boolean);

      if (!opts.short && !ids.some(id => GAMES[id].tier === '★')) {
        // Хотя бы одна ★, если это не ломает покрытие категорий.
        let placed = false;
        ids = ids.map(id => {
          if (placed) return id;
          const cat = GAMES[id].category;
          const star = (byCat[cat] || []).find(g => GAMES[g].tier === '★');
          if (star) { placed = true; return star; }
          return id;
        });
        if (!placed) {
          const starCats = cats.filter(c => (byCat[c] || []).some(g => GAMES[g].tier === '★'));
          const free = starCats.filter(c => chosenCats.indexOf(c) < 0)
            .sort((a, b) => (catLast[a] || 0) - (catLast[b] || 0));
          if (free.length && ids.length) {
            const cat = free[0];
            const star = (byCat[cat] || []).find(g => GAMES[g].tier === '★');
            if (star) ids[ids.length - 1] = star;
          }
        }
      }

      ids = shuffle(ids);
      const badPrev = !opts.short && sameSet(ids, prev);
      const badAvoid = avoid && sameSet(ids, avoid);
      if (!badPrev && !badAvoid) { best = ids; break; }
      if (!best) best = ids;
    }
    return best || [];
  }

  function mixReason(day) {
    if (day && day.shortMix) return 'Короткий вариант: две задачи, без обязательной ★.';
    const gamesLast = lastGameTimes();
    const catLast = lastCategoryTimes(gamesLast);
    const newCats = Object.keys(CATEGORY_NAMES).filter(c => !(catLast[c] > 0)).length;
    if (newCats === Object.keys(CATEGORY_NAMES).length) return 'Первый микс: по одной игре из разных категорий.';
    if (newCats > 0) return 'Категории выбраны по давности; в миксе есть ещё не изученные: ' + newCats + '.';
    return 'Категории выбраны по давности; сегодня без вчерашнего набора.';
  }

  function otherMix() {
    const d = dayMap();
    if (d.done.length) {
      showToast('Сессия уже начата: состав микса не меняется. Можно завершить оставшиеся задачи.');
      return;
    }
    if (!d.mix || !d.mix.length) return;
    const next = buildMix({ short: !!d.shortMix, avoidSet: d.mix });
    if (!next || !next.length || sameSet(next, d.mix)) {
      showToast('Другой вариант сейчас не отличается: все подходящие категории уже задействованы.');
      return;
    }
    d.mix = next;
    d.reason = mixReason(d);
    save();
    renderToday();
  }

  /* ============ сессия ============ */
  function startSession(ids) {
    const d = dayMap();
    const remaining = ids.filter(id => d.done.indexOf(id) < 0);
    if (!remaining.length) {
      showToast('Все задачи на сегодня уже выполнены.');
      return;
    }
    d.sessionStatus = 'in_progress';
    if (!d.sessionStartedAt) d.sessionStartedAt = new Date().toISOString();
    sess = { ids: remaining, i: 0, res: [] };
    save();
    document.body.classList.add('playing');
    nextGame();
  }

  function nextGame() {
    if (!sess || sess.i >= sess.ids.length) { finishSession(); return; }
    const id = sess.ids[sess.i];
    // Небольшая защита от пропавшей игры.
    if (!GAMES[id]) { sess.i++; nextGame(); return; }
    GAMES[id].start(res => onDone(id, res));
  }

  function onDone(id, res) {
    const g = GAMES[id] || {};
    const d = dayMap();
    const attempt = {
      id: uid('att'),
      ts: Date.now(),
      game: id,
      category: g.category || null,
      score: res.score,
      acc: (typeof res.acc === 'number') ? res.acc : null,
      medianRtMs: (typeof res.medianRtMs === 'number') ? res.medianRtMs : null,
      metrics: res.metrics || {},
      sec: res.seconds || 0,
      day: today(),
      contentItemId: res.contentItemId || null
    };
    if (Array.isArray(res.items)) attempt.items = res.items;
    S.attempts.push(attempt);
    if (d.done.indexOf(id) < 0) d.done.push(id);
    if (d.mix && d.done.length >= d.mix.length) {
      d.completed = true;
      d.sessionStatus = 'completed';
      d.sessionFinishedAt = new Date().toISOString();
    } else {
      d.sessionStatus = 'in_progress';
    }
    save();
    sess.res.push({ id, res, attempt });
    sess.i++;
    showInter(id, res);
  }

  function comparison(id, res) {
    const prev = (S.attempts || []).slice(0, -1).filter(a => a.game === id);
    if (prev.length < 3) return '<div class="delta">Мало данных для сравнения: нужно минимум 3 предыдущие попытки.</div>';
    if (id === 'reaction') {
      const cur = res.metrics && Number(res.metrics.validTrials);
      if (!cur || cur < 6) return '<div class="delta">Для сравнения реакции нужно не меньше 6 валидных проб.</div>';
      const vals = prev.map(a => a.medianRtMs).filter(v => typeof v === 'number');
      if (vals.length < 3) return '<div class="delta">Мало валидных измерений реакции для сравнения.</div>';
      const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
      const diff = Math.round((res.metrics.median || 0) - avg);
      return '<div class="delta">Медиана сейчас: ' + Math.round(res.metrics.median || 0) +
        ' мс; к среднему ваших предыдущих медиан за ' + vals.length + ' попыток: ' +
        (diff >= 0 ? '+' : '') + diff + ' мс. Это не оценка способностей.</div>';
    }
    if (typeof res.acc === 'number') {
      const vals = prev.map(a => a.acc).filter(v => typeof v === 'number');
      if (vals.length < 3) return '';
      const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
      const diff = Math.round((res.acc - avg) * 100);
      return '<div class="delta">К вашему среднему за ' + vals.length + ' предыдущих попыток: ' +
        (diff >= 0 ? '+' : '') + diff + ' п.п. Это ваши результаты в этой задаче, не оценка способностей.</div>';
    }
    if (id === 'memory') {
      const cur = res.metrics && res.metrics.hits;
      const vals = prev.map(a => a.metrics && a.metrics.hits).filter(v => typeof v === 'number');
      if (typeof cur !== 'number' || vals.length < 3) return '';
      const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
      const diff = Math.round((cur - avg) * 10) / 10;
      return '<div class="delta">К вашему среднему за ' + vals.length + ' попыток: ' +
        (diff >= 0 ? '+' : '') + diff + ' узнанных слов.</div>';
    }
    return '';
  }

  function showInter(id, res) {
    const g = GAMES[id];
    const last = sess.i >= sess.ids.length;
    render(
      '<div class="result-card">' +
        '<div class="pill">' + g.title + '</div>' +
        '<div class="big">' + res.score + '</div>' +
        '<div class="muted">' + (res.note || '') + '</div>' +
        comparison(id, res) +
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
    html += '<p class="footer-note">Это результаты в конкретных заданиях, не оценка способностей и не диагноз. Возвращайтесь завтра — привычка важнее рекордов.</p>';
    render(html);
    $('#home').onclick = () => { sess = null; go('today'); };
    safeTabSet('today');
    top();
  }

  /* ============ экраны: вступление и «Сегодня» ============ */
  function greeting() {
    const h = new Date().getHours();
    if (h < 5) return 'Доброй ночи';
    if (h < 12) return 'Доброе утро';
    if (h < 18) return 'Добрый день';
    return 'Добрый вечер';
  }
  function prettyDate() {
    try { return new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }); }
    catch (e) { return today(); }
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
      out += '<i class="' + (S.days[k] && S.days[k].done.length ? 'on' : '') + '"></i>';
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
      '<p class="muted">Короткий ежедневный ритуал: 11 игр и 8 категорий.</p>' +
      '<div class="card">' +
        '<p><b>Что внутри.</b> Память, Memori, реакция, Змейка, «Лишнее», ассоциации, мысленное вращение, ставка на уверенность, покупки с бюджетом, «Викторина» и «Темы». Каждый день — короткий микс.</p>' +
        '<p><b>Что показывает.</b> Ваши результаты в конкретных задачах за время. Это не сравнение с нормами и не оценка способностей.</p>' +
        '<p style="margin-bottom:0"><b>Чего не обещает.</b> Мы не лечим память, не ставим диагноз и не защищаем от деменции. Мы помогаем замечать, как вы думаете, и держать привычку.</p>' +
      '</div>' +
      '<button class="btn" id="go" style="margin-top:18px">Начать</button>' +
      '<p class="footer-note">Это не медицинское приложение и не диагностика. Если вас беспокоит память — обратитесь к врачу. Данные хранятся только на устройстве.</p>'
    );
    $('#go').onclick = () => go('today');
    safeTabSet('today');
  }

  function isShortCheckin(day) {
    return !!(day && ((day.mood != null && Number(day.mood) <= 1) || (day.energy != null && Number(day.energy) === 0)));
  }

  function renderToday() {
    const d = dayMap();
    if (!d.mix || !d.mix.length) {
      d.mix = buildMix({ short: !!d.shortMix });
      d.minutes = S.settings.mix;
      d.reason = mixReason(d);
      save();
    }
    const mix = d.mix;
    const streak = streakDays();

    let html = '<div class="hello">' + greeting() + '</div>';
    html += '<div class="date">' + prettyDate() + ' · ' + (d.minutes || S.settings.mix) + ' минут</div>';

    html += '<div class="card checkin"><div class="q">Как голова сегодня?</div><div class="chips" id="mood">';
    ['тяжело', 'так себе', 'нормально', 'ясно', 'отлично'].forEach((t, i) => {
      html += '<button class="chip' + (d.mood === i ? ' on' : '') + '" data-m="' + i + '">' + t + '</button>';
    });
    html += '</div>';
    html += '<div class="checkin-extra">' +
      '<label class="sleep-label" for="sleep">Сколько спали? <span class="tiny">необязательно</span></label>' +
      '<input id="sleep" class="sleep-input" type="number" min="0" max="12" step="0.5" placeholder="—" value="' + (d.sleep == null ? '' : d.sleep) + '">' +
      '</div>';
    html += '<div class="q" style="margin-top:12px">Есть силы?</div><div class="chips" id="energy">';
    ['нет сил', 'средне', 'есть силы'].forEach((t, i) => {
      html += '<button class="chip' + (d.energy === i ? ' on' : '') + '" data-e="' + i + '">' + t + '</button>';
    });
    html += '</div></div>';

    if (!d.shortMix && !d.done.length && isShortCheckin(d)) {
      html += '<div class="card short-hint"><p class="small" style="margin:0 0 10px">Если сегодня тяжело, можно собрать короткий вариант из двух задач.</p>' +
        '<button class="btn ghost small" id="shortMix">Короткий микс</button></div>';
    }
    if (d.shortMix && !d.done.length) {
      html += '<div class="card short-hint"><p class="small" style="margin:0">Включён короткий вариант: две задачи без обязательной ★. <button class="link-btn" id="normalMix">Вернуть обычный</button></p></div>';
    }

    html += '<div class="mix-head"><h2>Микс на сегодня</h2><span class="tiny">' +
      (d.done.length ? d.done.length + ' из ' + mix.length : '') + '</span></div>';
    html += '<p class="why">' + (d.reason || mixReason(d)) + '</p>';

    mix.forEach(id => {
      const g = GAMES[id];
      if (!g) return;
      const done = d.done.indexOf(id) >= 0 ? ' ✓' : '';
      const cat = CATEGORY_NAMES[g.category] || '';
      html += '<div class="game-card"><div class="game-icon">' + g.icon + '</div>' +
        '<div class="game-main"><div class="game-title">' + g.title + done + '</div>' +
        '<div class="game-sub">' + g.sub + ' · ' + cat + '</div></div>' +
        '<div class="game-tag">' + g.tier + '</div></div>';
    });

    html += '<div class="row" style="margin-top:14px">' +
      '<button class="btn" id="start" style="flex:1">' + (d.done.length ? 'Продолжить' : 'Начать') + '</button>' +
      (d.done.length ? '' : '<button class="btn ghost" id="other" style="flex:1">Другой микс</button>') +
      '</div>';
    html += '<div class="streak" title="последние 14 дней">' + streakBars(14) + '</div>';
    html += '<p class="tiny" style="margin-top:8px">' + streakText(streak) + '</p>';
    html += '<p class="footer-note">Не диагноз и не лечение. Одна из привычек — вместе с прогулкой, сном и давлением. Результаты не сравниваются с нормой.</p>';

    render(html);

    $$('#mood .chip').forEach(b => {
      b.onclick = () => {
        d.mood = +b.dataset.m;
        if (d.mood <= 1) d.shortMix = false;
        save();
        renderToday();
      };
    });
    $$('#energy .chip').forEach(b => {
      b.onclick = () => {
        d.energy = +b.dataset.e;
        if (d.energy === 0) d.shortMix = false;
        save();
        renderToday();
      };
    });
    const sleepInput = $('#sleep');
    if (sleepInput) {
      sleepInput.onchange = () => {
        const v = parseFloat(sleepInput.value);
        d.sleep = Number.isFinite(v) ? clamp(v, 0, 12) : null;
        save();
      };
    }
    const sm = $('#shortMix');
    if (sm) sm.onclick = () => {
      d.shortMix = true;
      d.mix = buildMix({ short: true });
      d.minutes = 5;
      d.reason = mixReason(d);
      save();
      renderToday();
    };
    const nm = $('#normalMix');
    if (nm) nm.onclick = () => {
      d.shortMix = false;
      d.mix = buildMix();
      d.minutes = S.settings.mix;
      d.reason = mixReason(d);
      save();
      renderToday();
    };
    const startBtn = $('#start');
    if (startBtn) startBtn.onclick = () => startSession(mix);
    const otherBtn = $('#other');
    if (otherBtn) otherBtn.onclick = otherMix;
  }

  /* ============ игры: общие помощники ============ */
  function shuffledOptions(item) {
    const arr = (item.o || []).map((t, i) => ({ t: t, ok: i === item.c }));
    const sh = shuffle(arr);
    return { opts: sh.map(x => x.t), correct: sh.findIndex(x => x.ok) };
  }

  function takeItems(pool, n, key) {
    let seen = S.seen[key] || [];
    let free = pool.filter(it => seen.indexOf(it.id) < 0);
    if (free.length < n) { seen = []; free = pool.slice(); S.seen[key] = []; }
    const chosen = pick(free, Math.min(n, free.length));
    S.seen[key] = (seen || []).concat(chosen.map(x => x.id)).slice(-pool.length);
    save();
    return chosen;
  }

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

  /* ============ игры: память ============ */
  function startMemory(done) {
    const targets = pick(Q.words, 12);
    const lures = pick(Q.words.filter(w => targets.indexOf(w) < 0), 12);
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
        const cnt = $('#cnt');
        if (cnt) cnt.textContent = c + ' / 12';
      });
      const fin = $('#fin');
      fin.onclick = () => {
        const picked = Object.keys(chosen);
        const hits = picked.filter(w => targets.indexOf(w) >= 0).length;
        const fa = picked.filter(w => targets.indexOf(w) < 0).length;
        const hr = (hits + 0.5) / 12.5, fr = (fa + 0.5) / 12.5;
        const dp = Math.round((normInv(hr) - normInv(fr)) * 100) / 100;
        done({
          score: hits + ' из 12',
          acc: null,
          note: 'узнано ' + hits + ' из 12, ложных ' + fa + '. Это результат узнавания, а не оценка памяти.',
          metrics: { hits: hits, fa: fa, dprime: dp, formulaVersion: 1 },
          seconds: Math.round((performance.now() - t0) / 1000)
        });
      };
    }
  }

  /* ============ игры: реакция ============ */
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
      const cnt = $('#cnt');
      if (cnt) cnt.textContent = trial + ' / ' + N;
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
      const valid = rts.length;
      const hasData = valid >= 6;
      done({
        score: hasData ? Math.round(med) + ' мс' : 'недостаточно данных',
        acc: null,
        note: hasData
          ? 'медиана ' + Math.round(med) + ' мс, разброс ' + Math.round(sd) + ' мс, валидных проб ' + valid + ', фальстартов ' + fails
          : 'валидных проб ' + valid + ' из 10 — этого мало для показа медианы. Фальстартов ' + fails + '.',
        metrics: { median: Math.round(med), sd: Math.round(sd), falseStarts: fails, validTrials: valid, trials: N },
        medianRtMs: hasData ? Math.round(med) : null,
        seconds: 0
      });
    }

    next();
  }

  /* ============ игры: викторина ============ */
  function startChgk(done) {
    const qs = takeItems(Q.chgk, 5, 'chgk');
    let i = 0, correct = 0;

    function round() {
      if (i >= qs.length) {
        done({
          score: correct + ' из ' + qs.length,
          acc: qs.length ? correct / qs.length : 0,
          note: 'верных ответов ' + correct + ' из ' + qs.length,
          metrics: { correct: correct, total: qs.length },
          seconds: 0
        });
        return;
      }
      const q = qs[i];
      const sh = shuffledOptions(q);
      const opts = sh.opts;
      render(
        '<div class="game"><div class="game-head"><span>Викторина · ' + (q.cat || '') + '</span><span>' + (i + 1) + ' / ' + qs.length + '</span></div>' +
        '<div class="timerbar"><i id="bar"></i></div>' +
        '<div class="q-card">' + q.q + '</div>' +
        '<div class="answers" id="ans">' +
        opts.map((t, k) => '<button class="answer" data-k="' + k + '">' + t + '</button>').join('') +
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
          if (bk === sh.correct) b.classList.add('correct');
          if (bk === k && k !== sh.correct) b.classList.add('wrong');
          b.onclick = null;
        });
        if (k === sh.correct) correct++;
        setTimeout(() => { i++; round(); }, 800);
      }
      $$('#ans .answer').forEach(b => { b.onclick = () => answer(+b.dataset.k); });
    }
    round();
  }

  /* ============ игры: темы ============ */
  function startOwn(done) {
    const themes = Q.own.themes;
    const used = {};
    let picksLeft = 4, score = 0, possible = 0;

    function board() {
      let html = '<div class="game"><div class="game-head"><span>Темы</span><span>' +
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
      const sh = shuffledOptions(item);
      const opts = sh.opts;
      render(
        '<div class="game"><div class="game-head"><span>За ' + item.v + '</span><span>' + score + ' очков</span></div>' +
        '<div class="q-card">' + item.q + '</div>' +
        '<div class="answers" id="ans">' +
        opts.map((t, k) => '<button class="answer" data-k="' + k + '">' + t + '</button>').join('') +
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
            if (xk === sh.correct) x.classList.add('correct');
            if (xk === k && k !== sh.correct) x.classList.add('wrong');
          });
          if (k === sh.correct) score += item.v;
          picksLeft--;
          setTimeout(() => { if (picksLeft > 0) board(); else finish(); }, 900);
        };
      });
    }

    function finish() {
      done({
        score: score + ' из ' + possible + ' очков',
        acc: possible ? score / possible : 0,
        note: 'набрано ' + score + ' из ' + possible + ' возможных очков',
        metrics: { score: score, possible: possible },
        seconds: 0
      });
    }

    board();
  }

  /* ============ игры: ассоциации ============ */
  function startAssoc(done) {
    const items = pick(Q.assoc, 6);
    let i = 0, score = 0, picks = {};

    function round() {
      if (i >= items.length) {
        done({
          score: score + ' из 18',
          acc: 18 ? score / 18 : 0,
          note: 'верных связей ' + score + ' из 18',
          metrics: { correct: score, total: 18 },
          seconds: 0
        });
        return;
      }
      const it = items[i];
      picks = {};
      const all = shuffle(it.right.concat(it.wrong));
      render(
        '<div class="game"><div class="game-head"><span>Ассоциации</span><span>' + (i + 1) + ' / ' + items.length + '</span></div>' +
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

  /* ============ игры: лишнее ============ */
  function startOdd(done) {
    const items = takeItems(Q.odd, 6, 'odd');
    let i = 0, score = 0, t0 = performance.now();

    function round() {
      if (i >= items.length) {
        done({
          score: score + ' из ' + items.length,
          acc: items.length ? score / items.length : 0,
          note: 'верно ' + score + ' из ' + items.length + ' за ' + Math.round((performance.now() - t0) / 1000) + ' с',
          metrics: { correct: score, total: items.length },
          seconds: Math.round((performance.now() - t0) / 1000)
        });
        return;
      }
      const it = items[i];
      const arr = it.items.map((w, k) => ({ w: w, ok: k === it.c }));
      const sh = shuffle(arr);
      const correct = sh.findIndex(x => x.ok);
      render(
        '<div class="game"><div class="game-head"><span>Лишнее</span><span>' + (i + 1) + ' / ' + items.length + '</span></div>' +
        '<p class="lead">Что здесь не подходит?</p>' +
        '<div class="answers" id="ans">' +
        sh.map((x, k) => '<button class="answer" data-k="' + k + '">' + x.w + '</button>').join('') +
        '</div><div id="fb"></div></div>'
      );
      let locked = false;
      $$('#ans .answer').forEach(b => {
        b.onclick = () => {
          if (locked) return;
          locked = true;
          const k = +b.dataset.k;
          if (k === correct) {
            score++;
            b.classList.add('correct');
            $('#fb').innerHTML = '<div class="fb ok">' + it.why + '</div>';
          } else {
            b.classList.add('wrong');
            $$('#ans .answer')[correct].classList.add('correct');
            $('#fb').innerHTML = '<div class="fb no">Лишнее — ' + sh[correct].w + '. ' + it.why + '</div>';
          }
          i++;
          setTimeout(round, 950);
        };
      });
    }
    round();
  }

  /* ============ игры: Memori ============ */
  function startMemori(done) {
    const source = (Q.wordItems && Q.wordItems.length) ? Q.wordItems : (Q.words || []).map(w => ({ word: w }));
    const words = pick(source, 8).map(x => x.word || x);
    const pairs = [];
    words.forEach((w, i) => { pairs.push({ w: w, p: i }, { w: w, p: i }); });
    const cards = shuffle(pairs).map((x, i) => ({ w: x.w, p: x.p, i: i, open: false, matched: false }));
    let open = [], moves = 0, mismatches = 0, found = 0, locked = false;
    const t0 = performance.now();

    function grid() {
      let html = '';
      cards.forEach(c => {
        const shown = c.matched || c.open;
        html += '<button class="memori-card' + (c.matched ? ' matched' : '') + (c.open ? ' open' : '') +
          '" data-i="' + c.i + '">' + (shown ? c.w : '?') + '</button>';
      });
      return html;
    }

    function paint() {
      const el = $('#memoriGrid');
      if (el) el.innerHTML = grid();
      const cnt = $('#memoriCnt');
      if (cnt) cnt.textContent = found + ' / 8';
    }

    render(
      '<div class="game"><div class="game-head"><span>Memori</span><span id="memoriCnt">0 / 8</span></div>' +
      '<p class="lead">Откройте две карточки. Найдите все восемь пар.</p>' +
      '<div class="memori-grid" id="memoriGrid">' + grid() + '</div>' +
      '<button class="btn ghost small" id="memoriExit" style="margin-top:14px">Выйти</button></div>'
    );

    $('#memoriGrid').addEventListener('click', e => {
      const b = e.target.closest('.memori-card');
      if (!b || locked) return;
      const c = cards[+b.dataset.i];
      if (!c || c.open || c.matched) return;
      c.open = true;
      open.push(c);
      paint();
      if (open.length !== 2) return;
      moves++;
      if (open[0].p === open[1].p) {
        open[0].matched = open[1].matched = true;
        found++;
        open = [];
        paint();
        if (found === 8) {
          done({
            score: found + ' из 8 пар',
            acc: null,
            note: 'найдено ' + found + ' из 8 пар, ходов ' + moves + ', несовпадений ' + mismatches,
            metrics: { pairs_total: 8, pairs_found: found, moves: moves, mismatches: mismatches, elapsed_ms: Math.round(performance.now() - t0) },
            seconds: Math.round((performance.now() - t0) / 1000)
          });
        }
        return;
      }
      mismatches++;
      locked = true;
      setTimeout(() => {
        open.forEach(x => { x.open = false; });
        open = [];
        locked = false;
        paint();
      }, 700);
    });

    $('#memoriExit').onclick = () => {
      const d = dayMap();
      if (d.sessionStatus === 'in_progress') { d.sessionStatus = 'abandoned'; save(); }
      sess = null;
      document.body.classList.remove('playing');
      go('today');
    };
  }

  /* ============ игры: Змейка ============ */
  function startSnake(done) {
    const SIZE = 12;
    const phaseFood = [0, 0];
    const phaseTimes = [0, 0];
    let collisions = 0, totalFood = 0, phase = 1, running = false, timer = null, phaseTimeout = null;
    let snake = [], dir = { x: 1, y: 0 }, food = { x: 8, y: 6 }, phaseStart = 0;
    let finished = false;

    function placeFood() {
      const free = [];
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        if (!snake.some(s => s.x === x && s.y === y)) free.push({ x: x, y: y });
      }
      return free.length ? pick(free, 1)[0] : { x: 0, y: 0 };
    }

    function draw() {
      const grid = $('#snakeGrid');
      if (!grid) return;
      const cells = [];
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        let cls = '';
        if (snake.some(s => s.x === x && s.y === y)) cls = 'snake-cell';
        if (food.x === x && food.y === y) cls = 'snake-food';
        cells.push('<i class="' + cls + '"></i>');
      }
      grid.innerHTML = cells.join('');
      const ph = $('#snakePhase'); if (ph) ph.textContent = phase === 1 ? 'Фаза 1 · обычное управление' : 'Фаза 2 · реверсивное управление';
      const fd = $('#snakeFood'); if (fd) fd.textContent = phaseFood[0] + phaseFood[1];
      const tm = $('#snakeTime');
      if (tm) tm.textContent = running ? Math.max(0, Math.ceil(60 - (performance.now() - phaseStart) / 1000)) + ' с' : '';
    }

    function startPhase(p) {
      phase = p;
      snake = [{ x: 5, y: 6 }, { x: 4, y: 6 }, { x: 3, y: 6 }];
      dir = { x: 1, y: 0 };
      food = placeFood();
      phaseStart = performance.now();
      running = true;
      draw();
      const msg = $('#snakeMsg');
      if (msg) msg.textContent = p === 1 ? 'Собирайте еду. Не врезайтесь в стены и себя.' : 'Внимание: направления зеркальны! Влево — это вправо, вверх — это вниз.';
      clearInterval(timer);
      timer = setInterval(step, 520);
      clearTimeout(phaseTimeout);
      phaseTimeout = setTimeout(() => endPhase('time'), 60000);
    }

    function endPhase(reason) {
      if (!running) return;
      running = false;
      clearInterval(timer);
      clearTimeout(phaseTimeout);
      phaseTimes[phase - 1] = Math.round(performance.now() - phaseStart);
      const msg = $('#snakeMsg');
      if (phase === 1) {
        if (msg) msg.textContent = reason === 'collision' ? 'Столкновение. Пауза — дальше реверсивная фаза.' : 'Фаза 1 завершена. Пауза — дальше реверсивная фаза.';
        setTimeout(() => { if (!finished) startPhase(2); }, 1500);
      } else {
        finish();
      }
    }

    function step() {
      if (!running) return;
      const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
      const hitWall = head.x < 0 || head.y < 0 || head.x >= SIZE || head.y >= SIZE;
      const hitSelf = snake.some((s, i) => i < snake.length - 1 && s.x === head.x && s.y === head.y);
      if (hitWall || hitSelf) { collisions++; endPhase('collision'); return; }
      snake.unshift(head);
      if (head.x === food.x && head.y === food.y) {
        phaseFood[phase - 1]++;
        totalFood++;
        food = placeFood();
      } else {
        snake.pop();
      }
      draw();
    }

    function input(dx, dy) {
      if (!running) return;
      if (phase === 2) { dx = -dx; dy = -dy; }
      if (dx === -dir.x && dy === -dir.y) return;
      dir = { x: dx, y: dy };
    }

    function keyHandler(e) {
      let dx = 0, dy = 0;
      if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W' || e.key === 'ц' || e.key === 'Ц') dy = -1;
      else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S' || e.key === 'ы' || e.key === 'Ы') dy = 1;
      else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A' || e.key === 'ф' || e.key === 'Ф') dx = -1;
      else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D' || e.key === 'в' || e.key === 'В') dx = 1;
      if (dx || dy) { e.preventDefault(); input(dx, dy); }
    }

    function finish() {
      if (finished) return;
      finished = true;
      running = false;
      clearInterval(timer);
      clearTimeout(phaseTimeout);
      document.removeEventListener('keydown', keyHandler);
      done({
        score: totalFood + ' еды',
        acc: null,
        note: 'еда: ' + phaseFood[0] + ' в обычной фазе и ' + phaseFood[1] + ' в реверсивной; столкновений ' + collisions + '. Это игровая аркада, не клинический тест.',
        metrics: { phase1_food: phaseFood[0], phase2_food: phaseFood[1], total_food: totalFood, collisions: collisions, phase1_ms: phaseTimes[0], phase2_ms: phaseTimes[1], duration_ms: phaseTimes[0] + phaseTimes[1] },
        seconds: Math.round((phaseTimes[0] + phaseTimes[1]) / 1000)
      });
    }

    render(
      '<div class="game"><div class="game-head"><span>Змейка</span><span id="snakeTime"></span></div>' +
      '<p class="lead">Сначала обычное управление, затем реверсивное. Не разворачивайтесь на 180° за один шаг.</p>' +
      '<div class="snake-info"><span id="snakePhase">Фаза 1 · обычное управление</span><span>Еда: <b id="snakeFood">0</b></span></div>' +
      '<div class="snake-grid" id="snakeGrid"></div>' +
      '<p class="small" id="snakeMsg">Собирайте еду. Не врезайтесь в стены и себя.</p>' +
      '<div class="snake-controls">' +
        '<button class="btn ghost snake-btn" data-dir="up" aria-label="Вверх">▲</button>' +
        '<div class="snake-row"><button class="btn ghost snake-btn" data-dir="left" aria-label="Влево">◀</button>' +
        '<button class="btn ghost snake-btn" data-dir="down" aria-label="Вниз">▼</button>' +
        '<button class="btn ghost snake-btn" data-dir="right" aria-label="Вправо">▶</button></div>' +
      '</div></div>'
    );

    $$('.snake-btn').forEach(b => {
      b.onclick = () => {
        const d = b.dataset.dir;
        if (d === 'up') input(0, -1);
        if (d === 'down') input(0, 1);
        if (d === 'left') input(-1, 0);
        if (d === 'right') input(1, 0);
      };
    });
    document.addEventListener('keydown', keyHandler);
    startPhase(1);
  }

  /* ============ игры: мысленное вращение ============ */
  const ROT_SHAPES = [
    [[0, 0], [1, 0], [2, 0], [3, 0]],
    [[1, 0], [0, 1], [1, 1], [2, 1]],
    [[0, 0], [0, 1], [0, 2], [1, 2]],
    [[1, 0], [2, 0], [0, 1], [1, 1]]
  ];
  function rotateShape(shape) { return shape.map(p => [-p[1], p[0]]); }
  function normalizeShape(shape) {
    const minX = Math.min.apply(null, shape.map(p => p[0]));
    const minY = Math.min.apply(null, shape.map(p => p[1]));
    return shape.map(p => [p[0] - minX, p[1] - minY])
      .sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }
  function shapeKey(shape) { return normalizeShape(shape).map(p => p.join(',')).join(';'); }
  function shapeHtml(shape) {
    const norm = normalizeShape(shape);
    let html = '<div class="shape-grid" aria-label="Фигура">';
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      html += '<i class="' + (norm.some(p => p[0] === x && p[1] === y) ? 'shape-on' : '') + '"></i>';
    }
    return html + '</div>';
  }
  function rotated(shape, times) {
    let s = shape;
    for (let i = 0; i < (times % 4 + 4) % 4; i++) s = rotateShape(s);
    return normalizeShape(s);
  }

  function startRotation(done) {
    const tasks = [];
    for (let t = 0; t < 6; t++) {
      let base, target, options;
      for (let tries = 0; tries < 40; tries++) {
        base = ROT_SHAPES[Math.floor(Math.random() * ROT_SHAPES.length)];
        const rot = Math.floor(Math.random() * 4);
        target = rotated(base, rot);
        const keys = {};
        keys[shapeKey(target)] = 1;
        options = [{ shape: target, correct: true }];
        const others = ROT_SHAPES.filter(s => shapeKey(s) !== shapeKey(base));
        for (let j = 0; j < 3; j++) {
          const s = others[(j + Math.floor(Math.random() * others.length)) % others.length];
          const cand = rotated(s, Math.floor(Math.random() * 4));
          if (!keys[shapeKey(cand)]) {
            keys[shapeKey(cand)] = 1;
            options.push({ shape: cand, correct: false });
          }
        }
        if (options.length === 4) break;
      }
      tasks.push({ base: normalizeShape(base), options: shuffle(options) });
    }
    let i = 0, correct = 0, t0 = performance.now();
    const answers = [];

    function round() {
      if (i >= tasks.length) {
        done({
          score: correct + ' из ' + tasks.length,
          acc: correct / tasks.length,
          note: 'верно ' + correct + ' из ' + tasks.length,
          metrics: { correct: correct, total: tasks.length, elapsed_ms: Math.round(performance.now() - t0), items: answers },
          seconds: Math.round((performance.now() - t0) / 1000)
        });
        return;
      }
      const task = tasks[i];
      answers[i] = answers[i] || { rt: null, selected: null, correct: null };
      const start = performance.now();
      let locked = false;
      render(
        '<div class="game"><div class="game-head"><span>Мысленное вращение</span><span>' + (i + 1) + ' / ' + tasks.length + '</span></div>' +
        '<p class="lead">Какая фигура — поворот эталона? Зеркальные копии не используются.</p>' +
        '<div class="reference-shape">' + shapeHtml(task.base) + '</div>' +
        '<div class="rotation-options">' +
        task.options.map((o, k) => '<button class="rotation-option" data-k="' + k + '">' + shapeHtml(o.shape) + '</button>').join('') +
        '</div><div id="fb"></div></div>'
      );
      $$('.rotation-option').forEach(b => {
        b.onclick = () => {
          if (locked) return;
          locked = true;
          const k = +b.dataset.k;
          const ok = task.options[k].correct;
          $$('.rotation-option').forEach((x, xi) => {
            if (task.options[xi].correct) x.classList.add('correct');
            else if (xi === k) x.classList.add('wrong');
            x.onclick = null;
          });
          if (ok) correct++;
          answers[i] = { contentItemId: null, selected: k, correct: ok, confidence: null, rt: Math.round(performance.now() - start) };
          i++;
          setTimeout(round, 800);
        };
      });
    }
    round();
  }

  /* ============ игры: ставка на уверенность ============ */
  function startConfidence(done) {
    const qs = takeItems(Q.chgk, 6, 'chgk');
    let i = 0, correct = 0;
    const items = [];
    const t0 = performance.now();

    function round() {
      if (i >= qs.length) {
        done({
          score: correct + ' из ' + qs.length,
          acc: qs.length ? correct / qs.length : 0,
          note: 'верных ' + correct + ' из ' + qs.length + '. Это вопросы с самооценкой уверенности, не шкала калибровки.',
          metrics: { correct: correct, total: qs.length, items: items },
          seconds: Math.round((performance.now() - t0) / 1000)
        });
        return;
      }
      const q = qs[i];
      const sh = shuffledOptions(q);
      const qStart = performance.now();
      render(
        '<div class="game"><div class="game-head"><span>Ставка на уверенность</span><span>' + (i + 1) + ' / ' + qs.length + '</span></div>' +
        '<div class="q-card">' + q.q + '</div>' +
        '<div class="answers" id="ans">' +
        sh.opts.map((t, k) => '<button class="answer" data-k="' + k + '">' + t + '</button>').join('') +
        '</div><div id="confidenceBox"></div></div>'
      );
      let chosen = null, locked = false;
      $$('#ans .answer').forEach(b => {
        b.onclick = () => {
          if (locked) return;
          locked = true;
          chosen = +b.dataset.k;
          $$('#ans .answer').forEach(x => { x.onclick = null; x.classList.add('chosen'); });
          const box = $('#confidenceBox');
          box.innerHTML = '<p class="lead" style="margin-top:14px">Насколько вы уверены?</p><div class="chips" id="conf">' +
            '<button class="chip" data-c="0">низкая</button><button class="chip" data-c="1">средняя</button><button class="chip" data-c="2">высокая</button></div>';
          $$('#conf .chip').forEach(cb => {
            cb.onclick = () => {
              const conf = +cb.dataset.c;
              const ok = chosen === sh.correct;
              if (ok) correct++;
              $$('#ans .answer').forEach(x => {
                if (+x.dataset.k === sh.correct) x.classList.add('correct');
                else if (+x.dataset.k === chosen) x.classList.add('wrong');
              });
              $$('#conf .chip').forEach(x => { x.onclick = null; if (+x.dataset.c === conf) x.classList.add('on'); });
              items.push({ contentItemId: q.id, selected: chosen, correct: ok, confidence: conf, rt: Math.round(performance.now() - qStart) });
              $('#confidenceBox').innerHTML += '<div class="fb ' + (ok ? 'ok' : 'no') + '">' + (ok ? 'Верно.' : 'Неверно. Правильный ответ выделен.') + '</div>';
              i++;
              setTimeout(round, 950);
            };
          });
        };
      });
    }
    round();
  }

  /* ============ игры: покупки с бюджетом ============ */
  const SHOPPING_TASKS = [
    { title: 'Небольшая корзина', budget: 500, min: 4, items: [
      { name: 'Хлеб', price: 45 }, { name: 'Молоко', price: 75 }, { name: 'Яйца', price: 110 },
      { name: 'Сыр', price: 240 }, { name: 'Яблоки', price: 120 }, { name: 'Чай', price: 90 }
    ] },
    { title: 'Неделя', budget: 800, min: 5, items: [
      { name: 'Крупа', price: 90 }, { name: 'Курица', price: 320 }, { name: 'Овощи', price: 180 },
      { name: 'Хлеб', price: 45 }, { name: 'Молоко', price: 75 }, { name: 'Сыр', price: 260 },
      { name: 'Яйца', price: 110 }
    ] },
    { title: 'Праздничный стол', budget: 1200, min: 5, items: [
      { name: 'Пирог', price: 380 }, { name: 'Фрукты', price: 240 }, { name: 'Сок', price: 140 },
      { name: 'Сыр', price: 260 }, { name: 'Колбаса', price: 320 }, { name: 'Печенье', price: 110 }, { name: 'Чай', price: 90 }
    ] }
  ];

  function startShopping(done) {
    let i = 0, completed = 0, errors = 0, spentTotal = 0, t0 = performance.now();
    const tasksMeta = [];

    function round() {
      if (i >= SHOPPING_TASKS.length) {
        done({
          score: completed + ' из ' + SHOPPING_TASKS.length,
          acc: completed / SHOPPING_TASKS.length,
          note: 'выполнено ' + completed + ' из ' + SHOPPING_TASKS.length + ', ошибок ' + errors + '. Это бытовая симуляция, не финансовая рекомендация.',
          metrics: { completed: completed, total: SHOPPING_TASKS.length, spent: spentTotal, errors: errors, tasks: tasksMeta },
          seconds: Math.round((performance.now() - t0) / 1000)
        });
        return;
      }
      const task = SHOPPING_TASKS[i];
      const chosen = {};
      let locked = false;
      const taskStart = performance.now();
      render(
        '<div class="game"><div class="game-head"><span>Покупки с бюджетом</span><span>' + (i + 1) + ' / ' + SHOPPING_TASKS.length + '</span></div>' +
        '<div class="q-card"><b>' + task.title + '</b><br>Бюджет: ' + task.budget + ' ₽. Выберите не менее ' + task.min + ' позиций.</div>' +
        '<div class="shop-list" id="shopList">' +
        task.items.map((it, k) => '<button class="shop-item" data-k="' + k + '"><span>' + it.name + '</span><span>' + it.price + ' ₽</span></button>').join('') +
        '</div><p class="small" id="shopTotal">Выбрано: 0 · 0 ₽</p>' +
        '<button class="btn" id="shopCheck">Проверить</button><div id="fb"></div></div>'
      );
      function total() {
        let t = 0;
        Object.keys(chosen).forEach(k => { t += task.items[+k].price; });
        return t;
      }
      function paint() {
        const el = $('#shopTotal');
        if (el) el.textContent = 'Выбрано: ' + Object.keys(chosen).length + ' · ' + total() + ' ₽';
      }
      $$('#shopList .shop-item').forEach(b => {
        b.onclick = () => {
          if (locked) return;
          const k = b.dataset.k;
          if (chosen[k]) { delete chosen[k]; b.classList.remove('on'); }
          else { chosen[k] = 1; b.classList.add('on'); }
          paint();
        };
      });
      $('#shopCheck').onclick = () => {
        if (locked) return;
        locked = true;
        const t = total(), count = Object.keys(chosen).length;
        const ok = count >= task.min && t <= task.budget;
        if (ok) { completed++; spentTotal += t; }
        else errors++;
        tasksMeta.push({ title: task.title, selected: Object.keys(chosen).map(Number), spent: t, budget: task.budget, ok: ok, count: count, rt: Math.round(performance.now() - taskStart) });
        $('#fb').innerHTML = '<div class="fb ' + (ok ? 'ok' : 'no') + '">' +
          (ok ? 'Корзина собрана: ' + t + ' ₽ из ' + task.budget + ' ₽.' : (t > task.budget ? 'Перебор бюджета: ' + t + ' ₽ из ' + task.budget + ' ₽.' : 'Выбрано меньше ' + task.min + ' позиций.')) + '</div>';
        $$('.shop-item').forEach(x => { x.onclick = null; });
        i++;
        setTimeout(round, 1000);
      };
    }
    round();
  }

  /* ============ прогресс ============ */
  function renderProgress() {
    const attempts = S.attempts || [];
    const activeDays = Object.keys(S.days).filter(k => (S.days[k].done || []).length).length;
    let html = '<h1>Прогресс</h1>';
    html += '<p class="muted">' + (attempts.length ? 'Попыток: ' + attempts.length + ' · дней с занятиями: ' + activeDays : 'Пока пусто. Сыграйте первую сессию.') + '</p>';

    html += '<h2>Привычка</h2><div class="card">';
    const streak = streakDays();
    html += '<div class="streak" title="последние 14 дней">' + streakBars(14) + '</div>';
    html += '<p class="small" style="margin-top:8px">' + streakText(streak) + '</p>';
    html += '<div class="cal">';
    for (let i = 27; i >= 0; i--) {
      const dd = new Date(); dd.setDate(dd.getDate() - i);
      const k = iso(dd);
      const day = S.days[k];
      const cls = day && day.done.length >= (day.mix ? day.mix.length : 1) ? 'on' : (day && day.done.length ? 'part' : '');
      html += '<i class="' + cls + '"></i>';
    }
    html += '</div><p class="tiny" style="margin-top:10px">Последние 28 дней. Тёмный — сессия целиком.</p></div>';

    html += '<h2>Результаты по задачам</h2>';
    const order = Object.keys(GAMES);
    let any = false;
    order.forEach(id => {
      const arr = attempts.filter(a => a.game === id);
      if (!arr.length) return;
      any = true;
      const g = GAMES[id];
      const last = arr[arr.length - 1];
      const lastDate = new Date(last.ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
      html += '<div class="card result-by-game"><div class="spread"><div class="game-title">' + g.title + '</div><div class="tiny">' + lastDate + '</div></div>';
      html += '<div class="game-sub">' + (CATEGORY_NAMES[g.category] || '') + '</div>';
      if (arr.length < 3) html += '<div class="tiny" style="margin-top:6px">мало данных</div>';
      arr.slice(-5).reverse().forEach(a => {
        const dt = new Date(a.ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
        html += '<div class="metric"><span class="name">' + dt + '</span><span class="val">' + (a.score == null ? '—' : a.score) + '</span></div>';
      });
      html += '</div>';
    });
    if (!any) html += '<div class="card"><p class="small" style="margin:0">Результатов пока нет.</p></div>';

    html += '<p class="footer-note">Это ваши результаты в конкретных задачах, не сравнение с нормой и не диагноз. Мы не показываем средние по категориям: категории — это содержание, а не клинические домены.</p>';
    render(html);
  }

  /* ============ ещё ============ */
  function renderMore() {
    const mode = DB ? 'локальная SQLite' : 'временный localStorage';
    let html = '<h1>Ещё</h1>';
    html += '<h2>Настройки</h2><div class="card">';
    html += '<div class="setting-block"><div class="q">Длина микса</div><div class="chips" id="len">';
    [5, 10, 15].forEach(m => {
      html += '<button class="chip' + (S.settings.mix === m ? ' on' : '') + '" data-m="' + m + '">' + m + ' минут</button>';
    });
    html += '</div><p class="tiny" style="margin:10px 0 0">5 минут — 2 задачи, 10 — 5, 15 — 6. 20 минут не используется.</p></div>';
    html += '<div class="setting-block"><div class="q">Цветовая схема</div><div class="chips" id="theme">';
    [['warm', 'Тёплая бумага'], ['contrast', 'Высокий контраст']].forEach(x => {
      html += '<button class="chip' + (S.settings.theme === x[0] ? ' on' : '') + '" data-theme="' + x[0] + '">' + x[1] + '</button>';
    });
    html += '</div></div>';
    html += '<div class="setting-block"><div class="q">Масштаб шрифта</div><div class="chips" id="scale">';
    [100, 115, 130, 150].forEach(x => {
      html += '<button class="chip' + (S.settings.fontScale === x ? ' on' : '') + '" data-scale="' + x + '">' + x + '%</button>';
    });
    html += '</div><p class="tiny" style="margin:10px 0 0">Крупнее текст — для пожилых и слабовидящих. Ночного режима нет.</p></div>';
    html += '</div>';

    html += '<h2>Как мы считаем и чего не измеряем</h2><div class="card">' +
      '<p><b>По задачам.</b> Мы показываем результаты по каждому заданию отдельно и не усредняем их по категориям: категории — это содержание, а не клинические домены.</p>' +
      '<p><b>Реакция.</b> Показываем медиану времени, разброс, число валидных проб и фальстартов. Это не «точность» и не клинический тест.</p>' +
      '<p><b>Память.</b> Показываем, сколько слов узнано и сколько ложных. Это результат конкретного задания, а не оценка памяти.</p>' +
      '<p><b>Мало данных.</b> Сравнение с прошлым появляется не раньше 3 предыдущих попыток. Для реакции нужно не меньше 6 валидных проб.</p>' +
      '<p><b>Границы.</b> Нет норм, IQ, «когнитивного возраста», диагноза, лечения и профилактики деменции. Новые игры — игровые задания, не клинические инструменты.</p>' +
      '<p style="margin-bottom:0"><b>Телеметрия.</b> Мы не собираем скрытую аналитику и не отправляем данные в сеть.</p></div>';

    html += '<h2>11 игр и 8 категорий</h2><div class="card">';
    Object.keys(GAMES).forEach(id => {
      const g = GAMES[id];
      html += '<div class="metric"><span class="name">' + g.title + '</span><span class="val tiny">' + (CATEGORY_NAMES[g.category] || '') + '</span></div>';
    });
    html += '<p class="tiny" style="margin:10px 0 0">Это категории контента. Клиническая линия «Навигатор» в v0.2 не входит и остаётся в roadmap.</p></div>';

    html += '<h2>Данные</h2><div class="card">' +
      '<p class="small">Хранилище: <b>' + mode + '</b>. Аккаунтов, сервера и синхронизации нет. Экспорт и импорт работают локально.</p>' +
      '<div class="data-actions">' +
        '<button class="btn ghost small" id="exportBtn">Экспортировать в JSON</button>' +
        '<button class="btn ghost small" id="downloadBtn">Скачать файл</button>' +
      '</div>' +
      '<textarea id="backup" class="backup" placeholder="Здесь появится JSON для копирования или вставьте JSON для импорта" spellcheck="false"></textarea>' +
      '<div class="data-actions">' +
        '<button class="btn ghost small" id="importBtn">Импортировать из поля</button>' +
        '<label class="file-label">Загрузить файл<input type="file" id="importFile" accept="application/json,.json"></label>' +
      '</div>' +
      '<button class="btn ghost small" id="reset" style="margin-top:12px">Сбросить все данные</button>' +
      '</div>';

    html += '<h2>Честно о границах</h2><div class="card">' +
      '<p>Исследования когнитивных тренировок показывают ограниченные и неоднозначные эффекты. Мы не обещаем повысить IQ, вылечить память, улучшить её «в быту» или защитить от деменции. Мы помогаем замечать, как вы думаете, и держать привычку.</p>' +
      '<p style="margin-bottom:0">Если вас беспокоит память или речь — обратитесь к врачу. Это не медицинское приложение.</p></div>';

    html += '<p class="footer-note">Разминка · версия ' + APP_VERSION + ' · не медицинское приложение</p>';
    render(html);

    $$('#len .chip').forEach(b => {
      b.onclick = () => {
        S.settings.mix = +b.dataset.m;
        const d = dayMap();
        if (!d.done.length) { d.mix = null; d.shortMix = false; d.reason = ''; }
        save();
        renderMore();
      };
    });
    $$('#theme .chip').forEach(b => {
      b.onclick = () => {
        S.settings.theme = b.dataset.theme;
        applyAppearance();
        save();
        renderMore();
      };
    });
    $$('#scale .chip').forEach(b => {
      b.onclick = () => {
        S.settings.fontScale = +b.dataset.scale;
        applyAppearance();
        save();
        renderMore();
      };
    });

    $('#exportBtn').onclick = exportToField;
    $('#downloadBtn').onclick = downloadBackup;
    $('#importBtn').onclick = importFromField;
    const fileInput = $('#importFile');
    if (fileInput) fileInput.onchange = () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = () => {
        const ta = $('#backup');
        if (ta) ta.value = String(reader.result || '');
        showToast('Файл загружен в поле. Нажмите «Импортировать из поля».');
      };
      reader.readAsText(f);
    };
    $('#reset').onclick = () => {
      if (!confirm('Удалить все результаты и настройки? Это необратимо.')) return;
      S = blankState();
      applyAppearance();
      save();
      if (DB && DB.reset) DB.reset().catch(() => {});
      go('today');
    };
  }

  function backupPayload() {
    return {
      app: 'Разминка',
      appVersion: APP_VERSION,
      schemaVersion: 2,
      contentVersion: '2026.12.28',
      exportedAt: new Date().toISOString(),
      state: S
    };
  }

  function exportToField() {
    const ta = $('#backup');
    if (!ta) return;
    ta.value = JSON.stringify(backupPayload(), null, 2);
    showToast('JSON готов в поле. Его можно скопировать или скачать.');
  }

  function downloadBackup() {
    try {
      const text = JSON.stringify(backupPayload(), null, 2);
      const blob = new Blob([text], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'razminka-backup-' + today() + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      showToast('Не удалось скачать файл. Используйте поле JSON и скопируйте текст.');
    }
  }

  function importFromField() {
    const ta = $('#backup');
    if (!ta) return;
    let obj;
    try { obj = JSON.parse(ta.value); }
    catch (e) { showToast('Это не корректный JSON.'); return; }
    const incoming = obj && obj.state ? obj.state : obj;
    if (!incoming || typeof incoming !== 'object' || !Array.isArray(incoming.attempts) || !incoming.days) {
      showToast('В файле нет данных «Разминки» в ожидаемом формате.');
      return;
    }
    if (incoming.v && incoming.v !== 2) {
      showToast('Поддерживается импорт только состояния v2.');
      return;
    }
    if (!confirm('Заменить текущие данные импортированными? Текущие результаты будут перезаписаны.')) return;
    S = normalizeState(incoming);
    applyAppearance();
    save();
    showToast('Данные импортированы.');
    go('more');
  }

  /* ============ запуск ============ */
  function bootLegacy() {
    Q = window.Q ? ensureContentIds(window.Q) : null;
    S = readLegacyState() || blankState();
    DB = null;
    finishBoot();
  }

  function finishBoot() {
    applyAppearance();
    if (!S.attempts.length && !Object.keys(S.days).length) renderIntro();
    else go('today');
  }

  function bootWithDb() {
    RazminkaDB.init().then(function (adapter) {
      if (!adapter) { bootLegacy(); return; }
      DB = adapter;
      return Promise.all([DB.loadContent(), DB.loadState()]).then(function (vals) {
        Q = ensureContentIds(vals[0]);
        if (!Q || !Q.chgk || !Q.chgk.length) throw new Error('Пустой контент в SQLite');
        S = vals[1];
        const legacy = readLegacyState();
        const hasDbData = RazminkaDB.hasUserData(S);
        if (!hasDbData && legacy) {
          if (!localStorage.getItem(LEGACY_IMPORTED)) {
            S = legacy;
            DB.saveState(S).then(() => {
              try { localStorage.setItem(LEGACY_IMPORTED, '1'); } catch (e) {}
            }).catch(e => console.warn('Ошибка миграции из localStorage:', e));
          }
        } else {
          try { localStorage.setItem(LEGACY_IMPORTED, '1'); } catch (e) {}
        }
        finishBoot();
      });
    }).catch(function (e) {
      console.warn('SQLite недоступна, fallback localStorage:', e && e.message ? e.message : e);
      bootLegacy();
    });
  }

  function boot() {
    if (window.RazminkaDB && window.initSqlJs && window.indexedDB) bootWithDb();
    else bootLegacy();
  }

  // Небольшой публичный интерфейс для ручных и автоматических проверок.
  // Пользовательские данные остаются локальными; API ничего не отправляет.
  window.RazminkaApp = {
    version: APP_VERSION,
    games: function () { return Object.keys(GAMES); },
    categories: function () { return Object.keys(CATEGORY_NAMES); },
    mode: function () { return DB ? 'sqlite' : 'localstorage'; },
    state: function () { return S; },
    startGame: function (id, cb) {
      if (!GAMES[id]) return false;
      GAMES[id].start(typeof cb === 'function' ? cb : function () {});
      return true;
    }
  };

  try { screenEl = $('#screen'); } catch (e) {}
  $$('#tabbar button').forEach(b => { b.onclick = () => go(b.dataset.tab); });
  boot();
})();
