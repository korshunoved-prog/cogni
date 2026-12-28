-- Разминка / Когнитивный дневник — локальная схема SQLite.
-- Версия схемы: 2 (v0.2 «Честный ритуал»).
-- Все временные метки — ISO-8601 UTC (текст).
-- Основной слой хранения v0.2 — локальная SQLite; сервера и синхронизации нет.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  applied_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS app_meta (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);

-- 8 категорий каталога. Это категории контента, а не клинические домены.
CREATE TABLE IF NOT EXISTS categories (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  sort_order  INTEGER NOT NULL DEFAULT 0
);

-- Справочник 11 игр v0.2. Внутренние ID chgk/own сохранены для совместимости.
CREATE TABLE IF NOT EXISTS games (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  description  TEXT,
  category_id  TEXT NOT NULL REFERENCES categories(id),
  domain       TEXT, -- устаревшее поле v0.1; в v0.2 не использовать как «домен»
  tier         TEXT NOT NULL CHECK (tier IN ('★', '○', '◇')),
  icon         TEXT,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_games_category ON games(category_id, active);

-- Контент. options_json/answer_json/metadata_json — JSON-текст.
CREATE TABLE IF NOT EXISTS content_items (
  id             TEXT PRIMARY KEY,
  game_id        TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  content_type   TEXT NOT NULL CHECK (content_type IN
                   ('chgk', 'own', 'assoc', 'odd', 'word',
                    'memori', 'rotation', 'shopping', 'confidence')),
  category       TEXT,
  prompt         TEXT NOT NULL,
  options_json   TEXT,
  correct_index  INTEGER,
  answer_json    TEXT,
  explanation    TEXT,
  metadata_json  TEXT,
  source         TEXT,
  license        TEXT,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'review', 'retired')),
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_content_game_status ON content_items(game_id, status);
CREATE INDEX IF NOT EXISTS idx_content_type ON content_items(content_type);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  display_name  TEXT,
  birth_year    INTEGER,
  locale        TEXT NOT NULL DEFAULT 'ru-RU',
  timezone      TEXT NOT NULL DEFAULT 'Asia/Novosibirsk',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id        TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mix_minutes    INTEGER NOT NULL DEFAULT 10 CHECK (mix_minutes IN (5, 10, 15)),
  theme          TEXT NOT NULL DEFAULT 'warm' CHECK (theme IN ('warm', 'contrast')),
  font_scale     INTEGER NOT NULL DEFAULT 100 CHECK (font_scale IN (100, 115, 130, 150)),
  reminder_time  TEXT,
  goals_json     TEXT,
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Снимок для переноса/бэкапа. Не второй источник истины в runtime.
CREATE TABLE IF NOT EXISTS user_state (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  state_json  TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 2,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS days (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day         TEXT NOT NULL, -- YYYY-MM-DD в локальной зоне пользователя
  mood        INTEGER,
  sleep_hours REAL,
  energy      INTEGER,
  completed   INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, day)
);

CREATE TABLE IF NOT EXISTS sessions (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day              TEXT NOT NULL,
  planned_minutes  INTEGER NOT NULL CHECK (planned_minutes IN (5, 10, 15)),
  mix_json         TEXT NOT NULL, -- массив game_id
  reason           TEXT,
  status           TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'completed', 'abandoned')),
  started_at       TEXT,
  finished_at      TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_day ON sessions(user_id, day);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);

CREATE TABLE IF NOT EXISTS attempts (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id       TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  game_id          TEXT NOT NULL REFERENCES games(id),
  category_id      TEXT REFERENCES categories(id),
  content_item_id  TEXT REFERENCES content_items(id) ON DELETE SET NULL,
  domain           TEXT, -- устаревшее поле v0.1
  started_at       TEXT,
  finished_at      TEXT,
  duration_ms      INTEGER,
  score_raw        TEXT,
  accuracy         REAL CHECK (accuracy IS NULL OR (accuracy >= 0 AND accuracy <= 1)),
  median_rt_ms     INTEGER,
  metrics_json     TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_attempts_user_time ON attempts(user_id, finished_at);
CREATE INDEX IF NOT EXISTS idx_attempts_game_time ON attempts(game_id, finished_at);
CREATE INDEX IF NOT EXISTS idx_attempts_session ON attempts(session_id);

-- Поответные данные для «Ставки на уверенность» и будущих задач.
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

-- Какие единицы контента уже показывались пользователю (стабильные ID).
CREATE TABLE IF NOT EXISTS seen_items (
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content_item_id  TEXT NOT NULL REFERENCES content_items(id) ON DELETE CASCADE,
  seen_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, content_item_id)
);

CREATE TABLE IF NOT EXISTS daily_progress (
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day                 TEXT NOT NULL,
  sessions_count      INTEGER NOT NULL DEFAULT 0,
  attempts_count      INTEGER NOT NULL DEFAULT 0,
  active_minutes      INTEGER NOT NULL DEFAULT 0,
  accuracy_json       TEXT,
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, day)
);

-- Подписки, платежи, B2B/B2G, согласия и клинический контур — будущие слои.
-- В v0.2 таблицы пусты и не используются.
CREATE TABLE IF NOT EXISTS subscriptions (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan                TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trial', 'active', 'canceled', 'expired')),
  provider            TEXT,
  external_id         TEXT,
  started_at          TEXT,
  current_period_end  TEXT,
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions(user_id, status);

CREATE TABLE IF NOT EXISTS organizations (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  type        TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS org_members (
  org_id      TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin', 'clinician')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE IF NOT EXISTS consents (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  granted     INTEGER NOT NULL CHECK (granted IN (0, 1)),
  granted_at  TEXT,
  revoked_at  TEXT,
  meta_json   TEXT
);
CREATE INDEX IF NOT EXISTS idx_consents_user_kind ON consents(user_id, kind);

CREATE TABLE IF NOT EXISTS caregiver_links (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  caregiver_user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permissions_json    TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, caregiver_user_id)
);

CREATE TABLE IF NOT EXISTS clinical_assessments (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instrument      TEXT NOT NULL,
  score_json      TEXT,
  administered_by TEXT,
  assessed_at     TEXT NOT NULL,
  source          TEXT,
  notes           TEXT,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_clinical_user_time ON clinical_assessments(user_id, assessed_at);

CREATE TABLE IF NOT EXISTS reports (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_type  TEXT NOT NULL,
  period_start TEXT,
  period_end   TEXT,
  payload_json TEXT,
  generated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      TEXT REFERENCES users(id) ON DELETE SET NULL,
  event_name   TEXT NOT NULL,
  payload_json TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_events_name_time ON events(event_name, created_at);
