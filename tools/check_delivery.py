#!/usr/bin/env python3
"""离线静态、契约同步与可选运行态结果校验（显式 UTF-8，零并行分支冲突；非 Spring/MySQL/WXML 编译器）。"""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import argparse, ast, datetime, hashlib, json, os, re, shutil, subprocess, sys, xml.etree.ElementTree as ET

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

R = Path(__file__).resolve().parents[1]
EXCLUDED_DIRS = {'.git', '.build', '__pycache__', 'target', 'runtime-data', 'node_modules', 'dist', 'console'}
EXCLUDED_FILES = {'project.private.config.json', 'FILE_MANIFEST.json'}
results = []


def check(name, fn):
    try:
        fn()
        results.append({'name': name, 'result': 'PASS'})
    except Exception as e:
        results.append({'name': name, 'result': 'FAIL', 'error': str(e)})


def files(ext):
    return sorted(
        p for p in R.rglob('*' + ext)
        if not any(x in EXCLUDED_DIRS for x in p.relative_to(R).parts)
        and p.relative_to(R).parts[:2] != ('verification', 'results')
        and p.name not in EXCLUDED_FILES
    )


def assert_no_xml_entities_in_wxml_mustache(text: str, rel: str) -> None:
    for match in re.finditer(r'\{\{(.*?)\}\}', text, flags=re.S):
        inner = match.group(1)
        if re.search(r'&(?:amp|lt|gt);', inner):
            raise ValueError(f'XML entity inside WXML mustache expression in {rel}: {{{{{inner}}}}}')


def normalize_wxml_for_xml_check(text: str, rel: str = '') -> str:
    assert_no_xml_entities_in_wxml_mustache(text, rel)

    def escape_mustache(match: re.Match) -> str:
        inner = match.group(1)
        inner = re.sub(r'&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[0-9a-fA-F]+;)', '&amp;', inner)
        inner = inner.replace('<', '&lt;').replace('>', '&gt;')
        return '{{' + inner + '}}'

    return re.sub(r'\{\{(.*?)\}\}', escape_mustache, text, flags=re.S)


def pom_version(pom_path):
    ns = {'m': 'http://maven.apache.org/POM/4.0.0'}
    root = ET.fromstring(pom_path.read_text(encoding='utf-8'))
    ver = root.findtext('m:version', namespaces=ns) or root.findtext('m:parent/m:version', namespaces=ns)
    art = root.findtext('m:artifactId', namespaces=ns)
    assert ver and art, f'Missing version/artifactId in {pom_path}'
    return art.strip(), ver.strip()


def check_contracts_and_sdd():
    api = json.loads((R / 'docs/api/openapi.json').read_text(encoding='utf-8'))
    reg = json.loads((R / 'docs/api/command-registry.json').read_text(encoding='utf-8'))
    sdds = sorted((R / 'docs/sdd').glob('SDD-[0-9][0-9][0-9]-*.md'))
    cmd_paths = [p for p in api['paths'] if p.startswith('/api/commands/')]
    non_cmd_paths = [p for p in api['paths'] if not p.startswith('/api/commands/')]
    assert len(reg) >= 48 and len(cmd_paths) == len(reg), f'Command registry mismatch: reg={len(reg)}, cmd_paths={len(cmd_paths)}'
    assert len(non_cmd_paths) >= 21, f'Expected >=21 non-command paths, got {len(non_cmd_paths)}'
    for cmd in reg:
        assert '/api/commands/' + cmd in api['paths'], f'Missing command path {cmd}'
    assert 'get' in api['paths']['/api/order-media/{orderId}/{evidenceId}']
    assert len(sdds) >= 15, f'Expected >=15 SDDs, got {len(sdds)}'
    for sid in range(len(sdds)):
        assert len(list((R / 'docs/sdd').glob(f'SDD-{sid:03}-*.md'))) == 1
    subprocess.run(
        [sys.executable, str(R / 'tools/generate_client_contracts.py'), '--check'],
        check=True,
        capture_output=True,
        text=True,
        encoding='utf-8',
        errors='replace',
    )


def check_http_contract_coverage(require_results):
    command = [sys.executable, str(R / 'tools/check_response_coverage.py')]
    if require_results:
        reports = str(R / 'market-app/target/surefire-reports')
        subprocess.run(command + ['--reports', reports, '--classes', str(R / '.build')], cwd=R, check=True)
        subprocess.run([sys.executable, str(R / 'tools/check_command_http_matrix.py'), '--reports', reports],
                       cwd=R, check=True)
    else:
        subprocess.run(command, cwd=R, check=True)


