/* Локальная SQLite для «Разминки» v0.2.
   sql.js (WASM) + IndexedDB. Никакой сети после загрузки приложения.
   Если sql.js/IndexedDB недоступны, приложение может работать на localStorage
   в режиме временного fallback. */
(function (global) {
  'use strict';

  const IDB_NAME = 'razminka-v2';
  const IDB_STORE = 'kv';
  const DB_KEY = 'sqlite';
  const APP_VERSION = '0.2';
  const USER = 'local';
  const LEGACY_KEY = 'razminka.v1';

  let SQL = null;
  let db = null;
  let queue = Promise.resolve();

  function openIdb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) return reject(new Error('IndexedDB недоступен'));
      const req = global.indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const idb = req.result;
        if (!idb.objectStoreNames.contains(IDB_STORE)) idb.createObjectStore(IDB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB: ошибка открытия'));
    });
  }

  function idbGet(key) {
    return openIdb().then(idb => new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error || new Error('IndexedDB: ошибка чтения'));
    }));
  }

  function idbPut(key, value) {
    return openIdb().then(idb => new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB: ошибка записи'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB: запись отменена'));
    }));
  }

  function rows(sql, params) {
    const stmt = db.prepare(sql);
    try {
      stmt.bind(params || []);
      const out = [];
      while (stmt.step()) out.push(stmt.getAsObject());
      return out;
    } finally {
      stmt.free();
    }
  }

  function one(sql, params) {
    return rows(sql, params)[0] || null;
  }

  function run(sql, params) {
    db.run(sql, params || []);
  }

  function json(v) {
    return v == null ? null : JSON.stringify(v);
  }

  function parse(v) {
    if (!v) return null;
    try { return JSON.parse(v); } catch (e) { return null; }
  }

  async function persist() {
    if (!db) return;
    const bytes = db.export();
    await idbPut(DB_KEY, bytes);
  }

  function enqueue(fn) {
    queue = queue.then(fn, fn);
    return queue;
  }

  function schemaVersion() {
    try {
      const r = one('SELECT max(version) AS v FROM schema_migrations');
      return r ? Number(r.v) : 0;
    } catch (e) { return 0; }
  }

  async function migrateDeviceSchemaIfNeeded() {
    // v0.1 SQLite не использовала приложение; тем не менее, если пользователь
    // когда-либо открывал старую базу, доводим её до v2 без потери данных.
    if (schemaVersion() >= 2) return;
    // Не пытаемся угадать старую схему в runtime: безопаснее остановиться и
    // сообщить об ошибке, чем молча потерять данные.
    const hasTables = one("SELECT name FROM sqlite_master WHERE type='table' AND name='games'");
    if (hasTables) throw new Error('Найдена база схемы v1. Нужна миграция 002_v0.2.sql.');
  }

  async function loadContentFromDb() {
    const out = { chgk: [], own: { themes: [] }, assoc: [], odd: [], words: [], wordItems: [] };
    const list = rows(
      "SELECT id, game_id, content_type, category, prompt, options_json, correct_index, answer_json, explanation, metadata_json " +
      "FROM content_items WHERE status='active' ORDER BY content_type, id"
    );
    const themeMap = {};
    list.forEach(r => {
      const meta = parse(r.metadata_json) || {};
      if (r.content_type === 'chgk') {
        out.chgk.push({ id: r.id, q: r.prompt, o: parse(r.options_json) || [], c: r.correct_index, cat: r.category || '' });
      } else if (r.content_type === 'own') {
        const name = meta.theme || r.category || 'Темы';
        if (!themeMap[name]) { themeMap[name] = { name: name, items: [] }; out.own.themes.push(themeMap[name]); }
        themeMap[name].items.push({
          id: r.id, v: meta.cost, q: r.prompt, o: parse(r.options_json) || [], c: r.correct_index
        });
      } else if (r.content_type === 'assoc') {
        out.assoc.push({ id: r.id, word: r.prompt, right: parse(r.answer_json) || [], wrong: meta.wrong || [] });
      } else if (r.content_type === 'odd') {
        out.odd.push({ id: r.id, items: parse(r.options_json) || [], c: r.correct_index, why: r.explanation || '' });
      } else if (r.content_type === 'word') {
        out.words.push(r.prompt);
        out.wordItems.push({ id: r.id, word: r.prompt });
      }
    });
    return out;
  }

  async function loadStateFromDb() {
    const st = one('SELECT * FROM user_settings WHERE user_id=?', [USER]) || {};
    const meta = {};
    rows('SELECT key, value FROM app_meta').forEach(r => { meta[r.key] = r.value; });
    const S = {
      v: 2,
      created: Date.parse(meta.created_at || '') || Date.now(),
      days: {},
      attempts: [],
      settings: {
        mix: [5, 10, 15].includes(Number(st.mix_minutes)) ? Number(st.mix_minutes) : 10,
        theme: st.theme === 'contrast' ? 'contrast' : 'warm',
        fontScale: [100, 115, 130, 150].includes(Number(st.font_scale)) ? Number(st.font_scale) : 100
      },
      seen: {}
    };

    rows('SELECT * FROM days WHERE user_id=? ORDER BY day', [USER]).forEach(r => {
      S.days[r.day] = {
        mood: r.mood == null ? null : Number(r.mood),
        sleep: r.sleep_hours == null ? null : Number(r.sleep_hours),
        energy: r.energy == null ? null : Number(r.energy),
        done: [],
        mix: null,
        completed: !!r.completed
      };
    });

    rows('SELECT * FROM sessions WHERE user_id=? ORDER BY created_at, id', [USER]).forEach(r => {
      const day = S.days[r.day] || (S.days[r.day] = { mood: null, sleep: null, energy: null, done: [], mix: null });
      const mix = parse(r.mix_json);
      if (!Array.isArray(mix)) return;
      day.mix = mix;
      day.minutes = Number(r.planned_minutes) || 10;
      day.reason = r.reason || '';
      day.sessionStatus = r.status;
      day.sessionStartedAt = r.started_at || null;
      day.sessionFinishedAt = r.finished_at || null;
    });

    const attRows = rows('SELECT * FROM attempts WHERE user_id=? ORDER BY finished_at, created_at', [USER]);
    const itemsByAttempt = {};
    rows('SELECT * FROM item_responses WHERE user_id=? ORDER BY id', [USER]).forEach(r => {
      (itemsByAttempt[r.attempt_id] || (itemsByAttempt[r.attempt_id] = [])).push({
        contentItemId: r.content_item_id,
        selected: parse(r.selected_json),
        correct: r.correct == null ? null : !!r.correct,
        confidence: r.confidence == null ? null : Number(r.confidence),
        rt: r.rt_ms == null ? null : Number(r.rt_ms)
      });
    });

    attRows.forEach(r => {
      const metrics = parse(r.metrics_json) || {};
      const a = {
        id: r.id,
        ts: Date.parse(r.finished_at || r.created_at) || Date.now(),
        game: r.game_id,
        category: r.category_id,
        score: r.score_raw,
        acc: r.accuracy == null ? null : Number(r.accuracy),
        medianRtMs: r.median_rt_ms == null ? null : Number(r.median_rt_ms),
        metrics: metrics,
        sec: r.duration_ms == null ? 0 : Math.round(Number(r.duration_ms) / 1000),
        sessionId: r.session_id,
        contentItemId: r.content_item_id || null
      };
      if (itemsByAttempt[r.id]) a.items = itemsByAttempt[r.id];
      S.attempts.push(a);
    });

    rows(
      'SELECT s.content_item_id, c.content_type FROM seen_items s ' +
      'JOIN content_items c ON c.id=s.content_item_id WHERE s.user_id=?', [USER]
    ).forEach(r => {
      const key = r.content_type;
      if (!S.seen[key]) S.seen[key] = [];
      if (S.seen[key].indexOf(r.content_item_id) < 0) S.seen[key].push(r.content_item_id);
    });

    return S;
  }

  function currentAttemptIds(S) {
    return new Set((S.attempts || []).map(a => a.id));
  }

  async function saveStateToDb(S) {
    run('BEGIN IMMEDIATE');
    try {
      run('DELETE FROM item_responses WHERE user_id=?', [USER]);
      run('DELETE FROM seen_items WHERE user_id=?', [USER]);
      run('DELETE FROM attempts WHERE user_id=?', [USER]);
      run('DELETE FROM sessions WHERE user_id=?', [USER]);
      run('DELETE FROM days WHERE user_id=?', [USER]);

      run(
        'INSERT INTO user_settings (user_id, mix_minutes, theme, font_scale, updated_at) ' +
        "VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) " +
        'ON CONFLICT(user_id) DO UPDATE SET mix_minutes=excluded.mix_minutes, theme=excluded.theme, ' +
        'font_scale=excluded.font_scale, updated_at=strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')',
        [USER, S.settings.mix, S.settings.theme, S.settings.fontScale]
      );

      const seenIds = new Set();
      Object.keys(S.seen || {}).forEach(key => {
        (Array.isArray(S.seen[key]) ? S.seen[key] : []).forEach(id => seenIds.add(id));
      });

      const days = S.days || {};
      Object.keys(days).forEach(day => {
        const d = days[day] || {};
        const mix = Array.isArray(d.mix) ? d.mix : [];
        const completed = !!(d.completed || (mix.length && (d.done || []).length >= mix.length));
        run(
          'INSERT INTO days (user_id, day, mood, sleep_hours, energy, completed) VALUES (?,?,?,?,?,?)',
          [USER, day, d.mood == null ? null : d.mood, d.sleep == null ? null : d.sleep, d.energy == null ? null : d.energy, completed ? 1 : 0]
        );
        if (mix.length) {
          const status = d.sessionStatus || (completed ? 'completed' : ((d.done || []).length ? 'in_progress' : 'planned'));
          const sid = 'sess-' + day;
          const started = d.sessionStartedAt || null;
          const finished = d.sessionFinishedAt || null;
          run(
            'INSERT INTO sessions (id, user_id, day, planned_minutes, mix_json, reason, status, started_at, finished_at) ' +
            'VALUES (?,?,?,?,?,?,?,?,?)',
            [sid, USER, day, d.minutes || S.settings.mix, json(mix), d.reason || '', status, started, finished]
          );
        }
      });

      const attemptIds = currentAttemptIds(S);
      (S.attempts || []).forEach(a => {
        const attemptId = a.id || ('legacy-' + a.ts + '-' + a.game);
        const day = a.day || new Date(a.ts).toISOString().slice(0, 10);
        const sessionId = days[day] && Array.isArray(days[day].mix) && days[day].mix.length ? ('sess-' + day) : null;
        const finished = new Date(a.ts).toISOString();
        run(
          'INSERT INTO attempts (id, user_id, session_id, game_id, category_id, content_item_id, domain, ' +
          'started_at, finished_at, duration_ms, score_raw, accuracy, median_rt_ms, metrics_json) ' +
          'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [
            attemptId, USER, sessionId, a.game, a.category || null, a.contentItemId || null,
            a.category || null, finished, finished, (a.sec || 0) * 1000,
            a.score == null ? null : String(a.score),
            (a.acc == null ? null : a.acc),
            a.medianRtMs == null ? null : a.medianRtMs,
            json(a.metrics || {})
          ]
        );
        if (Array.isArray(a.items)) {
          a.items.forEach(it => {
            run(
              'INSERT INTO item_responses (user_id, attempt_id, content_item_id, selected_json, correct, confidence, rt_ms) ' +
              'VALUES (?,?,?,?,?,?,?)',
              [
                USER, attemptId, it.contentItemId || null, json(it.selected),
                it.correct == null ? null : (it.correct ? 1 : 0),
                it.confidence == null ? null : it.confidence,
                it.rt == null ? null : it.rt
              ]
            );
          });
        }
      });

      seenIds.forEach(id => {
        if (!id) return;
        run('INSERT OR IGNORE INTO seen_items (user_id, content_item_id) VALUES (?,?)', [USER, id]);
      });

      run(
        'INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
        ['created_at', new Date(S.created || Date.now()).toISOString()]
      );
      run(
        'INSERT INTO user_state (user_id, state_json, version, updated_at) VALUES (?,?,2,strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')) ' +
        'ON CONFLICT(user_id) DO UPDATE SET state_json=excluded.state_json, version=2, updated_at=excluded.updated_at',
        [USER, JSON.stringify(S)]
      );

      run('COMMIT');
    } catch (e) {
      try { run('ROLLBACK'); } catch (_) {}
      throw e;
    }
  }

  function hasUserData(S) {
    return !!(S && ((S.attempts && S.attempts.length) || Object.keys(S.days || {}).some(d => {
      const x = S.days[d];
      return x && ((x.done && x.done.length) || x.mix);
    })));
  }

  const adapter = {
    mode: 'sqlite',
    appVersion: APP_VERSION,
    async loadContent() { return loadContentFromDb(); },
    async loadState() { return loadStateFromDb(); },
    async saveState(S) {
      return enqueue(async () => { await saveStateToDb(S); await persist(); });
    },
    async persist() { return enqueue(persist); },
    async reset() {
      return enqueue(async () => {
        run('BEGIN IMMEDIATE');
        try {
          run('DELETE FROM item_responses WHERE user_id=?', [USER]);
          run('DELETE FROM seen_items WHERE user_id=?', [USER]);
          run('DELETE FROM attempts WHERE user_id=?', [USER]);
          run('DELETE FROM sessions WHERE user_id=?', [USER]);
          run('DELETE FROM days WHERE user_id=?', [USER]);
          run('UPDATE user_settings SET mix_minutes=10, theme=\'warm\', font_scale=100 WHERE user_id=?', [USER]);
          run('DELETE FROM user_state WHERE user_id=?', [USER]);
          run('COMMIT');
        } catch (e) {
          try { run('ROLLBACK'); } catch (_) {}
          throw e;
        }
        await persist();
      });
    },
    async exportSnapshot() {
      return JSON.parse(JSON.stringify(await loadStateFromDb()));
    },
    async contentMeta() {
      const meta = {};
      rows('SELECT key, value FROM app_meta').forEach(r => { meta[r.key] = r.value; });
      return meta;
    }
  };

  async function init() {
    if (!global.initSqlJs || !global.indexedDB) return null;
    try {
      SQL = global.initSqlJs;
      const SQLLib = await SQL({ locateFile: function (file) { return 'vendor/' + file; } });
      let bytes = await idbGet(DB_KEY);
      if (!bytes) {
        const res = await fetch('data/initial.db', { cache: 'no-store' });
        if (!res.ok) throw new Error('Не удалось загрузить начальную базу');
        bytes = new Uint8Array(await res.arrayBuffer());
      }
      db = new SQLLib.Database(bytes);
      run('PRAGMA foreign_keys = ON');
      await migrateDeviceSchemaIfNeeded();
      await persist();
      return adapter;
    } catch (e) {
      console.warn('SQLite-режим недоступен, используется временный localStorage:', e && e.message ? e.message : e);
      db = null;
      return null;
    }
  }

  global.RazminkaDB = {
    init: init,
    APP_VERSION: APP_VERSION,
    USER: USER,
    LEGACY_KEY: LEGACY_KEY,
    hasUserData: hasUserData
  };
})(typeof window !== 'undefined' ? window : globalThis);
