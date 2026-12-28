-- Миграция v1 → v2 для уже существующей локальной базы.
-- Применимо к SQLite, созданной schema.sql версии 1.
-- Новые таблицы и столбцы; существующие пользовательские данные не удаляются.

CREATE TABLE IF NOT EXISTS categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS app_meta (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

ALTER TABLE games ADD COLUMN category_id TEXT REFERENCES categories(id);
ALTER TABLE user_settings ADD COLUMN theme TEXT NOT NULL DEFAULT 'warm';
ALTER TABLE user_settings ADD COLUMN font_scale INTEGER NOT NULL DEFAULT 100;
ALTER TABLE attempts ADD COLUMN category_id TEXT REFERENCES categories(id);

CREATE TABLE IF NOT EXISTS item_responses (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempt_id       TEXT NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
  content_item_id  TEXT REFERENCES content_items(id) ON DELETE SET NULL,
  selected_json    TEXT,
  correct          INTEGER CHECK (correct IS NULL OR correct IN (0, 1)),
  confidence       INTEGER CHECK (confidence IS NULL OR confidence IN (0, 1, 2)),
  rt_ms            INTEGER,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_item_responses_attempt ON item_responses(attempt_id);

CREATE TABLE IF NOT EXISTS seen_items (
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_item_id  TEXT NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  seen_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, content_item_id)
);

UPDATE user_settings SET mix_minutes = 10 WHERE mix_minutes NOT IN (5, 10, 15);
INSERT OR IGNORE INTO schema_migrations (version, name)
VALUES (2, 'v0.2: categories, 11 games, SQLite settings, seen_items, item_responses');
INSERT OR REPLACE INTO app_meta (key, value) VALUES ('schema_version', '2');
INSERT OR REPLACE INTO app_meta (key, value) VALUES ('app_version', '0.2');

INSERT OR REPLACE INTO categories (id, name, description, sort_order) VALUES
  ('memory', 'Память', 'Запоминание и узнавание слов, картинок, последовательностей.', 1),
  ('attention', 'Внимание и скорость', 'Скорость реакции, слежение, переключение внимания.', 2),
  ('executive', 'Исполнительные функции и логика', 'Планирование, выбор, правило и переключение.', 3),
  ('language', 'Язык и речь', 'Ассоциации, слова, понимание и называние.', 4),
  ('spatial', 'Пространство и моторика', 'Мысленное вращение фигур и зрительно-пространственные задачи.', 5),
  ('metacognition', 'Метакогниция', 'Уверенность в ответе и наблюдение за собственным выбором.', 6),
  ('daily', 'Повседневные задачи', 'Бытовые сценарии: покупки, бюджет, планирование.', 7),
  ('knowledge', 'Знания и досуг', 'Викторина и выбор тем.', 8);

INSERT INTO games
  (id, title, description, category_id, domain, tier, icon, sort_order, active)
VALUES
  ('memory', 'Память', 'Запомнить двенадцать слов и узнать их среди других.', 'memory', 'memory', '★', '▤', 1, 1),
  ('memori', 'Memori', 'Найти восемь пар среди шестнадцати карточек.', 'memory', 'memory', '○', '◫', 2, 1),
  ('reaction', 'Реакция', 'Нажать, как только круг станет зелёным. Простая реакция.', 'attention', 'attention', '★', '⚡', 3, 1),
  ('snake', 'Змейка', 'Две минуты аркады: обычное, затем реверсивное управление.', 'attention', 'attention', '◇', '〜', 4, 1),
  ('odd', 'Лишнее', 'Что не подходит.', 'executive', 'executive', '★', '⊘', 5, 1),
  ('assoc', 'Ассоциации', 'Найди слова, связанные с заданным.', 'language', 'language', '○', '≈', 6, 1),
  ('rotation', 'Мысленное вращение', 'Найти поворот фигуры среди четырёх вариантов.', 'spatial', 'spatial', '★', '◆', 7, 1),
  ('confidence', 'Ставка на уверенность', 'Ответить и оценить уверенность до показа правильного ответа.', 'metacognition', 'metacognition', '★', '◉', 8, 1),
  ('shopping', 'Покупки с бюджетом', 'Составить корзину и уложиться в бюджет.', 'daily', 'daily', '○', '▣', 9, 1),
  ('chgk', 'Викторина', 'Короткий вопрос с четырьмя вариантами.', 'knowledge', 'knowledge', '○', '?', 10, 1),
  ('own', 'Темы', 'Выбери тему и стоимость вопроса.', 'knowledge', 'knowledge', '○', '▦', 11, 1)
ON CONFLICT(id) DO UPDATE SET
  title=excluded.title,
  description=excluded.description,
  category_id=excluded.category_id,
  domain=excluded.domain,
  tier=excluded.tier,
  icon=excluded.icon,
  sort_order=excluded.sort_order,
  active=1,
  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now');

UPDATE attempts SET category_id = CASE game_id
  WHEN 'memory' THEN 'memory'
  WHEN 'memori' THEN 'memory'
  WHEN 'reaction' THEN 'attention'
  WHEN 'snake' THEN 'attention'
  WHEN 'odd' THEN 'executive'
  WHEN 'assoc' THEN 'language'
  WHEN 'rotation' THEN 'spatial'
  WHEN 'confidence' THEN 'metacognition'
  WHEN 'shopping' THEN 'daily'
  WHEN 'chgk' THEN 'knowledge'
  WHEN 'own' THEN 'knowledge'
  ELSE category_id
END;
