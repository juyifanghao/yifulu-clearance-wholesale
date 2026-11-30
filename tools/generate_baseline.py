#!/usr/bin/env python3
"""Generate or verify the documented baseline counts from real repository artifacts.

The contract JSON, migration directory and mini-program app config are the source of truth.
Prose documents must not drift: the three primary entry documents are parsed and compared too.

Usage:
  python tools/generate_baseline.py --write   # after an intentional contract/page change
  python tools/generate_baseline.py --check   # CI / local gate; exits non-zero on drift
"""
from pathlib import Path
import argparse
import json
import re
import sys

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

R = Path(__file__).resolve().parents[1]
BASELINE = R / 'docs/api/baseline.json'


def collect_migrations(root: Path = R) -> list[str]:
    migration_dirs = (
        (root / 'db/migration', 'V*.sql'),
        (root / 'market-app/src/main/flyway/db/migration', 'V*.java'),
        (root / 'market-app/src/main/java/db/migration', 'V*.java'),
    )
    seen: dict[str, Path] = {}
    for directory, pattern in migration_dirs:
        if not directory.is_dir():
            continue
        for path in sorted(directory.glob(pattern)):
            if '__' not in path.name:
                raise ValueError(f'Invalid Flyway migration filename (missing "__"): {path.relative_to(root)}')
            version = path.name.split('__', 1)[0]
            if not re.fullmatch(r'V\d+', version):
                raise ValueError(f'Invalid Flyway migration version {version!r} in {path.relative_to(root)}')
            prior = seen.get(version)
            if prior is not None:
                raise ValueError(
                    f'Duplicate Flyway migration version {version}: '
                    f'{prior.relative_to(root)} vs {path.relative_to(root)}'
                )
            seen[version] = path
    return sorted(seen.keys(), key=lambda value: int(value[1:]))


def compute(root: Path = R):
    api = json.loads((root / 'docs/api/openapi.json').read_text(encoding='utf-8'))
    registry = json.loads((root / 'docs/api/command-registry.json').read_text(encoding='utf-8'))
    paths = api.get('paths', {})
    command_paths = [p for p in paths if p.startswith('/api/commands/')]
    schemas = api.get('components', {}).get('schemas', {})
    app = json.loads((root / 'clients/mini-program/app.json').read_text(encoding='utf-8'))
    migrations = collect_migrations(root)
    sdds = sorted(p.name for p in (root / 'docs/sdd').glob('SDD-[0-9][0-9][0-9]-*.md'))
    return {
        'commands': len(registry),
        'commandPaths': len(command_paths),
        'nonCommandPaths': len(paths) - len(command_paths),
        'paths': len(paths),
        'schemas': len(schemas),
        'migrations': migrations,
        'miniProgramPages': len(app.get('pages', [])),
        'sdds': len(sdds),
    }


# (relative path, regex, captured fields). Every pattern must match at least once.
DOC_ASSERTIONS = [
    ('README.md', r'\*\*(\d+) 个实际命令\*\*.*?\*\*(\d+) 条路径 / (\d+) 个 Schema\*\*',
     ('commands', 'paths', 'schemas')),
    ('README.md', r'\*\*(\d+) 个页面\*\*（(\d+) 个 tabBar \+ (\d+) 个子页）', ('miniProgramPages', 'tabs', 'subs')),
    ('README.md', r'(?:`db/migration/V1`|Flyway 迁移 `V1`)至`V(\d+)`', ('lastMigration',)),
    ('docs/api/README.md', r'\*\*(\d+) 条路径 / (\d+) 个 Schema\*\*', ('paths', 'schemas')),
    ('docs/api/README.md', r'\*\*(\d+) 个已注册写命令\*\*', ('commands',)),
    ('docs/README.md', r'\*\*(\d+) 个写命令 / (\d+) 条路径 / (\d+) 个 Schema\*\*',
     ('commands', 'paths', 'schemas')),
    ('docs/product/00-产品现状与规划.md', r'覆盖 (\d+) 个写命令 / (\d+) 条 OpenAPI 路径',
     ('commands', 'paths')),
    ('docs/product/00-产品现状与规划.md', r'原生微信小程序（(\d+) 页）', ('miniProgramPages',)),
]


def verify_docs(actual):
    errors = []
    for rel, pattern, fields in DOC_ASSERTIONS:
        text = (R / rel).read_text(encoding='utf-8')
        matches = list(re.finditer(pattern, text))
        if not matches:
            errors.append(f'{rel}: pattern not found {pattern!r}')
            continue
        if 'miniProgramPages' in fields and len(matches) > 1:
            # multiple page-count mentions must all agree with the app config
            values = {int(m.group(fields.index('miniProgramPages') + 1)) for m in matches}
            if values != {actual['miniProgramPages']}:
                errors.append(f'{rel}: mini-program page counts {sorted(values)} '
                              f'!= app.json {actual["miniProgramPages"]}')
            continue
        for match in matches:
            for index, field in enumerate(fields, start=1):
                value = int(match.group(index))
                expected = actual.get(field)
                if field == 'lastMigration':
                    expected = int(actual['migrations'][-1][1:])
                if field in ('tabs', 'subs'):
                    continue
                if value != expected:
                    errors.append(f'{rel}: {field}={value} != actual {expected}')
    tabs_plus_subs = actual['miniProgramPages']
    for rel, pattern, fields in DOC_ASSERTIONS:
        if fields != ('miniProgramPages', 'tabs', 'subs'):
            continue
        text = (R / rel).read_text(encoding='utf-8')
        for match in re.finditer(pattern, text):
            tabs, subs = int(match.group(2)), int(match.group(3))
            if tabs + subs != tabs_plus_subs:
                errors.append(f'{rel}: tabBar {tabs} + subpages {subs} != {tabs_plus_subs}')
    return errors


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--write', action='store_true', help='write docs/api/baseline.json from actual files')
    parser.add_argument('--check', action='store_true', help='verify committed baseline and prose counts (default)')
    args = parser.parse_args()

    actual = compute()
    if args.write:
        BASELINE.write_text(json.dumps(actual, ensure_ascii=False, indent=2) + '\n', encoding='utf-8', newline='\n')
        print(f'Wrote {BASELINE.relative_to(R)}')
        return 0

    errors = []
    if not BASELINE.is_file():
        errors.append(f'{BASELINE.relative_to(R)} is missing; run --write')
    else:
        committed = json.loads(BASELINE.read_text(encoding='utf-8'))
        if committed != actual:
            for key in sorted(set(committed) | set(actual)):
                if committed.get(key) != actual.get(key):
                    errors.append(f'baseline.{key}: committed {committed.get(key)!r} != actual {actual.get(key)!r}')
    errors.extend(verify_docs(actual))
    if errors:
        print('Documented baseline drift:')
        for error in errors:
            print(' - ' + error)
        print('Run: python tools/generate_baseline.py --write')
        return 1
    print(json.dumps({'baseline': 'ok', **actual}, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    sys.exit(main())
