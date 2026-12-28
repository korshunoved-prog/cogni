/* Генерирует app/js/data.questions.js из database/content.json.
   Запуск: node scripts/build-content.js
   Один источник контента — content.json; JS-файл является сборкой для статического приложения. */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'database', 'content.json');
const out = path.join(root, 'app', 'js', 'data.questions.js');

const content = JSON.parse(fs.readFileSync(src, 'utf8'));
const header =
  '/* Сгенерировано из database/content.json. Не редактировать вручную.\n' +
  '   Запуск: node scripts/build-content.js */\n';

fs.writeFileSync(
  out,
  header + 'window.Q = ' + JSON.stringify(content, null, 2) + ';\n',
  'utf8'
);
console.log('content.js обновлён:', content.chgk.length, 'вопросов,',
  content.own.themes.length, 'тематических блоков,',
  content.assoc.length, 'ассоциаций,',
  content.odd.length, '«лишних»,',
  content.words.length, 'слов');
