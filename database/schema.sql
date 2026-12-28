-- Разминка / Когнитивный дневник — локальная схема SQLite.
-- Версия схемы: 1.
-- Все временные метки — ISO-8601 UTC (текст).
-- Приложение v0.1 пока хранит состояние в localStorage; эта БД — фундамент
-- для аккаунтов, синхронизации, платежей и будущего клинического контура.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version     INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  applied_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Справочник игр. ID совпадают с ключами GAMES в app/js/app.js.
CREATE TABLE IF NOT EXISTS games (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  description  TEXT,
  domain       TEXT NOT NULL,
  tier         TEXT NOT NULL CHECK (tier IN ('★', '○', '◇')),
  icon         TEXT,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Контент: вопросы ЧГК-подобные, «Своя игра»-подобные, ассоциации, «лишнее», слова.
-- options_json/answer_json/metadata_json — JSON-текст; при необходимости можно
-- перейти на jsonb в PostgreSQL без изменения логики.
CREATE TABLE IF NOT EXISTS content_items (
  id             TEXT PRIMARY KEY,
  game_id        TEXT NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  content_type   TEXT NOT NULL CHECK (content_type IN ('chgk', 'own', 'assoc', 'odd', 'word')),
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

-- Пользователи. Для локального прототипа достаточно одного пользователя 'local';
-- для продакшена здесь появятся внешние идентификаторы/способы входа.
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
  mix_minutes    INTEGER NOT NULL DEFAULT 10 CHECK (mix_minutes IN (5, 10, 15, 20)),
  reminder_time  TEXT,
  goals_json     TEXT,
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- Снимок состояния, совместимого с текущим localStorage-форматом:
-- {v, created, days, attempts, settings, seen}. Удобно для переноса без потерь.
CREATE TABLE IF NOT EXISTS user_state (
  user_id     TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  state_json  TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- День: чек-ин и факт завершения сессии.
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

-- Сессия — собранный микс на день.
CREATE TABLE IF NOT EXISTS sessions (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day              TEXT NOT NULL,
  planned_minutes  INTEGER NOT NULL,
  mix_json         TEXT NOT NULL, -- массив game_id
  reason           TEXT,
  status           TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'completed', 'abandoned')),
  started_at       TEXT,
  finished_at      TEXT,
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_day ON sessions(user_id, day);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions(status);

-- Одна попытка одной игры. accuracy и median_rt_ms — разные метрики;
-- не смешивать их в один «процент по области».
CREATE TABLE IF NOT EXISTS attempts (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id       TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  game_id          TEXT NOT NULL REFERENCES games(id),
  content_item_id  TEXT REFERENCES content_items(id) ON DELETE SET NULL,
  domain           TEXT,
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

-- Агрегаты по дням для быстрых отчётов и будущих графиков.
CREATE TABLE IF NOT EXISTS daily_progress (
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day                 TEXT NOT NULL,
  sessions_count      INTEGER NOT NULL DEFAULT 0,
  attempts_count      INTEGER NOT NULL DEFAULT 0,
  active_minutes      INTEGER NOT NULL DEFAULT 0,
  accuracy_json       TEXT, -- по доменам; отдельно от RT
  updated_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (user_id, day)
);

-- Подписки и платежи (провайдер пока не подключён).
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

-- B2B/B2G-контуры. Индивидуальные когнитивные результаты не выдаются
-- работодателю; для этого потребуется отдельная политика и согласия.
CREATE TABLE IF NOT EXISTS organizations (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  type        TEXT, -- employer / clinic / insurer / region
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS org_members (
  org_id      TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role        TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin', 'clinician')),
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (org_id, user_id)
);

-- Согласия: сервис, AI, голос, исследования, раскрытие врачу/родственнику.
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

-- Связь «пациент — ухаживающий» с явными правами и согласием.
CREATE TABLE IF NOT EXISTS caregiver_links (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  caregiver_user_id   TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permissions_json    TEXT NOT NULL,
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'revoked')),
  created_at          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (user_id, caregiver_user_id)
);

-- Клинические инструменты — отдельный слой, не игровые попытки.
-- Заполняется только после лицензирования/валидации и по правилам специалиста.
CREATE TABLE IF NOT EXISTS clinical_assessments (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instrument      TEXT NOT NULL, -- Mini-Cog / 3-КТ / MoCA / MMSE / AD8 / GDS-15 / IADL / ...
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
  report_type  TEXT NOT NULL, -- weekly / monthly / clinician / caregiver
  period_start TEXT,
  period_end   TEXT,
  payload_json TEXT,
  generated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT REFERENCES users(id) ON DELETE SET NULL,
  event_name  TEXT NOT NULL,
  payload_json TEXT,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_events_name_time ON events(event_name, created_at);
