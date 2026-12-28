/* Проверка, что data.questions.js — сборка из database/content.json. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const json = JSON.parse(fs.readFileSync(path.join(root, 'database', 'content.json'), 'utf8'));
const src = fs.readFileSync(path.join(root, 'app', 'js', 'data.questions.js'), 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(src, sandbox);
const generated = sandbox.window.Q;

if (JSON.stringify(json) !== JSON.stringify(generated)) {
  console.error('✘ data.questions.js не совпадает с database/content.json. Запустите node scripts/build-content.js');
  process.exit(1);
}
console.log('✔ контент синхронизирован: database/content.json → app/js/data.questions.js');