def check_dockerfile_version():
    _, root_ver = pom_version(R / 'pom.xml')
    app_art, app_ver = pom_version(R / 'market-app/pom.xml')
    assert root_ver == app_ver, f'POM version mismatch: {root_ver} vs {app_ver}'
    expected_jar = f'/src/market-app/target/{app_art}-{app_ver}.jar'
    dockerfile = (R / 'Dockerfile').read_text(encoding='utf-8')
    assert f'test -s {expected_jar}' in dockerfile, f'Dockerfile missing build existence check: test -s {expected_jar}'
    assert f'COPY --from=build {expected_jar} /app/market.jar' in dockerfile, f'Dockerfile missing exact jar copy: {expected_jar}'
    assert 'command -v curl >/dev/null' in dockerfile, 'Dockerfile runtime stage must verify curl availability for readiness healthcheck'
    assert '-XX:MaxRAMPercentage=70.0' in dockerfile, 'Dockerfile must configure container-aware JVM MaxRAMPercentage'
    assert '-XX:+ExitOnOutOfMemoryError' in dockerfile, 'Dockerfile must configure -XX:+ExitOnOutOfMemoryError fail-fast'
    assert '2.0.0-candidate' not in dockerfile, 'Stale 2.0.0-candidate reference in Dockerfile'


def check_migration_immutability():
    lock_path = R / 'db/migration.lock.json'
    assert lock_path.is_file(), 'Missing db/migration.lock.json; run python tools/lock_migrations.py'
    lock = json.loads(lock_path.read_text(encoding='utf-8'))
    current = {
        p.name: hashlib.sha256(p.read_bytes()).hexdigest()
        for p in sorted((R / 'db/migration').glob('V*.sql'))
    }
    missing = sorted(set(lock) - set(current))
    unlocked = sorted(set(current) - set(lock))
    changed = sorted(name for name in current if name in lock and current[name] != lock[name])
    assert not missing, f'Locked migrations are missing: {missing}'
    assert not unlocked, f'New migrations are not locked; run python tools/lock_migrations.py: {unlocked}'
    assert not changed, f'Applied migrations were modified; add a new migration instead: {changed}'


def check_secret_ignore_hygiene():
    gitignore_path = R / '.gitignore'
    dockerignore_path = R / '.dockerignore'
    assert gitignore_path.is_file(), 'Missing .gitignore'
    assert dockerignore_path.is_file(), 'Missing .dockerignore'

    ordered_ignore_rules = [
        '.env',
        '.env.*',
        '!.env.example',
        '!.env.prod.example',
        '!.env.backup.example',
        '**/.env',
        '**/.env.*',
        '!**/.env.example',
        '!**/.env.prod.example',
        '!**/.env.backup.example',
    ]
    for ignore_path in (gitignore_path, dockerignore_path):
        lines = [
            line.strip()
            for line in ignore_path.read_text(encoding='utf-8').splitlines()
            if line.strip() and not line.strip().startswith('#')
        ]
        last_idx = -1
        for req in ordered_ignore_rules:
            assert req in lines, f'{ignore_path.name} missing required secret ignore rule: {req}'
            idx = lines.index(req)
            assert idx > last_idx, (
                f'{ignore_path.name} rule order violation for {req!r} (negation rules must follow wildcard ignores)'
            )
            last_idx = idx

    for must_ignore in ('.env', '.env.prod', '.env.backup', '.env.local', 'config/.env.prod', 'clients/admin-web/.env.local'):
        for extra_flags in ([], ['--no-index']):
            res = subprocess.run(
                ['git', 'check-ignore', '-q', *extra_flags, must_ignore],
                cwd=R,
                check=False,
            )
            assert res.returncode == 0, f'git check-ignore {extra_flags} must ignore secret file path: {must_ignore}'

    for must_keep in ('.env.example', '.env.prod.example', '.env.backup.example', 'clients/admin-web/.env.example'):
        res = subprocess.run(
            ['git', 'check-ignore', '-q', '--no-index', must_keep],
            cwd=R,
            check=False,
        )
        assert res.returncode == 1, f'git check-ignore --no-index must NOT ignore template file: {must_keep}'


