/* Дымовой тест: минимальный DOM-стаб, три сценария.
   Запуск: node test/smoke.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const dataSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'data.questions.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'app.js'), 'utf8');

function makeEl(props) {
  const store = Object.assign({ dataset: {}, style: {} }, props || {});
  const el = new Proxy(function () {}, {
    get(t, p) {
      if (p === 'classList') {
        return store.classList || (store.classList = {
          add() {}, remove() {}, toggle() {}, contains() { return false; }
        });
      }
      if (p in store) return store[p];
      return el;
    },
    set(t, p, v) { store[p] = v; return true; },
    apply() { return el; }
  });
  return el;
}

function run(name, seed, after) {
  const tabs = [
    makeEl({ dataset: { tab: 'today' } }),
    makeEl({ dataset: { tab: 'progress' } }),
    makeEl({ dataset: { tab: 'more' } })
  ];
  const screen = makeEl({ innerHTML: '' });
  const store = {};
  if (seed) store['razminka.v1'] = JSON.stringify(seed);

  const doc = {
    querySelector: () => screen,
    querySelectorAll: sel => (sel === '#tabbar button' ? tabs : []),
    createElement: () => makeEl(),
    body: { classList: { add() {}, remove() {}, toggle() {} } }
  };
  const sandbox = {
    document: doc,
    localStorage: {
      getItem: k => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: k => { delete store[k]; }
    },
    performance: { now: () => Date.now() },
    console,
    setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    confirm: () => false,
    alert: () => {},
    Math, Date, JSON, Object, Array, String, Number, Boolean
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.scrollTo = () => {};
  vm.createContext(sandbox);

  try {
    vm.runInContext(dataSrc, sandbox, { filename: 'data.questions.js' });
    vm.runInContext(appSrc, sandbox, { filename: 'app.js' });
    if (after) after(tabs, screen);
    const out = String(screen.innerHTML);
    console.log('✔', name, '| экран:', out.length, 'симв., начало:', out.replace(/<[^>]+>/g, ' ').trim().slice(0, 48));
    return true;
  } catch (e) {
    console.error('✘', name, '|', e.message);
    console.error((e.stack || '').split('\n').slice(0, 3).join('\n'));
    return false;
  }
}

const localDay = (date) => {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + day;
};
const d = localDay(new Date());
const yesterday = localDay(new Date(Date.now() - 86400000));

let ok = true;
ok = run('первый запуск → интро', null) && ok;

ok = run('есть история → «Сегодня»', {
  v: 1, created: Date.now(),
  days: {
    [yesterday]: { mood: 2, done: ['memory', 'chgk'], mix: ['memory', 'chgk', 'odd'] },
    [d]: { mood: 3, done: ['memory'], mix: ['memory', 'chgk', 'own', 'odd'] }
  },
  attempts: [
    { ts: Date.now() - 86400000, game: 'memory', domain: 'memory', score: '8/12', acc: 0.66, m: {}, sec: 25 },
    { ts: Date.now() - 86400000, game: 'chgk', domain: 'reasoning', score: '3/5', acc: 0.6, m: {}, sec: 0 },
    { ts: Date.now(), game: 'memory', domain: 'memory', score: '10/12', acc: 0.83, m: {}, sec: 22 }
  ],
  settings: { mix: 10 }, seen: {}
}) && ok;

ok = run('переключение на «Прогресс» и «Ещё»', {
  v: 1, created: Date.now(),
  days: { [d]: { mood: 3, done: ['memory'], mix: ['memory', 'chgk'] } },
  attempts: [
    { ts: Date.now(), game: 'memory', domain: 'memory', score: '9/12', acc: 0.75, m: {}, sec: 20 },
    { ts: Date.now(), game: 'reaction', domain: 'speed', score: 320, acc: 0.88, m: {}, sec: 0 }
  ],
  settings: { mix: 10 }, seen: {}
}, (tabs) => {
  tabs[1].onclick();
  tabs[2].onclick();
  tabs[0].onclick();
}) && ok;

process.exit(ok ? 0 : 1);
