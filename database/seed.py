# -*- coding: utf-8 -*-
"""Инициализация локальной SQLite-базы «Разминки».

Запуск:
    python database/seed.py

Скрипт:
  * создаёт database/razminka.db по database/schema.sql;
  * загружает игры;
  * загружает 210 единиц контента из database/content.json
    (62 ЧГК, 40 «Своя игра», 24 ассоциации, 24 «лишнее», 60 слов);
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

GAMES = [
    # id, title, description, domain, tier, icon, sort_order
    ("memory", "Память", "Запомнить двенадцать слов и узнать их среди других.", "memory", "★", "▤", 1),
    ("reaction", "Реакция", "Скорость реакции с выбором.", "speed", "★", "⚡", 2),
    ("chgk", "ЧГК-вопрос", "Короткий вопрос с четырьмя вариантами.", "reasoning", "○", "?", 3),
    ("own", "Своя игра", "Выбери тему и стоимость вопроса.", "knowledge", "○", "▦", 4),
    ("assoc", "Ассоциации", "Найди слова, связанные с заданным.", "language", "○", "≈", 5),
    ("odd", "Лишнее", "Что не подходит.", "logic", "★", "⊘", 6),
]


def now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


def dump(value) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def upsert_game(conn: sqlite3.Connection, game: tuple) -> None:
    gid, title, description, domain, tier, icon, sort_order = game
    conn.execute(
        """
        INSERT INTO games (id, title, description, domain, tier, icon, sort_order)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title=excluded.title,
          description=excluded.description,
          domain=excluded.domain,
          tier=excluded.tier,
          icon=excluded.icon,
          sort_order=excluded.sort_order,
          updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        """,
        (gid, title, description, domain, tier, icon, sort_order),
    )


def content_rows(content: dict) -> list[tuple]:
    """Возвращает строки content_items в порядке загрузки."""
    rows: list[tuple] = []

    # 62 вопроса ЧГК-подобного формата.
    for i, item in enumerate(content.get("chgk", []), 1):
        rows.append(
            (
                f"chgk-{i:03d}",
                "chgk",
                "chgk",
                item.get("cat"),
                item.get("q", ""),
                dump(item.get("o", [])),
                item.get("c"),
                None,
                None,
                dump({"type": "chgk"}),
                "app/js/data.questions.js",
                "собственные формулировки; проверить факты/права",
            )
        )

    # 40 вопросов «Своей игры»: 5 тем × 8 вопросов.
    own_i = 0
    for theme in content.get("own", {}).get("themes", []):
        for item in theme.get("items", []):
            own_i += 1
            rows.append(
                (
                    f"own-{own_i:03d}",
                    "own",
                    "own",
                    theme.get("name"),
                    item.get("q", ""),
                    dump(item.get("o", [])),
                    item.get("c"),
                    None,
                    None,
                    dump({"theme": theme.get("name"), "cost": item.get("v")}),
                    "app/js/data.questions.js",
                    "собственные формулировки; проверить факты/права",
                )
            )

    # 24 ассоциации: word + right[] + wrong[].
    for i, item in enumerate(content.get("assoc", []), 1):
        rows.append(
            (
                f"assoc-{i:03d}",
                "assoc",
                "assoc",
                None,
                item.get("word", ""),
                None,
                None,
                dump(item.get("right", [])),
                None,
                dump({"wrong": item.get("wrong", [])}),
                "app/js/data.questions.js",
                "собственные ассоциации",
            )
        )

    # 24 задания «лишнее»: items[] + c + why.
    for i, item in enumerate(content.get("odd", []), 1):
        rows.append(
            (
                f"odd-{i:03d}",
                "odd",
                "odd",
                None,
                " | ".join(item.get("items", [])),
                dump(item.get("items", [])),
                item.get("c"),
                None,
                item.get("why"),
                dump({"type": "odd"}),
                "app/js/data.questions.js",
                "собственные задания",
            )
        )

    # 60 слов для игры «Память».
    for i, word in enumerate(content.get("words", []), 1):
        rows.append(
            (
                f"word-{i:03d}",
                "memory",
                "word",
                None,
                word,
                None,
                None,
                None,
                None,
                dump({"type": "word"}),
                "app/js/data.questions.js",
                "собственный список слов",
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

        for game in GAMES:
            upsert_game(conn, game)

        rows = content_rows(content)
        for row in rows:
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

        # Локальный пользователь для разработки. Не содержит персональных данных.
        conn.execute(
            "INSERT OR IGNORE INTO users (id, display_name, locale, timezone) VALUES ('local', 'Локальный пользователь', 'ru-RU', 'Asia/Novosibirsk')"
        )
        conn.execute(
            "INSERT OR IGNORE INTO user_settings (user_id, mix_minutes) VALUES ('local', 10)"
        )
        blank_state = {
            "v": 1,
            "created": now_ms(),
            "days": {},
            "attempts": [],
            "settings": {"mix": 10},
            "seen": {},
        }
        conn.execute(
            "INSERT OR IGNORE INTO user_state (user_id, state_json) VALUES ('local', ?)",
            (dump(blank_state),),
        )
        conn.execute(
            "INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (1, 'initial schema + seed')"
        )
        conn.commit()

        counts = {
            "games": conn.execute("SELECT count(*) FROM games").fetchone()[0],
            "content": conn.execute("SELECT count(*) FROM content_items").fetchone()[0],
        }
        by_type = dict(
            conn.execute(
                "SELECT content_type, count(*) FROM content_items GROUP BY content_type"
            ).fetchall()
        )
    finally:
        conn.close()

    print(f"База готова: {DB_PATH}")
    print(f"Игр: {counts['games']}; контента: {counts['content']}")
    print("По типам:", ", ".join(f"{k}={v}" for k, v in sorted(by_type.items())))
    print("Пользователь local создан; снимок состояния пуст.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