def check_prod_compose_hygiene():
    dev_compose_path = R / 'compose.yaml'
    prod_compose_path = R / 'compose.prod.yaml'
    prod_env_example_path = R / '.env.prod.example'
    backup_env_example_path = R / '.env.backup.example'
    assert dev_compose_path.is_file(), 'Missing compose.yaml'
    assert prod_compose_path.is_file(), 'Missing compose.prod.yaml'
    assert prod_env_example_path.is_file(), 'Missing .env.prod.example'
    assert backup_env_example_path.is_file(), 'Missing .env.backup.example'
    assert (R / 'tools/check_prod_env.py').is_file(), 'Missing tools/check_prod_env.py'

    dev_text = dev_compose_path.read_text(encoding='utf-8')
    assert 'LIVE_MODE=false' in dev_text and 'LIVE_MODE: "false"' in dev_text, (
        'compose.yaml must remain local/demo only (LIVE_MODE=false)'
    )

    prod_text = prod_compose_path.read_text(encoding='utf-8')
    required_literals = [
        'LIVE_MODE: "true"',
        'STORE_BACKEND: "mysql-v2"',
        'TEST_PAYMENTS_ENABLED: "false"',
        'WECHAT_PAY_SIMULATOR_ENABLED: "false"',
        'WECHAT_SHIPPING_SIMULATOR_ENABLED: "false"',
        'PII_ALLOW_PLAINTEXT_READ: "${PII_ALLOW_PLAINTEXT_READ:-false}"',
        'BOOTSTRAP_ADMIN_LOGIN: "${BOOTSTRAP_ADMIN_LOGIN-market_admin}"',
        'BOOTSTRAP_ADMIN_PASSWORD: "${BOOTSTRAP_ADMIN_PASSWORD:-}"',
        'ENABLED_SCENES: "${ENABLED_SCENES:-WHOLESALE}"',
        'ALLOWED_SELLER_TYPES: "${ALLOWED_SELLER_TYPES:-SELF_OPERATED}"',
        'PC_STOREFRONT_ENABLED: "${PC_STOREFRONT_ENABLED:-false}"',
        'BANK_ACCOUNT_NAME: "${BANK_ACCOUNT_NAME:-}"',
        'BANK_OPEN_BRANCH: "${BANK_OPEN_BRANCH:-}"',
        'BANK_ACCOUNT_NO: "${BANK_ACCOUNT_NO:-}"',
        'LOGISTICS_TRACKING_ENDPOINT: "${LOGISTICS_TRACKING_ENDPOINT:-}"',
        'LOGISTICS_TRACKING_API_KEY: "${LOGISTICS_TRACKING_API_KEY:-}"',
        'WAYBILL_ENDPOINT: "${WAYBILL_ENDPOINT:-}"',
        'WAYBILL_API_KEY: "${WAYBILL_API_KEY:-}"',
        'WX_MERCHANT_API_V3_KEY: "${WX_MERCHANT_API_V3_KEY:-}"',
        'WECHAT_API_V3_KEY: "${WECHAT_API_V3_KEY:-}"',
        'read_only: true',
        'pids_limit: 256',
        'JAVA_TOOL_OPTIONS: "${JAVA_TOOL_OPTIONS:--XX:MaxRAMPercentage=70.0 -XX:+ExitOnOutOfMemoryError}"',
        '/actuator/health/readiness',
        '127.0.0.1:${APP_PORT:-8080}:8080',
        '/app/runtime-data',
    ]
    for expected in required_literals:
        assert expected in prod_text, f'compose.prod.yaml missing required setting: {expected}'

    assert re.search(r'^\s*cap_drop:\s*(?:\[\s*ALL\s*\]|\r?\n\s*-\s*ALL\b)', prod_text, flags=re.M), (
        'compose.prod.yaml must drop all Linux capabilities via cap_drop: [ALL]'
    )

    assert not re.search(r'^\s*BACKUP_ENCRYPTION_KEY\s*:', prod_text, flags=re.M), (
        'compose.prod.yaml must NOT inject BACKUP_ENCRYPTION_KEY into online app container environment'
    )

    required_fail_fast_vars = [
        'JDBC_URL',
        'DB_USER',
        'DB_PASSWORD',
        'PICKUP_SECRET',
        'PII_KEYS',
        'PII_ACTIVE_KEY_ID',
        'PII_BLIND_INDEX_KEY',
        'TRUSTED_PROXY_CIDRS',
        'FUNDS_APPROVAL_REF',
        'CATEGORY_APPROVAL_REF',
    ]
    for var_name in required_fail_fast_vars:
        pattern = rf'{var_name}:\s*"\$\{{{var_name}:\?[^}}]+\}}"'
        assert re.search(pattern, prod_text), (
            f'compose.prod.yaml must enforce fail-fast placeholder ${{{var_name}:?...}}'
        )

    prod_env_text = prod_env_example_path.read_text(encoding='utf-8')
    for var_name in (
        *required_fail_fast_vars,
        'BOOTSTRAP_ADMIN_LOGIN',
        'BOOTSTRAP_ADMIN_PASSWORD',
        'PII_ALLOW_PLAINTEXT_READ',
        'BANK_ACCOUNT_NAME',
        'BANK_OPEN_BRANCH',
        'BANK_ACCOUNT_NO',
        'LOGISTICS_TRACKING_ENDPOINT',
        'LOGISTICS_TRACKING_API_KEY',
        'WAYBILL_ENDPOINT',
        'WAYBILL_API_KEY',
        'WX_MERCHANT_API_V3_KEY',
        'WECHAT_API_V3_KEY',
    ):
        assert re.search(rf'^{var_name}=', prod_env_text, flags=re.M), (
            f'.env.prod.example missing documented key: {var_name}='
        )
    assert not re.search(r'^BACKUP_ENCRYPTION_KEY=', prod_env_text, flags=re.M), (
        '.env.prod.example must keep BACKUP_ENCRYPTION_KEY separated in .env.backup.example'
    )

    backup_env_text = backup_env_example_path.read_text(encoding='utf-8')
    for var_name in (
        'BACKUP_ENCRYPTION_KEY',
        'RESTORE_VERIFY_JDBC_URL',
        'RESTORE_VERIFY_USER',
        'RESTORE_VERIFY_PASSWORD',
    ):
        assert re.search(rf'^{var_name}=', backup_env_text, flags=re.M), (
            f'.env.backup.example missing documented key: {var_name}='
        )


