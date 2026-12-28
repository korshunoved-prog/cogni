# -*- coding: utf-8 -*-
"""Инициализация локальной SQLite-базы «Разминки» v0.2.

Запуск:
    python database/seed.py

Скрипт:
  * создаёт database/razminka.db по database/schema.sql (версия 2);
  * загружает 8 категорий и 11 игр;
  * загружает 210 единиц контента из database/content.json
    (62 «Викторины», 40 «Тем», 24 ассоциации, 24 «лишних», 60 слов);
  * создаёт локального пользователя `local` и пустой снимок состояния.

Скрипт идемпотентен: игры/контент обновляются по id, пользователь и настройки
не перезаписываются, если уже существуют.
"""

from __future__ import annotations

import json
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent
DB_PATH = BASE / "razminka.db"
SCHEMA_PATH = BASE / "schema.sql"
CONTENT_PATH = BASE / "content.json"

CATEGORIES = [
    ("memory", "Память", "Запоминание и узнавание слов, картинок, последовательностей.", 1),
    ("attention", "Внимание и скорость", "Скорость реакции, слежение, переключение внимания.", 2),
    ("executive", "Исполнительные функции и логика", "Планирование, выбор, правило и переключение.", 3),
    ("language", "Язык и речь", "Ассоциации, слова, понимание и называние.", 4),
    ("spatial", "Пространство и моторика", "Мысленное вращение фигур и зрительно-пространственные задачи.", 5),
    ("metacognition", "Метакогниция", "Уверенность в ответе и наблюдение за собственным выбором.", 6),
    ("daily", "Повседневные задачи", "Бытовые сценарии: покупки, бюджет, планирование.", 7),
    ("knowledge", "Знания и досуг", "Викторина и выбор тем.", 8),
]

GAMES = [
    # id, title, description, category_id, tier, icon, sort_order
    ("memory", "Память", "Запомнить двенадцать слов и узнать их среди других.", "memory", "★", "▤", 1),
    ("memori", "Memori", "Найти восемь пар среди шестнадцати карточек.", "memory", "○", "◫", 2),
    ("reaction", "Реакция", "Нажать, как только круг станет зелёным. Простая реакция.", "attention", "★", "⚡", 3),
    ("snake", "Змейка", "Две минуты аркады: обычное, затем реверсивное управление.", "attention", "◇", "〜", 4),
    ("odd", "Лишнее", "Что не подходит.", "executive", "★", "⊘", 5),
    ("assoc", "Ассоциации", "Найди слова, связанные с заданным.", "language", "○", "≈", 6),
    ("rotation", "Мысленное вращение", "Найти поворот фигуры среди четырёх вариантов.", "spatial", "★", "◆", 7),
    ("confidence", "Ставка на уверенность", "Ответить и оценить уверенность до показа правильного ответа.", "metacognition", "★", "◉", 8),
    ("shopping", "Покупки с бюджетом", "Составить корзину и уложиться в бюджет.", "daily", "○", "▣", 9),
    ("chgk", "Викторина", "Короткий вопрос с четырьмя вариантами.", "knowledge", "○", "?", 10),
    ("own", "Темы", "Выбери тему и стоимость вопроса.", "knowledge", "○", "▦", 11),
]


def now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


