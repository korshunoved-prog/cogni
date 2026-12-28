/* Проверка встроенной SQLite-базы v0.2 без браузера.
   Запуск: node test/db-sqlite.js */
const fs = require('fs');
const path = require('path');
const initSqlJs = require('../app/vendor/sql-wasm.js');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

(async () => {
  const SQL = await initSqlJs({
    locateFile: file => path.join(__dirname, '..', 'app', 'vendor', file)
  });
  const db = new SQL.Database(fs.readFileSync(path.join(__dirname, '..', 'app', 'data', 'initial.db')));
  const one = sql => {
    const stmt = db.prepare(sql);
    stmt.step();
    const row = stmt.getAsObject();
    stmt.free();
    return row;
  };
  const all = sql => {
    const stmt = db.prepare(sql);
    const out = [];
    while (stmt.step()) out.push(stmt.getAsObject());
    stmt.free();
    return out;
  };

  assert(one('SELECT count(*) AS n FROM categories').n === 8, 'должно быть 8 категорий');
  assert(one('SELECT count(*) AS n FROM games').n === 11, 'должно быть 11 игр');
  assert(one('SELECT count(*) AS n FROM content_items').n === 210, 'должно быть 210 единиц контента');
  assert(one('SELECT max(version) AS v FROM schema_migrations').v === 2, 'схема должна быть v2');
  assert(one('PRAGMA integrity_check').integrity_check === 'ok', 'integrity_check должен быть ok');

  const games = all('SELECT id, category_id FROM games ORDER BY sort_order').map(r => r.id);
  const expected = ['memory', 'memori', 'reaction', 'snake', 'odd', 'assoc', 'rotation', 'confidence', 'shopping', 'chgk', 'own'];
  assert(JSON.stringify(games) === JSON.stringify(expected), 'состав/порядок 11 игр не совпадает с ТЗ');
  assert(one("SELECT category_id FROM games WHERE id='snake'").category_id === 'attention', 'Змейка должна быть в «Внимании и скорости»');
  assert(one("SELECT category_id FROM games WHERE id='rotation'").category_id === 'spatial', 'Вращение должно быть в «Пространстве»');

  const contentTypes = all('SELECT content_type, count(*) AS n FROM content_items GROUP BY content_type')
    .reduce((acc, r) => { acc[r.content_type] = r.n; return acc; }, {});
  assert(contentTypes.chgk === 62 && contentTypes.own === 40 && contentTypes.assoc === 24 && contentTypes.odd === 24 && contentTypes.word === 60,
    'состав контента не совпадает с v0.1/v0.2');

  // Клинические таблицы в v0.2 должны быть пустыми.
  assert(one('SELECT count(*) AS n FROM clinical_assessments').n === 0, 'clinical_assessments должна быть пустой');
  assert(one('SELECT count(*) AS n FROM caregiver_links').n === 0, 'caregiver_links должна быть пустой');
  assert(one('SELECT count(*) AS n FROM reports').n === 0, 'reports должна быть пустой');

  console.log('✔ SQLite: 8 категорий, 11 игр, 210 единиц контента, схема v2, integrity ok');
  db.close();
})().catch(e => {
  console.error('✘ SQLite:', e.message);
  process.exit(1);
});