def check_web_package_hygiene():
    pkg = json.loads((R / 'clients/admin-web/package.json').read_text(encoding='utf-8'))
    for section in ('dependencies', 'devDependencies'):
        for dep, spec in (pkg.get(section) or {}).items():
            assert spec not in ('latest', '*', 'next'), f'Floating version forbidden in package.json ({section}.{dep}={spec})'
    assert 'lint' in (pkg.get('scripts') or {}), 'clients/admin-web/package.json must define a lint script'
    web_dir = R / 'clients/admin-web'
    oxlint_bin = web_dir / 'node_modules' / '.bin' / ('oxlint.cmd' if sys.platform == 'win32' else 'oxlint')
    if oxlint_bin.exists():
        npm = shutil.which('npm')
        assert npm, 'npm not found'
        subprocess.run(
            [npm, 'run', 'lint'],
            cwd=web_dir,
            check=True,
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
        )


JAVA_COMMENT_OR_LITERAL_RE = re.compile(
    r'"""(?:\\[\s\S]|"(?!"")|[^"\\])*"""'
    r'|"(?:\\.|[^"\\\r\n])*"'
    r"|'(?:\\.|[^'\\\r\n])*'"
    r'|/\*[\s\S]*?\*/'
    r'|//[^\r\n]*'
)
JAVA_WILDCARD_IMPORT_RE = re.compile(
    r'\bimport\s+(?:static\s+)?(?:[A-Za-z_$][\w$]*\s*\.\s*)+\*\s*;'
)


def strip_java_comments_and_literals(source: str) -> str:
    return JAVA_COMMENT_OR_LITERAL_RE.sub(
        lambda m: re.sub(r'[^\n]', ' ', m.group(0)),
        source,
    )


def check_production_java_wildcard_imports(root: Path = R) -> None:
    java_files = sorted(root.glob('market-*/src/main/java/**/*.java'))
    assert java_files, f'No production Java source files found under {root}/market-*/src/main/java'
    violations: list[str] = []
    for path in java_files:
        raw = path.read_text(encoding='utf-8')
        clean = strip_java_comments_and_literals(raw)
        for match in JAVA_WILDCARD_IMPORT_RE.finditer(clean):
            line_no = clean.count('\n', 0, match.start()) + 1
            snippet = ' '.join(raw[match.start():match.end()].split())
            violations.append(f'{path.relative_to(root).as_posix()}:{line_no}: {snippet}')
    assert not violations, (
        'Wildcard imports are forbidden in production Java sources (market-*/src/main/java): '
        + '; '.join(violations)
    )


