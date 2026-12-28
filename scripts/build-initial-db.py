# -*- coding: utf-8 -*-
"""Пересобирает app/data/initial.db из database/razminka.db.

Порядок:
    python database/seed.py
    python scripts/build-initial-db.py

initial.db — встроенная начальная база для sql.js. Пользовательские данные
приложения живут в IndexedDB на устройстве, а не в этом файле.
"""
from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "database" / "razminka.db"
DST = ROOT / "app" / "data" / "initial.db"


def main() -> int:
    if not SRC.exists():
        print(f"Нет базы: {SRC}. Сначала запустите python database/seed.py", file=sys.stderr)
        return 1
    DST.parent.mkdir(parents=True, exist_ok=True)
    if DST.exists():
        DST.unlink()
    src = sqlite3.connect(SRC)
    dst = sqlite3.connect(DST)
    try:
        src.backup(dst)
        integrity = dst.execute("PRAGMA integrity_check").fetchone()[0]
        counts = {
            "categories": dst.execute("SELECT count(*) FROM categories").fetchone()[0],
            "games": dst.execute("SELECT count(*) FROM games").fetchone()[0],
            "content": dst.execute("SELECT count(*) FROM content_items").fetchone()[0],
        }
    finally:
        dst.close()
        src.close()
    print(f"Создано: {DST}")
    print(f"Категорий: {counts['categories']}; игр: {counts['games']}; контента: {counts['content']}")
    print(f"PRAGMA integrity_check: {integrity}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