def dump(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def upsert_category(conn: sqlite3.Connection, category: tuple) -> None:
    cid, name, description, sort_order = category
    conn.execute(
        """
        INSERT INTO categories (id, name, description, sort_order)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name=excluded.name, description=excluded.description, sort_order=excluded.sort_order
        """,
        (cid, name, description, sort_order),
    )


def upsert_game(conn: sqlite3.Connection, game: tuple) -> None:
    gid, title, description, category_id, tier, icon, sort_order = game
    conn.execute(
        """
        INSERT INTO games (id, title, description, category_id, domain, tier, icon, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title=excluded.title,
          description=excluded.description,
          category_id=excluded.category_id,
          domain=excluded.domain,
          tier=excluded.tier,
          icon=excluded.icon,
          sort_order=excluded.sort_order,
          active=1,
          updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        """,
        (gid, title, description, category_id, category_id, tier, icon, sort_order),
    )


def content_rows(content: dict) -> list[tuple]:
    """Возвращает строки content_items в порядке загрузки.
    ID стабильные и не зависят от позиции в массиве. Один источник — content.json.
    """
    rows: list[tuple] = []
    source = "database/content.json"
    license_note = "собственные формулировки; проверка фактов и прав отложена владельцем"

    for i, item in enumerate(content.get("chgk", []), 1):
        rows.append(
            (
                f"chgk-{i:03d}", "chgk", "chgk", item.get("cat"), item.get("q", ""),
                dump(item.get("o", [])), item.get("c"), None, None,
                dump({"type": "chgk"}), source, license_note,
            )
        )

    own_i = 0
    for theme in content.get("own", {}).get("themes", []):
        for item in theme.get("items", []):
            own_i += 1
            rows.append(
                (
                    f"own-{own_i:03d}", "own", "own", theme.get("name"), item.get("q", ""),
                    dump(item.get("o", [])), item.get("c"), None, None,
                    dump({"theme": theme.get("name"), "cost": item.get("v")}), source, license_note,
                )
            )

    for i, item in enumerate(content.get("assoc", []), 1):
        rows.append(
            (
                f"assoc-{i:03d}", "assoc", "assoc", None, item.get("word", ""),
                None, None, dump(item.get("right", [])), None,
                dump({"wrong": item.get("wrong", [])}), source, "собственные ассоциации",
            )
        )

    for i, item in enumerate(content.get("odd", []), 1):
        rows.append(
            (
                f"odd-{i:03d}", "odd", "odd", None, " | ".join(item.get("items", [])),
                dump(item.get("items", [])), item.get("c"), None, item.get("why"),
                dump({"type": "odd"}), source, "собственные задания",
            )
        )

    for i, word in enumerate(content.get("words", []), 1):
        rows.append(
            (
                f"word-{i:03d}", "memory", "word", None, word,
                None, None, None, None,
                dump({"type": "word"}), source, "собственный список слов",
            )
        )

    return rows


def main() -> int:
    if not SCHEMA_PATH.exists():
        print(f"Нет файла схемы: {SCHEMA_PATH}", file=sys.stderr)
        return 1
    if not CONTENT_PATH.exists():
        print(f"Нет файла контента: {CONTENT_PATH}", file=sys.stderr)
        return 1

    content = json.loads(CONTENT_PATH.read_text(encoding="utf-8"))
    schema = SCHEMA_PATH.read_text(encoding="utf-8")

    conn = sqlite3.connect(DB_PATH)
    try:
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript(schema)

        for category in CATEGORIES:
            upsert_category(conn, category)
        for game in GAMES:
            upsert_game(conn, game)

        for row in content_rows(content):
            conn.execute(
                """
                INSERT INTO content_items
                  (id, game_id, content_type, category, prompt, options_json,
                   correct_index, answer_json, explanation, metadata_json,
                   source, license)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                  game_id=excluded.game_id,
                  content_type=excluded.content_type,
                  category=excluded.category,
                  prompt=excluded.prompt,
                  options_json=excluded.options_json,
                  correct_index=excluded.correct_index,
                  answer_json=excluded.answer_json,
                  explanation=excluded.explanation,
                  metadata_json=excluded.metadata_json,
                  source=excluded.source,
                  license=excluded.license,
                  status='active',
                  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
                """,
                row,
            )

        conn.execute(
            "INSERT OR IGNORE INTO users (id, display_name, locale, timezone) VALUES ('local', 'Локальный пользователь', 'ru-RU', 'Asia/Novosibirsk')"
        )
        conn.execute(
            "INSERT OR IGNORE INTO user_settings (user_id, mix_minutes, theme, font_scale) VALUES ('local', 10, 'warm', 100)"
        )
        blank_state = {
            "v": 2,
            "created": now_ms(),
            "days": {},
            "attempts": [],
            "settings": {"mix": 10, "theme": "warm", "fontScale": 100},
            "seen": {},
        }
        conn.execute(
            "INSERT OR IGNORE INTO user_state (user_id, state_json, version) VALUES ('local', ?, 2)",
            (dump(blank_state),),
        )
        # Обновляем версию снимка, если он остался от v0.1, но не перезаписываем данные.
        conn.execute("UPDATE user_state SET version=2 WHERE user_id='local' AND version<2")
        conn.execute("INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (1, 'initial schema + seed')")
        conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (2, 'v0.2: categories, 11 games, SQLite settings, seen_items, item_responses')"
        )
        conn.execute("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('app_version', '0.2')")
        conn.execute("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('content_version', '2026.12.28')")
        conn.execute("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('schema_version', '2')")
        conn.commit()

        counts = {
            "games": conn.execute("SELECT count(*) FROM games").fetchone()[0],
            "categories": conn.execute("SELECT count(*) FROM categories").fetchone()[0],
            "content": conn.execute("SELECT count(*) FROM content_items").fetchone()[0],
        }
        by_type = dict(
            conn.execute("SELECT content_type, count(*) FROM content_items GROUP BY content_type").fetchall()
        )
        integrity = conn.execute("PRAGMA integrity_check").fetchone()[0]
    finally:
        conn.close()

    print(f"База готова: {DB_PATH}")
    print(f"Категорий: {counts['categories']}; игр: {counts['games']}; контента: {counts['content']}")
    print("По типам:", ", ".join(f"{k}={v}" for k, v in sorted(by_type.items())))
    print(f"PRAGMA integrity_check: {integrity}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