JS_COMMENT_RE = re.compile(r'/\*[\s\S]*?\*/|//[^\r\n]*')
MP_RAW_UTC_SLICE_RE = re.compile(
    r'(?:\.replace\s*\(\s*(?:[\'"]T[\'"]|/T/g?)\s*,\s*[\'"] [\'"]\s*\)\s*\.(?:slice|substring|substr)\s*\(\s*0\s*,\s*(?:10|16|19)\s*\))'
    r'|(?:\.toISOString\s*\(\s*\)\s*\.(?:slice|substring|substr)\s*\(\s*0\s*,\s*(?:10|16|19)\s*\))'
    r'|(?:\.toISOString\s*\(\s*\)\s*\.split\s*\(\s*[\'"]T[\'"]\s*\))'
    r'|(?:\b(?:createdAt|updatedAt|paidAt|expiresAt|occurredAt|submittedAt|shippedAt|receivedAt|reviewedAt|refundedAt|verifiedAt|confirmedAt|deadlineAt|timestamp)\s*\.(?:slice|substring|substr)\s*\(\s*0\s*,\s*(?:10|16|19)\s*\))'
)


def check_mini_program_utc_slice_hygiene(root: Path = R) -> None:
    mp_root = root / 'clients/mini-program'
    assert mp_root.is_dir(), f'Missing mini-program directory: {mp_root}'
    js_files = sorted(mp_root.rglob('*.js'))
    assert js_files, f'No JS files found under {mp_root}'
    violations: list[str] = []
    for path in js_files:
        rel = path.relative_to(root).as_posix()
        if rel == 'clients/mini-program/utils/format.js' or '/generated/' in rel or '/node_modules/' in rel:
            continue
        raw = path.read_text(encoding='utf-8')
        clean = JS_COMMENT_RE.sub(lambda m: re.sub(r'[^\n]', ' ', m.group(0)), raw)
        for match in MP_RAW_UTC_SLICE_RE.finditer(clean):
            line_no = clean.count('\n', 0, match.start()) + 1
            snippet = ' '.join(raw[match.start():match.end()].split())
            violations.append(f'{rel}:{line_no}: {snippet}')
    assert not violations, (
        'Raw UTC timestamp slicing is forbidden in mini-program JS (use utils/format.js Shanghai helpers): '
        + '; '.join(violations)
    )


def check_unique_verification_test_ids(root: Path = R) -> None:
    suites = [
        (
            'Java verification',
            sorted((root / 'verification/java').rglob('*Verification.java')),
            re.compile(r'\b(?:check|test)\s*\(\s*"([TWRM]\d{3})(?![0-9])'),
        ),
        (
            'Client contract checks',
            sorted((root / 'verification/js/client-checks').glob('*.cjs')),
            re.compile(r'\btest\s*\(\s*[\'"](C\d{3})[\'"]'),
        ),
        (
            'Browser E2E',
            [root / 'verification/js/live-behavioral-e2e.cjs'],
            re.compile(r'\brunCase\s*\(\s*[\'"](B\d{3})[\'"]'),
        ),
    ]
    duplicates: list[str] = []
    for suite_name, paths, pattern in suites:
        seen: dict[str, str] = {}
        for path in paths:
            if not path.is_file():
                continue
            rel = path.relative_to(root).as_posix()
            text = path.read_text(encoding='utf-8')
            for match in pattern.finditer(text):
                test_id = match.group(1)
                line_no = text.count('\n', 0, match.start()) + 1
                loc = f'{rel}:{line_no}'
                if test_id in seen:
                    duplicates.append(f'{suite_name} duplicate {test_id}: {seen[test_id]} vs {loc}')
                else:
                    seen[test_id] = loc
    assert not duplicates, 'Duplicate verification test IDs detected: ' + '; '.join(duplicates)


AGENTS_MD_MAX_BYTES = 1000
AGENTS_MD_FORBIDDEN_SYMBOLS = (
    ('BuyerRef', re.compile(r'\bBuyerRef\b')),
    ('WMS', re.compile(r'\bWMS\b')),
    ('openapi-p0-vnext', re.compile(r'openapi-p0-vnext')),
)
ACTIVE_NAV_MARKDOWN_DOCS = (
    'AGENTS.md',
    'README.md',
    'docs/README.md',
    'clients/mini-program/README.md',
    'docs/arch-governance/00-index.md',
)
MD_LINK_RE = re.compile(r'(?<!!)\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)')


