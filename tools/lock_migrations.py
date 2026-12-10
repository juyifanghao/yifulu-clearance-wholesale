#!/usr/bin/env python3
"""Regenerate db/migration.lock.json after adding a new applied migration.

Existing entries are intentionally immutable: if a released migration must change,
add a new corrective migration instead of editing the original.
"""
from pathlib import Path
import hashlib, json, sys

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

R = Path(__file__).resolve().parents[1]
MIGRATIONS = R / 'db/migration-v2'
LOCK = R / 'db/migration.lock.json'


def main() -> int:
    files = sorted(MIGRATIONS.glob('V*.sql'))
    if not files:
        print(f'No migrations found under {MIGRATIONS}', file=sys.stderr)
        return 1
    lock = {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
    LOCK.write_text(json.dumps(lock, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'Wrote {LOCK.relative_to(R)} ({len(lock)} migrations)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