def check_agent_doc_hygiene(root: Path = R) -> None:
    agents_md = root / 'AGENTS.md'
    assert agents_md.is_file(), f'Missing root AGENTS.md: {agents_md}'
    raw_bytes = agents_md.read_bytes()
    assert len(raw_bytes) <= AGENTS_MD_MAX_BYTES, (
        f'AGENTS.md size {len(raw_bytes)}B exceeds post-ablation ratchet ceiling {AGENTS_MD_MAX_BYTES}B; '
        'convert enforceable rules into tests/linters instead of growing root prose'
    )
    agents_text = raw_bytes.decode('utf-8')
    phantom_hits = [
        label for label, pat in AGENTS_MD_FORBIDDEN_SYMBOLS if pat.search(agents_text)
    ]
    assert not phantom_hits, (
        'AGENTS.md references archived/non-existent symbols: ' + ', '.join(phantom_hits)
    )

    broken_links: list[str] = []
    for rel_doc in ACTIVE_NAV_MARKDOWN_DOCS:
        doc_path = root / rel_doc
        if not doc_path.is_file():
            continue
        text = doc_path.read_text(encoding='utf-8')
        for match in MD_LINK_RE.finditer(text):
            raw_target = match.group(1).strip()
            if (
                not raw_target
                or raw_target.startswith(('#', 'http://', 'https://', 'mailto:', 'file://'))
                or '*' in raw_target
            ):
                continue
            target_no_anchor = raw_target.split('#', 1)[0].split('?', 1)[0]
            if not target_no_anchor or target_no_anchor.startswith('verification/results'):
                continue
            resolved = (doc_path.parent / target_no_anchor).resolve()
            if not resolved.exists():
                line_no = text.count('\n', 0, match.start()) + 1
                broken_links.append(f'{rel_doc}:{line_no} -> {raw_target}')
    assert not broken_links, (
        'Broken local Markdown links in active navigation docs: ' + '; '.join(broken_links)
    )


def current_commit():
    return subprocess.run(
        ['git', 'rev-parse', 'HEAD'],
        cwd=R,
        text=True,
        encoding='utf-8',
        errors='replace',
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    ).stdout.strip()


def current_tree_dirty():
    out = subprocess.run(
        ['git', 'status', '--porcelain'],
        cwd=R,
        text=True,
        encoding='utf-8',
        errors='replace',
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    ).stdout.strip()
    return bool(out)


def assert_summary_evidence(name, data, allow_stale, tree_dirty=None):
    head = current_commit()
    assert head, 'cannot resolve current git HEAD'
    commit = data.get('commit')
    assert commit, f'{name} summary missing commit; regenerate verification results'
    if not allow_stale:
        assert commit == head, (
            f'{name} summary commit {commit} != HEAD {head}; regenerate or pass --allow-stale for local debugging'
        )
        assert data.get('dirty') is False, (
            f'{name} summary was recorded on a dirty working tree (dirty={data.get("dirty")!r}); '
            'commit changes and regenerate verification results, or pass --allow-stale for local debugging'
        )
        is_dirty_now = current_tree_dirty() if tree_dirty is None else tree_dirty
        assert not is_dirty_now, (
            f'{name} summary cannot certify a dirty working tree; commit changes and regenerate verification results'
        )
    started = data.get('startedAt')
    finished = data.get('finishedAt')
    assert started and finished, f'{name} summary missing startedAt/finishedAt; regenerate verification results'
    try:
        started_at = datetime.datetime.fromisoformat(str(started).replace('Z', '+00:00'))
        finished_at = datetime.datetime.fromisoformat(str(finished).replace('Z', '+00:00'))
    except ValueError as e:
        raise AssertionError(f'{name} summary has invalid timestamps: {e}')
    assert finished_at >= started_at, f'{name} summary finishedAt is before startedAt'


def check_runtime_summaries(
    require_results: bool,
    require_browser: bool = False,
    require_spring_mysql_browser: bool = False,
    allow_stale: bool = False,
    scoped_skip_runtime: bool = False,
):
    is_ci = False if scoped_skip_runtime else (os.environ.get('CI', '').lower() == 'true')
    need_spawn_browser = require_browser or is_ci
    need_spring_mysql_browser = require_spring_mysql_browser or is_ci

    browser_summary = R / 'verification/results/browser-e2e-summary.json'
    spring_mysql_browser_summary = R / 'verification/results/browser-spring-mysql-e2e-summary.json'

    def run_browser_e2e(mode_flag: str, summary_path: Path):
        proc = subprocess.run(
            ['node', str(R / 'verification/js/live-behavioral-e2e.cjs'), mode_flag],
            cwd=R,
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
        )
        if proc.returncode != 0:
            failed_checks = ''
            if summary_path.is_file():
                try:
                    data = json.loads(summary_path.read_text(encoding='utf-8'))
                    failed = [c for c in data.get('checks', []) if c.get('result') != 'PASS']
                    failed_checks = '\nFAILED_CHECKS:\n' + json.dumps(failed, ensure_ascii=False, indent=2)
                except Exception:
                    pass
            head_err = (proc.stderr or '')[:2500]
            tail_out = (proc.stdout or '')[-2000:]
            raise RuntimeError(
                f"live-behavioral-e2e.cjs {mode_flag} exited {proc.returncode}{failed_checks}\nSTDOUT:\n{tail_out}\nSTDERR_HEAD:\n{head_err}"
            )

    if need_spawn_browser and not browser_summary.is_file():
        run_browser_e2e('--spawn', browser_summary)
    if (
        need_spring_mysql_browser
        and not spring_mysql_browser_summary.is_file()
        and os.environ.get('ALLOW_TEST_DATABASE') == 'true'
        and os.environ.get('MYSQL_TEST_URL')
    ):
        run_browser_e2e('--spring-mysql', spring_mysql_browser_summary)

    summaries = {
        'core': (R / 'verification/results/core-summary.json', require_results, None, 200),
        'http': (R / 'verification/results/http-summary.json', require_results, None, 60),
        'client': (R / 'verification/results/client-summary.json', require_results, None, 35),
        'browser': (browser_summary, need_spawn_browser, 'spawn', 9),
        'browser_spring_mysql': (spring_mysql_browser_summary, need_spring_mysql_browser, 'spring-mysql', 9),
    }
    for name, (path, must_exist, expected_mode, min_passed) in summaries.items():
        if not path.is_file():
            if must_exist:
                raise AssertionError(f'Missing required verification summary: {path.relative_to(R)}')
            continue
        data = json.loads(path.read_text(encoding='utf-8'))
        if must_exist:
            assert_summary_evidence(name, data, allow_stale)
        assert data.get('failed') == 0, f'{name} suite has failures: {data}'
        assert data.get('passed', 0) >= min_passed, f'{name} suite passed count below {min_passed}: {data}'
        if expected_mode is not None:
            assert data.get('mode') == expected_mode, (
                f'{name} summary mode mismatch: expected {expected_mode!r}, got {data.get("mode")!r}'
            )
        if 'exit_code' in data:
            assert data['exit_code'] == 0, f'{name} suite exited non-zero: {data}'


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        '--require-results',
        action='store_true',
        help='要求 verification/results/{core,http,client}-summary.json 均已生成且 0 失败（CI 环境自动开启）',
    )
    parser.add_argument(
        '--require-browser',
        action='store_true',
        help='要求 verification/results/browser-e2e-summary.json (mode=spawn) 已生成且 0 失败（CI 环境自动执行）',
    )
    parser.add_argument(
        '--require-spring-mysql-browser',
        action='store_true',
        help='要求 verification/results/browser-spring-mysql-e2e-summary.json (mode=spring-mysql) 已生成且 0 失败（CI 环境强制门禁）',
    )
    parser.add_argument(
        '--allow-stale',
        action='store_true',
        help='允许 summary 来自不同 commit（仅本地调试；CI 不要使用）',
    )
    parser.add_argument(
        '--scoped-skip-runtime',
        action='store_true',
        help='仅限 CI detect-scope 明确判定为非全量 PR 时跳过未执行分片的运行态 summary 强校验（main push 严禁开启）',
    )
    args = parser.parse_args()
    is_ci = os.environ.get('CI', '').lower() == 'true'
    require_results = False if args.scoped_skip_runtime else (args.require_results or is_ci)
    require_browser = False if args.scoped_skip_runtime else (args.require_browser or is_ci)
    require_spring_mysql_browser = False if args.scoped_skip_runtime else (args.require_spring_mysql_browser or is_ci)

    for p in files('.json'):
        check('JSON ' + str(p.relative_to(R)), lambda p=p: json.loads(p.read_text(encoding='utf-8')))

    for p in sorted(R.glob('**/pom.xml')):
        if any(x in EXCLUDED_DIRS for x in p.relative_to(R).parts):
            continue
        check('XML ' + str(p.relative_to(R)), lambda p=p: ET.fromstring(p.read_text(encoding='utf-8')))

    js_files = sorted(files('.js') + files('.cjs'))
    def _check_js_file(p):
        try:
            subprocess.run(
                ['node', '--check', str(p)],
                check=True,
                capture_output=True,
                text=True,
                encoding='utf-8',
                errors='replace',
            )
            return {'name': 'JS ' + str(p.relative_to(R)), 'result': 'PASS'}
        except Exception as e:
            return {'name': 'JS ' + str(p.relative_to(R)), 'result': 'FAIL', 'error': str(e)}
    with ThreadPoolExecutor(max_workers=min(8, max(1, os.cpu_count() or 4))) as pool:
        results.extend(pool.map(_check_js_file, js_files))

    for p in files('.py'):
        check('Python ' + str(p.relative_to(R)), lambda p=p: ast.parse(p.read_text(encoding='utf-8')))

    for p in files('.wxml'):
        check(
            'WXML XML-shape ' + str(p.relative_to(R)),
            lambda p=p: ET.fromstring(
                '<root xmlns:wx="urn:wx">' + normalize_wxml_for_xml_check(p.read_text(encoding='utf-8'), str(p.relative_to(R))) + '</root>'
            ),
        )

    check(
        'Resolved production names and domain dependencies',
        lambda: subprocess.run(
            [sys.executable, str(R / 'tools/naming/audit.py'), '--java-only', '--check'],
            cwd=R,
            check=True,
        ),
    )
    check('Production Java sources contain zero wildcard imports', check_production_java_wildcard_imports)
    check('Mini-program JS contains zero raw UTC timestamp slices', check_mini_program_utc_slice_hygiene)
    check('Verification suites contain unique test IDs', check_unique_verification_test_ids)
    check('Agent instruction size ratchet, phantom symbols, and active doc links', check_agent_doc_hygiene)
    check('HTTP route, actor and response coverage', lambda: check_http_contract_coverage(require_results))
    check('OpenAPI commands / paths / SDD registry sync', check_contracts_and_sdd)
    check(
        'Documented baseline counts match contracts and app config',
        lambda: subprocess.run(
            [sys.executable, str(R / 'tools/generate_baseline.py'), '--check'],
            cwd=R,
            check=True,
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
        ),
    )
    check(
        'OpenAPI Chinese documentation & anti-slop quality gate',
        lambda: subprocess.run([sys.executable, str(R / 'tools/check_api_docs.py')], cwd=R, check=True),
    )
    check('Applied migrations are immutable', check_migration_immutability)
    check('Dockerfile jar matches POM version', check_dockerfile_version)
    check('Git and Docker secret .env.* ignore rules', check_secret_ignore_hygiene)
    check('Production compose.prod.yaml security & secret gates', check_prod_compose_hygiene)
    check('Admin-web pinned versions and oxlint gate', check_web_package_hygiene)
    check(
        'Verification runtime summaries clean',
        lambda: check_runtime_summaries(
            require_results, require_browser, require_spring_mysql_browser, args.allow_stale, args.scoped_skip_runtime
        ),
    )

    fail = sum(x['result'] == 'FAIL' for x in results)
    result = {
        'checks': results,
        'passed': len(results) - fail,
        'failed': fail,
        'require_results': require_results,
        'limits': 'JSON/XML/Node/Python/WXML syntax, production Java zero wildcard imports, OpenAPI contract sync, docs count drift, migration immutability, Dockerfile version, and oxlint. NOT Maven/Spring/MySQL.',
    }
    out_dir = R / 'verification/results'
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / 'static-summary.json').write_text(
        json.dumps(result, ensure_ascii=False, indent=2),
        encoding='utf-8',
    )
    print(json.dumps({'passed': result['passed'], 'failed': fail, 'require_results': require_results}, ensure_ascii=False))
    for item in results:
        if item['result'] == 'FAIL':
            print(item)
    return 1 if fail else 0


if __name__ == '__main__':
    sys.exit(main())
